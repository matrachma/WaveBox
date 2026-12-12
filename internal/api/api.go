// Package api implements WaveBox's REST handlers.
package api

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/matrachma/wavebox/internal/db"
	"github.com/matrachma/wavebox/internal/scanner"
)

// Handler bundles dependencies for the REST API.
type Handler struct {
	DB      *db.DB
	Scanner *scanner.Scanner
	Art     *scanner.ArtCache
	Roots   []string // canonical music directories
	Version string
	PIN     bool
	// AppCtx is used for background work (scans) that must outlive a request.
	AppCtx context.Context
}

// Register mounts all API routes on mux.
func (h *Handler) Register(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/health", h.health)
	mux.HandleFunc("GET /api/info", h.info)

	mux.HandleFunc("GET /api/tracks", h.listTracks)
	mux.HandleFunc("POST /api/tracks/lookup", h.lookupTracks)
	mux.HandleFunc("GET /api/tracks/{id}", h.getTrack)
	mux.HandleFunc("POST /api/tracks/{id}/favorite", h.favorite)
	mux.HandleFunc("POST /api/tracks/{id}/played", h.played)

	mux.HandleFunc("GET /api/albums", h.listAlbums)
	mux.HandleFunc("GET /api/albums/{album}", h.getAlbum)
	mux.HandleFunc("GET /api/artists", h.listArtists)
	mux.HandleFunc("GET /api/artists/{artist}", h.getArtist)
	mux.HandleFunc("GET /api/folders", h.folders)

	mux.HandleFunc("GET /api/playlists", h.listPlaylists)
	mux.HandleFunc("POST /api/playlists", h.createPlaylist)
	mux.HandleFunc("GET /api/playlists/{id}", h.getPlaylist)
	mux.HandleFunc("PATCH /api/playlists/{id}", h.renamePlaylist)
	mux.HandleFunc("DELETE /api/playlists/{id}", h.deletePlaylist)
	mux.HandleFunc("POST /api/playlists/{id}/tracks", h.addPlaylistTracks)
	mux.HandleFunc("DELETE /api/playlists/{id}/tracks/{trackId}", h.removePlaylistTrack)
	mux.HandleFunc("PUT /api/playlists/{id}/reorder", h.reorderPlaylist)

	mux.HandleFunc("POST /api/scan", h.startScan)
	mux.HandleFunc("GET /api/scan/status", h.scanStatus)

	mux.HandleFunc("GET /api/stream/{id}", h.stream)
	mux.HandleFunc("GET /api/art/{hash}", h.art)

	mux.HandleFunc("/api/", func(w http.ResponseWriter, r *http.Request) {
		writeError(w, http.StatusNotFound, "not found")
	})
}

// ---- helpers ---------------------------------------------------------------

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(v); err != nil {
		log.Printf("write json: %v", err)
	}
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func (h *Handler) fail(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, db.ErrNotFound):
		writeError(w, http.StatusNotFound, "not found")
	case errors.Is(err, db.ErrReorderMismatch):
		writeError(w, http.StatusBadRequest, err.Error())
	case errors.Is(err, context.Canceled):
		// client went away
	default:
		log.Printf("api error: %v", err)
		writeError(w, http.StatusInternalServerError, "internal error")
	}
}

func decodeBody(w http.ResponseWriter, r *http.Request, v any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, 4<<20)
	if err := json.NewDecoder(r.Body).Decode(v); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON body")
		return false
	}
	return true
}

func queryInt(r *http.Request, key string, def int) int {
	if v := r.URL.Query().Get(key); v != "" {
		if n, err := strconv.Atoi(v); err == nil {
			return n
		}
	}
	return def
}

// relPath returns p relative to the music dir containing it, prefixed with
// that dir's base name, for display.
func (h *Handler) relPath(p string) string {
	for _, root := range h.Roots {
		if rel, ok := within(root, p); ok {
			return filepath.ToSlash(filepath.Join(filepath.Base(root), rel))
		}
	}
	return filepath.Base(p)
}

func (h *Handler) decorate(ts []db.Track) []db.Track {
	for i := range ts {
		ts[i].RelPath = h.relPath(ts[i].FilePath)
	}
	return ts
}

// within reports whether p is strictly inside root, returning the relative
// path. Both must already be cleaned/canonical.
func within(root, p string) (string, bool) {
	rel, err := filepath.Rel(root, p)
	if err != nil || rel == "." || rel == ".." || filepath.IsAbs(rel) ||
		strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return "", false
	}
	return rel, true
}

// InsideRoots reports whether path (after resolving symlinks) lies strictly
// within one of roots. It returns the resolved path.
func InsideRoots(roots []string, path string) (string, bool) {
	resolved, err := filepath.EvalSymlinks(path)
	if err != nil {
		return "", false
	}
	resolved, err = filepath.Abs(resolved)
	if err != nil {
		return "", false
	}
	for _, root := range roots {
		rr := root
		if r, err := filepath.EvalSymlinks(root); err == nil {
			rr = r
		}
		if _, ok := within(filepath.Clean(rr), resolved); ok {
			return resolved, true
		}
	}
	return "", false
}

// ---- misc ------------------------------------------------------------------

func (h *Handler) health(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"status": "ok", "version": h.Version})
}

func (h *Handler) info(w http.ResponseWriter, r *http.Request) {
	stats, err := h.DB.LibraryStats(r.Context())
	if err != nil {
		h.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"version":     h.Version,
		"music_dirs":  h.Roots,
		"pin_enabled": h.PIN,
		"stats":       stats,
		"scan":        h.Scanner.Status(),
	})
}

// ---- tracks ----------------------------------------------------------------

type listResponse[T any] struct {
	Items  []T `json:"items"`
	Total  int `json:"total"`
	Limit  int `json:"limit"`
	Offset int `json:"offset"`
}

func (h *Handler) listTracks(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	f := db.TrackFilter{
		Query:    q.Get("q"),
		Artist:   q.Get("artist"),
		Album:    q.Get("album"),
		Favorite: q.Get("favorite") == "1" || q.Get("favorite") == "true",
		Recent:   q.Get("recent") == "1" || q.Get("recent") == "true",
		Sort:     q.Get("sort"),
		Limit:    queryInt(r, "limit", 0),
		Offset:   max(queryInt(r, "offset", 0), 0),
	}
	if f.Recent && f.Sort == "" {
		f.Sort = "recent"
	}
	if folder := q.Get("folder"); folder != "" {
		clean, ok := h.validFolder(folder)
		if !ok {
			writeError(w, http.StatusBadRequest, "folder outside music directories")
			return
		}
		f.Folder = clean
		if f.Sort == "" {
			f.Sort = "path"
		}
	}
	tracks, total, err := h.DB.ListTracks(r.Context(), f)
	if err != nil {
		h.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, listResponse[db.Track]{Items: h.decorate(tracks), Total: total, Limit: f.Limit, Offset: f.Offset})
}

func (h *Handler) lookupTracks(w http.ResponseWriter, r *http.Request) {
	var body struct {
		IDs []string `json:"ids"`
	}
	if !decodeBody(w, r, &body) {
		return
	}
	if len(body.IDs) > 10000 {
		writeError(w, http.StatusBadRequest, "too many ids")
		return
	}
	tracks, err := h.DB.GetTracksByIDs(r.Context(), body.IDs)
	if err != nil {
		h.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": h.decorate(tracks)})
}

func (h *Handler) getTrack(w http.ResponseWriter, r *http.Request) {
	t, err := h.DB.GetTrack(r.Context(), r.PathValue("id"))
	if err != nil {
		h.fail(w, err)
		return
	}
	t.RelPath = h.relPath(t.FilePath)
	writeJSON(w, http.StatusOK, t)
}

func (h *Handler) favorite(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Favorite *bool `json:"favorite"`
	}
	if r.ContentLength != 0 && r.Body != nil {
		// Body is optional: no body (or empty object) toggles.
		_ = json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<10)).Decode(&body)
	}
	fav, err := h.DB.SetFavorite(r.Context(), r.PathValue("id"), body.Favorite)
	if err != nil {
		h.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"id": r.PathValue("id"), "is_favorite": fav})
}

func (h *Handler) played(w http.ResponseWriter, r *http.Request) {
	var body struct {
		DurationSec float64 `json:"duration_sec"`
	}
	if r.ContentLength != 0 && r.Body != nil {
		_ = json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<10)).Decode(&body)
	}
	t, err := h.DB.MarkPlayed(r.Context(), r.PathValue("id"), body.DurationSec)
	if err != nil {
		h.fail(w, err)
		return
	}
	t.RelPath = h.relPath(t.FilePath)
	writeJSON(w, http.StatusOK, t)
}

// ---- albums & artists ------------------------------------------------------

func (h *Handler) listAlbums(w http.ResponseWriter, r *http.Request) {
	albums, err := h.DB.ListAlbums(r.Context(), r.URL.Query().Get("artist"), r.URL.Query().Get("q"))
	if err != nil {
		h.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": albums, "total": len(albums)})
}

func (h *Handler) getAlbum(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("album")
	artist := r.URL.Query().Get("artist")
	tracks, err := h.DB.AlbumTracks(r.Context(), name, artist)
	if err != nil {
		h.fail(w, err)
		return
	}
	if len(tracks) == 0 {
		writeError(w, http.StatusNotFound, "album not found")
		return
	}
	album := db.Album{Name: tracks[0].Album, Artist: artist}
	for _, t := range tracks {
		album.TrackCount++
		album.DurationSec += t.DurationSec
		if t.Year > album.Year {
			album.Year = t.Year
		}
		if album.ArtHash == "" && t.ArtHash != "" {
			album.ArtHash = t.ArtHash
		}
	}
	if album.Artist == "" {
		album.Artist = tracks[0].AlbumArtist
		if album.Artist == "" {
			album.Artist = tracks[0].Artist
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"album": album, "tracks": h.decorate(tracks)})
}

func (h *Handler) listArtists(w http.ResponseWriter, r *http.Request) {
	artists, err := h.DB.ListArtists(r.Context(), r.URL.Query().Get("q"))
	if err != nil {
		h.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": artists, "total": len(artists)})
}

func (h *Handler) getArtist(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("artist")
	tracks, _, err := h.DB.ListTracks(r.Context(), db.TrackFilter{Artist: name, Sort: "year"})
	if err != nil {
		h.fail(w, err)
		return
	}
	if len(tracks) == 0 {
		writeError(w, http.StatusNotFound, "artist not found")
		return
	}
	albums, err := h.DB.ListAlbums(r.Context(), name, "")
	if err != nil {
		h.fail(w, err)
		return
	}
	artist := db.Artist{Name: name, AlbumCount: len(albums), TrackCount: len(tracks)}
	for _, t := range tracks {
		artist.DurationSec += t.DurationSec
		if artist.ArtHash == "" && t.ArtHash != "" {
			artist.ArtHash = t.ArtHash
		}
		if strings.EqualFold(t.Artist, name) {
			artist.Name = t.Artist
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"artist": artist, "albums": albums, "tracks": h.decorate(tracks)})
}

// ---- folders ---------------------------------------------------------------

type folderEntry struct {
	Name       string `json:"name"`
	Path       string `json:"path"`
	TrackCount int    `json:"track_count"`
}

func (h *Handler) validFolder(p string) (string, bool) {
	if !filepath.IsAbs(p) {
		return "", false
	}
	p = filepath.Clean(p)
	for _, root := range h.Roots {
		if p == root {
			return p, true
		}
		if _, ok := within(root, p); ok {
			return p, true
		}
	}
	return "", false
}

func (h *Handler) folders(w http.ResponseWriter, r *http.Request) {
	paths, err := h.DB.AllFilePaths(r.Context())
	if err != nil {
		h.fail(w, err)
		return
	}
	sep := string(filepath.Separator)
	req := r.URL.Query().Get("path")
	if req == "" {
		roots := make([]folderEntry, 0, len(h.Roots))
		for _, root := range h.Roots {
			n := 0
			prefix := strings.TrimSuffix(root, sep) + sep
			for _, p := range paths {
				if strings.HasPrefix(p, prefix) {
					n++
				}
			}
			roots = append(roots, folderEntry{Name: filepath.Base(root), Path: root, TrackCount: n})
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"path": "", "name": "Folders", "parent": nil, "display_path": "",
			"folders": roots, "tracks": []db.Track{},
		})
		return
	}
	dir, ok := h.validFolder(req)
	if !ok {
		writeError(w, http.StatusBadRequest, "folder outside music directories")
		return
	}
	prefix := strings.TrimSuffix(dir, sep) + sep
	counts := map[string]int{}
	for _, p := range paths {
		if !strings.HasPrefix(p, prefix) {
			continue
		}
		rest := p[len(prefix):]
		if i := strings.Index(rest, sep); i >= 0 {
			counts[rest[:i]]++
		}
	}
	subs := make([]folderEntry, 0, len(counts))
	for name, n := range counts {
		subs = append(subs, folderEntry{Name: name, Path: filepath.Join(dir, name), TrackCount: n})
	}
	sortFolders(subs)
	tracks, _, err := h.DB.ListTracks(r.Context(), db.TrackFilter{Folder: dir, Sort: "path"})
	if err != nil {
		h.fail(w, err)
		return
	}
	var parent any
	isRoot := false
	for _, root := range h.Roots {
		if root == dir {
			isRoot = true
		}
	}
	if !isRoot {
		parent = filepath.Dir(dir)
	} else {
		parent = ""
	}
	display := filepath.Base(dir)
	for _, root := range h.Roots {
		if rel, ok := within(root, dir); ok {
			display = filepath.ToSlash(filepath.Join(filepath.Base(root), rel))
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"path": dir, "name": filepath.Base(dir), "parent": parent, "display_path": display,
		"folders": subs, "tracks": h.decorate(tracks),
	})
}

func sortFolders(fs []folderEntry) {
	// insertion sort keeps this dependency-free and lists are small
	for i := 1; i < len(fs); i++ {
		for j := i; j > 0 && strings.ToLower(fs[j].Name) < strings.ToLower(fs[j-1].Name); j-- {
			fs[j], fs[j-1] = fs[j-1], fs[j]
		}
	}
}

// ---- playlists -------------------------------------------------------------

func (h *Handler) listPlaylists(w http.ResponseWriter, r *http.Request) {
	pls, err := h.DB.ListPlaylists(r.Context())
	if err != nil {
		h.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": pls})
}

func validName(name string) (string, bool) {
	name = strings.TrimSpace(name)
	return name, name != "" && len(name) <= 200
}

func (h *Handler) createPlaylist(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name     string   `json:"name"`
		TrackIDs []string `json:"track_ids"`
	}
	if !decodeBody(w, r, &body) {
		return
	}
	name, ok := validName(body.Name)
	if !ok {
		writeError(w, http.StatusBadRequest, "name is required (max 200 characters)")
		return
	}
	p, err := h.DB.CreatePlaylist(r.Context(), name, body.TrackIDs)
	if err != nil {
		h.fail(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, p)
}

func (h *Handler) getPlaylist(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	p, err := h.DB.GetPlaylist(r.Context(), id)
	if err != nil {
		h.fail(w, err)
		return
	}
	tracks, err := h.DB.PlaylistTracks(r.Context(), id)
	if err != nil {
		h.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"playlist": p, "tracks": h.decorate(tracks)})
}

func (h *Handler) renamePlaylist(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name string `json:"name"`
	}
	if !decodeBody(w, r, &body) {
		return
	}
	name, ok := validName(body.Name)
	if !ok {
		writeError(w, http.StatusBadRequest, "name is required (max 200 characters)")
		return
	}
	id := r.PathValue("id")
	if err := h.DB.RenamePlaylist(r.Context(), id, name); err != nil {
		h.fail(w, err)
		return
	}
	p, err := h.DB.GetPlaylist(r.Context(), id)
	if err != nil {
		h.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, p)
}

func (h *Handler) deletePlaylist(w http.ResponseWriter, r *http.Request) {
	if err := h.DB.DeletePlaylist(r.Context(), r.PathValue("id")); err != nil {
		h.fail(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) addPlaylistTracks(w http.ResponseWriter, r *http.Request) {
	var body struct {
		TrackIDs []string `json:"track_ids"`
	}
	if !decodeBody(w, r, &body) {
		return
	}
	id := r.PathValue("id")
	if err := h.DB.AddPlaylistTracks(r.Context(), id, body.TrackIDs); err != nil {
		h.fail(w, err)
		return
	}
	p, err := h.DB.GetPlaylist(r.Context(), id)
	if err != nil {
		h.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, p)
}

func (h *Handler) removePlaylistTrack(w http.ResponseWriter, r *http.Request) {
	pos := queryInt(r, "position", -1)
	if err := h.DB.RemovePlaylistTrack(r.Context(), r.PathValue("id"), r.PathValue("trackId"), pos); err != nil {
		h.fail(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) reorderPlaylist(w http.ResponseWriter, r *http.Request) {
	var body struct {
		TrackIDs []string `json:"track_ids"`
	}
	if !decodeBody(w, r, &body) {
		return
	}
	if err := h.DB.ReorderPlaylist(r.Context(), r.PathValue("id"), body.TrackIDs); err != nil {
		h.fail(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// ---- scan ------------------------------------------------------------------

func (h *Handler) startScan(w http.ResponseWriter, r *http.Request) {
	ctx := h.AppCtx
	if ctx == nil {
		ctx = context.Background()
	}
	started := h.Scanner.Start(ctx)
	writeJSON(w, http.StatusAccepted, map[string]any{"started": started, "status": h.Scanner.Status()})
}

func (h *Handler) scanStatus(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, h.Scanner.Status())
}

// ---- streaming & art -------------------------------------------------------

func (h *Handler) stream(w http.ResponseWriter, r *http.Request) {
	path, format, err := h.DB.TrackFilePath(r.Context(), r.PathValue("id"))
	if err != nil {
		h.fail(w, err)
		return
	}
	resolved, ok := InsideRoots(h.Roots, path)
	if !ok {
		if _, statErr := os.Stat(path); statErr != nil {
			writeError(w, http.StatusNotFound, "file not found")
			return
		}
		writeError(w, http.StatusForbidden, "forbidden")
		return
	}
	f, err := os.Open(resolved)
	if err != nil {
		writeError(w, http.StatusNotFound, "file not found")
		return
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil || !st.Mode().IsRegular() {
		writeError(w, http.StatusNotFound, "file not found")
		return
	}
	w.Header().Set("Content-Type", scanner.ContentType(format))
	w.Header().Set("Cache-Control", "private, no-transform")
	// ServeContent handles Range / If-Range / HEAD and sets Accept-Ranges.
	http.ServeContent(w, r, "", st.ModTime(), f)
}

func (h *Handler) art(w http.ResponseWriter, r *http.Request) {
	hash := r.PathValue("hash")
	p := h.Art.Find(hash)
	if p == "" {
		writeError(w, http.StatusNotFound, "art not found")
		return
	}
	f, err := os.Open(p)
	if err != nil {
		writeError(w, http.StatusNotFound, "art not found")
		return
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		writeError(w, http.StatusNotFound, "art not found")
		return
	}
	switch filepath.Ext(p) {
	case ".png":
		w.Header().Set("Content-Type", "image/png")
	case ".webp":
		w.Header().Set("Content-Type", "image/webp")
	case ".gif":
		w.Header().Set("Content-Type", "image/gif")
	default:
		w.Header().Set("Content-Type", "image/jpeg")
	}
	w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	w.Header().Set("ETag", `"`+hash+`"`)
	http.ServeContent(w, r, "", st.ModTime(), f)
}
