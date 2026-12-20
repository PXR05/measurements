package api

import (
	"context"
	"database/sql"
	"fmt"
	"log/slog"
	"net/http"
	"sync"
	"time"

	"measurements/internal/storage"
)

type Live struct {
	base, path string
	mu         sync.RWMutex
	active     *API
}

func OpenLive(ctx context.Context, base string) (*Live, error) {
	l := &Live{base: base}
	if err := l.reload(ctx); err != nil {
		return nil, err
	}
	return l, nil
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
	next := newAPI(db)
	l.mu.Lock()
	old := l.active
	l.active, l.path = next, path
	l.mu.Unlock()
	if old != nil {
		return old.db.Close()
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
	l.mu.RLock()
	defer l.mu.RUnlock()
	l.active.ServeHTTP(w, r)
}

func (l *Live) Close() error { return l.active.db.Close() }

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
		return nil, fmt.Errorf("no snapshot published for %s", path)
	}
	if version != storage.SchemaVersion {
		db.Close()
		return nil, fmt.Errorf("unsupported seed database schema %d; run cmd/seed to build version %d", version, storage.SchemaVersion)
	}

	return db, nil
}
