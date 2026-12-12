package server

import (
	"io/fs"
	"log"
	"net/http"
	"strings"
	"time"

	"wavebox/internal/api"
	"wavebox/internal/config"
)

// New builds the HTTP handler: API routes + embedded SPA fallback.
func New(cfg *config.Config, a *api.API, webFS fs.FS) http.Handler {
	mux := http.NewServeMux()

	register := func(pattern string, h http.HandlerFunc, auth bool) {
		mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			if auth && !a.Authed(r) {
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusUnauthorized)
				_, _ = w.Write([]byte(`{"error":"unauthorized","pin_required":true}`))
				return
			}
			h(w, r)
		})
	}

	register("GET /api/health", a.Health, false)
	register("POST /api/auth/verify", a.VerifyPIN, false)
	register("GET /api/tracks", a.ListTracks, true)
	register("POST /api/tracks/{id}/favorite", a.ToggleFavorite, true)
	register("POST /api/tracks/{id}/played", a.RecordPlayed, true)
	register("GET /api/albums", a.GetAlbums, true)
	register("GET /api/albums/{album}", a.GetAlbum, true)
	register("GET /api/artists", a.GetArtists, true)
	register("GET /api/artists/{artist}", a.GetArtist, true)
	register("GET /api/folders", a.GetFolders, true)
	register("GET /api/playlists", a.ListPlaylists, true)
	register("POST /api/playlists", a.CreatePlaylist, true)
	register("PATCH /api/playlists/{id}", a.RenamePlaylist, true)
	register("DELETE /api/playlists/{id}", a.DeletePlaylist, true)
	register("GET /api/playlists/{id}", a.GetPlaylistTracks, true)
	register("POST /api/playlists/{id}/tracks", a.AddPlaylistTrack, true)
	register("DELETE /api/playlists/{id}/tracks/{trackId}", a.RemovePlaylistTrack, true)
	register("PUT /api/playlists/{id}/reorder", a.ReorderPlaylist, true)
	register("POST /api/scan", a.Scan, true)
	register("GET /api/scan/status", a.ScanStatus, true)
	register("GET /api/art/{hash}", a.Art, true)
	register("GET /api/stream/{id}", a.Stream, true)

	// SPA fallback over embedded FS
	fileServer := http.FileServer(http.FS(webFS))
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") {
			http.NotFound(w, r)
			return
		}
		p := strings.TrimPrefix(r.URL.Path, "/")
		if p == "" {
			p = "index.html"
		}
		if _, err := fs.Stat(webFS, p); err != nil {
			// SPA route -> index.html
			r2 := r.Clone(r.Context())
			r2.URL.Path = "/index.html"
			// Prevent caching of index so new deploys show up; assets are hashed.
			if strings.HasSuffix(r.URL.Path, "/") || !strings.Contains(filepathBase(r.URL.Path), ".") {
				w.Header().Set("Cache-Control", "no-cache")
			}
			fileServer.ServeHTTP(w, r2)
			return
		}
		fileServer.ServeHTTP(w, r)
	})

	return cors(logging(mux))
}

func filepathBase(p string) string {
	if i := strings.LastIndex(p, "/"); i >= 0 {
		return p[i+1:]
	}
	return p
}

func cors(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, PUT, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, X-WaveBox-Pin, Range")
		w.Header().Set("Access-Control-Expose-Headers", "Content-Length, Content-Range, Accept-Ranges")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func logging(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		next.ServeHTTP(w, r)
		log.Printf("%s %s %s", r.Method, r.URL.Path, time.Since(start).Round(time.Millisecond))
	})
}
