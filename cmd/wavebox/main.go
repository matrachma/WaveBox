package main

import (
	"context"
	"embed"
	"io/fs"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"wavebox/internal/api"
	"wavebox/internal/config"
	"wavebox/internal/db"
	"wavebox/internal/scanner"
	"wavebox/internal/server"
)

//go:embed all:webdist
var webDist embed.FS

func main() {
	cfg := config.Load()
	log.Printf("WaveBox starting: host=%s port=%d data=%s music=%v pin=%v", cfg.Host, cfg.Port, cfg.DataDir, cfg.MusicDirs, cfg.PIN != "")

	database, err := db.Open(cfg.DBPath())
	if err != nil {
		log.Fatalf("open db: %v", err)
	}
	defer database.Close()

	sc := scanner.New(database, cfg.MusicDirs, cfg.ArtDir())
	a := &api.API{DB: database, Cfg: cfg, Scanner: sc}

	webFS, err := fs.Sub(webDist, "webdist")
	if err != nil {
		log.Fatalf("embed sub: %v", err)
	}

	srv := &http.Server{
		Addr:              cfg.Addr(),
		Handler:           server.New(cfg, a, webFS),
		ReadHeaderTimeout: 10 * time.Second,
	}

	// Background initial scan (non-blocking)
	go sc.Scan()

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go func() {
		<-ctx.Done()
		log.Println("shutting down...")
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = srv.Shutdown(shutdownCtx)
	}()

	log.Printf("listening on http://%s", cfg.Addr())
	if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		log.Fatalf("server: %v", err)
	}
}
