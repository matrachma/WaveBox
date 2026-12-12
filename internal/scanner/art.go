package scanner

import (
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
)

// coverNames are folder images checked (case-insensitively) when a file has
// no embedded artwork, in priority order.
var coverNames = []string{"cover.jpg", "cover.jpeg", "cover.png", "folder.jpg", "folder.jpeg", "folder.png", "front.jpg", "front.jpeg", "front.png"}

// ArtHashPattern validates cover-art hashes from URLs.
var ArtHashPattern = regexp.MustCompile(`^[0-9a-f]{64}$`)

// ArtCache stores de-duplicated cover art on disk as <hash>.<ext>.
type ArtCache struct {
	Dir string

	mu    sync.Mutex
	known map[string]bool
}

// NewArtCache creates the cache directory if needed.
func NewArtCache(dir string) (*ArtCache, error) {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}
	return &ArtCache{Dir: dir, known: map[string]bool{}}, nil
}

func imageExt(data []byte, mime, ext string) string {
	switch strings.ToLower(strings.TrimPrefix(ext, ".")) {
	case "jpg", "jpeg":
		return "jpg"
	case "png":
		return "png"
	case "webp":
		return "webp"
	case "gif":
		return "gif"
	}
	if mime == "" || !strings.HasPrefix(mime, "image/") {
		mime = http.DetectContentType(data)
	}
	switch mime {
	case "image/png":
		return "png"
	case "image/webp":
		return "webp"
	case "image/gif":
		return "gif"
	}
	return "jpg"
}

// Save stores image bytes and returns their SHA-256 hash.
func (c *ArtCache) Save(data []byte, ext string) (string, error) {
	sum := sha256.Sum256(data)
	hash := hex.EncodeToString(sum[:])
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.known[hash] {
		return hash, nil
	}
	if existing := c.Find(hash); existing != "" {
		c.known[hash] = true
		return hash, nil
	}
	final := filepath.Join(c.Dir, hash+"."+ext)
	tmp, err := os.CreateTemp(c.Dir, ".art-*")
	if err != nil {
		return "", err
	}
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		os.Remove(tmp.Name())
		return "", err
	}
	if err := tmp.Close(); err != nil {
		os.Remove(tmp.Name())
		return "", err
	}
	if err := os.Rename(tmp.Name(), final); err != nil {
		os.Remove(tmp.Name())
		return "", err
	}
	c.known[hash] = true
	return hash, nil
}

// Find returns the on-disk path for a hash, or "" if not cached.
func (c *ArtCache) Find(hash string) string {
	if !ArtHashPattern.MatchString(hash) {
		return ""
	}
	for _, ext := range []string{"jpg", "png", "webp", "gif"} {
		p := filepath.Join(c.Dir, hash+"."+ext)
		if _, err := os.Stat(p); err == nil {
			return p
		}
	}
	return ""
}

// folderArt finds a cover image in dir and caches it, memoizing per scan.
type folderArt struct {
	cache *ArtCache
	mu    sync.Mutex
	byDir map[string]string
}

func (f *folderArt) lookup(dir string) string {
	f.mu.Lock()
	if h, ok := f.byDir[dir]; ok {
		f.mu.Unlock()
		return h
	}
	f.mu.Unlock()

	hash := ""
	if entries, err := os.ReadDir(dir); err == nil {
		names := map[string]string{}
		for _, e := range entries {
			if !e.IsDir() {
				names[strings.ToLower(e.Name())] = e.Name()
			}
		}
		for _, want := range coverNames {
			real, ok := names[want]
			if !ok {
				continue
			}
			data, err := os.ReadFile(filepath.Join(dir, real))
			if err != nil || len(data) == 0 {
				continue
			}
			if h, err := f.cache.Save(data, imageExt(data, "", filepath.Ext(real))); err == nil {
				hash = h
				break
			}
		}
	}
	f.mu.Lock()
	f.byDir[dir] = hash
	f.mu.Unlock()
	return hash
}
