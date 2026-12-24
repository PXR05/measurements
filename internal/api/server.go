package api

import (
	"context"
	"database/sql"
	_ "embed"
	"errors"
	"log"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"unicode/utf8"

	"measurements/internal/realtime"
)

//go:embed openapi.yaml
var spec []byte

type API struct {
	db        *sql.DB
	mux       *http.ServeMux
	indexMu   sync.Mutex
	index     *catalogIndex
	dataMu    sync.Mutex
	data      *analyticsData
	qualityMu sync.Mutex
	quality   map[string]*qualityReport
	respMu    sync.RWMutex
	respCache map[string]*cachedResponse
	configs   sync.Map
	hub       *realtime.Hub
	basePath  string
	snapshotV int64

	warmCancel context.CancelFunc
	warmDone   chan struct{}
	closeOnce  sync.Once
}

func newAPI(db *sql.DB, hub *realtime.Hub, basePath string, version int64) *API {
	if hub == nil {
		hub = realtime.NewHub()
	}
	a := &API{db: db, mux: http.NewServeMux(), hub: hub, basePath: basePath, snapshotV: version}
	a.routes()
	return a
}

func (a *API) startWarm() {
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	a.warmCancel = cancel
	a.warmDone = done
	go func() {
		defer close(done)
		if _, err := a.loadAnalytics(ctx); err != nil {
			return
		}
		if ctx.Err() != nil {
			return
		}
		dashReq, _ := http.NewRequestWithContext(ctx, http.MethodGet, "/api/v1/dashboard", nil)
		if data, err := a.Dashboard(dashReq); err == nil {
			if entry, err := encodeJSONResponse(a.snapshotV, "dashboard", data); err == nil {
				a.storeCachedEntry("dashboard", entry)
			}
		}
		if ctx.Err() != nil {
			return
		}
		libReq, _ := http.NewRequestWithContext(ctx, http.MethodGet, "/api/v1/library?rig=711", nil)
		if data, err := a.Library(libReq); err == nil {
			if entry, err := encodeJSONResponse(a.snapshotV, "library:711", data); err == nil {
				a.storeCachedEntry("library:711", entry)
			}
		}
	}()
}

func (a *API) Close() error {
	var err error
	a.closeOnce.Do(func() {
		if a.warmCancel != nil {
			a.warmCancel()
		}
		if a.warmDone != nil {
			<-a.warmDone
		}
		err = a.db.Close()
	})
	return err
}

func (a *API) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("X-Content-Type-Options", "nosniff")
	if len(r.URL.RawQuery) > 8192 {
		writeError(w, r, invalid("query string must not exceed 8192 bytes"))
		return
	}

	if decoded, err := url.QueryUnescape(r.URL.RawQuery); err != nil || !utf8.ValidString(decoded) || strings.ContainsAny(decoded, "\x00") || strings.Contains(r.URL.RawQuery, ";") {
		writeError(w, r, invalid("malformed query string"))
		return
	}

	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		writeError(w, r, &requestError{Status: 405, Message: "method not allowed"})
		return
	}

	a.mux.ServeHTTP(w, r)
}

func (a *API) routes() {
	var routes []string
	register := func(path string, fn func(*http.Request) (any, error)) {
		pattern := "GET /api/v1/" + path
		routes = append(routes, pattern)
		a.mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			data, err := fn(r)
			if err != nil {
				writeError(w, r, err)
				return
			}
			writeJSONForRequest(w, r, http.StatusOK, data)
		})
	}
	registerCached := func(path string, keyFn func(*http.Request) string, fn func(*http.Request) (any, error)) {
		pattern := "GET /api/v1/" + path
		routes = append(routes, pattern)
		a.mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			key := keyFn(r)
			if key == "" {
				data, err := fn(r)
				if err != nil {
					writeError(w, r, err)
					return
				}
				writeJSONForRequest(w, r, http.StatusOK, data)
				return
			}
			a.serveCachedJSON(w, r, key, fn)
		})
	}

	register("brands", a.Brands)
	register("brands/{id}", a.List)
	register("sources", a.Sources)
	register("iems", a.List)
	register("iems/{id}", a.Detail)
	registerCached("library", func(r *http.Request) string {
		if r.URL.Query().Get("rig") == "711" && len(r.URL.Query()) == 1 {
			return "library:711"
		}
		if r.URL.Query().Get("rig") == "5128" && len(r.URL.Query()) == 1 {
			return "library:5128"
		}
		return ""
	}, a.Library)
	registerCached("quality", func(r *http.Request) string {
		if r.URL.Query().Get("rig") == "711" && len(r.URL.Query()) == 1 {
			return "quality:711"
		}
		if r.URL.Query().Get("rig") == "5128" && len(r.URL.Query()) == 1 {
			return "quality:5128"
		}
		return ""
	}, a.Quality)
	register("iems/{id}/traces", a.Traces)
	register("iems/{id}/similar", a.Similar)
	register("measurements", a.Measurements)
	register("measurements/{id}", a.Measurements)
	register("measurements/{id}/points", a.Points)
	registerCached("dashboard", func(r *http.Request) string {
		if len(r.URL.Query()) == 0 {
			return "dashboard"
		}
		return ""
	}, a.Dashboard)
	registerCached("analytics", func(r *http.Request) string {
		return "analytics:" + r.URL.RawQuery
	}, a.Analytics)
	for _, ep := range []struct {
		path string
		fn   http.HandlerFunc
	}{
		{"analytics/brands", a.handleAnalyticsBrands},
		{"analytics/sources", a.handleAnalyticsSources},
		{"analytics/alternatives", a.handleAnalyticsAlternatives},
		{"analytics/spread", a.handleAnalyticsSpread},
		{"analytics/outliers", a.handleAnalyticsOutliers},
	} {
		pattern := "GET /api/v1/" + ep.path
		routes = append(routes, pattern)
		a.mux.HandleFunc(pattern, ep.fn)
	}
	routes = append(routes, "GET /api/v1/events")
	a.mux.HandleFunc("GET /api/v1/events", a.Events)
	const raw = "GET /api/v1/measurements/{id}/raw"
	routes = append(routes, raw)
	a.mux.HandleFunc(raw, func(w http.ResponseWriter, r *http.Request) {
		if err := a.Raw(w, r); err != nil {
			writeError(w, r, err)
		}
	})
	a.mux.HandleFunc("GET /api/v1/{$}", func(w http.ResponseWriter, r *http.Request) {
		if err := validateOnlyKeys(r.URL.Query()); err != nil {
			writeError(w, r, err)
			return
		}
		writeJSONForRequest(w, r, 200, map[string]any{"version": "v1", "routes": routes})
	})
	a.mux.HandleFunc("GET /openapi.yaml", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/yaml")
		w.Write(spec)
	})
	a.mux.HandleFunc("GET /health", a.health)
	a.mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) { writeError(w, r, sql.ErrNoRows) })
}

func (a *API) health(w http.ResponseWriter, r *http.Request) {
	if err := validateOnlyKeys(r.URL.Query()); err != nil {
		writeError(w, r, err)
		return
	}
	if err := a.db.PingContext(r.Context()); err != nil {
		writeError(w, r, err)
		return
	}

	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	writeJSONForRequest(w, nil, status, value)
}

func writeError(w http.ResponseWriter, r *http.Request, err error) {
	status, code, message := http.StatusInternalServerError, "internal_error", "internal server error"

	var input *requestError
	switch {
	case errors.As(err, &input):
		status, message = input.Status, input.Message
		code = "invalid_request"
		if status == http.StatusMethodNotAllowed {
			code = "method_not_allowed"
		}
	case errors.Is(err, sql.ErrNoRows):
		status = http.StatusNotFound
		code = "not_found"
		message = "record or endpoint not found"
	default:
		log.Printf("%s %s: %v", r.Method, r.URL.Path, err)
	}

	writeJSON(w, status, map[string]any{"error": map[string]string{"code": code, "message": message}})
}
