package api

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"measurements/internal/testfixture"
)

func TestGzipAndETagCaching(t *testing.T) {
	o := testfixture.Source(t, nil)
	live := seededAPI(t, o)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/dashboard", nil)
	req.Header.Set("Accept-Encoding", "gzip")
	w := httptest.NewRecorder()
	live.ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("dashboard status = %d: %s", w.Code, w.Body)
	}
	if got := w.Header().Get("Content-Encoding"); got != "gzip" {
		t.Fatalf("expected Content-Encoding: gzip, got %q", got)
	}
	etag := w.Header().Get("ETag")
	if etag == "" {
		t.Fatal("expected ETag header on dashboard")
	}
	if got := w.Header().Get("Cache-Control"); got == "" {
		t.Fatal("expected Cache-Control header on dashboard")
	}

	req304 := httptest.NewRequest(http.MethodGet, "/api/v1/dashboard", nil)
	req304.Header.Set("If-None-Match", etag)
	w304 := httptest.NewRecorder()
	live.ServeHTTP(w304, req304)
	if w304.Code != http.StatusNotModified {
		t.Fatalf("expected 304 Not Modified, got %d", w304.Code)
	}

	for _, rig := range []string{"711", "5128"} {
		qw := httptest.NewRecorder()
		live.ServeHTTP(qw, httptest.NewRequest(http.MethodGet, "/api/v1/quality?rig="+rig, nil))
		if qw.Code != http.StatusOK {
			t.Fatalf("quality rig=%s status=%d: %s", rig, qw.Code, qw.Body)
		}
	}
}
