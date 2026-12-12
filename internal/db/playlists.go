package db

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
	"strings"
	"time"
)

// Playlist is a user playlist summary.
type Playlist struct {
	ID          string   `json:"id"`
	Name        string   `json:"name"`
	TrackCount  int      `json:"track_count"`
	DurationSec float64  `json:"duration_sec"`
	ArtHashes   []string `json:"art_hashes"`
	CreatedAt   int64    `json:"created_at"`
	UpdatedAt   int64    `json:"updated_at"`
}

// NewID returns a random 128-bit hex identifier.
func NewID() string {
	var b [16]byte
	_, _ = rand.Read(b[:])
	return hex.EncodeToString(b[:])
}

// ListPlaylists returns all playlists with summary info.
func (d *DB) ListPlaylists(ctx context.Context) ([]Playlist, error) {
	rows, err := d.QueryContext(ctx, `
		SELECT p.id, p.name, p.created_at, p.updated_at,
			COUNT(pt.track_id), COALESCE(SUM(t.duration_sec), 0)
		FROM playlists p
		LEFT JOIN playlist_tracks pt ON pt.playlist_id = p.id
		LEFT JOIN tracks t ON t.id = pt.track_id
		GROUP BY p.id
		ORDER BY p.name COLLATE NOCASE`)
	if err != nil {
		return nil, err
	}
	out := []Playlist{}
	for rows.Next() {
		var p Playlist
		if err := rows.Scan(&p.ID, &p.Name, &p.CreatedAt, &p.UpdatedAt, &p.TrackCount, &p.DurationSec); err != nil {
			rows.Close()
			return nil, err
		}
		out = append(out, p)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for i := range out {
		hashes, err := d.playlistArt(ctx, out[i].ID)
		if err != nil {
			return nil, err
		}
		out[i].ArtHashes = hashes
	}
	return out, nil
}

func (d *DB) playlistArt(ctx context.Context, id string) ([]string, error) {
	rows, err := d.QueryContext(ctx, `
		SELECT t.art_hash FROM playlist_tracks pt JOIN tracks t ON t.id = pt.track_id
		WHERE pt.playlist_id = ? AND t.art_hash <> ''
		GROUP BY t.art_hash ORDER BY MIN(pt.position) LIMIT 4`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []string{}
	for rows.Next() {
		var h string
		if err := rows.Scan(&h); err != nil {
			return nil, err
		}
		out = append(out, h)
	}
	return out, rows.Err()
}

// GetPlaylist returns a playlist summary.
func (d *DB) GetPlaylist(ctx context.Context, id string) (Playlist, error) {
	var p Playlist
	err := d.QueryRowContext(ctx, `
		SELECT p.id, p.name, p.created_at, p.updated_at, COUNT(pt.track_id), COALESCE(SUM(t.duration_sec), 0)
		FROM playlists p
		LEFT JOIN playlist_tracks pt ON pt.playlist_id = p.id
		LEFT JOIN tracks t ON t.id = pt.track_id
		WHERE p.id = ? GROUP BY p.id`, id).
		Scan(&p.ID, &p.Name, &p.CreatedAt, &p.UpdatedAt, &p.TrackCount, &p.DurationSec)
	if errors.Is(err, sql.ErrNoRows) {
		return p, ErrNotFound
	}
	if err != nil {
		return p, err
	}
	p.ArtHashes, err = d.playlistArt(ctx, id)
	return p, err
}

// PlaylistTracks returns playlist tracks in order.
func (d *DB) PlaylistTracks(ctx context.Context, id string) ([]Track, error) {
	parts := strings.Split(trackCols, ",")
	for i, c := range parts {
		parts[i] = "t." + strings.TrimSpace(c)
	}
	cols := strings.Join(parts, ", ")
	rows, err := d.QueryContext(ctx, `SELECT `+cols+` FROM playlist_tracks pt JOIN tracks t ON t.id = pt.track_id
		WHERE pt.playlist_id = ? ORDER BY pt.position`, id)
	if err != nil {
		return nil, err
	}
	return collectTracks(rows)
}

// CreatePlaylist creates an empty playlist (optionally seeded with tracks).
func (d *DB) CreatePlaylist(ctx context.Context, name string, trackIDs []string) (Playlist, error) {
	id := NewID()
	now := time.Now().Unix()
	tx, err := d.BeginTx(ctx, nil)
	if err != nil {
		return Playlist{}, err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `INSERT INTO playlists (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)`, id, name, now, now); err != nil {
		return Playlist{}, err
	}
	if err := appendTracks(ctx, tx, id, trackIDs); err != nil {
		return Playlist{}, err
	}
	if err := tx.Commit(); err != nil {
		return Playlist{}, err
	}
	return d.GetPlaylist(ctx, id)
}

// RenamePlaylist changes a playlist's name.
func (d *DB) RenamePlaylist(ctx context.Context, id, name string) error {
	res, err := d.ExecContext(ctx, `UPDATE playlists SET name = ?, updated_at = ? WHERE id = ?`, name, time.Now().Unix(), id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// DeletePlaylist removes a playlist and its entries.
func (d *DB) DeletePlaylist(ctx context.Context, id string) error {
	res, err := d.ExecContext(ctx, `DELETE FROM playlists WHERE id = ?`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

func playlistExists(ctx context.Context, tx *sql.Tx, id string) error {
	var one int
	err := tx.QueryRowContext(ctx, `SELECT 1 FROM playlists WHERE id = ?`, id).Scan(&one)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	return err
}

func appendTracks(ctx context.Context, tx *sql.Tx, id string, trackIDs []string) error {
	if len(trackIDs) == 0 {
		return nil
	}
	var next int
	if err := tx.QueryRowContext(ctx, `SELECT COALESCE(MAX(position) + 1, 0) FROM playlist_tracks WHERE playlist_id = ?`, id).Scan(&next); err != nil {
		return err
	}
	stmt, err := tx.PrepareContext(ctx, `INSERT INTO playlist_tracks (playlist_id, track_id, position)
		SELECT ?, id, ? FROM tracks WHERE id = ?`)
	if err != nil {
		return err
	}
	defer stmt.Close()
	for _, tid := range trackIDs {
		res, err := stmt.ExecContext(ctx, id, next, tid)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n > 0 {
			next++
		}
	}
	_, err = tx.ExecContext(ctx, `UPDATE playlists SET updated_at = ? WHERE id = ?`, time.Now().Unix(), id)
	return err
}

// AddPlaylistTracks appends tracks (unknown IDs are ignored).
func (d *DB) AddPlaylistTracks(ctx context.Context, id string, trackIDs []string) error {
	tx, err := d.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := playlistExists(ctx, tx, id); err != nil {
		return err
	}
	if err := appendTracks(ctx, tx, id, trackIDs); err != nil {
		return err
	}
	return tx.Commit()
}

// RemovePlaylistTrack removes a track from a playlist. If position >= 0 only
// the entry at that position is removed, otherwise all occurrences are.
func (d *DB) RemovePlaylistTrack(ctx context.Context, id, trackID string, position int) error {
	tx, err := d.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := playlistExists(ctx, tx, id); err != nil {
		return err
	}
	var res sql.Result
	if position >= 0 {
		res, err = tx.ExecContext(ctx, `DELETE FROM playlist_tracks WHERE playlist_id = ? AND track_id = ? AND position = ?`, id, trackID, position)
	} else {
		res, err = tx.ExecContext(ctx, `DELETE FROM playlist_tracks WHERE playlist_id = ? AND track_id = ?`, id, trackID)
	}
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	if err := renumber(ctx, tx, id); err != nil {
		return err
	}
	return tx.Commit()
}

func renumber(ctx context.Context, tx *sql.Tx, id string) error {
	rows, err := tx.QueryContext(ctx, `SELECT track_id FROM playlist_tracks WHERE playlist_id = ? ORDER BY position`, id)
	if err != nil {
		return err
	}
	var ids []string
	for rows.Next() {
		var t string
		if err := rows.Scan(&t); err != nil {
			rows.Close()
			return err
		}
		ids = append(ids, t)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	return replaceTracks(ctx, tx, id, ids)
}

func replaceTracks(ctx context.Context, tx *sql.Tx, id string, ids []string) error {
	if _, err := tx.ExecContext(ctx, `DELETE FROM playlist_tracks WHERE playlist_id = ?`, id); err != nil {
		return err
	}
	stmt, err := tx.PrepareContext(ctx, `INSERT INTO playlist_tracks (playlist_id, track_id, position) VALUES (?, ?, ?)`)
	if err != nil {
		return err
	}
	defer stmt.Close()
	for i, t := range ids {
		if _, err := stmt.ExecContext(ctx, id, t, i); err != nil {
			return err
		}
	}
	_, err = tx.ExecContext(ctx, `UPDATE playlists SET updated_at = ? WHERE id = ?`, time.Now().Unix(), id)
	return err
}

// ErrReorderMismatch means the reorder list is not a permutation of the
// playlist's current entries.
var ErrReorderMismatch = errors.New("track list does not match playlist contents")

// ReorderPlaylist replaces the playlist order. trackIDs must be a permutation
// of the current entries (duplicates included).
func (d *DB) ReorderPlaylist(ctx context.Context, id string, trackIDs []string) error {
	tx, err := d.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := playlistExists(ctx, tx, id); err != nil {
		return err
	}
	rows, err := tx.QueryContext(ctx, `SELECT track_id FROM playlist_tracks WHERE playlist_id = ?`, id)
	if err != nil {
		return err
	}
	counts := map[string]int{}
	n := 0
	for rows.Next() {
		var t string
		if err := rows.Scan(&t); err != nil {
			rows.Close()
			return err
		}
		counts[t]++
		n++
	}
	rows.Close()
	if n != len(trackIDs) {
		return ErrReorderMismatch
	}
	for _, t := range trackIDs {
		counts[t]--
		if counts[t] < 0 {
			return ErrReorderMismatch
		}
	}
	if err := replaceTracks(ctx, tx, id, trackIDs); err != nil {
		return err
	}
	return tx.Commit()
}
