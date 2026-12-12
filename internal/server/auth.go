package server

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const (
	sessionCookie = "wavebox_session"
	pinHeader     = "X-WaveBox-Pin"
	sessionTTL    = 180 * 24 * time.Hour
)

// Auth implements optional PIN protection using stateless HMAC-signed
// session cookies (they survive restarts and are invalidated by a PIN change).
type Auth struct {
	pin    string
	secret []byte

	mu       sync.Mutex
	failures map[string]*failure
}

type failure struct {
	count int
	until time.Time
}

// NewAuth creates an Auth. With an empty pin, all requests are allowed.
func NewAuth(pin, dataDir string) (*Auth, error) {
	a := &Auth{pin: pin, failures: map[string]*failure{}}
	if pin == "" {
		return a, nil
	}
	secret, err := loadSecret(filepath.Join(dataDir, "session.key"))
	if err != nil {
		return nil, err
	}
	a.secret = secret
	return a, nil
}

// Enabled reports whether a PIN is required.
func (a *Auth) Enabled() bool { return a.pin != "" }

func loadSecret(path string) ([]byte, error) {
	if b, err := os.ReadFile(path); err == nil && len(b) >= 32 {
		return b, nil
	}
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return nil, err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return nil, err
	}
	if err := os.WriteFile(path, b, 0o600); err != nil {
		return nil, err
	}
	return b, nil
}

func (a *Auth) mac(expiry int64) []byte {
	m := hmac.New(sha256.New, a.secret)
	var buf [8]byte
	binary.BigEndian.PutUint64(buf[:], uint64(expiry))
	pinSum := sha256.Sum256([]byte(a.pin))
	m.Write([]byte("wavebox-session-v1"))
	m.Write(buf[:])
	m.Write(pinSum[:])
	return m.Sum(nil)
}

func (a *Auth) newToken() (string, time.Time) {
	exp := time.Now().Add(sessionTTL)
	var buf [8]byte
	binary.BigEndian.PutUint64(buf[:], uint64(exp.Unix()))
	raw := append(buf[:], a.mac(exp.Unix())...)
	return base64.RawURLEncoding.EncodeToString(raw), exp
}

func (a *Auth) validToken(tok string) bool {
	raw, err := base64.RawURLEncoding.DecodeString(tok)
	if err != nil || len(raw) != 8+sha256.Size {
		return false
	}
	exp := int64(binary.BigEndian.Uint64(raw[:8]))
	if time.Now().Unix() > exp {
		return false
	}
	return hmac.Equal(raw[8:], a.mac(exp))
}

func (a *Auth) pinMatches(candidate string) bool {
	x := sha256.Sum256([]byte(candidate))
	y := sha256.Sum256([]byte(a.pin))
	return subtle.ConstantTimeCompare(x[:], y[:]) == 1
}

// Authenticated reports whether r carries a valid PIN header or session.
func (a *Auth) Authenticated(r *http.Request) bool {
	if !a.Enabled() {
		return true
	}
	if h := r.Header.Get(pinHeader); h != "" && a.pinMatches(h) {
		return true
	}
	if c, err := r.Cookie(sessionCookie); err == nil && a.validToken(c.Value) {
		return true
	}
	return false
}

// Middleware rejects unauthenticated /api/ requests (except health/auth).
func (a *Auth) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := r.URL.Path
		if !a.Enabled() || !strings.HasPrefix(p, "/api/") || p == "/api/health" || strings.HasPrefix(p, "/api/auth/") {
			next.ServeHTTP(w, r)
			return
		}
		if !a.Authenticated(r) {
			writeJSON(w, http.StatusUnauthorized, map[string]any{"error": "authentication required", "pin_required": true})
			return
		}
		next.ServeHTTP(w, r)
	})
}

func clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

// Register mounts /api/auth/* routes.
func (a *Auth) Register(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/auth/status", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]bool{"pin_required": a.Enabled(), "authenticated": a.Authenticated(r)})
	})
	mux.HandleFunc("POST /api/auth/verify", a.verify)
	mux.HandleFunc("POST /api/auth/logout", func(w http.ResponseWriter, r *http.Request) {
		http.SetCookie(w, &http.Cookie{Name: sessionCookie, Value: "", Path: "/", MaxAge: -1, HttpOnly: true, SameSite: http.SameSiteLaxMode})
		writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
	})
}

func (a *Auth) verify(w http.ResponseWriter, r *http.Request) {
	if !a.Enabled() {
		writeJSON(w, http.StatusOK, map[string]bool{"ok": true, "pin_required": false})
		return
	}
	ip := clientIP(r)
	a.mu.Lock()
	f := a.failures[ip]
	if f != nil && time.Now().Before(f.until) {
		a.mu.Unlock()
		writeJSON(w, http.StatusTooManyRequests, map[string]string{"error": "too many attempts, try again later"})
		return
	}
	a.mu.Unlock()

	var body struct {
		PIN string `json:"pin"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, 1<<10)
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid JSON body"})
		return
	}
	if !a.pinMatches(body.PIN) {
		a.mu.Lock()
		if f == nil {
			f = &failure{}
			a.failures[ip] = f
		}
		f.count++
		if f.count >= 5 {
			f.until = time.Now().Add(time.Duration(f.count-4) * 30 * time.Second)
		}
		a.mu.Unlock()
		time.Sleep(400 * time.Millisecond)
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "incorrect PIN"})
		return
	}
	a.mu.Lock()
	delete(a.failures, ip)
	a.mu.Unlock()
	tok, exp := a.newToken()
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookie,
		Value:    tok,
		Path:     "/",
		Expires:  exp,
		MaxAge:   int(sessionTTL.Seconds()),
		HttpOnly: true,
		Secure:   r.TLS != nil,
		SameSite: http.SameSiteLaxMode,
	})
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
