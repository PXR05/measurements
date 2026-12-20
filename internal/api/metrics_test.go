package api

import (
	"bytes"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestRequestMetrics(t *testing.T) {
	var logs bytes.Buffer
	mux := http.NewServeMux()
	mux.HandleFunc("GET /items/{id}", func(w http.ResponseWriter, r *http.Request) { http.Error(w, "missing", 404) })
	h := WithMetrics(mux, slog.New(slog.NewJSONHandler(&logs, nil)))
	request := func(path string) string {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		return w.Body.String()
	}
	request("/items/private?q=secret")
	request("/items/other")
	text := request("/metrics")
	for _, want := range []string{
		`measurements_http_requests_total{route="/items/{id}",method="GET",status="404"} 2`,
		`measurements_http_duration_seconds_bucket{route="/items/{id}",le="+Inf"} 2`,
		"measurements_http_in_flight 0",
	} {
		if !strings.Contains(text, want) {
			t.Fatalf("missing %s in %s", want, text)
		}
	}
	if !strings.Contains(logs.String(), `"status":404`) {
		t.Fatal(logs.String())
	}
	for _, s := range []string{"secret", "private", "/metrics"} {
		if strings.Contains(text+logs.String(), s) {
			t.Fatalf("unexpected %q in telemetry", s)
		}
	}
}
