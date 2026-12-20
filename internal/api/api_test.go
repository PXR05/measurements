package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"measurements/internal/ingest"
	"measurements/internal/testfixture"
)

func get(t *testing.T, h http.Handler, path string, status int) string {
	t.Helper()
	w := httptest.NewRecorder()
	h.ServeHTTP(w, httptest.NewRequest("GET", "/api/v1/"+path, nil))
	if w.Code != status {
		t.Fatalf("%s: %d %s", path, w.Code, w.Body)
	}
	return w.Body.String()
}

func seededAPI(t testing.TB, o ingest.Options) *Live {
	t.Helper()
	if _, err := ingest.Seed(t.Context(), o); err != nil {
		t.Fatal(err)
	}
	live, err := OpenLive(t.Context(), filepath.Join(o.DataDir, "measurements.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { live.Close() })
	return live
}

func getJSON[T any](t *testing.T, h http.Handler, path string) T {
	t.Helper()
	var result T
	if err := json.Unmarshal([]byte(get(t, h, path, 200)), &result); err != nil {
		t.Fatalf("%s: %v", path, err)
	}
	return result
}

func single[T any](t *testing.T, data []T) T {
	t.Helper()
	if len(data) != 1 {
		t.Fatalf("expected one item, got %d", len(data))
	}
	return data[0]
}

func TestInvalidRequests(t *testing.T) {
	live := seededAPI(t, testfixture.Source(t, nil))
	similar := "iems/" + single(t, getJSON[Page[IEM]](t, live, "iems?limit=1").Data).ID + "/similar?"
	for _, path := range []string{
		"brands?q=x&q=y", "brands?limit=0", "sources?rig=bad", "iems?matches=21", "iems?min_price=NaN", "iems?order=invalid",
		"measurements?sort=bad", "measurements?min_points=abc", "measurements?limit=201", "measurements?offset=10000001",
		"measurements/1/points?min_frequency=20&max_frequency=1", similar + "cheaper=1", similar + "max_distance=Inf",
	} {
		get(t, live, path, 400)
	}
	for _, suffix := range []string{"", "/points", "/points?normalized=true", "/raw"} {
		get(t, live, "measurements/999"+suffix, 404)
	}
}

func BenchmarkAPI(b *testing.B) {
	live := seededAPI(b, testfixture.Source(b, nil))
	w := httptest.NewRecorder()
	live.ServeHTTP(w, httptest.NewRequest("GET", "/api/v1/iems?limit=1", nil))
	var first struct{ Data []struct{ ID string } }
	if err := json.Unmarshal(w.Body.Bytes(), &first); err != nil || len(first.Data) == 0 {
		b.Fatal(w.Body)
	}
	for name, path := range map[string]string{
		"list":       "/api/v1/iems",
		"fuzzy":      "/api/v1/brands?q=moondorp",
		"points":     "/api/v1/measurements/1/points?normalized=true",
		"recordings": "/api/v1/measurements?brand=moondrop&channel=L",
		"range":      "/api/v1/measurements/1/points?sort=frequency&min_frequency=20&max_frequency=1000",
		"detail":     "/api/v1/iems/" + first.Data[0].ID,
		"similar":    "/api/v1/iems/" + first.Data[0].ID + "/similar",
	} {
		b.Run(name, func(b *testing.B) {
			req := httptest.NewRequest("GET", path, nil)
			b.ReportAllocs()
			for b.Loop() {
				w := httptest.NewRecorder()
				live.ServeHTTP(w, req)
				if w.Code != 200 {
					b.Fatal(w.Code)
				}
			}
		})
	}
}
