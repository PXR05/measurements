package storage

import (
	"context"
	"database/sql"
	_ "embed"
	"fmt"
	"net/url"
	"path/filepath"
	"strings"

	_ "modernc.org/sqlite"

	"measurements/internal/storage/dbgen"
)

const SchemaVersion = 3

//go:embed schema.sql
var schema string

func Open(path string, readOnly bool) (*sql.DB, error) {
	absolute, err := filepath.Abs(path)
	if err != nil {
		return nil, err
	}

	name := filepath.ToSlash(absolute)
	if !strings.HasPrefix(name, "/") {
		name = "/" + name
	}

	dsn := url.URL{Scheme: "file", Path: name}
	options := dsn.Query()
	if readOnly {
		options.Set("mode", "ro")
		options.Add("_pragma", "mmap_size(67108864)")
	}
	options.Add("_pragma", "busy_timeout(5000)")
	options.Add("_pragma", "foreign_keys(ON)")

	dsn.RawQuery = options.Encode()

	return sql.Open("sqlite", dsn.String())
}

//go:embed sqlite/populate.sql
var populate string

//go:embed sqlite/writer.sql
var writer string

//go:embed sqlite/upgrade.sql
var upgrade string

//go:embed sqlite/metadata.sql
var metadata string

func Metadata(ctx context.Context, db dbgen.DBTX) (version int, working bool, err error) {
	err = db.QueryRowContext(ctx, metadata).Scan(&version, &working)
	return
}

func InitSchema(ctx context.Context, db *sql.DB) error {
	if _, err := db.ExecContext(ctx, writer); err != nil {
		return err
	}
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	version, _, err := Metadata(ctx, tx)
	if err != nil {
		return err
	}
	if version > SchemaVersion {
		return fmt.Errorf("database schema %d is newer than supported version %d", version, SchemaVersion)
	}
	if version == 1 {
		if _, err = tx.ExecContext(ctx, upgrade); err != nil {
			return err
		}
	}
	if _, err = tx.ExecContext(ctx, schema); err != nil {
		return err
	}
	if version == 1 {
		if err = rebuild(ctx, tx); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func RefreshCatalog(ctx context.Context, db *sql.DB) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err = rebuild(ctx, tx); err != nil {
		return err
	}
	return tx.Commit()
}

func rebuild(ctx context.Context, tx *sql.Tx) error {
	q := dbgen.New(tx)
	if err := q.ClearCatalog(ctx); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, populate); err != nil {
		return err
	}
	if err := refreshAnalytics(ctx, tx); err != nil {
		return err
	}
	if err := q.PopulateRecordings(ctx); err != nil {
		return err
	}
	return q.AdvanceCatalog(ctx)
}

func Each(ctx context.Context, db dbgen.DBTX, query string, scan func(*sql.Rows) error, args ...any) error {
	rows, err := db.QueryContext(ctx, query, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		if err := scan(rows); err != nil {
			return err
		}
	}
	return rows.Err()
}
