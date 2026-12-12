package api_test

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/matrachma/wavebox/internal/api"
	"github.com/matrachma/wavebox/internal/db"
	"github.com/matrachma/wavebox/internal/scanner"
	"github.com/matrachma/wavebox/internal/server"
	"github.com/matrachma/wavebox/internal/testutil"
)

type env struct {
	srv     *httptest.Server
	db      *db.DB
	root    string
	outside string
}

func newEnv(t *testing.T, pin string) *env {
	t.Helper()
	tmp := t.TempDir()
	tmp, _ = filepath.EvalSymlinks(tmp)
	root := filepath.Join(tmp, "music")
	outside := filepath.Join(tmp, "private")
	os.MkdirAll(root, 0o755)
	os.MkdirAll(outside, 0o755)
	ctx := context.Background()
	d, err := db.Open(ctx, filepath.Join(tmp, "data", "wavebox.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { d.Close() })
	art, _ := scanner.NewArtCache(filepath.Join(tmp, "data", "cache", "art"))
	sc := scanner.New(d, []string{root}, art)
	auth, err := server.NewAuth(pin, filepath.Join(tmp, "data"))
	if err != nil {
		t.Fatal(err)
	}
	h := server.New(server.Options{
		API:  &api.Handler{DB: d, Scanner: sc, Art: art, Roots: []string{root}, Version: "test", PIN: auth.Enabled()},
		Auth: auth,
	})
	srv := httptest.NewServer(h)
	t.Cleanup(srv.Close)

	testutil.Write(t, root, "AC_DC/Back/01 - Song.wav", testutil.WAV(2))
	if _, err := sc.Scan(ctx); err != nil {
		t.Fatal(err)
	}
	return &env{srv: srv, db: d, root: root, outside: outside}
}

func (e *env) trackID(t *testing.T, rel string) string {
	return scanner.TrackID(filepath.Join(e.root, rel))
}

func (e *env) insertTrack(t *testing.T, path string) string {
	t.Helper()
	ctx := context.Background()
	tx, err := e.db.BeginTx(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	tr := &db.Track{ID: scanner.TrackID(path), FilePath: path, Format: "wav", Title: "x", Artist: "x", Album: "x"}
	if err := db.UpsertTrack(ctx, tx, tr); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	return tr.ID
}

func get(t *testing.T, url string, hdr map[string]string) *http.Response {
	t.Helper()
	req, _ := http.NewRequest("GET", url, nil)
	for k, v := range hdr {
		req.Header.Set(k, v)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { resp.Body.Close() })
	return resp
}

func TestStreamFullAndRange(t *testing.T) {
	e := newEnv(t, "")
	id := e.trackID(t, "AC_DC/Back/01 - Song.wav")
	want, _ := os.ReadFile(filepath.Join(e.root, "AC_DC/Back/01 - Song.wav"))

	resp := get(t, e.srv.URL+"/api/stream/"+id, nil)
	if resp.StatusCode != 200 {
		t.Fatalf("full: status %d", resp.StatusCode)
	}
	if ct := resp.Header.Get("Content-Type"); ct != "audio/wav" {
		t.Errorf("content-type %q", ct)
	}
	if ar := resp.Header.Get("Accept-Ranges"); ar != "bytes" {
		t.Errorf("Accept-Ranges %q", ar)
	}
	body, _ := io.ReadAll(resp.Body)
	if !bytes.Equal(body, want) {
		t.Errorf("full body mismatch (%d vs %d bytes)", len(body), len(want))
	}

	resp = get(t, e.srv.URL+"/api/stream/"+id, map[string]string{"Range": "bytes=100-199"})
	if resp.StatusCode != http.StatusPartialContent {
		t.Fatalf("range: status %d", resp.StatusCode)
	}
	wantCR := "bytes 100-199/" + itoa(len(want))
	if cr := resp.Header.Get("Content-Range"); cr != wantCR {
		t.Errorf("Content-Range %q want %q", cr, wantCR)
	}
	if cl := resp.Header.Get("Content-Length"); cl != "100" {
		t.Errorf("Content-Length %q", cl)
	}
	body, _ = io.ReadAll(resp.Body)
	if !bytes.Equal(body, want[100:200]) {
		t.Errorf("range body mismatch")
	}

	// Open-ended range (what mobile browsers send first).
	resp = get(t, e.srv.URL+"/api/stream/"+id, map[string]string{"Range": "bytes=0-"})
	if resp.StatusCode != http.StatusPartialContent {
		t.Fatalf("open range: status %d", resp.StatusCode)
	}

	// Unsatisfiable range.
	resp = get(t, e.srv.URL+"/api/stream/"+id, map[string]string{"Range": "bytes=99999999-"})
	if resp.StatusCode != http.StatusRequestedRangeNotSatisfiable {
		t.Fatalf("bad range: status %d", resp.StatusCode)
	}
}

func itoa(n int) string {
	b, _ := json.Marshal(n)
	return string(b)
}

func TestStreamPathTraversal(t *testing.T) {
	e := newEnv(t, "")

	// A DB row pointing outside the music dirs must never be served.
	secret := testutil.Write(t, e.outside, "secret.wav", testutil.WAV(1))
	id := e.insertTrack(t, secret)
	if resp := get(t, e.srv.URL+"/api/stream/"+id, nil); resp.StatusCode != http.StatusForbidden {
		t.Errorf("outside path: status %d", resp.StatusCode)
	}

	// A ../ path that lexically starts with the root is still rejected.
	sneaky := e.root + "/../private/secret.wav"
	id = e.insertTrack(t, sneaky)
	if resp := get(t, e.srv.URL+"/api/stream/"+id, nil); resp.StatusCode != http.StatusForbidden {
		t.Errorf("dotdot path: status %d", resp.StatusCode)
	}

	// A symlink inside the root pointing outside is rejected.
	link := filepath.Join(e.root, "link.wav")
	if err := os.Symlink(secret, link); err == nil {
		id = e.insertTrack(t, link)
		if resp := get(t, e.srv.URL+"/api/stream/"+id, nil); resp.StatusCode != http.StatusForbidden {
			t.Errorf("symlink escape: status %d", resp.StatusCode)
		}
	}

	// Sibling directory sharing the root's prefix ("music-evil").
	evil := testutil.Write(t, e.root+"-evil", "x.wav", testutil.WAV(1))
	id = e.insertTrack(t, evil)
	if resp := get(t, e.srv.URL+"/api/stream/"+id, nil); resp.StatusCode != http.StatusForbidden {
		t.Errorf("prefix sibling: status %d", resp.StatusCode)
	}

	// Unknown IDs / raw paths are 404.
	for _, p := range []string{"/api/stream/doesnotexist", "/api/stream/..%2F..%2Fetc%2Fpasswd"} {
		if resp := get(t, e.srv.URL+p, nil); resp.StatusCode != http.StatusNotFound {
			t.Errorf("%s: status %d", p, resp.StatusCode)
		}
	}

	// Folder browsing outside the roots is refused.
	resp := get(t, e.srv.URL+"/api/folders?path="+url.QueryEscape(e.outside), nil)
	if resp.StatusCode != http.StatusBadRequest {
		t.Errorf("folder outside: status %d", resp.StatusCode)
	}
	resp = get(t, e.srv.URL+"/api/tracks?folder="+url.QueryEscape(e.root+"/../private"), nil)
	if resp.StatusCode != http.StatusBadRequest {
		t.Errorf("tracks folder outside: status %d", resp.StatusCode)
	}
}

func TestInsideRoots(t *testing.T) {
	tmp, _ := filepath.EvalSymlinks(t.TempDir())
	root := filepath.Join(tmp, "m")
	in := testutil.Write(t, root, "a/b.mp3", []byte("x"))
	out := testutil.Write(t, tmp, "m2/c.mp3", []byte("x"))
	if _, ok := api.InsideRoots([]string{root}, in); !ok {
		t.Error("inside path rejected")
	}
	if _, ok := api.InsideRoots([]string{root}, out); ok {
		t.Error("outside path accepted")
	}
	if _, ok := api.InsideRoots([]string{root}, root); ok {
		t.Error("root itself accepted")
	}
}

func TestLibraryEndpoints(t *testing.T) {
	e := newEnv(t, "")
	var tracks struct {
		Items []db.Track `json:"items"`
		Total int        `json:"total"`
	}
	decode(t, get(t, e.srv.URL+"/api/tracks?q=song", nil), &tracks)
	if tracks.Total != 1 || tracks.Items[0].Title != "Song" || tracks.Items[0].RelPath != "music/AC_DC/Back/01 - Song.wav" {
		t.Fatalf("tracks: %+v", tracks)
	}
	id := tracks.Items[0].ID

	// Album name containing a slash must round-trip through the path.
	var album map[string]json.RawMessage
	resp := get(t, e.srv.URL+"/api/albums/"+url.PathEscape("Back"), nil)
	decode(t, resp, &album)
	if resp.StatusCode != 200 {
		t.Fatalf("album status %d", resp.StatusCode)
	}
	slashID := e.insertTrack(t, filepath.Join(e.root, "AC_DC/Back/01 - Song.wav")+"-dup")
	if _, err := e.db.ExecContext(context.Background(), `UPDATE tracks SET album = 'AC/DC Live' WHERE id = ?`, slashID); err != nil {
		t.Fatal(err)
	}
	resp = get(t, e.srv.URL+"/api/albums/"+url.PathEscape("AC/DC Live"), nil)
	if resp.StatusCode != 200 {
		t.Fatalf("slash album status %d", resp.StatusCode)
	}
	if _, err := e.db.ExecContext(context.Background(), `DELETE FROM tracks WHERE id = ?`, slashID); err != nil {
		t.Fatal(err)
	}

	// Favorite toggle.
	var fav struct {
		IsFavorite bool `json:"is_favorite"`
	}
	decode(t, post(t, e.srv.URL+"/api/tracks/"+id+"/favorite", ""), &fav)
	if !fav.IsFavorite {
		t.Error("favorite not set")
	}
	decode(t, get(t, e.srv.URL+"/api/tracks?favorite=1", nil), &tracks)
	if tracks.Total != 1 {
		t.Errorf("favorites: %d", tracks.Total)
	}

	// Played.
	var played db.Track
	decode(t, post(t, e.srv.URL+"/api/tracks/"+id+"/played", `{"duration_sec": 99}`), &played)
	if played.PlayCount != 1 || played.LastPlayedAt == 0 {
		t.Errorf("played: %+v", played)
	}

	// Playlist lifecycle.
	var pl db.Playlist
	decode(t, post(t, e.srv.URL+"/api/playlists", `{"name":"Mix"}`), &pl)
	decode(t, post(t, e.srv.URL+"/api/playlists/"+pl.ID+"/tracks", `{"track_ids":["`+id+`","`+id+`"]}`), &pl)
	if pl.TrackCount != 2 {
		t.Errorf("playlist count %d", pl.TrackCount)
	}
	req, _ := http.NewRequest("PUT", e.srv.URL+"/api/playlists/"+pl.ID+"/reorder", strings.NewReader(`{"track_ids":["`+id+`"]}`))
	if resp, _ := http.DefaultClient.Do(req); resp.StatusCode != http.StatusBadRequest {
		t.Errorf("reorder mismatch status %d", resp.StatusCode)
	}
	req, _ = http.NewRequest("DELETE", e.srv.URL+"/api/playlists/"+pl.ID+"/tracks/"+id+"?position=0", nil)
	if resp, _ := http.DefaultClient.Do(req); resp.StatusCode != http.StatusNoContent {
		t.Errorf("remove status %d", resp.StatusCode)
	}
	var detail struct {
		Tracks []db.Track `json:"tracks"`
	}
	decode(t, get(t, e.srv.URL+"/api/playlists/"+pl.ID, nil), &detail)
	if len(detail.Tracks) != 1 {
		t.Errorf("after remove: %d", len(detail.Tracks))
	}

	// Folders.
	var folders struct {
		Folders []struct {
			Path       string `json:"path"`
			TrackCount int    `json:"track_count"`
		} `json:"folders"`
	}
	decode(t, get(t, e.srv.URL+"/api/folders", nil), &folders)
	if len(folders.Folders) != 1 || folders.Folders[0].TrackCount != 1 {
		t.Errorf("folders: %+v", folders)
	}

	if resp := get(t, e.srv.URL+"/api/nope", nil); resp.StatusCode != 404 {
		t.Errorf("unknown api: %d", resp.StatusCode)
	}
}

func TestPINAuth(t *testing.T) {
	e := newEnv(t, "1234")
	if resp := get(t, e.srv.URL+"/api/tracks", nil); resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("no auth: %d", resp.StatusCode)
	}
	if resp := get(t, e.srv.URL+"/api/health", nil); resp.StatusCode != 200 {
		t.Fatalf("health: %d", resp.StatusCode)
	}
	if resp := get(t, e.srv.URL+"/api/tracks", map[string]string{"X-WaveBox-Pin": "1234"}); resp.StatusCode != 200 {
		t.Fatalf("header auth: %d", resp.StatusCode)
	}
	if resp := post(t, e.srv.URL+"/api/auth/verify", `{"pin":"0000"}`); resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("bad pin: %d", resp.StatusCode)
	}
	resp := post(t, e.srv.URL+"/api/auth/verify", `{"pin":"1234"}`)
	if resp.StatusCode != 200 {
		t.Fatalf("verify: %d", resp.StatusCode)
	}
	var cookie *http.Cookie
	for _, c := range resp.Cookies() {
		if c.Name == "wavebox_session" {
			cookie = c
		}
	}
	if cookie == nil || !cookie.HttpOnly {
		t.Fatalf("session cookie missing or not HttpOnly: %+v", cookie)
	}
	req, _ := http.NewRequest("GET", e.srv.URL+"/api/stream/"+e.trackID(t, "AC_DC/Back/01 - Song.wav"), nil)
	req.AddCookie(cookie)
	req.Header.Set("Range", "bytes=0-9")
	r2, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	r2.Body.Close()
	if r2.StatusCode != http.StatusPartialContent {
		t.Fatalf("cookie stream: %d", r2.StatusCode)
	}
	req, _ = http.NewRequest("GET", e.srv.URL+"/api/tracks", nil)
	req.AddCookie(&http.Cookie{Name: "wavebox_session", Value: cookie.Value + "x"})
	r3, _ := http.DefaultClient.Do(req)
	r3.Body.Close()
	if r3.StatusCode != http.StatusUnauthorized {
		t.Fatalf("tampered cookie: %d", r3.StatusCode)
	}
}

func post(t *testing.T, url, body string) *http.Response {
	t.Helper()
	resp, err := http.Post(url, "application/json", strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { resp.Body.Close() })
	return resp
}

func decode(t *testing.T, resp *http.Response, v any) {
	t.Helper()
	if err := json.NewDecoder(resp.Body).Decode(v); err != nil {
		t.Fatalf("decode %s: %v", resp.Request.URL, err)
	}
}
