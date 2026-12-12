// Command wavebox runs the WaveBox self-hosted audio player.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/matrachma/wavebox/internal/api"
	"github.com/matrachma/wavebox/internal/config"
	"github.com/matrachma/wavebox/internal/db"
	"github.com/matrachma/wavebox/internal/scanner"
	"github.com/matrachma/wavebox/internal/server"
	"github.com/matrachma/wavebox/web"
)

// version is overridden at build time via -ldflags "-X main.version=...".
var version = "dev"

func main() {
	if err := run(); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return
		}
		log.Fatalf("wavebox: %v", err)
	}
}

func run() error {
	log.SetFlags(log.LstdFlags)
	cfg, err := config.Load(os.Args[1:], nil, os.Stderr)
	if err != nil {
		return err
	}
	if cfg.ShowVer {
		fmt.Println("wavebox", version)
		return nil
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	if err := os.MkdirAll(cfg.DataDir, 0o755); err != nil {
		return fmt.Errorf("create data dir: %w", err)
	}
	database, err := db.Open(ctx, cfg.DBPath())
	if err != nil {
		return err
	}
	defer database.Close()

	art, err := scanner.NewArtCache(cfg.ArtDir())
	if err != nil {
		return fmt.Errorf("art cache: %w", err)
	}
	sc := scanner.New(database, cfg.MusicDirs, art)

	auth, err := server.NewAuth(cfg.PIN, cfg.DataDir)
	if err != nil {
		return fmt.Errorf("auth: %w", err)
	}

	static := web.Dist()
	if static == nil {
		log.Printf("warning: frontend not embedded; run `make build` to include it")
	}

	handler := server.New(server.Options{
		API: &api.Handler{
			DB:      database,
			Scanner: sc,
			Art:     art,
			Roots:   cfg.MusicDirs,
			Version: version,
			PIN:     auth.Enabled(),
			AppCtx:  ctx,
		},
		Auth:        auth,
		Static:      static,
		CORSOrigins: cfg.CORSOrigins,
		Logger:      log.Default(),
	})

	srv := &http.Server{
		Addr:              cfg.Addr(),
		Handler:           handler,
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       120 * time.Second,
		// No WriteTimeout: long audio streams must not be cut off.
	}

	ln, err := net.Listen("tcp", cfg.Addr())
	if err != nil {
		return err
	}

	log.Printf("WaveBox %s", version)
	for _, d := range cfg.MusicDirs {
		log.Printf("music dir: %s", d)
	}
	log.Printf("data dir:  %s", cfg.DataDir)
	if auth.Enabled() {
		log.Printf("PIN protection enabled")
	}
	printURLs(cfg)

	if !cfg.NoScan {
		sc.Start(ctx)
	}

	errCh := make(chan error, 1)
	go func() { errCh <- srv.Serve(ln) }()

	select {
	case err := <-errCh:
		if !errors.Is(err, http.ErrServerClosed) {
			return err
		}
	case <-ctx.Done():
		log.Printf("shutting down…")
	}

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		log.Printf("shutdown: %v", err)
		_ = srv.Close()
	}
	// ctx is cancelled, so a running scan stops promptly; wait for it before
	// closing the database.
	waitDone := make(chan struct{})
	go func() { sc.Wait(); close(waitDone) }()
	select {
	case <-waitDone:
	case <-time.After(5 * time.Second):
		log.Printf("scan did not stop in time")
	}
	log.Printf("bye")
	return nil
}

func printURLs(cfg *config.Config) {
	if cfg.Host != "0.0.0.0" && cfg.Host != "::" && cfg.Host != "" {
		log.Printf("listening on http://%s", cfg.Addr())
		return
	}
	log.Printf("listening on http://localhost:%d", cfg.Port)
	addrs, err := net.InterfaceAddrs()
	if err != nil {
		return
	}
	for _, a := range addrs {
		if ipn, ok := a.(*net.IPNet); ok && !ipn.IP.IsLoopback() && ipn.IP.To4() != nil {
			log.Printf("LAN:          http://%s:%d", ipn.IP.String(), cfg.Port)
		}
	}
}
