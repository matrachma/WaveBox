package config

import (
	"io"
	"path/filepath"
	"reflect"
	"testing"
)

func TestLoadEnvAndFlags(t *testing.T) {
	env := map[string]string{
		"WAVEBOX_HOST":       "0.0.0.0",
		"WAVEBOX_PORT":       "9000",
		"WAVEBOX_MUSIC_DIRS": "/a/music:/b/music,/a/music",
		"WAVEBOX_DATA_DIR":   "/tmp/wb",
		"WAVEBOX_PIN":        "42",
	}
	cfg, err := Load([]string{"-port", "9100"}, func(k string) string { return env[k] }, io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Host != "0.0.0.0" || cfg.Port != 9100 || cfg.PIN != "42" || cfg.DataDir != "/tmp/wb" {
		t.Errorf("unexpected config: %+v", cfg)
	}
	if !reflect.DeepEqual(cfg.MusicDirs, []string{"/a/music", "/b/music"}) {
		t.Errorf("music dirs: %v", cfg.MusicDirs)
	}
	if cfg.DBPath() != filepath.Join("/tmp/wb", "wavebox.db") {
		t.Errorf("db path %s", cfg.DBPath())
	}
}

func TestDefaults(t *testing.T) {
	cfg, err := Load(nil, func(string) string { return "" }, io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Host != "127.0.0.1" || cfg.Port != 8765 || len(cfg.MusicDirs) != 1 {
		t.Errorf("defaults: %+v", cfg)
	}
}

func TestBadPort(t *testing.T) {
	if _, err := Load(nil, func(k string) string {
		if k == "WAVEBOX_PORT" {
			return "abc"
		}
		return ""
	}, io.Discard); err == nil {
		t.Error("expected error")
	}
}
