package api

import (
	"context"
	"database/sql"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"measurements/internal/realtime"
	"measurements/internal/storage"
)

type Live struct {
	base, path string
	version    int64
	mu         sync.RWMutex
	active     *API
	hub        *realtime.Hub
}

func OpenLive(ctx context.Context, base string) (*Live, error) {
	l := &Live{base: base, hub: realtime.NewHub()}
	if err := l.reload(ctx); err != nil {
		return nil, err
	}
	return l, nil
}

func (l *Live) Hub() *realtime.Hub { return l.hub }

func (l *Live) Base() string { return l.base }

func snapshotVersion(base, path string) int64 {
	prefix := base + ".v"
	if !strings.HasPrefix(path, prefix) {
		return 0
	}
	v, _ := strconv.ParseInt(strings.TrimPrefix(path, prefix), 10, 64)
	return v
}

func (l *Live) reload(ctx context.Context) error {
	path, err := storage.Current(l.base)
	if err != nil || path == l.path {
		return err
	}
	db, err := openDatabase(ctx, path, path == l.base)
	if err != nil {
		return err
	}
	slog.Info("snapshot opened", "path", path)
	version := snapshotVersion(l.base, path)
	next := newAPI(db, l.hub, l.base, version)
	next.startWarm()
	l.mu.Lock()
	old := l.active
	l.active, l.path, l.version = next, path, version
	l.mu.Unlock()
	l.hub.Publish("snapshot", map[string]any{"version": version, "path": path})
	if old != nil {
		return old.Close()
	}
	return nil
}

func (l *Live) Watch(ctx context.Context) {
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if err := l.reload(ctx); err != nil {
				slog.Error("snapshot reload", "error", err)
			}
		}
	}
}

func (l *Live) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path == "/api/v1/events" {
		l.mu.RLock()
		active := l.active
		l.mu.RUnlock()
		active.ServeHTTP(w, r)
		return
	}
	l.mu.RLock()
	defer l.mu.RUnlock()
	l.active.ServeHTTP(w, r)
}

func (l *Live) Close() error {
	l.mu.RLock()
	active := l.active
	l.mu.RUnlock()
	if active == nil {
		return nil
	}
	return active.Close()
}

func openDatabase(ctx context.Context, path string, base bool) (*sql.DB, error) {
	db, err := storage.Open(path, true)
	if err != nil {
		return nil, err
	}

	db.SetMaxOpenConns(4)
	db.SetMaxIdleConns(4)

	version, working, err := storage.Metadata(ctx, db)
	if err != nil {
		db.Close()
		return nil, fmt.Errorf("open seed database (run cmd/seed first): %w", err)
	}
	if base && working {
		db.Close()
		return nil, fmt.Errorf("no snapshot published for %s; resume the original seed or run cmd/seed -publish-partial with the same data directory to serve saved measurements", path)
	}
	if version != storage.SchemaVersion {
		db.Close()
		return nil, fmt.Errorf("unsupported seed database schema %d; run cmd/seed to build version %d", version, storage.SchemaVersion)
	}

	return db, nil
}
