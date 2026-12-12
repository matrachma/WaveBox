// Package config resolves WaveBox runtime configuration from environment
// variables and command-line flags (flags take precedence).
package config

import (
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

// Config holds the resolved runtime configuration.
type Config struct {
	Host      string
	Port      int
	MusicDirs []string // absolute, symlink-resolved where possible
	DataDir   string
	PIN       string
	// CORSOrigins optionally allows cross-origin callers (WAVEBOX_CORS_ORIGINS).
	CORSOrigins []string
	NoScan      bool // skip the background scan on startup
	ShowVer     bool
}

// Addr returns the host:port listen address.
func (c *Config) Addr() string {
	return fmt.Sprintf("%s:%d", c.Host, c.Port)
}

// DBPath returns the SQLite database location.
func (c *Config) DBPath() string { return filepath.Join(c.DataDir, "wavebox.db") }

// ArtDir returns the cover art cache directory.
func (c *Config) ArtDir() string { return filepath.Join(c.DataDir, "cache", "art") }

// Load parses configuration from the environment and the given args
// (typically os.Args[1:]).
func Load(args []string, getenv func(string) string, stderr io.Writer) (*Config, error) {
	if getenv == nil {
		getenv = os.Getenv
	}
	home, _ := os.UserHomeDir()

	cfg := &Config{
		Host:    envOr(getenv, "WAVEBOX_HOST", "127.0.0.1"),
		DataDir: envOr(getenv, "WAVEBOX_DATA_DIR", filepath.Join(home, ".wavebox")),
		PIN:     getenv("WAVEBOX_PIN"),
	}
	if o := getenv("WAVEBOX_CORS_ORIGINS"); o != "" {
		cfg.CORSOrigins = strings.Split(o, ",")
	}
	port := 8765
	if p := strings.TrimSpace(getenv("WAVEBOX_PORT")); p != "" {
		n, err := strconv.Atoi(p)
		if err != nil {
			return nil, fmt.Errorf("invalid WAVEBOX_PORT %q: %w", p, err)
		}
		port = n
	}
	musicDirs := getenv("WAVEBOX_MUSIC_DIRS")

	fs := flag.NewFlagSet("wavebox", flag.ContinueOnError)
	fs.SetOutput(stderr)
	fs.StringVar(&cfg.Host, "host", cfg.Host, "listen host (env WAVEBOX_HOST); use 0.0.0.0 for LAN access")
	fs.IntVar(&port, "port", port, "listen port (env WAVEBOX_PORT)")
	fs.StringVar(&musicDirs, "music-dirs", musicDirs, "colon- or comma-separated music directories (env WAVEBOX_MUSIC_DIRS)")
	fs.StringVar(&cfg.DataDir, "data-dir", cfg.DataDir, "data directory for database and cache (env WAVEBOX_DATA_DIR)")
	fs.StringVar(&cfg.PIN, "pin", cfg.PIN, "optional access PIN (env WAVEBOX_PIN)")
	fs.BoolVar(&cfg.NoScan, "no-scan", false, "do not scan the library on startup")
	fs.BoolVar(&cfg.ShowVer, "version", false, "print version and exit")
	if err := fs.Parse(args); err != nil {
		return nil, err
	}
	if port < 1 || port > 65535 {
		return nil, fmt.Errorf("invalid port %d", port)
	}
	cfg.Port = port

	dataDir, err := expandHome(cfg.DataDir, home)
	if err != nil {
		return nil, err
	}
	cfg.DataDir = dataDir

	dirs := SplitDirs(musicDirs)
	if len(dirs) == 0 {
		dirs = []string{defaultMusicDir(home)}
	}
	seen := map[string]bool{}
	for _, d := range dirs {
		abs, err := Canonicalize(d, home)
		if err != nil {
			return nil, err
		}
		if !seen[abs] {
			seen[abs] = true
			cfg.MusicDirs = append(cfg.MusicDirs, abs)
		}
	}
	return cfg, nil
}

// SplitDirs splits a colon- or comma-separated directory list.
func SplitDirs(s string) []string {
	var out []string
	for _, part := range strings.FieldsFunc(s, func(r rune) bool { return r == ':' || r == ',' || r == '\n' }) {
		if p := strings.TrimSpace(part); p != "" {
			out = append(out, p)
		}
	}
	return out
}

// Canonicalize makes a path absolute and resolves symlinks when the path
// exists (e.g. Termux's ~/storage/music -> /storage/emulated/0/Music).
func Canonicalize(p, home string) (string, error) {
	p, err := expandHome(p, home)
	if err != nil {
		return "", err
	}
	if resolved, err := filepath.EvalSymlinks(p); err == nil {
		p = resolved
	}
	return filepath.Clean(p), nil
}

func expandHome(p, home string) (string, error) {
	if p == "~" || strings.HasPrefix(p, "~/") {
		if home == "" {
			return "", errors.New("cannot expand ~: home directory unknown")
		}
		p = filepath.Join(home, strings.TrimPrefix(p, "~"))
	}
	return filepath.Abs(p)
}

func defaultMusicDir(home string) string {
	termux := filepath.Join(home, "storage", "music")
	if st, err := os.Stat(termux); err == nil && st.IsDir() {
		return termux
	}
	return filepath.Join(home, "Music")
}

func envOr(getenv func(string) string, key, def string) string {
	if v := strings.TrimSpace(getenv(key)); v != "" {
		return v
	}
	return def
}
