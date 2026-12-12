package db

import (
	"context"
	"database/sql"
	"strings"
	"time"
)

// Album is an aggregate of tracks sharing album + album artist.
type Album struct {
	Name        string  `json:"name"`
	Artist      string  `json:"artist"`
	Year        int     `json:"year"`
	TrackCount  int     `json:"track_count"`
	DurationSec float64 `json:"duration_sec"`
	ArtHash     string  `json:"art_hash"`
}

// Artist is an aggregate of tracks sharing an artist.
type Artist struct {
	Name        string  `json:"name"`
	AlbumCount  int     `json:"album_count"`
	TrackCount  int     `json:"track_count"`
	DurationSec float64 `json:"duration_sec"`
	ArtHash     string  `json:"art_hash"`
}

const albumArtistExpr = `(CASE WHEN album_artist <> '' THEN album_artist ELSE artist END)`

// ListAlbums returns all albums, optionally filtered by artist (matches either
// track artist or album artist) and a free-text query on album/artist name.
func (d *DB) ListAlbums(ctx context.Context, artist, query string) ([]Album, error) {
	var conds []string
	var args []any
	if artist != "" {
		conds = append(conds, `(artist = ? COLLATE NOCASE OR album_artist = ? COLLATE NOCASE)`)
		args = append(args, artist, artist)
	}
	for _, w := range strings.Fields(query) {
		like := "%" + escapeLike(w) + "%"
		conds = append(conds, `(album LIKE ? ESCAPE '\' OR `+albumArtistExpr+` LIKE ? ESCAPE '\')`)
		args = append(args, like, like)
	}
	where := ""
	if len(conds) > 0 {
		where = " WHERE " + strings.Join(conds, " AND ")
	}
	rows, err := d.QueryContext(ctx, `
		SELECT album, `+albumArtistExpr+` AS aa, MAX(year), COUNT(*), COALESCE(SUM(duration_sec),0), MAX(art_hash)
		FROM tracks`+where+`
		GROUP BY lower(album), lower(aa)
		ORDER BY album COLLATE NOCASE, aa COLLATE NOCASE`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Album{}
	for rows.Next() {
		var a Album
		if err := rows.Scan(&a.Name, &a.Artist, &a.Year, &a.TrackCount, &a.DurationSec, &a.ArtHash); err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

// AlbumTracks returns the tracks of an album ordered by disc and track
// number. If artist is non-empty the album artist must match too.
func (d *DB) AlbumTracks(ctx context.Context, album, artist string) ([]Track, error) {
	q := `SELECT ` + trackCols + ` FROM tracks WHERE album = ? COLLATE NOCASE`
	args := []any{album}
	if artist != "" {
		q += ` AND ` + albumArtistExpr + ` = ? COLLATE NOCASE`
		args = append(args, artist)
	}
	q += ` ORDER BY disc_num, track_num, title COLLATE NOCASE, file_path`
	rows, err := d.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	return collectTracks(rows)
}

// ListArtists returns all track artists.
func (d *DB) ListArtists(ctx context.Context, query string) ([]Artist, error) {
	var conds []string
	var args []any
	for _, w := range strings.Fields(query) {
		conds = append(conds, `artist LIKE ? ESCAPE '\'`)
		args = append(args, "%"+escapeLike(w)+"%")
	}
	where := ""
	if len(conds) > 0 {
		where = " WHERE " + strings.Join(conds, " AND ")
	}
	rows, err := d.QueryContext(ctx, `
		SELECT artist, COUNT(DISTINCT lower(album)), COUNT(*), COALESCE(SUM(duration_sec),0), MAX(art_hash)
		FROM tracks`+where+`
		GROUP BY lower(artist)
		ORDER BY artist COLLATE NOCASE`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Artist{}
	for rows.Next() {
		var a Artist
		if err := rows.Scan(&a.Name, &a.AlbumCount, &a.TrackCount, &a.DurationSec, &a.ArtHash); err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

// FileState is the size/mtime fingerprint used for incremental scanning.
type FileState struct {
	ID    string
	Size  int64
	Mtime int64
}

// FileStates returns the fingerprint of every stored file keyed by path.
func (d *DB) FileStates(ctx context.Context) (map[string]FileState, error) {
	rows, err := d.QueryContext(ctx, `SELECT file_path, id, file_size, mtime FROM tracks`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]FileState{}
	for rows.Next() {
		var p string
		var s FileState
		if err := rows.Scan(&p, &s.ID, &s.Size, &s.Mtime); err != nil {
			return nil, err
		}
		out[p] = s
	}
	return out, rows.Err()
}

// UpsertTrack inserts a track or updates its file/metadata columns while
// preserving user data (play counts, favorites, created_at).
func UpsertTrack(ctx context.Context, tx *sql.Tx, t *Track) error {
	now := time.Now().Unix()
	_, err := tx.ExecContext(ctx, `
		INSERT INTO tracks (id, file_path, file_size, mtime, format, title, artist, album, album_artist,
			track_num, disc_num, year, genre, duration_sec, art_hash, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET
			file_path = excluded.file_path, file_size = excluded.file_size, mtime = excluded.mtime,
			format = excluded.format, title = excluded.title, artist = excluded.artist,
			album = excluded.album, album_artist = excluded.album_artist, track_num = excluded.track_num,
			disc_num = excluded.disc_num, year = excluded.year, genre = excluded.genre,
			duration_sec = CASE WHEN excluded.duration_sec > 0 THEN excluded.duration_sec ELSE tracks.duration_sec END,
			art_hash = excluded.art_hash, updated_at = excluded.updated_at`,
		t.ID, t.FilePath, t.FileSize, t.Mtime, t.Format, t.Title, t.Artist, t.Album, t.AlbumArtist,
		t.TrackNum, t.DiscNum, t.Year, t.Genre, t.DurationSec, t.ArtHash, now, now)
	return err
}

// DeleteTracksByPath removes tracks by file path.
func DeleteTracksByPath(ctx context.Context, tx *sql.Tx, paths []string) error {
	stmt, err := tx.PrepareContext(ctx, `DELETE FROM tracks WHERE file_path = ?`)
	if err != nil {
		return err
	}
	defer stmt.Close()
	for _, p := range paths {
		if _, err := stmt.ExecContext(ctx, p); err != nil {
			return err
		}
	}
	return nil
}
