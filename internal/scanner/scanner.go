// Package scanner walks the music directories, extracts metadata and cover
// art, and keeps the SQLite library in sync incrementally.
package scanner

import (
	"context"
	"errors"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/matrachma/wavebox/internal/db"
)

// Status is the externally visible scan state.
type Status struct {
	State        string `json:"state"` // "idle" or "scanning"
	Scanning     bool   `json:"scanning"`
	ScannedCount int64  `json:"scanned_count"`
	TotalCount   int64  `json:"total_count"`
	LastScanAt   int64  `json:"last_scan_at"`
	StartedAt    int64  `json:"started_at"`
	Added        int64  `json:"added"`
	Updated      int64  `json:"updated"`
	Removed      int64  `json:"removed"`
	Error        string `json:"error,omitempty"`
}

// Result summarizes a completed scan.
type Result struct {
	Total, Added, Updated, Unchanged, Removed, Failed int
}

// Scanner synchronizes the library database with the filesystem.
type Scanner struct {
	DB    *db.DB
	Roots []string
	Art   *ArtCache

	running atomic.Bool
	scanned atomic.Int64
	total   atomic.Int64
	added   atomic.Int64
	updated atomic.Int64
	removed atomic.Int64

	mu       sync.Mutex
	lastScan int64
	started  int64
	lastErr  string
	done     chan struct{}
}

// New constructs a Scanner.
func New(d *db.DB, roots []string, art *ArtCache) *Scanner {
	return &Scanner{DB: d, Roots: roots, Art: art}
}

// Status returns a snapshot of the scan state.
func (s *Scanner) Status() Status {
	s.mu.Lock()
	defer s.mu.Unlock()
	st := Status{
		State:        "idle",
		Scanning:     s.running.Load(),
		ScannedCount: s.scanned.Load(),
		TotalCount:   s.total.Load(),
		LastScanAt:   s.lastScan,
		StartedAt:    s.started,
		Added:        s.added.Load(),
		Updated:      s.updated.Load(),
		Removed:      s.removed.Load(),
		Error:        s.lastErr,
	}
	if st.Scanning {
		st.State = "scanning"
	}
	return st
}

// Start launches a background scan. It returns false if one is running.
func (s *Scanner) Start(ctx context.Context) bool {
	if !s.running.CompareAndSwap(false, true) {
		return false
	}
	s.mu.Lock()
	s.done = make(chan struct{})
	s.mu.Unlock()
	go func() {
		res, err := s.run(ctx)
		if err != nil && !errors.Is(err, context.Canceled) {
			log.Printf("scan failed: %v", err)
		} else if err == nil {
			log.Printf("scan complete: %d files (%d added, %d updated, %d removed, %d failed)",
				res.Total, res.Added, res.Updated, res.Removed, res.Failed)
		}
	}()
	return true
}

// Wait blocks until the current background scan (if any) finishes.
func (s *Scanner) Wait() {
	s.mu.Lock()
	done := s.done
	s.mu.Unlock()
	if done != nil {
		<-done
	}
}

// Scan runs a scan synchronously. It fails if another scan is running.
func (s *Scanner) Scan(ctx context.Context) (Result, error) {
	if !s.running.CompareAndSwap(false, true) {
		return Result{}, errors.New("scan already in progress")
	}
	s.mu.Lock()
	s.done = make(chan struct{})
	s.mu.Unlock()
	return s.run(ctx)
}

type fileEntry struct {
	path  string
	size  int64
	mtime int64
}

type job struct {
	fileEntry
	format string
	exists bool
}

type outcome struct {
	track  *db.Track
	exists bool
	err    error
}

// run performs the scan; the caller must have set s.running.
func (s *Scanner) run(ctx context.Context) (res Result, err error) {
	s.mu.Lock()
	s.started = time.Now().Unix()
	s.lastErr = ""
	done := s.done
	s.mu.Unlock()
	s.scanned.Store(0)
	s.total.Store(0)
	s.added.Store(0)
	s.updated.Store(0)
	s.removed.Store(0)
	defer func() {
		s.mu.Lock()
		s.lastScan = time.Now().Unix()
		if err != nil {
			s.lastErr = err.Error()
		}
		s.mu.Unlock()
		s.running.Store(false)
		close(done)
	}()

	states, err := s.DB.FileStates(ctx)
	if err != nil {
		return res, err
	}

	files, failedRoots := s.walk(ctx)
	if err := ctx.Err(); err != nil {
		return res, err
	}
	res.Total = len(files)
	s.total.Store(int64(len(files)))

	seen := make(map[string]bool, len(files))
	var jobs []job
	for _, f := range files {
		seen[f.path] = true
		st, ok := states[f.path]
		if ok && st.Size == f.size && st.Mtime == f.mtime {
			res.Unchanged++
			s.scanned.Add(1)
			continue
		}
		jobs = append(jobs, job{fileEntry: f, format: FormatForPath(f.path), exists: ok})
	}

	// Extract metadata concurrently; a single writer batches DB writes.
	workers := min(max(runtime.NumCPU(), 1), 4)
	jobCh := make(chan job)
	outCh := make(chan outcome, workers*2)
	fa := &folderArt{cache: s.Art, byDir: map[string]string{}}
	var wg sync.WaitGroup
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for j := range jobCh {
				t, err := s.buildTrack(j, fa)
				select {
				case outCh <- outcome{track: t, exists: j.exists, err: err}:
				case <-ctx.Done():
					return
				}
			}
		}()
	}
	go func() {
		defer close(jobCh)
		for _, j := range jobs {
			select {
			case jobCh <- j:
			case <-ctx.Done():
				return
			}
		}
	}()
	go func() { wg.Wait(); close(outCh) }()

	const batchSize = 200
	var batch []outcome
	flush := func() error {
		if len(batch) == 0 {
			return nil
		}
		tx, err := s.DB.BeginTx(ctx, nil)
		if err != nil {
			return err
		}
		defer tx.Rollback()
		for _, o := range batch {
			if err := db.UpsertTrack(ctx, tx, o.track); err != nil {
				return err
			}
		}
		if err := tx.Commit(); err != nil {
			return err
		}
		for _, o := range batch {
			if o.exists {
				res.Updated++
				s.updated.Add(1)
			} else {
				res.Added++
				s.added.Add(1)
			}
		}
		batch = batch[:0]
		return nil
	}
	var writeErr error
	for o := range outCh {
		s.scanned.Add(1)
		if writeErr != nil {
			continue
		}
		if o.err != nil {
			res.Failed++
			log.Printf("scan: %v", o.err)
			continue
		}
		batch = append(batch, o)
		if len(batch) >= batchSize {
			writeErr = flush()
		}
	}
	if writeErr == nil {
		writeErr = flush()
	}
	if writeErr != nil {
		return res, writeErr
	}
	if err := ctx.Err(); err != nil {
		return res, err
	}

	// Prune entries whose files are gone. Skip roots that could not be read
	// (e.g. unmounted storage) so a transient failure doesn't wipe the library.
	var gone []string
	for p := range states {
		if seen[p] || underAny(p, failedRoots) {
			continue
		}
		gone = append(gone, p)
	}
	if len(gone) > 0 {
		tx, err := s.DB.BeginTx(ctx, nil)
		if err != nil {
			return res, err
		}
		if err := db.DeleteTracksByPath(ctx, tx, gone); err != nil {
			tx.Rollback()
			return res, err
		}
		if err := tx.Commit(); err != nil {
			return res, err
		}
		res.Removed = len(gone)
		s.removed.Store(int64(len(gone)))
	}
	return res, nil
}

func underAny(p string, roots []string) bool {
	for _, r := range roots {
		if p == r || strings.HasPrefix(p, strings.TrimSuffix(r, string(os.PathSeparator))+string(os.PathSeparator)) {
			return true
		}
	}
	return false
}

// walk collects audio files from all roots. Roots that cannot be read are
// returned in failed.
func (s *Scanner) walk(ctx context.Context) (files []fileEntry, failed []string) {
	seen := map[string]bool{}
	for _, root := range s.Roots {
		st, err := os.Stat(root)
		if err != nil || !st.IsDir() {
			log.Printf("scan: music dir %s unavailable: %v", root, err)
			failed = append(failed, root)
			continue
		}
		err = filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
			if ctxErr := ctx.Err(); ctxErr != nil {
				return ctxErr
			}
			if err != nil {
				if p == root {
					return err
				}
				log.Printf("scan: %v", err)
				if d != nil && d.IsDir() {
					return fs.SkipDir
				}
				return nil
			}
			name := d.Name()
			if d.IsDir() {
				if p != root && strings.HasPrefix(name, ".") {
					return fs.SkipDir
				}
				return nil
			}
			if strings.HasPrefix(name, ".") || FormatForPath(name) == "" {
				return nil
			}
			info, err := d.Info()
			if err != nil {
				return nil
			}
			if !info.Mode().IsRegular() {
				// Follow file symlinks, but never directory symlinks (loops).
				resolved, err := os.Stat(p)
				if err != nil || !resolved.Mode().IsRegular() {
					return nil
				}
				info = resolved
			}
			if seen[p] {
				return nil
			}
			seen[p] = true
			files = append(files, fileEntry{path: p, size: info.Size(), mtime: info.ModTime().Unix()})
			return nil
		})
		if err != nil && ctx.Err() == nil {
			log.Printf("scan: walking %s: %v", root, err)
			failed = append(failed, root)
		}
	}
	return files, failed
}

func (s *Scanner) buildTrack(j job, fa *folderArt) (*db.Track, error) {
	md, err := ReadMetadata(j.path, j.format)
	if err != nil {
		return nil, err
	}
	t := &db.Track{
		ID:          TrackID(j.path),
		FilePath:    j.path,
		FileSize:    j.size,
		Mtime:       j.mtime,
		Format:      j.format,
		Title:       md.Title,
		Artist:      md.Artist,
		Album:       md.Album,
		AlbumArtist: md.AlbumArtist,
		TrackNum:    md.TrackNum,
		DiscNum:     md.DiscNum,
		Year:        md.Year,
		Genre:       md.Genre,
		DurationSec: md.DurationSec,
	}
	if s.Art != nil {
		if len(md.Picture) > 0 {
			if h, err := s.Art.Save(md.Picture, md.PictureExt); err == nil {
				t.ArtHash = h
			} else {
				log.Printf("scan: saving art for %s: %v", j.path, err)
			}
		}
		if t.ArtHash == "" {
			t.ArtHash = fa.lookup(filepath.Dir(j.path))
		}
	}
	return t, nil
}
