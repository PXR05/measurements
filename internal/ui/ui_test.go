package ui

import (
	"bufio"
	"context"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func firstBuiltAsset(t *testing.T, ext string) string {
	t.Helper()
	entries, err := fs.ReadDir(assets, "assets/assets")
	if err != nil {
		t.Fatalf("read embedded assets: %v", err)
	}
	for _, e := range entries {
		if !e.IsDir() && strings.HasSuffix(e.Name(), ext) {
			return "/assets/" + e.Name()
		}
	}
	t.Fatalf("no embedded asset with suffix %s", ext)
	return ""
}

func TestHandlerSPAFallbackAndAssets(t *testing.T) {
	h := Handler()

	for _, p := range []string{"/", "/overview", "/explorer", "/models/foo%2Fbar", "/analysis/brands", "/manage/cache", "/help/methodology", "/does-not-exist"} {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, p, nil)
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("GET %s = %d, want 200", p, rec.Code)
		}
		if ct := rec.Header().Get("Content-Type"); !strings.Contains(ct, "text/html") {
			t.Fatalf("GET %s content-type = %q, want text/html", p, ct)
		}
		if !strings.Contains(rec.Body.String(), `/assets/`) {
			t.Fatalf("GET %s missing asset references", p)
		}
	}

	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/assets/does-not-exist.js", nil))
	if rec.Code != http.StatusNotFound {
		t.Fatalf("GET missing asset = %d, want 404", rec.Code)
	}

	fontRec := httptest.NewRecorder()
	h.ServeHTTP(fontRec, httptest.NewRequest(http.MethodGet, "/fonts/SpaceGrotesk-Variable.woff2", nil))
	if fontRec.Code != http.StatusOK || !strings.Contains(fontRec.Header().Get("Content-Type"), "font/woff2") {
		t.Fatalf("GET font = %d (%q)", fontRec.Code, fontRec.Header().Get("Content-Type"))
	}

	cssPath := firstBuiltAsset(t, ".css")
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, cssPath, nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Header().Get("Content-Type"), "text/css") {
		t.Fatalf("GET %s = %d (%q)", cssPath, rec.Code, rec.Header().Get("Content-Type"))
	}

	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/explorer", nil))
	if rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("POST /explorer = %d, want 405", rec.Code)
	}

	req := httptest.NewRequest(http.MethodGet, cssPath, nil)
	req.Header.Set("Accept-Encoding", "gzip")
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || rec.Header().Get("Content-Encoding") != "gzip" {
		t.Fatalf("GET gzipped %s = %d encoding=%q", cssPath, rec.Code, rec.Header().Get("Content-Encoding"))
	}
	etag := rec.Header().Get("ETag")
	if etag == "" {
		t.Fatalf("expected ETag on %s", cssPath)
	}
	req304 := httptest.NewRequest(http.MethodGet, cssPath, nil)
	req304.Header.Set("If-None-Match", etag)
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, req304)
	if rec.Code != http.StatusNotModified {
		t.Fatalf("expected 304 for matching ETag, got %d", rec.Code)
	}
}

func TestDevHandlerServesDiskAssetsAndInjectsReload(t *testing.T) {
	dir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(dir, "assets"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "index.html"), []byte(`<html><body><div id="app"></div></body></html>`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "assets", "app.js"), []byte("console.log('dev');"), 0o644); err != nil {
		t.Fatal(err)
	}

	h := DevHandler(dir)
	defer h.Close()

	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/explorer", nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Header().Get("Content-Type"), "text/html") {
		t.Fatalf("GET /explorer = %d (%q), want 200 text/html", rec.Code, rec.Header().Get("Content-Type"))
	}
	if !strings.Contains(rec.Body.String(), "/__ui/events") {
		t.Fatalf("dev index missing reload client: %s", rec.Body.String())
	}
	if got := rec.Header().Get("Cache-Control"); got != "no-store" {
		t.Fatalf("dev index Cache-Control = %q, want no-store", got)
	}

	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/assets/app.js", nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Header().Get("Content-Type"), "text/javascript") {
		t.Fatalf("GET asset = %d (%q), want 200 text/javascript", rec.Code, rec.Header().Get("Content-Type"))
	}
	if got := rec.Header().Get("Cache-Control"); got != "no-store" {
		t.Fatalf("dev asset Cache-Control = %q, want no-store", got)
	}
}

func TestDevHandlerLiveReload(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "index.html"), []byte("<html><body></body></html>"), 0o644); err != nil {
		t.Fatal(err)
	}
	h := DevHandler(dir)
	defer h.Close()
	srv := httptest.NewServer(h)
	defer srv.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, srv.URL+"/__ui/events", nil)
	if err != nil {
		t.Fatal(err)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if !strings.Contains(res.Header.Get("Content-Type"), "text/event-stream") {
		t.Fatalf("events Content-Type = %q", res.Header.Get("Content-Type"))
	}
	reader := bufio.NewReader(res.Body)
	if line, err := reader.ReadString('\n'); err != nil || !strings.Contains(line, "connected") {
		t.Fatalf("initial SSE line = %q, %v", line, err)
	}

	time.Sleep(200 * time.Millisecond)
	if err := os.WriteFile(filepath.Join(dir, "index.html"), []byte("<html><body>updated</body></html>"), 0o644); err != nil {
		t.Fatal(err)
	}
	for {
		line, err := reader.ReadString('\n')
		if err != nil {
			t.Fatalf("waiting for reload event: %v", err)
		}
		if strings.Contains(line, "event: reload") {
			return
		}
	}
}

func TestSnapshotHandlerInjectsFlagAndFallback(t *testing.T) {
	h := SnapshotHandler()
	for _, p := range []string{"/", "/overview", "/explorer"} {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, p, nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("GET %s = %d, want 200", p, rec.Code)
		}
		body := rec.Body.String()
		if !strings.Contains(body, "window.__MEASUREMENTS_SNAPSHOT__=true") {
			t.Fatalf("GET %s missing snapshot flag script", p)
		}
	}
}
