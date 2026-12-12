package db

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

type Track struct {
	ID           string  `json:"id"`
	FilePath     string  `json:"file_path"`
	FileSize     int64   `json:"file_size"`
	Mtime        int64   `json:"mtime"`
	Format       string  `json:"format"`
	Title        string  `json:"title"`
	Artist       string  `json:"artist"`
	Album        string  `json:"album"`
	AlbumArtist  string  `json:"album_artist"`
	TrackNum     int     `json:"track_num"`
	DiscNum      int     `json:"disc_num"`
	Year         int     `json:"year"`
	Genre        string  `json:"genre"`
	DurationSec  float64 `json:"duration_sec"`
	ArtHash      string  `json:"art_hash"`
	PlayCount    int     `json:"play_count"`
	LastPlayedAt int64   `json:"last_played_at"`
	IsFavorite   bool    `json:"is_favorite"`
	CreatedAt    int64   `json:"created_at"`
	UpdatedAt    int64   `json:"updated_at"`
}

type Playlist struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	CreatedAt int64  `json:"created_at"`
	UpdatedAt int64  `json:"updated_at"`
	TrackCount int   `json:"track_count"`
}

type Album struct {
	Album       string `json:"album"`
	Artist      string `json:"artist"`
	AlbumArtist string `json:"album_artist"`
	Year        int    `json:"year"`
	TrackCount  int    `json:"track_count"`
	ArtHash     string `json:"art_hash"`
}

type Artist struct {
	Artist     string `json:"artist"`
	TrackCount int    `json:"track_count"`
}

type Folder struct {
	Path       string `json:"path"`
	Name       string `json:"name"`
	TrackCount int    `json:"track_count"`
}

type DB struct{ sql *sql.DB }

func Open(path string) (*DB, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return nil, err
	}
	sqlDB, err := sql.Open("sqlite", "file:"+path+"?_pragma=journal_mode(WAL)&_pragma=foreign_keys(ON)&_pragma=busy_timeout(5000)")
	if err != nil {
		return nil, err
	}
	sqlDB.SetMaxOpenConns(1)
	db := &DB{sqlDB}
	if err := db.migrate(); err != nil {
		return nil, err
	}
	return db, nil
}

func (d *DB) Close() error { return d.sql.Close() }
func (d *DB) SQL() *sql.DB { return d.sql }

func now() int64 { return time.Now().Unix() }

func (d *DB) migrate() error {
	const schema = `
CREATE TABLE IF NOT EXISTS tracks(
 id TEXT PRIMARY KEY, file_path TEXT UNIQUE NOT NULL, file_size INTEGER, mtime INTEGER, format TEXT,
 title TEXT, artist TEXT, album TEXT, album_artist TEXT, track_num INTEGER, disc_num INTEGER, year INTEGER, genre TEXT,
 duration_sec REAL, art_hash TEXT, play_count INTEGER DEFAULT 0, last_played_at INTEGER, is_favorite INTEGER DEFAULT 0,
 created_at INTEGER, updated_at INTEGER);
CREATE INDEX IF NOT EXISTS idx_tracks_artist ON tracks(artist);
CREATE INDEX IF NOT EXISTS idx_tracks_album ON tracks(album);
CREATE INDEX IF NOT EXISTS idx_tracks_title ON tracks(title);
CREATE INDEX IF NOT EXISTS idx_tracks_favorite ON tracks(is_favorite);
CREATE INDEX IF NOT EXISTS idx_tracks_path ON tracks(file_path);
CREATE TABLE IF NOT EXISTS playlists(id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS playlist_tracks(
 playlist_id TEXT REFERENCES playlists(id) ON DELETE CASCADE,
 track_id TEXT REFERENCES tracks(id) ON DELETE CASCADE,
 position INTEGER NOT NULL, PRIMARY KEY(playlist_id, track_id, position));
CREATE TABLE IF NOT EXISTS play_history(id INTEGER PRIMARY KEY AUTOINCREMENT, track_id TEXT REFERENCES tracks(id) ON DELETE CASCADE, played_at INTEGER);
`
	_, err := d.sql.Exec(schema)
	return err
}

// IDForPath is the stable track ID: SHA-256 of the canonical absolute path.
func IDForPath(p string) string {
	if abs, err := filepath.Abs(p); err == nil {
		p = abs
	}
	h := sha256.Sum256([]byte(p))
	return hex.EncodeToString(h[:])
}

func scanTrack(s interface{ Scan(...any) error }) (*Track, error) {
	var t Track
	var fav int
	err := s.Scan(&t.ID, &t.FilePath, &t.FileSize, &t.Mtime, &t.Format, &t.Title, &t.Artist, &t.Album, &t.AlbumArtist,
		&t.TrackNum, &t.DiscNum, &t.Year, &t.Genre, &t.DurationSec, &t.ArtHash, &t.PlayCount, &t.LastPlayedAt, &fav, &t.CreatedAt, &t.UpdatedAt)
	if err != nil {
		return nil, err
	}
	t.IsFavorite = fav == 1
	return &t, nil
}

const trackCols = "id,file_path,file_size,mtime,format,title,artist,album,album_artist,track_num,disc_num,year,genre,duration_sec,art_hash,play_count,last_played_at,is_favorite,created_at,updated_at"

func (d *DB) UpsertTrack(t *Track) error {
	n := now()
	if t.CreatedAt == 0 {
		t.CreatedAt = n
	}
	t.UpdatedAt = n
	_, err := d.sql.Exec(`INSERT INTO tracks(id,file_path,file_size,mtime,format,title,artist,album,album_artist,track_num,disc_num,year,genre,duration_sec,art_hash,play_count,last_played_at,is_favorite,created_at,updated_at)
VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,0,0,?,?)
ON CONFLICT(file_path) DO UPDATE SET file_size=excluded.file_size,mtime=excluded.mtime,format=excluded.format,title=excluded.title,artist=excluded.artist,album=excluded.album,album_artist=excluded.album_artist,track_num=excluded.track_num,disc_num=excluded.disc_num,year=excluded.year,genre=excluded.genre,duration_sec=excluded.duration_sec,art_hash=excluded.art_hash,updated_at=excluded.updated_at`,
		t.ID, t.FilePath, t.FileSize, t.Mtime, t.Format, t.Title, t.Artist, t.Album, t.AlbumArtist, t.TrackNum, t.DiscNum, t.Year, t.Genre, t.DurationSec, t.ArtHash, t.CreatedAt, n)
	return err
}

func (d *DB) ExistingByPath(path string) (*Track, error) {
	row := d.sql.QueryRow("SELECT "+trackCols+" FROM tracks WHERE file_path=?", path)
	return scanTrack(row)
}

func (d *DB) AllPaths() (map[string]bool, error) {
	rows, err := d.sql.Query("SELECT file_path FROM tracks")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	m := map[string]bool{}
	for rows.Next() {
		var p string
		_ = rows.Scan(&p)
		m[p] = true
	}
	return m, rows.Err()
}

func (d *DB) DeletePath(path string) error {
	_, err := d.sql.Exec("DELETE FROM tracks WHERE file_path=?", path)
	return err
}

func (d *DB) GetTrack(id string) (*Track, error) {
	return scanTrack(d.sql.QueryRow("SELECT "+trackCols+" FROM tracks WHERE id=?", id))
}

type TrackFilters struct {
	Q, Artist, Album, Folder, Sort string
	Favorite, Recent               bool
	Limit, Offset                  int
}

var sortWhitelist = map[string]string{
	"title": "title COLLATE NOCASE", "artist": "artist COLLATE NOCASE, album COLLATE NOCASE, track_num",
	"album": "album COLLATE NOCASE, disc_num, track_num", "duration": "duration_sec",
	"year": "year", "play_count": "play_count", "last_played_at": "last_played_at",
	"track_num": "album COLLATE NOCASE, disc_num, track_num", "created_at": "created_at",
}

func (d *DB) ListTracks(f TrackFilters) ([]Track, int, error) {
	where := []string{"1=1"}
	args := []any{}
	if f.Q != "" {
		like := "%" + f.Q + "%"
		where = append(where, "(title LIKE ? OR artist LIKE ? OR album LIKE ? OR album_artist LIKE ?)")
		args = append(args, like, like, like, like)
	}
	if f.Artist != "" {
		where = append(where, "(artist=? OR album_artist=?)")
		args = append(args, f.Artist, f.Artist)
	}
	if f.Album != "" {
		where = append(where, "album=?")
		args = append(args, f.Album)
	}
	if f.Favorite {
		where = append(where, "is_favorite=1")
	}
	if f.Folder != "" {
		where = append(where, "file_path LIKE ?")
		args = append(args, f.Folder+"%")
	}
	_ = f.Recent // handled by ORDER BY last_played_at sort
	w := strings.Join(where, " AND ")
	var total int
	if err := d.sql.QueryRow("SELECT COUNT(*) FROM tracks WHERE "+w, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	sort := "artist COLLATE NOCASE, album COLLATE NOCASE, disc_num, track_num, title COLLATE NOCASE"
	if f.Sort != "" {
		desc := strings.HasPrefix(f.Sort, "-")
		key := strings.TrimPrefix(f.Sort, "-")
		if e, ok := sortWhitelist[key]; ok {
			sort = e
			if desc {
				sort += " DESC"
			}
			sort += ", title COLLATE NOCASE"
		}
	}
	if f.Limit <= 0 {
		f.Limit = 500
	}
	q := "SELECT " + trackCols + " FROM tracks WHERE " + w + " ORDER BY " + sort + " LIMIT ? OFFSET ?"
	rows, err := d.sql.Query(q, append(args, f.Limit, f.Offset)...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	out := []Track{}
	for rows.Next() {
		t, err := scanTrack(rows)
		if err != nil {
			return nil, 0, err
		}
		out = append(out, *t)
	}
	return out, total, rows.Err()
}

func (d *DB) ToggleFavorite(id string) (*Track, error) {
	if _, err := d.sql.Exec("UPDATE tracks SET is_favorite=1-is_favorite, updated_at=? WHERE id=?", now(), id); err != nil {
		return nil, err
	}
	return d.GetTrack(id)
}

func (d *DB) RecordPlayed(id string, duration float64) error {
	tx, err := d.sql.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	n := now()
	if duration > 0 {
		if _, err := tx.Exec("UPDATE tracks SET play_count=play_count+1, last_played_at=?, duration_sec=? WHERE id=?", n, duration, id); err != nil {
			return err
		}
	} else {
		if _, err := tx.Exec("UPDATE tracks SET play_count=play_count+1, last_played_at=? WHERE id=?", n, id); err != nil {
			return err
		}
	}
	if _, err := tx.Exec("INSERT INTO play_history(track_id,played_at) VALUES(?,?)", id, n); err != nil {
		return err
	}
	return tx.Commit()
}

func (d *DB) ListAlbums() ([]Album, error) {
	rows, err := d.sql.Query(`SELECT album, artist, album_artist, MIN(year), COUNT(*), MAX(art_hash) FROM tracks GROUP BY album, COALESCE(NULLIF(album_artist,''),artist) ORDER BY album COLLATE NOCASE`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Album{}
	for rows.Next() {
		var a Album
		var aa sql.NullString
		if err := rows.Scan(&a.Album, &a.Artist, &aa, &a.Year, &a.TrackCount, &a.ArtHash); err != nil {
			return nil, err
		}
		a.AlbumArtist = aa.String
		out = append(out, a)
	}
	return out, rows.Err()
}

func (d *DB) ListArtists() ([]Artist, error) {
	rows, err := d.sql.Query(`SELECT artist, COUNT(*) FROM tracks GROUP BY artist ORDER BY artist COLLATE NOCASE`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Artist{}
	for rows.Next() {
		var a Artist
		if err := rows.Scan(&a.Artist, &a.TrackCount); err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

// Folders derived from track paths relative to each music root.
func (d *DB) ListFolders(roots []string) ([]Folder, error) {
	tracks, _, err := d.ListTracks(TrackFilters{Limit: 100000})
	if err != nil {
		return nil, err
	}
	counts := map[string]int{}
	for _, t := range tracks {
		dir := filepath.Dir(t.FilePath)
		// Normalize to a root-relative folder; fall back to full dir.
		rel := dir
		for _, r := range roots {
			if rr, err := filepath.Rel(r, dir); err == nil && !strings.HasPrefix(rr, "..") {
				rel = rr
				break
			}
		}
		counts[rel]++
		// Also count parent chain so browsing works hierarchically.
		for p := rel; p != "." && p != "/" && p != ""; {
			parent := filepath.Dir(p)
			if parent == p {
				break
			}
			counts[parent]++
			p = parent
		}
	}
	out := []Folder{}
	for p, c := range counts {
		out = append(out, Folder{Path: p, Name: filepath.Base(p), TrackCount: c})
	}
	// stable sort by path
	for i := 0; i < len(out); i++ {
		for j := i + 1; j < len(out); j++ {
			if out[j].Path < out[i].Path {
				out[i], out[j] = out[j], out[i]
			}
		}
	}
	return out, nil
}

func (d *DB) CreatePlaylist(name string) (*Playlist, error) {
	p := &Playlist{ID: fmt.Sprintf("%d", now()*1000+int64(time.Now().UnixNano()%1000)), Name: name, CreatedAt: now(), UpdatedAt: now()}
	// Use UUID-like hex from hashing name+time for stability
	h := sha256.Sum256([]byte(fmt.Sprintf("%s-%d", name, time.Now().UnixNano())))
	p.ID = hex.EncodeToString(h[:16])
	_, err := d.sql.Exec("INSERT INTO playlists(id,name,created_at,updated_at) VALUES(?,?,?,?)", p.ID, p.Name, p.CreatedAt, p.UpdatedAt)
	return p, err
}

func (d *DB) ListPlaylists() ([]Playlist, error) {
	rows, err := d.sql.Query(`SELECT p.id,p.name,p.created_at,p.updated_at,COUNT(pt.track_id) FROM playlists p LEFT JOIN playlist_tracks pt ON pt.playlist_id=p.id GROUP BY p.id ORDER BY p.name COLLATE NOCASE`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Playlist{}
	for rows.Next() {
		var p Playlist
		if err := rows.Scan(&p.ID, &p.Name, &p.CreatedAt, &p.UpdatedAt, &p.TrackCount); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

func (d *DB) GetPlaylist(id string) (*Playlist, error) {
	var p Playlist
	err := d.sql.QueryRow("SELECT id,name,created_at,updated_at FROM playlists WHERE id=?", id).Scan(&p.ID, &p.Name, &p.CreatedAt, &p.UpdatedAt)
	if err != nil {
		return nil, err
	}
	_ = d.sql.QueryRow("SELECT COUNT(*) FROM playlist_tracks WHERE playlist_id=?", id).Scan(&p.TrackCount)
	return &p, nil
}

func (d *DB) RenamePlaylist(id, name string) (*Playlist, error) {
	if _, err := d.sql.Exec("UPDATE playlists SET name=?,updated_at=? WHERE id=?", name, now(), id); err != nil {
		return nil, err
	}
	return d.GetPlaylist(id)
}

func (d *DB) DeletePlaylist(id string) error {
	_, err := d.sql.Exec("DELETE FROM playlists WHERE id=?", id)
	return err
}

func (d *DB) AddToPlaylist(pid, tid string) error {
	var pos int
	if err := d.sql.QueryRow("SELECT COALESCE(MAX(position),-1)+1 FROM playlist_tracks WHERE playlist_id=?", pid).Scan(&pos); err != nil {
		return err
	}
	_, err := d.sql.Exec("INSERT OR IGNORE INTO playlist_tracks(playlist_id,track_id,position) VALUES(?,?,?)", pid, tid, pos)
	return err
}

func (d *DB) RemoveFromPlaylist(pid, tid string) error {
	_, err := d.sql.Exec("DELETE FROM playlist_tracks WHERE playlist_id=? AND track_id=?", pid, tid)
	return err
}

func (d *DB) ReorderPlaylist(pid string, trackIDs []string) error {
	tx, err := d.sql.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	// Delete then re-insert to avoid PK(position) conflicts.
	if _, err := tx.Exec("DELETE FROM playlist_tracks WHERE playlist_id=?", pid); err != nil {
		return err
	}
	stmt, err := tx.Prepare("INSERT INTO playlist_tracks(playlist_id,track_id,position) VALUES(?,?,?)")
	if err != nil {
		return err
	}
	defer stmt.Close()
	for i, tid := range trackIDs {
		if _, err := stmt.Exec(pid, tid, i); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (d *DB) PlaylistTracks(pid string) ([]Track, error) {
	rows, err := d.sql.Query("SELECT t."+strings.ReplaceAll(trackCols, ",", ",t.")+" FROM playlist_tracks pt JOIN tracks t ON t.id=pt.track_id WHERE pt.playlist_id=? ORDER BY pt.position", pid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Track{}
	for rows.Next() {
		t, err := scanTrack(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *t)
	}
	return out, rows.Err()
}

func (d *DB) RecentTracks(limit int) ([]Track, error) {
	if limit <= 0 {
		limit = 50
	}
	rows, err := d.sql.Query("SELECT "+trackCols+" FROM tracks WHERE last_played_at>0 ORDER BY last_played_at DESC LIMIT ?", limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Track{}
	for rows.Next() {
		t, err := scanTrack(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *t)
	}
	return out, rows.Err()
}
