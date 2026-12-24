package storage

import (
	"context"
	"database/sql"
	"fmt"
	"os"
	"path/filepath"
)

func Lock(dataDir string) (func(), error) {
	if err := os.MkdirAll(dataDir, 0o755); err != nil {
		return nil, err
	}
	path := filepath.Join(dataDir, ".seed.lock")
	for attempt := 0; attempt < 2; attempt++ {
		f, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o644)
		if err == nil {
			fmt.Fprintf(f, "%d\n", os.Getpid())
			_ = f.Close()
			return func() { _ = os.Remove(path) }, nil
		}
		if !os.IsExist(err) {
			return nil, err
		}
		data, readErr := os.ReadFile(path)
		if readErr != nil {
			return nil, fmt.Errorf("another import or catalog update is already running")
		}
		pid := 0
		_, _ = fmt.Sscanf(string(data), "%d", &pid)
		if pid > 0 && !processAlive(pid) {
			_ = os.Remove(path)
			continue
		}
		return nil, fmt.Errorf("another import or catalog update is already running")
	}
	return nil, fmt.Errorf("could not acquire the import lock")
}

func RefreshCatalogWithCuration(ctx context.Context, db *sql.DB, c Curation) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err = rebuild(ctx, tx, c); err != nil {
		return err
	}
	var remaining int
	if err = tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM phone_catalog`).Scan(&remaining); err != nil {
		return err
	}
	if remaining == 0 {
		return fmt.Errorf("curation would remove every model from the catalog")
	}
	return tx.Commit()
}

func RepublishCuration(ctx context.Context, base string, c Curation) (int64, error) {
	return RepublishCurationWithProgress(ctx, base, c, nil)
}

func RepublishCurationWithProgress(ctx context.Context, base string, c Curation, onPhase func(phase, message string)) (int64, error) {
	db, err := Open(base, false)
	if err != nil {
		return 0, err
	}
	defer db.Close()
	db.SetMaxOpenConns(1)
	if err = InitSchema(ctx, db); err != nil {
		return 0, err
	}
	if onPhase != nil {
		onPhase("rebuilding", "Rebuilding catalog and similarity tables…")
	}
	if err = RefreshCatalogWithCuration(ctx, db, c); err != nil {
		return 0, err
	}
	var version int64
	if err = db.QueryRowContext(ctx, `SELECT revision FROM catalog_state WHERE id = 1`).Scan(&version); err != nil {
		return 0, err
	}
	if onPhase != nil {
		onPhase("publishing", fmt.Sprintf("Publishing snapshot v%d…", version))
	}
	if err = Publish(ctx, db, base, version); err != nil {
		return 0, err
	}
	return version, nil
}
