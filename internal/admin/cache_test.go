package admin

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestCacheStatsAreCachedAndAuthProtected(t *testing.T) {
	dir := t.TempDir()
	cacheFile := filepath.Join(dir, "raw_cache", "objects", "sample.bin")
	if err := os.MkdirAll(filepath.Dir(cacheFile), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(cacheFile, []byte("hello world"), 0o644); err != nil {
		t.Fatal(err)
	}

	srv := New(Config{
		DataDir:  dir,
		DBPath:   filepath.Join(dir, "measurements.sqlite"),
		Username: "admin",
		Password: "secret",
	}, nil)

	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/admin/api/cache", nil))
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated GET /admin/api/cache = %d, want 401", rec.Code)
	}

	rec = httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/admin/api/cache/refresh", nil)
	req.Header.Set("X-Admin-Request", "1")
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated POST /admin/api/cache/refresh = %d, want 401", rec.Code)
	}

	loginReq := httptest.NewRequest(http.MethodPost, "/admin/api/session", nil)
	loginReq.Header.Set("Content-Type", "application/json")
	loginReq.Header.Set("X-Admin-Request", "1")
	loginRec := httptest.NewRecorder()
	srv.auth = newAuth()
	tok, err := srv.auth.create("admin", time.Hour)
	if err != nil {
		t.Fatal(err)
	}

	req = httptest.NewRequest(http.MethodGet, "/admin/api/cache", nil)
	req.AddCookie(&http.Cookie{Name: cookieName, Value: tok})
	rec = httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /admin/api/cache = %d (%s)", rec.Code, rec.Body.String())
	}
	_ = loginReq
	_ = loginRec

	var parsed cacheResponse
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		req = httptest.NewRequest(http.MethodGet, "/admin/api/cache", nil)
		req.AddCookie(&http.Cookie{Name: cookieName, Value: tok})
		rec = httptest.NewRecorder()
		srv.ServeHTTP(rec, req)
		if err := json.Unmarshal(rec.Body.Bytes(), &parsed); err != nil {
			t.Fatal(err)
		}
		if parsed.Initialized && !parsed.Refreshing {
			break
		}
		time.Sleep(25 * time.Millisecond)
	}
	if !parsed.Initialized || parsed.Data.Files != 1 || parsed.Data.Objects != 1 {
		t.Fatalf("unexpected cache summary: %+v", parsed)
	}

	req = httptest.NewRequest(http.MethodGet, "/admin/api/status", nil)
	req.AddCookie(&http.Cookie{Name: cookieName, Value: tok})
	rec = httptest.NewRecorder()
	srv.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /admin/api/status = %d", rec.Code)
	}
	var st struct {
		CacheMeta struct {
			Initialized bool `json:"initialized"`
		} `json:"cache_meta"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &st); err != nil {
		t.Fatal(err)
	}
	if !st.CacheMeta.Initialized {
		t.Fatalf("expected cache_meta.initialized=true in status response")
	}
}
