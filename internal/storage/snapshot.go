package storage

import (
	"context"
	"database/sql"
	_ "embed"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

func SnapshotPath(base string, version int64) string {
	return fmt.Sprintf("%s.v%d", base, version)
}

func Current(base string) (string, error) {
	data, err := os.ReadFile(base + ".current")
	if errors.Is(err, os.ErrNotExist) {
		return base, nil
	}
	if err != nil {
		return "", err
	}
	version, err := strconv.ParseInt(strings.TrimSpace(string(data)), 10, 64)
	if err != nil || version < 1 {
		return "", fmt.Errorf("invalid snapshot pointer for %s", base)
	}
	return SnapshotPath(base, version), nil
}

//go:embed sqlite/copy.sql
var copySnapshot string

//go:embed sqlite/validate.sql
var validateSnapshot string

func Publish(ctx context.Context, db *sql.DB, base string, version int64) error {
	path := SnapshotPath(base, version)
	if _, err := db.ExecContext(ctx, copySnapshot, path); err != nil {
		return err
	}
	return activate(ctx, base, version)
}

func Activate(ctx context.Context, base string, version int64) error {
	unlock, err := Lock(filepath.Dir(base))
	if err != nil {
		return err
	}
	defer unlock()
	return activate(ctx, base, version)
}

func activate(ctx context.Context, base string, version int64) error {
	db, err := Open(SnapshotPath(base, version), true)
	if err != nil {
		return err
	}
	defer db.Close()
	var valid bool
	if err = db.QueryRowContext(ctx, validateSnapshot, SchemaVersion, version).Scan(&valid); err != nil {
		return err
	}
	if !valid || version < 1 {
		return fmt.Errorf("empty or incompatible snapshot %d", version)
	}
	if err = ctx.Err(); err != nil {
		return err
	}
	return AtomicWrite(base+".current", []byte(fmt.Sprintln(version)))
}

func AtomicWrite(path string, data []byte) error {
	if err := os.MkdirAll(filepath.Dir(path), 0755); err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(path), ".pending-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, err = f.Write(data)
	if closeErr := f.Close(); err != nil {
		return err
	} else if closeErr != nil {
		return closeErr
	}
	return os.Rename(f.Name(), path)
}
