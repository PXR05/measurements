package api

import (
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

var bounds = [...]float64{.001, .005, .01, .025, .05, .1, .25, .5, 1, 5}

type histogram struct {
	buckets [len(bounds)]uint64
	count   uint64
	sum     float64
}

type metrics struct {
	mu        sync.Mutex
	requests  map[string]uint64
	durations map[string]histogram
	active    atomic.Int64
}

type response struct {
	http.ResponseWriter
	status int
}

func (w *response) WriteHeader(status int) {
	if w.status == 0 {
		w.status = status
	}
	w.ResponseWriter.WriteHeader(status)
}

func (w *response) Write(b []byte) (int, error) {
	if w.status == 0 {
		w.status = 200
	}
	return w.ResponseWriter.Write(b)
}

func (w *response) Flush() {
	if f, ok := w.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

func (w *response) Unwrap() http.ResponseWriter { return w.ResponseWriter }

func WithMetrics(next http.Handler, log *slog.Logger) http.Handler {
	m := metrics{requests: map[string]uint64{}, durations: map[string]histogram{}}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/metrics" && (r.Method == "GET" || r.Method == "HEAD") {
			m.scrape(w)
			return
		}
		start := time.Now()
		m.active.Add(1)
		defer m.active.Add(-1)
		out := &response{ResponseWriter: w}
		next.ServeHTTP(out, r)
		seconds := time.Since(start).Seconds()
		route, ok := strings.CutPrefix(r.Pattern, "GET ")
		if !ok {
			route = "unmatched"
		}
		method := r.Method
		if method != "GET" && method != "HEAD" {
			method = "OTHER"
		}
		key := fmt.Sprintf(`route=%q,method=%q,status="%d"`, route, method, out.status)
		m.mu.Lock()
		m.requests[key]++
		h := m.durations[route]
		h.count++
		h.sum += seconds
		for i, limit := range bounds {
			if seconds <= limit {
				h.buckets[i]++
			}
		}
		m.durations[route] = h
		m.mu.Unlock()
		log.Info("http request", "method", method, "route", route, "status", out.status, "duration_ms", seconds*1000)
	})
}

func (m *metrics) scrape(w http.ResponseWriter) {
	var b strings.Builder
	fmt.Fprintf(&b, "# TYPE measurements_http_in_flight gauge\nmeasurements_http_in_flight %d\n", m.active.Load())
	m.mu.Lock()
	b.WriteString("# TYPE measurements_http_requests_total counter\n")
	for labels, count := range m.requests {
		fmt.Fprintf(&b, "measurements_http_requests_total{%s} %d\n", labels, count)
	}
	const name = "measurements_http_duration_seconds"
	b.WriteString("# TYPE " + name + " histogram\n")
	for route, h := range m.durations {
		for i, limit := range bounds {
			fmt.Fprintf(&b, name+"_bucket{route=%q,le=\"%g\"} %d\n", route, limit, h.buckets[i])
		}
		fmt.Fprintf(&b, name+"_bucket{route=%q,le=\"+Inf\"} %d\n", route, h.count)
		fmt.Fprintf(&b, name+"_sum{route=%q} %g\n", route, h.sum)
		fmt.Fprintf(&b, name+"_count{route=%q} %d\n", route, h.count)
	}
	m.mu.Unlock()
	w.Header().Set("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
	fmt.Fprint(w, b.String())
}
