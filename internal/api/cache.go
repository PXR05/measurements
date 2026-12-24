package api

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"strings"
)

const maxCachedResponses = 32

type cachedResponse struct {
	raw  []byte
	gz   []byte
	etag string
}

func acceptsGzip(r *http.Request) bool {
	return strings.Contains(r.Header.Get("Accept-Encoding"), "gzip")
}

func gzipBytes(raw []byte) []byte {
	var buf bytes.Buffer
	zw, err := gzip.NewWriterLevel(&buf, gzip.DefaultCompression)
	if err != nil {
		return nil
	}
	if _, err := zw.Write(raw); err != nil {
		_ = zw.Close()
		return nil
	}
	if err := zw.Close(); err != nil {
		return nil
	}
	return buf.Bytes()
}

func encodeJSONResponse(version int64, key string, value any) (*cachedResponse, error) {
	raw, err := json.Marshal(value)
	if err != nil {
		return nil, err
	}
	raw = append(raw, '\n')
	var gz []byte
	if len(raw) >= 1024 {
		gz = gzipBytes(raw)
	}
	return &cachedResponse{
		raw:  raw,
		gz:   gz,
		etag: fmt.Sprintf(`"v%d-%s"`, version, key),
	}, nil
}

func (a *API) cachedEntry(key string) *cachedResponse {
	a.respMu.RLock()
	entry := a.respCache[key]
	a.respMu.RUnlock()
	return entry
}

func (a *API) storeCachedEntry(key string, entry *cachedResponse) {
	a.respMu.Lock()
	if a.respCache == nil {
		a.respCache = map[string]*cachedResponse{}
	}
	if _, exists := a.respCache[key]; exists || len(a.respCache) < maxCachedResponses {
		a.respCache[key] = entry
	}
	a.respMu.Unlock()
}

func etagMatches(header, etag string) bool {
	if header == "" || etag == "" {
		return false
	}
	for _, part := range strings.Split(header, ",") {
		p := strings.TrimSpace(part)
		if p == "*" || p == etag || strings.TrimPrefix(p, "W/") == etag {
			return true
		}
	}
	return false
}

func writeEncoded(w http.ResponseWriter, r *http.Request, status int, raw, gz []byte, etag, cacheControl string) {
	h := w.Header()
	h.Add("Vary", "Accept-Encoding")
	if cacheControl != "" {
		h.Set("Cache-Control", cacheControl)
	}
	if etag != "" {
		h.Set("ETag", etag)
		if status == http.StatusOK && etagMatches(r.Header.Get("If-None-Match"), etag) {
			w.WriteHeader(http.StatusNotModified)
			return
		}
	}
	h.Set("Content-Type", "application/json; charset=utf-8")
	if r.Method != http.MethodHead && len(gz) > 0 && len(gz) < len(raw) && acceptsGzip(r) {
		h.Set("Content-Encoding", "gzip")
		w.WriteHeader(status)
		_, _ = w.Write(gz)
		return
	}
	w.WriteHeader(status)
	if r.Method != http.MethodHead {
		_, _ = w.Write(raw)
	}
}

func (a *API) serveCachedJSON(w http.ResponseWriter, r *http.Request, key string, fn func(*http.Request) (any, error)) {
	if entry := a.cachedEntry(key); entry != nil {
		writeEncoded(w, r, http.StatusOK, entry.raw, entry.gz, entry.etag, "public, max-age=0, must-revalidate")
		return
	}
	data, err := fn(r)
	if err != nil {
		writeError(w, r, err)
		return
	}
	entry, err := encodeJSONResponse(a.snapshotV, key, data)
	if err != nil {
		log.Printf("encode JSON: %v", err)
		writeError(w, r, err)
		return
	}
	a.storeCachedEntry(key, entry)
	writeEncoded(w, r, http.StatusOK, entry.raw, entry.gz, entry.etag, "public, max-age=0, must-revalidate")
}

func writeJSONForRequest(w http.ResponseWriter, r *http.Request, status int, value any) {
	raw, err := json.Marshal(value)
	if err != nil {
		log.Printf("encode JSON: %v", err)
		status = http.StatusInternalServerError
		raw = []byte(`{"error":{"code":"internal_error","message":"internal server error"}}`)
	}
	raw = append(raw, '\n')
	var gz []byte
	if r != nil && status == http.StatusOK && len(raw) >= 1024 && acceptsGzip(r) {
		gz = gzipBytes(raw)
	}
	if r != nil {
		writeEncoded(w, r, status, raw, gz, "", "")
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_, _ = w.Write(raw)
}
