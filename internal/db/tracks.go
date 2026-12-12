package db

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"
)

// ErrNotFound is returned when a row does not exist.
var ErrNotFound = errors.New("not found")

// Track is a library track as stored in SQLite.
type Track struct {
	ID           string  `json:"id"`
	FilePath     string  `json:"-"`
	RelPath      string  `json:"path"` // display path relative to its music dir (filled by the API)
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

const trackCols = `id, file_path, file_size, mtime, format, title, artist, album, album_artist,
	track_num, disc_num, year, genre, duration_sec, art_hash, play_count, last_played_at,
	is_favorite, created_at, updated_at`

type scanner interface{ Scan(dest ...any) error }

func scanTrack(s scanner) (Track, error) {
	var t Track
	var fav int
	err := s.Scan(&t.ID, &t.FilePath, &t.FileSize, &t.Mtime, &t.Format, &t.Title, &t.Artist,
		&t.Album, &t.AlbumArtist, &t.TrackNum, &t.DiscNum, &t.Year, &t.Genre, &t.DurationSec,
		&t.ArtHash, &t.PlayCount, &t.LastPlayedAt, &fav, &t.CreatedAt, &t.UpdatedAt)
	t.IsFavorite = fav != 0
	return t, err
}

func collectTracks(rows *sql.Rows) ([]Track, error) {
	defer rows.Close()
	out := []Track{}
	for rows.Next() {
		t, err := scanTrack(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// TrackFilter selects and orders tracks.
type TrackFilter struct {
	Query    string // free-text search over title/artist/album/album_artist/genre
	Artist   string // exact (case-insensitive) artist or album artist
	Album    string // exact (case-insensitive) album
	Favorite bool
	Recent   bool   // only tracks that have been played
	Folder   string // absolute directory; only tracks directly inside it
	Sort     string // see sortClauses; prefix with '-' to reverse
	Limit    int    // <= 0 means no limit
	Offset   int
}

var sortClauses = map[string]string{
	"":         "artist COLLATE NOCASE %s, album COLLATE NOCASE %s, disc_num %s, track_num %s, title COLLATE NOCASE %s",
	"artist":   "artist COLLATE NOCASE %s, album COLLATE NOCASE %s, disc_num %s, track_num %s, title COLLATE NOCASE %s",
	"title":    "title COLLATE NOCASE %s, artist COLLATE NOCASE %s",
	"album":    "album COLLATE NOCASE %s, disc_num %s, track_num %s, title COLLATE NOCASE %s",
	"added":    "created_at %s, file_path %s",
	"duration": "duration_sec %s, title COLLATE NOCASE %s",
	"plays":    "play_count %s, title COLLATE NOCASE %s",
	"recent":   "last_played_at %s, title COLLATE NOCASE %s",
	"year":     "year %s, album COLLATE NOCASE %s, disc_num %s, track_num %s",
	"path":     "file_path %s",
	"track":    "disc_num %s, track_num %s, title COLLATE NOCASE %s",
}

// defaultDesc lists sort keys whose natural direction is descending.
var defaultDesc = map[string]bool{"added": true, "plays": true, "recent": true}

func orderBy(sort string) string {
	desc := false
	key := sort
	if strings.HasPrefix(key, "-") {
		desc = true
		key = key[1:]
	}
	clause, ok := sortClauses[key]
	if !ok {
		clause = sortClauses[""]
		key = ""
	}
	if defaultDesc[key] {
		desc = !desc
	}
	dir := "ASC"
	if desc {
		dir = "DESC"
	}
	return strings.ReplaceAll(clause, "%s", dir)
}

func escapeLike(s string) string {
	r := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)
	return r.Replace(s)
}

func (f TrackFilter) where() (string, []any) {
	var conds []string
	var args []any
	for _, word := range strings.Fields(f.Query) {
		like := "%" + escapeLike(word) + "%"
		conds = append(conds, `(title LIKE ? ESCAPE '\' OR artist LIKE ? ESCAPE '\' OR album LIKE ? ESCAPE '\' OR album_artist LIKE ? ESCAPE '\' OR genre LIKE ? ESCAPE '\')`)
		args = append(args, like, like, like, like, like)
	}
	if f.Artist != "" {
		conds = append(conds, `(artist = ? COLLATE NOCASE OR album_artist = ? COLLATE NOCASE)`)
		args = append(args, f.Artist, f.Artist)
	}
	if f.Album != "" {
		conds = append(conds, `album = ? COLLATE NOCASE`)
		args = append(args, f.Album)
	}
	if f.Favorite {
		conds = append(conds, `is_favorite = 1`)
	}
	if f.Recent {
		conds = append(conds, `last_played_at > 0`)
	}
	if f.Folder != "" {
		prefix := strings.TrimSuffix(f.Folder, "/") + "/"
		// Direct children only: path starts with prefix and the remainder has no '/'.
		conds = append(conds, `substr(file_path, 1, length(?)) = ? AND instr(substr(file_path, length(?) + 1), '/') = 0`)
		args = append(args, prefix, prefix, prefix)
	}
	if len(conds) == 0 {
		return "", nil
	}
	return " WHERE " + strings.Join(conds, " AND "), args
}

// ListTracks returns the tracks matching f and the total match count.
func (d *DB) ListTracks(ctx context.Context, f TrackFilter) ([]Track, int, error) {
	where, args := f.where()
	var total int
	if err := d.QueryRowContext(ctx, `SELECT COUNT(*) FROM tracks`+where, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	q := `SELECT ` + trackCols + ` FROM tracks` + where + ` ORDER BY ` + orderBy(f.Sort)
	if f.Limit > 0 {
		q += ` LIMIT ? OFFSET ?`
		args = append(args, f.Limit, f.Offset)
	} else if f.Offset > 0 {
		q += ` LIMIT -1 OFFSET ?`
		args = append(args, f.Offset)
	}
	rows, err := d.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, 0, err
	}
	tracks, err := collectTracks(rows)
	return tracks, total, err
}

// GetTrack returns a single track by ID.
func (d *DB) GetTrack(ctx context.Context, id string) (Track, error) {
	t, err := scanTrack(d.QueryRowContext(ctx, `SELECT `+trackCols+` FROM tracks WHERE id = ?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return t, ErrNotFound
	}
	return t, err
}

// GetTracksByIDs returns tracks in the order of ids, skipping unknown IDs.
func (d *DB) GetTracksByIDs(ctx context.Context, ids []string) ([]Track, error) {
	byID := make(map[string]Track, len(ids))
	const chunk = 500
	for start := 0; start < len(ids); start += chunk {
		end := min(start+chunk, len(ids))
		part := ids[start:end]
		args := make([]any, len(part))
		for i, id := range part {
			args[i] = id
		}
		ph := strings.TrimSuffix(strings.Repeat("?,", len(part)), ",")
		rows, err := d.QueryContext(ctx, `SELECT `+trackCols+` FROM tracks WHERE id IN (`+ph+`)`, args...)
		if err != nil {
			return nil, err
		}
		ts, err := collectTracks(rows)
		if err != nil {
			return nil, err
		}
		for _, t := range ts {
			byID[t.ID] = t
		}
	}
	out := make([]Track, 0, len(ids))
	for _, id := range ids {
		if t, ok := byID[id]; ok {
			out = append(out, t)
		}
	}
	return out, nil
}

// TrackFilePath returns the stored file path for a track.
func (d *DB) TrackFilePath(ctx context.Context, id string) (path, format string, err error) {
	err = d.QueryRowContext(ctx, `SELECT file_path, format FROM tracks WHERE id = ?`, id).Scan(&path, &format)
	if errors.Is(err, sql.ErrNoRows) {
		err = ErrNotFound
	}
	return
}

// SetFavorite sets (when fav != nil) or toggles the favorite flag and returns
// the new value.
func (d *DB) SetFavorite(ctx context.Context, id string, fav *bool) (bool, error) {
	var res sql.Result
	var err error
	now := time.Now().Unix()
	if fav == nil {
		res, err = d.ExecContext(ctx, `UPDATE tracks SET is_favorite = 1 - is_favorite, updated_at = ? WHERE id = ?`, now, id)
	} else {
		v := 0
		if *fav {
			v = 1
		}
		res, err = d.ExecContext(ctx, `UPDATE tracks SET is_favorite = ?, updated_at = ? WHERE id = ?`, v, now, id)
	}
	if err != nil {
		return false, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return false, ErrNotFound
	}
	var v int
	err = d.QueryRowContext(ctx, `SELECT is_favorite FROM tracks WHERE id = ?`, id).Scan(&v)
	return v != 0, err
}

// MarkPlayed increments the play count, logs history and optionally stores a
// client-reported duration when the scanner could not determine one.
func (d *DB) MarkPlayed(ctx context.Context, id string, durationSec float64) (Track, error) {
	tx, err := d.BeginTx(ctx, nil)
	if err != nil {
		return Track{}, err
	}
	defer tx.Rollback()
	now := time.Now().Unix()
	res, err := tx.ExecContext(ctx, `UPDATE tracks SET play_count = play_count + 1, last_played_at = ? WHERE id = ?`, now, id)
	if err != nil {
		return Track{}, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return Track{}, ErrNotFound
	}
	if durationSec > 0 && durationSec < 7*24*3600 {
		if _, err := tx.ExecContext(ctx, `UPDATE tracks SET duration_sec = ? WHERE id = ? AND duration_sec <= 0`, durationSec, id); err != nil {
			return Track{}, err
		}
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO play_history (track_id, played_at) VALUES (?, ?)`, id, now); err != nil {
		return Track{}, err
	}
	if err := tx.Commit(); err != nil {
		return Track{}, err
	}
	return d.GetTrack(ctx, id)
}

// SetDuration stores a duration for a track that has none.
func (d *DB) SetDuration(ctx context.Context, id string, durationSec float64) error {
	_, err := d.ExecContext(ctx, `UPDATE tracks SET duration_sec = ? WHERE id = ? AND duration_sec <= 0`, durationSec, id)
	return err
}

// AllFilePaths returns every stored file path (used for folder browsing).
func (d *DB) AllFilePaths(ctx context.Context) ([]string, error) {
	rows, err := d.QueryContext(ctx, `SELECT file_path FROM tracks`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var p string
		if err := rows.Scan(&p); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// Stats summarizes the library.
type Stats struct {
	Tracks      int     `json:"tracks"`
	Albums      int     `json:"albums"`
	Artists     int     `json:"artists"`
	Playlists   int     `json:"playlists"`
	TotalSize   int64   `json:"total_size"`
	TotalDurSec float64 `json:"total_duration_sec"`
}

// LibraryStats returns aggregate counts.
func (d *DB) LibraryStats(ctx context.Context) (Stats, error) {
	var s Stats
	err := d.QueryRowContext(ctx, `SELECT COUNT(*), COALESCE(SUM(file_size),0), COALESCE(SUM(duration_sec),0),
		COUNT(DISTINCT lower(album) || char(0) || lower(CASE WHEN album_artist <> '' THEN album_artist ELSE artist END)),
		COUNT(DISTINCT lower(artist)) FROM tracks`).Scan(&s.Tracks, &s.TotalSize, &s.TotalDurSec, &s.Albums, &s.Artists)
	if err != nil {
		return s, err
	}
	err = d.QueryRowContext(ctx, `SELECT COUNT(*) FROM playlists`).Scan(&s.Playlists)
	return s, err
}
