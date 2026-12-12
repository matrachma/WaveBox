// Package server wires the HTTP router, middleware and embedded frontend.
package server

import (
	"encoding/json"
	"io/fs"
	"log"
	"net/http"
	"path"
	"strings"
	"time"

	"github.com/matrachma/wavebox/internal/api"
)

// Options configures the HTTP handler.
type Options struct {
	API         *api.Handler
	Auth        *Auth
	Static      fs.FS    // built frontend (dist/); may be nil
	CORSOrigins []string // optional extra allowed origins
	Logger      *log.Logger
}

// New returns the root HTTP handler.
func New(opt Options) http.Handler {
	mux := http.NewServeMux()
	opt.Auth.Register(mux)
	opt.API.Register(mux)
	mux.Handle("/", staticHandler(opt.Static))

	var h http.Handler = mux
	h = opt.Auth.Middleware(h)
	h = cors(opt.CORSOrigins, h)
	h = securityHeaders(h)
	h = recoverer(h)
	h = logging(opt.Logger, h)
	return h
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

type statusRecorder struct {
	http.ResponseWriter
	status int
	bytes  int64
}

func (s *statusRecorder) WriteHeader(code int) {
	s.status = code
	s.ResponseWriter.WriteHeader(code)
}

func (s *statusRecorder) Write(b []byte) (int, error) {
	if s.status == 0 {
		s.status = http.StatusOK
	}
	n, err := s.ResponseWriter.Write(b)
	s.bytes += int64(n)
	return n, err
}

// Unwrap lets http.ResponseController reach the underlying writer.
func (s *statusRecorder) Unwrap() http.ResponseWriter { return s.ResponseWriter }

func logging(l *log.Logger, next http.Handler) http.Handler {
	if l == nil {
		return next
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		rec := &statusRecorder{ResponseWriter: w}
		next.ServeHTTP(rec, r)
		// Only log API traffic and errors to keep Termux output readable.
		if strings.HasPrefix(r.URL.Path, "/api/") || rec.status >= 400 {
			if strings.HasPrefix(r.URL.Path, "/api/art/") && rec.status < 400 {
				return
			}
			l.Printf("%s %s %d %dB %s", r.Method, r.URL.RequestURI(), rec.status, rec.bytes, time.Since(start).Round(time.Millisecond))
		}
	})
}

func recoverer(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if v := recover(); v != nil {
				if v == http.ErrAbortHandler {
					panic(v)
				}
				log.Printf("panic serving %s: %v", r.URL.Path, v)
				http.Error(w, "internal error", http.StatusInternalServerError)
			}
		}()
		next.ServeHTTP(w, r)
	})
}

func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "same-origin")
		h.Set("X-Frame-Options", "SAMEORIGIN")
		next.ServeHTTP(w, r)
	})
}

// cors allows explicitly configured cross-origin callers (e.g. a dev server).
// Same-origin requests need no CORS headers.
func cors(origins []string, next http.Handler) http.Handler {
	allowed := map[string]bool{}
	for _, o := range origins {
		if o = strings.TrimSpace(strings.TrimSuffix(o, "/")); o != "" {
			allowed[o] = true
		}
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if origin != "" && (allowed[origin] || allowed["*"]) {
			h := w.Header()
			h.Set("Access-Control-Allow-Origin", origin)
			h.Set("Access-Control-Allow-Credentials", "true")
			h.Set("Access-Control-Allow-Methods", "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS")
			h.Set("Access-Control-Allow-Headers", "Content-Type, Range, "+pinHeader)
			h.Set("Access-Control-Expose-Headers", "Content-Length, Content-Range, Accept-Ranges")
			h.Add("Vary", "Origin")
			if r.Method == http.MethodOptions {
				w.WriteHeader(http.StatusNoContent)
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

const notBuiltPage = `<!doctype html><meta charset="utf-8"><title>WaveBox</title>
<body style="font-family:system-ui;background:#09090b;color:#e4e4e7;padding:2rem">
<h1>WaveBox</h1><p>The frontend has not been built into this binary.</p>
<p>Run <code>make build</code> (or <code>cd web &amp;&amp; npm run build</code>, then rebuild the Go binary).</p>
<p>The API is available under <code>/api/</code>.</p></body>`

// staticHandler serves the embedded SPA with an index.html fallback.
func staticHandler(static fs.FS) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.Header().Set("Allow", "GET, HEAD")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		name := strings.TrimPrefix(path.Clean("/"+r.URL.Path), "/")
		if name == "" {
			name = "index.html"
		}
		if static != nil {
			if serveFile(w, r, static, name) {
				return
			}
			// Unknown asset with a file extension: real 404 instead of HTML.
			if path.Ext(name) != "" && name != "index.html" {
				http.NotFound(w, r)
				return
			}
			// SPA route: fall back to index.html.
			if serveFile(w, r, static, "index.html") {
				return
			}
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		_, _ = w.Write([]byte(notBuiltPage))
	})
}

func serveFile(w http.ResponseWriter, r *http.Request, static fs.FS, name string) bool {
	f, err := static.Open(name)
	if err != nil {
		return false
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil || st.IsDir() {
		return false
	}
	rs, ok := f.(interface {
		Read([]byte) (int, error)
		Seek(int64, int) (int64, error)
	})
	if !ok {
		return false
	}
	h := w.Header()
	switch {
	case strings.HasPrefix(name, "assets/"):
		// Vite emits content-hashed filenames.
		h.Set("Cache-Control", "public, max-age=31536000, immutable")
	case name == "index.html" || name == "sw.js" || name == "manifest.json":
		h.Set("Cache-Control", "no-cache")
	default:
		h.Set("Cache-Control", "public, max-age=86400")
	}
	switch path.Ext(name) {
	case ".webmanifest":
		h.Set("Content-Type", "application/manifest+json")
	case ".js":
		h.Set("Content-Type", "text/javascript; charset=utf-8")
	}
	if name == "sw.js" {
		h.Set("Service-Worker-Allowed", "/")
	}
	http.ServeContent(w, r, name, st.ModTime(), rs)
	return true
}
