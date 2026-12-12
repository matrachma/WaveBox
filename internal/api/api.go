package api

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"wavebox/internal/config"
	"wavebox/internal/db"
	"wavebox/internal/scanner"
)

type API struct {
	DB      *db.DB
	Cfg     *config.Config
	Scanner *scanner.Scanner
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
func errJSON(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}
func decode(r *http.Request, v any) error {
	if r.Body == nil {
		return nil
	}
	defer r.Body.Close()
	if r.ContentLength == 0 {
		return nil
	}
	return json.NewDecoder(r.Body).Decode(v)
}

var ErrNotFound = errors.New("not found")

func (a *API) Health(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, 200, map[string]any{"ok": true, "pin_required": a.Cfg.PIN != ""})
}

func sessionToken(pin string) string {
	h := sha256.Sum256([]byte("wavebox-session:" + pin))
	return hex.EncodeToString(h[:])
}

func (a *API) VerifyPIN(w http.ResponseWriter, r *http.Request) {
	var body struct {
		PIN string `json:"pin"`
	}
	_ = decode(r, &body)
	if a.Cfg.PIN == "" || body.PIN == a.Cfg.PIN {
		http.SetCookie(w, &http.Cookie{Name: "wavebox_session", Value: sessionToken(a.Cfg.PIN), Path: "/", HttpOnly: true, SameSite: http.SameSiteLaxMode, MaxAge: 30 * 24 * 3600})
		writeJSON(w, 200, map[string]bool{"ok": true})
		return
	}
	errJSON(w, 401, "invalid PIN")
}

func (a *API) Authed(r *http.Request) bool {
	if a.Cfg.PIN == "" {
		return true
	}
	if r.Header.Get("X-WaveBox-Pin") == a.Cfg.PIN {
		return true
	}
	if c, err := r.Cookie("wavebox_session"); err == nil && c.Value == sessionToken(a.Cfg.PIN) {
		return true
	}
	return false
}

func atoi(s string, def int) int {
	if n, err := strconv.Atoi(s); err == nil {
		return n
	}
	return def
}

func (a *API) ListTracks(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	// folder param: relative dir (e.g. ".", "Artist/Album") -> resolve against roots later by prefix match on base? We match suffix/full: frontend sends absolute-ish relative path; convert by matching root join if possible.
	folder := q.Get("folder")
	folderPrefix := ""
	if folder != "" && folder != "." {
		matched := false
		for _, root := range a.Cfg.MusicDirs {
			cand := filepath.Join(root, folder)
			if cand == root || strings.HasPrefix(cand, root+string(filepath.Separator)) {
				folderPrefix = cand
				matched = true
				break
			}
		}
		if !matched {
			folderPrefix = folder
		}
	}
	f := db.TrackFilters{
		Q: q.Get("q"), Artist: q.Get("artist"), Album: q.Get("album"), Folder: folderPrefix,
		Sort: q.Get("sort"), Limit: atoi(q.Get("limit"), 500), Offset: atoi(q.Get("offset"), 0),
		Favorite: q.Get("favorite") == "1" || q.Get("favorite") == "true",
		Recent:   q.Get("recent") == "1",
	}
	var tracks []db.Track
	var total int
	var err error
	if f.Recent {
		tracks, err = a.DB.RecentTracks(f.Limit)
		total = len(tracks)
	} else {
		tracks, total, err = a.DB.ListTracks(f)
	}
	if err != nil {
		errJSON(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, map[string]any{"tracks": tracks, "total": total, "limit": f.Limit, "offset": f.Offset})
}

func (a *API) GetAlbums(w http.ResponseWriter, r *http.Request) {
	albums, err := a.DB.ListAlbums()
	if err != nil {
		errJSON(w, 500, err.Error())
		return
	}
	if albums == nil {
		albums = []db.Album{}
	}
	writeJSON(w, 200, albums)
}

func (a *API) GetAlbum(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("album")
	tracks, total, err := a.DB.ListTracks(db.TrackFilters{Album: name, Sort: "track_num", Limit: 1000})
	if err != nil {
		errJSON(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, map[string]any{"album": name, "tracks": tracks, "total": total})
}

func (a *API) GetArtists(w http.ResponseWriter, r *http.Request) {
	artists, err := a.DB.ListArtists()
	if err != nil {
		errJSON(w, 500, err.Error())
		return
	}
	if artists == nil {
		artists = []db.Artist{}
	}
	writeJSON(w, 200, artists)
}

func (a *API) GetArtist(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("artist")
	tracks, total, err := a.DB.ListTracks(db.TrackFilters{Artist: name, Sort: "album", Limit: 1000})
	if err != nil {
		errJSON(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, map[string]any{"artist": name, "tracks": tracks, "total": total})
}

func (a *API) GetFolders(w http.ResponseWriter, r *http.Request) {
	folders, err := a.DB.ListFolders(a.Cfg.MusicDirs)
	if err != nil {
		errJSON(w, 500, err.Error())
		return
	}
	if folders == nil {
		folders = []db.Folder{}
	}
	writeJSON(w, 200, folders)
}

func (a *API) ToggleFavorite(w http.ResponseWriter, r *http.Request) {
	t, err := a.DB.ToggleFavorite(r.PathValue("id"))
	if err != nil {
		errJSON(w, 500, err.Error())
		return
	}
	if t == nil {
		// ToggleFavorite returns GetTrack error if missing
		errJSON(w, 404, "track not found")
		return
	}
	writeJSON(w, 200, t)
}

func (a *API) RecordPlayed(w http.ResponseWriter, r *http.Request) {
	var body struct {
		DurationSec float64 `json:"duration_sec"`
	}
	_ = decode(r, &body)
	id := r.PathValue("id")
	if _, err := a.DB.GetTrack(id); err != nil {
		errJSON(w, 404, "track not found")
		return
	}
	if err := a.DB.RecordPlayed(id, body.DurationSec); err != nil {
		errJSON(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (a *API) ListPlaylists(w http.ResponseWriter, r *http.Request) {
	pls, err := a.DB.ListPlaylists()
	if err != nil {
		errJSON(w, 500, err.Error())
		return
	}
	if pls == nil {
		pls = []db.Playlist{}
	}
	writeJSON(w, 200, pls)
}

func (a *API) CreatePlaylist(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name string `json:"name"`
	}
	_ = decode(r, &body)
	if strings.TrimSpace(body.Name) == "" {
		errJSON(w, 400, "name required")
		return
	}
	p, err := a.DB.CreatePlaylist(body.Name)
	if err != nil {
		errJSON(w, 500, err.Error())
		return
	}
	p.TrackCount = 0
	writeJSON(w, 201, p)
}

func (a *API) RenamePlaylist(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name string `json:"name"`
	}
	_ = decode(r, &body)
	p, err := a.DB.RenamePlaylist(r.PathValue("id"), body.Name)
	if err != nil {
		errJSON(w, 404, "playlist not found")
		return
	}
	writeJSON(w, 200, p)
}

func (a *API) DeletePlaylist(w http.ResponseWriter, r *http.Request) {
	if err := a.DB.DeletePlaylist(r.PathValue("id")); err != nil {
		errJSON(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (a *API) GetPlaylistTracks(w http.ResponseWriter, r *http.Request) {
	p, err := a.DB.GetPlaylist(r.PathValue("id"))
	if err != nil {
		errJSON(w, 404, "playlist not found")
		return
	}
	tracks, err := a.DB.PlaylistTracks(p.ID)
	if err != nil {
		errJSON(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, map[string]any{"playlist": p, "tracks": tracks})
}

func (a *API) AddPlaylistTrack(w http.ResponseWriter, r *http.Request) {
	var body struct {
		TrackID string `json:"track_id"`
	}
	_ = decode(r, &body)
	if body.TrackID == "" {
		errJSON(w, 400, "track_id required")
		return
	}
	if err := a.DB.AddToPlaylist(r.PathValue("id"), body.TrackID); err != nil {
		errJSON(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (a *API) RemovePlaylistTrack(w http.ResponseWriter, r *http.Request) {
	if err := a.DB.RemoveFromPlaylist(r.PathValue("id"), r.PathValue("trackId")); err != nil {
		errJSON(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (a *API) ReorderPlaylist(w http.ResponseWriter, r *http.Request) {
	var body struct {
		TrackIDs []string `json:"track_ids"`
	}
	_ = decode(r, &body)
	if err := a.DB.ReorderPlaylist(r.PathValue("id"), body.TrackIDs); err != nil {
		errJSON(w, 500, err.Error())
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (a *API) Scan(w http.ResponseWriter, r *http.Request) {
	go a.Scanner.Scan()
	writeJSON(w, 202, a.Scanner.Status())
}

func (a *API) ScanStatus(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, 200, a.Scanner.Status())
}

func (a *API) Art(w http.ResponseWriter, r *http.Request) {
	hash := r.PathValue("hash")
	path, ct, ok := a.Scanner.ArtPath(hash)
	if !ok {
		errJSON(w, 404, "art not found")
		return
	}
	w.Header().Set("Content-Type", ct)
	w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	http.ServeFile(w, r, path)
}

var extMime = map[string]string{
	".mp3": "audio/mpeg", ".flac": "audio/flac", ".m4a": "audio/mp4",
	".ogg": "audio/ogg", ".opus": "audio/ogg", ".wav": "audio/wav",
}

func (a *API) Stream(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	t, err := a.DB.GetTrack(id)
	if err != nil {
		errJSON(w, 404, "track not found")
		return
	}
	// Path traversal protection: canonical path must be inside a configured music dir.
	abs, err := filepath.Abs(t.FilePath)
	if err != nil {
		errJSON(w, 403, "forbidden path")
		return
	}
	if resolved, err := filepath.EvalSymlinks(abs); err == nil {
		abs = resolved
	}
	allowed := false
	for _, root := range a.Cfg.MusicDirs {
		rr := root
		if resolved, err := filepath.EvalSymlinks(rr); err == nil {
			rr = resolved
		}
		if abs == rr || strings.HasPrefix(abs, rr+string(filepath.Separator)) {
			allowed = true
			break
		}
	}
	if !allowed {
		errJSON(w, 403, "forbidden path")
		return
	}
	f, err := os.Open(abs)
	if err != nil {
		errJSON(w, 404, "file not found on disk")
		return
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		errJSON(w, 500, err.Error())
		return
	}
	if ct, ok := extMime[strings.ToLower(filepath.Ext(abs))]; ok {
		w.Header().Set("Content-Type", ct)
	}
	w.Header().Set("Accept-Ranges", "bytes")
	// ServeContent handles Range -> 206, If-Modified-Since, etc.
	http.ServeContent(w, r, filepath.Base(abs), st.ModTime(), f)
}
