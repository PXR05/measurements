package storage_test

import (
	"os"
	"path/filepath"
	"testing"

	"measurements/internal/ingest"
	"measurements/internal/storage"
	"measurements/internal/testfixture"
)

func TestInvalidSnapshotKeepsCurrent(t *testing.T) {
	ctx := t.Context()
	o := testfixture.Source(t, nil)
	if _, err := ingest.Seed(ctx, o); err != nil {
		t.Fatal(err)
	}
	base := filepath.Join(o.DataDir, "measurements.sqlite")
	if err := os.WriteFile(storage.SnapshotPath(base, 2), []byte("invalid"), 0600); err != nil {
		t.Fatal(err)
	}
	for _, v := range []int64{0, 2, 3} {
		if err := storage.Activate(ctx, base, v); err == nil {
			t.Fatalf("accepted version %d", v)
		}
		if path, err := storage.Current(base); err != nil || path != storage.SnapshotPath(base, 1) {
			t.Fatal(path, err)
		}
	}
}

func TestRefreshRollsBack(t *testing.T) {
	ctx := t.Context()
	o := testfixture.Source(t, nil)
	if _, err := ingest.Seed(ctx, o); err != nil {
		t.Fatal(err)
	}
	db, err := storage.Open(filepath.Join(o.DataDir, "measurements.sqlite"), false)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err = db.Exec(testfixture.FailCatalog); err != nil {
		t.Fatal(err)
	}
	if err = storage.RefreshCatalog(ctx, db); err == nil {
		t.Fatal("refresh succeeded")
	}
	var version, count int
	if err = db.QueryRow(testfixture.CatalogState).Scan(&version, &count); err != nil || version != 1 || count != 2 {
		t.Fatal(version, count, err)
	}
}
