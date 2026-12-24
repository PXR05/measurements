package ingest_test

import (
	"context"
	"errors"
	"net/http"
	"path/filepath"
	"strings"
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
				w.WriteHeader(http.StatusBadRequest)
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

func TestPublishPartialAndResume(t *testing.T) {
	var attempts atomic.Int32
	o := testfixture.Source(t, func(w http.ResponseWriter, r *http.Request) bool {
		if r.URL.Path == "/data/other L.txt" && attempts.Add(1) == 1 {
			w.WriteHeader(http.StatusBadRequest)
			return true
		}
		return false
	})
	ctx := t.Context()
	if _, err := ingest.Seed(ctx, o); err == nil {
		t.Fatal("expected interrupted import")
	}
	v, err := ingest.PublishPartial(ctx, o.DataDir)
	if err != nil || v != 1 {
		t.Fatal(v, err)
	}
	if _, err := ingest.PublishPartial(ctx, o.DataDir); err == nil {
		t.Fatal("replaced an existing snapshot")
	}
	other := o
	other.Phone = "aria"
	if _, err := ingest.Seed(ctx, other); err == nil {
		t.Fatal("lost original import scope")
	}
	stats, err := ingest.Seed(ctx, o)
	if err != nil || stats.Reused != 1 || stats.Measurements != 1 {
		t.Fatal(stats, err)
	}
	base := filepath.Join(o.DataDir, "measurements.sqlite")
	if path, err := storage.Current(base); err != nil || path != storage.SnapshotPath(base, 2) {
		t.Fatal(path, err)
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
	if s, err := ingest.Seed(ctx, o); err != nil || s.Failures != 1 || s.Measurements != 0 {
		t.Fatalf("malformed refresh should be skipped as an issue: stats=%+v err=%v", s, err)
	}
	if _, err := ingest.Seed(ctx, o); err != nil {
		t.Fatal(err)
	}
	if first.Load() != 3 || second.Load() != 3 {
		t.Fatal(first.Load(), second.Load())
	}
}

func TestMalformedMeasurementIsRecordedAsIssue(t *testing.T) {
	o := testfixture.Source(t, func(w http.ResponseWriter, r *http.Request) bool {
		switch r.URL.Path {
		case "/data/aria L.txt":
			w.Write([]byte("* Measurement: Aria\n* Freq(Hz); SPL(dB); Phase(degrees)\n20; 80; -1.5\n500; 75; 0.5\n1000; 70; 2.5\n"))
			return true
		case "/data/other L.txt":
			w.Write([]byte("* Measurement: Other\n* broken export with no numeric rows\n"))
			return true
		}
		return false
	})
	s, err := ingest.Seed(t.Context(), o)
	if err != nil {
		t.Fatal(err)
	}
	if s.Measurements != 1 || s.Failures != 1 {
		t.Fatalf("stats: %+v", s)
	}
	base := filepath.Join(o.DataDir, "measurements.sqlite")
	db, err := storage.Open(base, true)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var measurements, issues int
	var runStatus, issueMessage string
	if err = db.QueryRow(`SELECT COUNT(*) FROM current_measurements`).Scan(&measurements); err != nil {
		t.Fatal(err)
	}
	if err = db.QueryRow(`SELECT status FROM runs ORDER BY id DESC LIMIT 1`).Scan(&runStatus); err != nil {
		t.Fatal(err)
	}
	if err = db.QueryRow(`SELECT COUNT(*), COALESCE(MAX(message), '') FROM issues`).Scan(&issues, &issueMessage); err != nil {
		t.Fatal(err)
	}
	if measurements != 1 || issues != 1 || runStatus != "complete_with_issues" || !strings.Contains(issueMessage, "no numeric measurement points") {
		t.Fatalf("measurements=%d issues=%d status=%q message=%q", measurements, issues, runStatus, issueMessage)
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

func TestForbiddenIsRecoverable(t *testing.T) {
	for _, path := range []string{"/data/aria L.txt", "/data/phone_book.json", "/config.js", "/registry"} {
		t.Run(path, func(t *testing.T) {
			var denied atomic.Bool
			denied.Store(true)
			o := testfixture.Source(t, func(w http.ResponseWriter, r *http.Request) bool {
				if denied.Load() && r.URL.Path == path {
					w.WriteHeader(http.StatusForbidden)
					return true
				}
				return false
			})
			stats, err := ingest.Seed(t.Context(), o)
			if err != nil || stats.Failures < 1 {
				t.Fatal(stats, err)
			}
			if path == "/data/aria L.txt" && stats.Measurements != 1 {
				t.Fatal("remaining download skipped", stats)
			}
			db, err := storage.Open(filepath.Join(o.DataDir, "measurements.sqlite"), true)
			if err != nil {
				t.Fatal(err)
			}
			var count int
			err = db.QueryRow("SELECT COUNT(*) FROM issues JOIN runs ON runs.id=issues.run_id WHERE runs.status='complete_with_issues' AND issues.message LIKE '%403%'").Scan(&count)
			db.Close()
			if err != nil || count != 1 {
				t.Fatal(count, err)
			}
			denied.Store(false)
			stats, err = ingest.Seed(t.Context(), o)
			if err != nil || stats.Measurements+stats.Reused < 2 {
				t.Fatal(stats, err)
			}
		})
	}
}
