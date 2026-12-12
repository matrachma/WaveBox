package config

import (
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

type Config struct {
	Host      string
	Port      int
	MusicDirs []string
	DataDir   string
	PIN       string
}

func home() string { h, _ := os.UserHomeDir(); return h }

func defaultMusicDirs() []string {
	shared := filepath.Join(home(), "storage", "music")
	if st, err := os.Stat(shared); err == nil && st.IsDir() {
		return []string{shared}
	}
	return []string{filepath.Join(home(), "Music")}
}

func Load() *Config {
	c := &Config{Host: "127.0.0.1", Port: 8765, MusicDirs: defaultMusicDirs(), DataDir: filepath.Join(home(), ".wavebox")}
	fs := flag.NewFlagSet("wavebox", flag.ContinueOnError)
	fs.StringVar(&c.Host, "host", c.Host, "listen host")
	port := fs.Int("port", 0, "listen port")
	music := fs.String("music-dirs", "", "comma/colon separated music dirs")
	data := fs.String("data-dir", "", "data dir")
	pin := fs.String("pin", "", "optional PIN")
	_ = fs.Parse(os.Args[1:])
	if *port != 0 {
		c.Port = *port
	}
	if *music != "" {
		c.MusicDirs = splitDirs(*music)
	}
	if *data != "" {
		c.DataDir = *data
	}
	if *pin != "" {
		c.PIN = *pin
	}
	// Env overrides flags-defaults (env wins when explicitly set, matching spec expectation)
	if v := os.Getenv("WAVEBOX_HOST"); v != "" {
		c.Host = v
	}
	if v := os.Getenv("WAVEBOX_PORT"); v != "" {
		if n, err := strconv.Atoi(v); err == nil {
			c.Port = n
		}
	}
	if v := os.Getenv("WAVEBOX_MUSIC_DIRS"); v != "" {
		c.MusicDirs = splitDirs(v)
	}
	if v := os.Getenv("WAVEBOX_DATA_DIR"); v != "" {
		c.DataDir = v
	}
	if v := os.Getenv("WAVEBOX_PIN"); v != "" {
		c.PIN = v
	}
	// Expand ~ and make absolute; resolve symlinks (Termux ~/storage/* are symlinks)
	for i, d := range c.MusicDirs {
		p := absExpand(d)
		if rr, err := filepath.EvalSymlinks(p); err == nil {
			p = rr
		}
		c.MusicDirs[i] = p
	}
	c.DataDir = absExpand(c.DataDir)
	return c
}

func splitDirs(s string) []string {
	// Colon-separated on unix; also accept comma. Note paths rarely contain either.
	f := func(r rune) bool { return r == ':' || r == ',' }
	var out []string
	for _, p := range strings.FieldsFunc(s, f) {
		p = strings.TrimSpace(p)
		if p != "" {
			out = append(out, p)
		}
	}
	return out
}

func absExpand(p string) string {
	if p == "~" {
		p = home()
	} else if strings.HasPrefix(p, "~/") {
		p = filepath.Join(home(), p[2:])
	}
	if abs, err := filepath.Abs(p); err == nil {
		return abs
	}
	return p
}

func (c *Config) Addr() string { return fmt.Sprintf("%s:%d", c.Host, c.Port) }
func (c *Config) DBPath() string { return filepath.Join(c.DataDir, "wavebox.db") }
func (c *Config) ArtDir() string { return filepath.Join(c.DataDir, "cache", "art") }
