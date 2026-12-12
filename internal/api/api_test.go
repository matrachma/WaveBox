package api

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"wavebox/internal/config"
	"wavebox/internal/db"
	"wavebox/internal/scanner"
)

func setup(t *testing.T) (*API, string) {
	t.Helper()
	dir := t.TempDir()
	music := filepath.Join(dir, "music")
	os.MkdirAll(music, 0o755)
	// fake mp3 content (scanner fallback path may tag-fail; that's fine)
	os.WriteFile(filepath.Join(music, "01 - Song.mp3"), []byte(strings.Repeat("x", 10000)), 0o644)
	os.WriteFile(filepath.Join(dir, "secret.mp3"), []byte("secret"), 0o644)
	database, err := db.Open(filepath.Join(dir, "data", "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { database.Close() })
	cfg := &config.Config{Host: "127.0.0.1", Port: 8765, MusicDirs: []string{music}, DataDir: filepath.Join(dir, "data")}
	sc := scanner.New(database, cfg.MusicDirs, cfg.ArtDir())
	sc.Scan()
	return &API{DB: database, Cfg: cfg, Scanner: sc}, music
}

func TestScannerIncrementalAndFallback(t *testing.T) {
	a, music := setup(t)
	tracks, _, err := a.DB.ListTracks(db.TrackFilters{})
	if err != nil || len(tracks) != 1 {
		t.Fatalf("expected 1 track got %v err=%v", len(tracks), err)
	}
	if tracks[0].Title != "Song" {
		t.Fatalf("fallback title=%q want Song", tracks[0].Title)
	}
	// second scan: still 1 (incremental skip)
	a.Scanner.Scan()
	tracks, _, _ = a.DB.ListTracks(db.TrackFilters{})
	if len(tracks) != 1 {
		t.Fatalf("after rescan len=%d", len(tracks))
	}
	// prune deleted
	os.Remove(filepath.Join(music, "01 - Song.mp3"))
	a.Scanner.Scan()
	tracks, _, _ = a.DB.ListTracks(db.TrackFilters{})
	if len(tracks) != 0 {
		t.Fatalf("expected prune to 0 got %d", len(tracks))
	}
}

func TestStreamRangeAndTraversal(t *testing.T) {
	a, music := setup(t)
	_ = music
	tracks, _, _ := a.DB.ListTracks(db.TrackFilters{})
	id := tracks[0].ID

	req := httptest.NewRequest("GET", "/api/stream/"+id, nil)
	req.Header.Set("Range", "bytes=10-19")
	req.SetPathValue("id", id)
	rec := httptest.NewRecorder()
	a.Stream(rec, req)
	if rec.Code != http.StatusPartialContent {
		t.Fatalf("range status=%d want 206 body=%s", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Header().Get("Content-Range"), "bytes 10-19/") {
		t.Fatalf("bad content-range %q", rec.Header().Get("Content-Range"))
	}
	if rec.Header().Get("Accept-Ranges") != "bytes" {
		t.Fatalf("missing Accept-Ranges")
	}

	// Traversal: insert a track pointing outside music dirs
	outside := filepath.Join(filepath.Dir(music), "secret.mp3")
	tr := &db.Track{ID: db.IDForPath(outside), FilePath: outside, FileSize: 6, Title: "secret", Format: "mp3"}
	if err := a.DB.UpsertTrack(tr); err != nil {
		t.Fatal(err)
	}
	req2 := httptest.NewRequest("GET", "/api/stream/"+tr.ID, nil)
	req2.SetPathValue("id", tr.ID)
	rec2 := httptest.NewRecorder()
	a.Stream(rec2, req2)
	if rec2.Code != http.StatusForbidden {
		t.Fatalf("traversal status=%d want 403", rec2.Code)
	}
}
