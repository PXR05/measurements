package api

import (
	"bufio"
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"measurements/internal/ingest"
	"measurements/internal/storage"
	"measurements/internal/testfixture"
)

func TestPublishAndRollback(t *testing.T) {
	var mode atomic.Int32
	o := testfixture.Source(t, func(w http.ResponseWriter, r *http.Request) bool {
		if r.URL.Path != "/data/aria L.txt" {
			return false
		}
		switch mode.Load() {
		case 1:
			w.WriteHeader(http.StatusBadRequest)
		case 2:
			fmt.Fprintln(w, "20 99")
		default:
			return false
		}
		return true
	})
	ctx := t.Context()
	base := filepath.Join(o.DataDir, "measurements.sqlite")
	if _, err := ingest.Seed(ctx, o); err != nil {
		t.Fatal(err)
	}
	l, err := OpenLive(ctx, base)
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	check := func(want string) {
		t.Helper()
		if err := l.reload(ctx); err != nil {
			t.Fatal(err)
		}
		if body := get(t, l, "measurements?brand=moondrop", 200); !strings.Contains(body, want) {
			t.Fatal(body)
		}
	}
	check(`"point_count":24`)
	o.Refresh = true
	mode.Store(1)
	if _, err = ingest.Seed(ctx, o); err == nil {
		t.Fatal("expected failure")
	}
	check(`"point_count":24`)
	mode.Store(2)
	s, err := ingest.Seed(ctx, o)
	if err != nil || s.Measurements != 1 {
		t.Fatal(s, err)
	}
	if body := get(t, l, "measurements?brand=moondrop", 200); !strings.Contains(body, `"point_count":24`) {
		t.Fatal("old snapshot changed")
	}
	var wg sync.WaitGroup
	for range 4 {
		wg.Go(func() {
			for range 10 {
				w := httptest.NewRecorder()
				l.ServeHTTP(w, httptest.NewRequest("GET", "/api/v1/iems?measured=true", nil))
				if w.Code != 200 || !strings.Contains(w.Body.String(), `"total":2`) {
					t.Errorf("during switch: %s", w.Body)
				}
			}
		})
	}
	defer wg.Wait()
	check(`"point_count":1`)
	if err = storage.Activate(ctx, base, 1); err != nil {
		t.Fatal(err)
	}
	check(`"point_count":24`)
}

func TestEventsStreamDoesNotBlockReload(t *testing.T) {
	o := testfixture.Source(t, nil)
	live := seededAPI(t, o)
	srv := httptest.NewServer(live)
	defer srv.Close()

	reqCtx, cancel := context.WithCancel(t.Context())
	defer cancel()
	req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, srv.URL+"/api/v1/events", nil)
	if err != nil {
		t.Fatal(err)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("events status: %d", resp.StatusCode)
	}
	reader := bufio.NewReader(resp.Body)
	readFrame := func() string {
		t.Helper()
		done := make(chan string, 1)
		go func() {
			var b strings.Builder
			for {
				line, err := reader.ReadString('\n')
				if err != nil {
					done <- b.String()
					return
				}
				b.WriteString(line)
				if line == "\n" {
					done <- b.String()
					return
				}
			}
		}()
		select {
		case frame := <-done:
			return frame
		case <-time.After(3 * time.Second):
			t.Fatal("timed out waiting for event frame")
			return ""
		}
	}

	if frame := readFrame(); !strings.Contains(frame, "event: hello") {
		t.Fatalf("expected hello frame, got %q", frame)
	}
	base := filepath.Join(o.DataDir, "measurements.sqlite")
	if _, err := republishWithFirstRename(t, base, o.DataDir, "Aria 2 Live"); err != nil {
		t.Fatal(err)
	}
	reloaded := make(chan error, 1)
	go func() { reloaded <- live.reload(t.Context()) }()
	select {
	case err := <-reloaded:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("snapshot reload blocked while an event stream is open")
	}
	frame := readFrame()
	if !strings.Contains(frame, "event: snapshot") || !strings.Contains(frame, `"version":`) {
		t.Fatalf("expected snapshot frame after reload, got %q", frame)
	}
}
