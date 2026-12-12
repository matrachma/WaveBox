package scanner

import (
	"crypto/sha256"
	"encoding/hex"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/dhowden/tag"

	"wavebox/internal/db"
)

type Status struct {
	State       string `json:"state"` // idle|scanning|error
	Scanned     int    `json:"scanned_count"`
	Total       int    `json:"total_count"`
	LastScanAt  int64  `json:"last_scan_at"`
	Error       string `json:"error,omitempty"`
}

type Scanner struct {
	db        *db.DB
	roots     []string
	artDir    string
	mu        sync.Mutex
	status    Status
	running   bool
}

func New(database *db.DB, roots []string, artDir string) *Scanner {
	_ = os.MkdirAll(artDir, 0o755)
	// Resolve symlinks (e.g. ~/storage/music -> /storage/emulated/0/Music on Termux).
	// filepath.WalkDir does not descend into a symlinked root.
	resolved := make([]string, 0, len(roots))
	for _, r := range roots {
		if rr, err := filepath.EvalSymlinks(r); err == nil {
			r = rr
		}
		resolved = append(resolved, r)
	}
	return &Scanner{db: database, roots: resolved, artDir: artDir}
}

func (s *Scanner) Status() Status {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.status
}

var audioExts = map[string]bool{".mp3": true, ".flac": true, ".m4a": true, ".ogg": true, ".opus": true, ".wav": true}

var trackPrefixRe = regexp.MustCompile(`^\s*\d{1,3}\s*[-._ ]\s*`)

func fallbackTitle(path string) string {
	base := filepath.Base(path)
	base = strings.TrimSuffix(base, filepath.Ext(base))
	base = trackPrefixRe.ReplaceAllString(base, "")
	if strings.TrimSpace(base) == "" {
		return filepath.Base(path)
	}
	return strings.TrimSpace(base)
}

// Scan runs incrementally. Safe to call concurrently; second call is a no-op while running.
func (s *Scanner) Scan() {
	s.mu.Lock()
	if s.running {
		s.mu.Unlock()
		return
	}
	s.running = true
	s.status.State = "scanning"
	s.status.Error = ""
	s.status.Scanned = 0
	s.status.Total = 0
	s.mu.Unlock()

	defer func() {
		s.mu.Lock()
		s.running = false
		if s.status.State == "scanning" {
			s.status.State = "idle"
		}
		s.status.LastScanAt = time.Now().Unix()
		s.mu.Unlock()
	}()

	seen := map[string]bool{}
	for _, root := range s.roots {
		info, err := os.Stat(root)
		if err != nil || !info.IsDir() {
			continue
		}
		_ = filepath.WalkDir(root, func(path string, de fs.DirEntry, err error) error {
			if err != nil {
				return nil
			}
			if de.IsDir() {
				name := strings.ToLower(de.Name())
				if strings.HasPrefix(name, ".") && path != root {
					return fs.SkipDir
				}
				return nil
			}
			if !audioExts[strings.ToLower(filepath.Ext(path))] {
				return nil
			}
			seen[path] = true
			fi, err := de.Info()
			if err != nil {
				return nil
			}
			s.scanFile(path, fi)
			s.mu.Lock()
			s.status.Scanned++
			s.status.Total++
			s.mu.Unlock()
			return nil
		})
	}
	// Prune deleted files
	existing, err := s.db.AllPaths()
	if err == nil {
		for p := range existing {
			if !seen[p] {
				_ = s.db.DeletePath(p)
			}
		}
	}
}

func (s *Scanner) scanFile(path string, fi os.FileInfo) {
	mtime := fi.ModTime().Unix()
	size := fi.Size()
	if existing, err := s.db.ExistingByPath(path); err == nil {
		if existing.Mtime == mtime && existing.FileSize == size {
			return // unchanged
		}
	}
	tr := &db.Track{
		ID: db.IDForPath(path), FilePath: path, FileSize: size, Mtime: mtime,
		Format: strings.TrimPrefix(strings.ToLower(filepath.Ext(path)), "."),
		Title: fallbackTitle(path), Artist: "Unknown Artist",
		Album: filepath.Base(filepath.Dir(path)),
	}
	var embedded []byte
	var embeddedType string
	if f, err := os.Open(path); err == nil {
		defer f.Close()
		if m, err := tag.ReadFrom(f); err == nil {
			if m.Title() != "" {
				tr.Title = m.Title()
			}
			if m.Artist() != "" {
				tr.Artist = m.Artist()
			}
			if m.Album() != "" {
				tr.Album = m.Album()
			}
			if m.AlbumArtist() != "" {
				tr.AlbumArtist = m.AlbumArtist()
			}
			if tr.AlbumArtist == "" {
				tr.AlbumArtist = tr.Artist
			}
			if tn, total := m.Track(); tn != 0 {
				_ = total
				tr.TrackNum = tn
			}
			if dn, _ := m.Disc(); dn != 0 {
				tr.DiscNum = dn
			}
			if y := m.Year(); y != 0 {
				tr.Year = y
			}
			if m.Genre() != "" {
				tr.Genre = m.Genre()
			}
			if pic := m.Picture(); pic != nil && len(pic.Data) > 0 {
				embedded = pic.Data
				embeddedType = pic.Type
			}
		}
	}
	// Preserve play stats/duration on re-scan of a modified file
	if existing, err := s.db.ExistingByPath(path); err == nil {
		tr.PlayCount = existing.PlayCount
		tr.LastPlayedAt = existing.LastPlayedAt
		tr.IsFavorite = existing.IsFavorite
		tr.DurationSec = existing.DurationSec
		tr.CreatedAt = existing.CreatedAt
	}
	// Artwork: embedded > folder cover
	if len(embedded) > 0 {
		tr.ArtHash = s.saveArt(embedded, embeddedType)
	} else if h := s.folderArt(filepath.Dir(path)); h != "" {
		tr.ArtHash = h
	}
	_ = s.db.UpsertTrack(tr)
}

func (s *Scanner) folderArt(dir string) string {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return ""
	}
	want := map[string]bool{"cover.jpg": true, "cover.png": true, "folder.jpg": true, "front.jpg": true}
	for _, e := range entries {
		if want[strings.ToLower(e.Name())] {
			b, err := os.ReadFile(filepath.Join(dir, e.Name()))
			if err == nil && len(b) > 0 {
				return s.saveArt(b, strings.TrimPrefix(strings.ToLower(filepath.Ext(e.Name())), "."))
			}
		}
	}
	return ""
}

func (s *Scanner) saveArt(data []byte, typ string) string {
	h := sha256.Sum256(data)
	hash := hex.EncodeToString(h[:])
	ext := ".jpg"
	switch strings.ToLower(typ) {
	case "image/png", "png":
		ext = ".png"
	case "image/gif", "gif":
		ext = ".gif"
	case "image/webp", "webp":
		ext = ".webp"
	}
	dst := filepath.Join(s.artDir, hash+ext)
	if _, err := os.Stat(dst); os.IsNotExist(err) {
		_ = os.WriteFile(dst, data, 0o644)
	}
	return hash
}

// ArtPath resolves a hash to its cached file (any extension).
func (s *Scanner) ArtPath(hash string) (string, string, bool) {
	if hash == "" || strings.ContainsAny(hash, "/\\.") {
		return "", "", false
	}
	// Validate hex-ish
	if _, err := strconv.ParseUint(hash[:min(8, len(hash))], 16, 64); err != nil {
		return "", "", false
	}
	entries, err := os.ReadDir(s.artDir)
	if err != nil {
		return "", "", false
	}
	for _, e := range entries {
		name := e.Name()
		if strings.HasPrefix(name, hash+".") {
			ext := filepath.Ext(name)
			ct := "image/jpeg"
			if ext == ".png" {
				ct = "image/png"
			} else if ext == ".webp" {
				ct = "image/webp"
			} else if ext == ".gif" {
				ct = "image/gif"
			}
			return filepath.Join(s.artDir, name), ct, true
		}
	}
	// Also allow full read via copy helper (unused path guard)
	var _ io.Reader
	_ = time.Now
	return "", "", false
}
