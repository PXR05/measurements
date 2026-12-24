package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"measurements/internal/admin"
	"measurements/internal/api"
	"measurements/internal/realtime"
	"measurements/internal/ui"
)

func main() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stderr, nil)))
	if err := run(); err != nil {
		slog.Error("server failed", "error", err)
		os.Exit(1)
	}
}

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func run() error {
	address := flag.String("addr", "127.0.0.1:8080", "HTTP listen address")
	adminAddress := flag.String("admin-addr", "", "optional extra listen address for admin UI/API")
	path := flag.String("db", "internal/data/measurements.sqlite", "existing seed database")
	dataDir := flag.String("data-dir", "", "data directory for snapshots, curation and cache (defaults to directory of -db)")
	dev := flag.Bool("dev", false, "serve UI assets from disk with live reload")
	snapshot := flag.Bool("snapshot", false, "serve UI with baked-in snapshot data (no database required)")
	snapshotDir := flag.String("snapshot-dir", "internal/ui/snapshot", "sharded snapshot directory served in -snapshot mode")
	uiDir := flag.String("ui-dir", "internal/ui/assets", "UI assets directory served in -dev mode")
	flag.Parse()

	dir := *dataDir
	if dir == "" {
		dir = filepath.Dir(*path)
	}
	if *dev {
		if _, err := os.Stat(filepath.Join(*uiDir, "index.html")); err != nil {
			return fmt.Errorf("dev ui directory %q: %w", *uiDir, err)
		}
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	if *snapshot {
		var web http.Handler
		if *dev {
			devUI := ui.DevSnapshotHandler(*uiDir)
			defer devUI.Close()
			web = devUI
			slog.Info("ui dev snapshot mode enabled", "dir", *uiDir)
		} else {
			web = ui.SnapshotHandler()
			slog.Info("snapshot mode enabled (no database required)", "snapshot_dir", *snapshotDir)
		}
		snapFS := http.StripPrefix("/snapshot/", http.FileServer(http.Dir(*snapshotDir)))
		root := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if strings.HasPrefix(r.URL.Path, "/snapshot/") {
				w.Header().Set("Cache-Control", "public, max-age=3600")
				snapFS.ServeHTTP(w, r)
				return
			}
			web.ServeHTTP(w, r)
		})
		handler := api.WithMetrics(root, slog.Default())
		server := &http.Server{
			Addr:              *address,
			Handler:           handler,
			ReadHeaderTimeout: 5 * time.Second,
			ReadTimeout:       15 * time.Second,
			WriteTimeout:      0,
			IdleTimeout:       120 * time.Second,
			MaxHeaderBytes:    1 << 20,
		}
		go func() {
			<-ctx.Done()
			shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			defer cancel()
			if err := server.Shutdown(shutdownCtx); err != nil {
				slog.Error("shutdown", "error", err)
				_ = server.Close()
			}
		}()
		slog.Info("serving snapshot", "address", *address, "ui", "http://"+*address+"/")
		err := server.ListenAndServe()
		stop()
		if errors.Is(err, http.ErrServerClosed) {
			return nil
		}
		return err
	}

	live, err := api.OpenLive(ctx, *path)
	if err != nil {
		return err
	}
	defer live.Close()

	adminHub := realtime.NewHub()
	adminSrv := admin.New(admin.Config{
		DataDir: dir, DBPath: *path,
		Username: envOr("ADMIN_USER", "admin"),
		Password: os.Getenv("ADMIN_PASSWORD"),
	}, adminHub)
	if adminSrv.Enabled() {
		go adminSrv.Schedule(ctx)
		slog.Info("admin enabled", "user", envOr("ADMIN_USER", "admin"))
	} else {
		slog.Warn("admin disabled: set ADMIN_PASSWORD to enable the management UI")
	}
	var web http.Handler
	if *dev {
		devUI := ui.DevHandler(*uiDir)
		defer devUI.Close()
		web = devUI
		slog.Info("ui dev mode enabled", "dir", *uiDir)
	} else {
		web = ui.Handler()
	}

	root := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := r.URL.Path
		switch {
		case strings.HasPrefix(p, "/admin/api/"):
			adminSrv.ServeHTTP(w, r)
		case p == "/api/v1/events":
			live.ServeHTTP(w, r)
		case strings.HasPrefix(p, "/api/"), p == "/health", p == "/openapi.yaml":
			live.ServeHTTP(w, r)
		default:
			web.ServeHTTP(w, r)
		}
	})
	handler := api.WithMetrics(root, slog.Default())

	server := &http.Server{
		Addr:              *address,
		Handler:           handler,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      0,
		IdleTimeout:       120 * time.Second,
		MaxHeaderBytes:    1 << 20,
	}

	shutdownDone := make(chan struct{})
	go func() {
		defer close(shutdownDone)
		live.Watch(ctx)
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := server.Shutdown(shutdownCtx); err != nil {
			slog.Error("shutdown", "error", err)
			_ = server.Close()
		}
	}()

	var adminServer *http.Server
	if *adminAddress != "" && *adminAddress != *address {
		adminServer = &http.Server{Addr: *adminAddress, Handler: handler, ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 120 * time.Second}
		go func() {
			slog.Info("admin listener", "address", *adminAddress)
			if err := adminServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
				slog.Error("admin listener failed", "error", err)
			}
		}()
	}

	slog.Info("serving", "database", *path, "data_dir", dir, "address", *address, "ui", "http://"+*address+"/")

	err = server.ListenAndServe()
	stop()
	<-shutdownDone
	if adminServer != nil {
		sCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		_ = adminServer.Shutdown(sCtx)
		cancel()
	}

	if errors.Is(err, http.ErrServerClosed) {
		return nil
	}
	return err
}
