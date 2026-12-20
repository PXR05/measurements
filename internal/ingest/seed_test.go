package ingest_test

import (
	"context"
	"errors"
	"net/http"
	"path/filepath"
	"sync/atomic"
	"testing"

	"measurements/internal/ingest"
	"measurements/internal/storage"
	"measurements/internal/testfixture"
)

func TestResume(t *testing.T) {
	var first, second atomic.Int32
	o := testfixture.Source(t, func(w http.ResponseWriter, r *http.Request) bool {
		switch r.URL.Path {
		case "/data/aria L.txt":
			first.Add(1)
		case "/data/other L.txt":
			if second.Add(1) == 1 {
				w.WriteHeader(403)
				return true
			}
		}
		return false
	})
	ctx := t.Context()
	base := filepath.Join(o.DataDir, "measurements.sqlite")
	if _, err := ingest.Seed(ctx, o); err == nil {
		t.Fatal("expected interrupted import")
	}
	if path, err := storage.Current(base); err != nil || path != base {
		t.Fatal(path, err)
	}
	other := o
	other.Phone = "aria"
	if _, err := ingest.Seed(ctx, other); err == nil {
		t.Fatal("different filter published partial work")
	}
	s, err := ingest.Seed(ctx, o)
	if err != nil {
		t.Fatal(err)
	}
	if first.Load() != 1 || second.Load() != 2 || s.Measurements != 1 || s.Reused != 1 {
		t.Fatal(s, first.Load(), second.Load())
	}
	writer, err := storage.Open(base, false)
	if err != nil {
		t.Fatal(err)
	}
	_, err = writer.Exec(testfixture.GuardPhones)
	writer.Close()
	if err != nil {
		t.Fatal(err)
	}
	o.Offline = true
	s, err = ingest.Seed(ctx, o)
	if err != nil || s.Measurements != 0 || s.Reused != 2 {
		t.Fatal(s, err)
	}
	if path, err := storage.Current(base); err != nil || path != storage.SnapshotPath(base, 1) {
		t.Fatal(path, err)
	}
	db, err := storage.Open(base, true)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var count int
	if err = db.QueryRow(testfixture.PointCount).Scan(&count); err != nil || count != 48 {
		t.Fatal(count, err)
	}
}

func TestRefresh(t *testing.T) {
	var checks atomic.Int32
	o := testfixture.Source(t, func(w http.ResponseWriter, r *http.Request) bool {
		if r.URL.Path != "/data/aria L.txt" {
			return false
		}
		if r.Header.Get("If-None-Match") == `"v1"` {
			checks.Add(1)
			w.WriteHeader(304)
			return true
		}
		w.Header().Set("ETag", `"v1"`)
		return false
	})
	if _, err := ingest.Seed(t.Context(), o); err != nil {
		t.Fatal(err)
	}
	o.Refresh = true
	s, err := ingest.Seed(t.Context(), o)
	if err != nil || checks.Load() != 1 || s.Measurements != 0 || s.Reused != 2 {
		t.Fatal(s, err, checks.Load())
	}
}

func TestIncrementalSelection(t *testing.T) {
	o := testfixture.Source(t, nil)
	o.Phone = "aria-2"
	first, err := ingest.Seed(t.Context(), o)
	if err != nil || first.Measurements != 1 {
		t.Fatal(first, err)
	}
	o.Phone = ""
	second, err := ingest.Seed(t.Context(), o)
	if err != nil || second.Measurements != 1 || second.Reused != 1 {
		t.Fatal(second, err)
	}
}

func TestResumeRefresh(t *testing.T) {
	var first, second atomic.Int32
	o := testfixture.Source(t, func(w http.ResponseWriter, r *http.Request) bool {
		switch r.URL.Path {
		case "/data/aria L.txt":
			first.Add(1)
		case "/data/other L.txt":
			if second.Add(1) == 2 {
				w.Write([]byte("invalid"))
				return true
			}
		}
		return false
	})
	ctx := t.Context()
	if _, err := ingest.Seed(ctx, o); err != nil {
		t.Fatal(err)
	}
	o.Refresh = true
	if _, err := ingest.Seed(ctx, o); err == nil {
		t.Fatal("accepted invalid recording")
	}
	if _, err := ingest.Seed(ctx, o); err != nil {
		t.Fatal(err)
	}
	if first.Load() != 2 || second.Load() != 3 {
		t.Fatal(first.Load(), second.Load())
	}
}

func TestCancelledSeed(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	var requests atomic.Int32
	o := testfixture.Source(t, func(w http.ResponseWriter, r *http.Request) bool {
		if r.URL.Path == "/data/other L.txt" && requests.Add(1) == 1 {
			cancel()
			return true
		}
		return false
	})
	if _, err := ingest.Seed(ctx, o); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
	s, err := ingest.Seed(t.Context(), o)
	if err != nil || s.Measurements+s.Reused != 2 {
		t.Fatal(s, err)
	}
}
