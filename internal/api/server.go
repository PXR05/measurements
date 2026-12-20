package api

import (
	"database/sql"
	_ "embed"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"unicode/utf8"
)

//go:embed openapi.yaml
var spec []byte

type API struct {
	db      *sql.DB
	mux     *http.ServeMux
	mu      sync.Mutex
	index   *catalogIndex
	configs sync.Map
}

func newAPI(db *sql.DB) *API {
	a := &API{db: db, mux: http.NewServeMux()}
	a.routes()
	return a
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
			writeJSON(w, http.StatusOK, data)
		})
	}
	register("brands", a.Brands)
	register("brands/{id}", a.List)
	register("sources", a.Sources)
	register("iems", a.List)
	register("iems/{id}", a.Detail)
	register("iems/{id}/similar", a.Similar)
	register("measurements", a.Measurements)
	register("measurements/{id}", a.Measurements)
	register("measurements/{id}/points", a.Points)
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
		writeJSON(w, 200, map[string]any{"version": "v1", "routes": routes})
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
	data, err := json.Marshal(value)
	if err != nil {
		log.Printf("encode JSON: %v", err)
		status = http.StatusInternalServerError
		data = []byte(`{"error":{"code":"internal_error","message":"internal server error"}}`)
	}

	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_, _ = w.Write(append(data, '\n'))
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
