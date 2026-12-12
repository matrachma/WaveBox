package scanner

import (
	"context"
	"math"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/matrachma/wavebox/internal/db"
	"github.com/matrachma/wavebox/internal/testutil"
)

func setup(t *testing.T) (*Scanner, string) {
	t.Helper()
	tmp := t.TempDir()
	root := filepath.Join(tmp, "music")
	if err := os.MkdirAll(root, 0o755); err != nil {
		t.Fatal(err)
	}
	root, _ = filepath.EvalSymlinks(root)
	d, err := db.Open(context.Background(), filepath.Join(tmp, "data", "wavebox.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { d.Close() })
	art, err := NewArtCache(filepath.Join(tmp, "data", "cache", "art"))
	if err != nil {
		t.Fatal(err)
	}
	return New(d, []string{root}, art), root
}

func allTracks(t *testing.T, s *Scanner) map[string]db.Track {
	t.Helper()
	ts, _, err := s.DB.ListTracks(context.Background(), db.TrackFilter{})
	if err != nil {
		t.Fatal(err)
	}
	m := map[string]db.Track{}
	for _, tr := range ts {
		m[filepath.Base(tr.FilePath)] = tr
	}
	return m
}

func TestIncrementalScan(t *testing.T) {
	ctx := context.Background()
	s, root := setup(t)
	a := testutil.Write(t, root, "Band/Album One/01 - First Song.wav", testutil.WAV(1))
	testutil.Write(t, root, "Band/Album One/02. Second.wav", testutil.WAV(2))
	testutil.Write(t, root, "Band/Album One/notes.txt", []byte("ignore me"))
	testutil.Write(t, root, ".hidden/secret.wav", testutil.WAV(1))
	testutil.Write(t, root, "Band/Album One/cover.JPG", []byte("\xff\xd8\xff\xe0fakejpeg"))

	res, err := s.Scan(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if res.Total != 2 || res.Added != 2 || res.Updated != 0 || res.Removed != 0 {
		t.Fatalf("first scan: %+v", res)
	}
	tracks := allTracks(t, s)
	first := tracks["01 - First Song.wav"]
	if first.Title != "First Song" || first.TrackNum != 1 {
		t.Errorf("fallback title/track: got %q #%d", first.Title, first.TrackNum)
	}
	if first.Album != "Album One" || first.Artist != UnknownArtist {
		t.Errorf("fallback album/artist: got %q / %q", first.Album, first.Artist)
	}
	if math.Abs(first.DurationSec-1) > 0.01 {
		t.Errorf("duration: got %v", first.DurationSec)
	}
	if first.ArtHash == "" || s.Art.Find(first.ArtHash) == "" {
		t.Errorf("folder cover art not cached: %q", first.ArtHash)
	}
	if tracks["02. Second.wav"].Title != "Second" {
		t.Errorf("got %q", tracks["02. Second.wav"].Title)
	}

	// Mark a favorite to ensure user data survives rescans.
	fav := true
	if _, err := s.DB.SetFavorite(ctx, first.ID, &fav); err != nil {
		t.Fatal(err)
	}

	// Unchanged rescan does nothing.
	res, err = s.Scan(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if res.Unchanged != 2 || res.Added != 0 || res.Updated != 0 || res.Removed != 0 {
		t.Fatalf("unchanged scan: %+v", res)
	}

	// Modify one file (size + mtime), add one, delete one.
	if err := os.WriteFile(a, testutil.WAV(3), 0o644); err != nil {
		t.Fatal(err)
	}
	future := time.Now().Add(time.Hour)
	os.Chtimes(a, future, future)
	testutil.Write(t, root, "Other/new.wav", testutil.WAV(1))
	os.Remove(filepath.Join(root, "Band/Album One/02. Second.wav"))

	res, err = s.Scan(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if res.Added != 1 || res.Updated != 1 || res.Removed != 1 || res.Unchanged != 0 {
		t.Fatalf("incremental scan: %+v", res)
	}
	tracks = allTracks(t, s)
	if len(tracks) != 2 {
		t.Fatalf("want 2 tracks, got %d", len(tracks))
	}
	updated := tracks["01 - First Song.wav"]
	if math.Abs(updated.DurationSec-3) > 0.01 {
		t.Errorf("updated duration: %v", updated.DurationSec)
	}
	if !updated.IsFavorite || updated.ID != first.ID {
		t.Errorf("user data lost on update: %+v", updated)
	}
	if tracks["new.wav"].Album != "Other" {
		t.Errorf("new track album: %q", tracks["new.wav"].Album)
	}

	st := s.Status()
	if st.State != "idle" || st.TotalCount != 2 || st.ScannedCount != 2 || st.LastScanAt == 0 {
		t.Errorf("status: %+v", st)
	}
}

func TestMissingRootDoesNotPrune(t *testing.T) {
	ctx := context.Background()
	s, root := setup(t)
	testutil.Write(t, root, "a.wav", testutil.WAV(1))
	if _, err := s.Scan(ctx); err != nil {
		t.Fatal(err)
	}
	// Simulate unmounted storage.
	moved := root + "-gone"
	if err := os.Rename(root, moved); err != nil {
		t.Fatal(err)
	}
	res, err := s.Scan(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if res.Removed != 0 || len(allTracks(t, s)) != 1 {
		t.Fatalf("library pruned while root unavailable: %+v", res)
	}
}

func TestMP3Tags(t *testing.T) {
	ctx := context.Background()
	s, root := setup(t)
	testutil.Write(t, root, "x/track.mp3", testutil.MP3("Tagged Title", "Tagged Artist", "Tagged Album", 100))
	if _, err := s.Scan(ctx); err != nil {
		t.Fatal(err)
	}
	tr := allTracks(t, s)["track.mp3"]
	if tr.Title != "Tagged Title" || tr.Artist != "Tagged Artist" || tr.Album != "Tagged Album" || tr.TrackNum != 3 {
		t.Errorf("tags: %+v", tr)
	}
	if tr.Format != "mp3" {
		t.Errorf("format %q", tr.Format)
	}
	want := 100 * 417 * 8 / 128000.0
	if math.Abs(tr.DurationSec-want) > 0.05 {
		t.Errorf("mp3 duration: got %v want %v", tr.DurationSec, want)
	}
}

func TestTitleFromFilename(t *testing.T) {
	cases := []struct {
		in    string
		title string
		num   int
	}{
		{"01 - Intro.mp3", "Intro", 1},
		{"07. Song Name.flac", "Song Name", 7},
		{"1-03 Disc Track.m4a", "Disc Track", 3},
		{"12_Underscore.ogg", "Underscore", 12},
		{"1979.mp3", "1979", 0},
		{"Plain Title.opus", "Plain Title", 0},
	}
	for _, c := range cases {
		title, num := TitleFromFilename(c.in)
		if title != c.title || num != c.num {
			t.Errorf("%q: got %q/%d want %q/%d", c.in, title, num, c.title, c.num)
		}
	}
}
