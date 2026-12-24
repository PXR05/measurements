package ui

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"fmt"
	"io/fs"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

//go:embed assets
var assets embed.FS

func Handler() http.Handler {
	sub, err := fs.Sub(assets, "assets")
	if err != nil {
		panic(err)
	}
	return newStaticHandler(sub, false, false)
}

func SnapshotHandler() http.Handler {
	sub, err := fs.Sub(assets, "assets")
	if err != nil {
		panic(err)
	}
	return newStaticHandler(sub, false, true)
}

type cachedAsset struct {
	raw  []byte
	gz   []byte
	etag string
}

type staticHandler struct {
	fsys     fs.FS
	files    http.Handler
	dev      bool
	snapshot bool
	mu       sync.RWMutex
	cache    map[string]*cachedAsset
}

func newStaticHandler(fsys fs.FS, dev, snapshot bool) *staticHandler {
	return &staticHandler{
		fsys:     fsys,
		files:    http.FileServer(http.FS(fsys)),
		dev:      dev,
		snapshot: snapshot,
		cache:    map[string]*cachedAsset{},
	}
}

func (s *staticHandler) getCached(name string) (*cachedAsset, error) {
	s.mu.RLock()
	a := s.cache[name]
	s.mu.RUnlock()
	if a != nil {
		return a, nil
	}
	raw, err := fs.ReadFile(s.fsys, name)
	if err != nil {
		return nil, err
	}
	if s.snapshot && name == "index.html" {
		raw = injectSnapshotScript(raw)
	}
	sum := sha256.Sum256(raw)
	var gz []byte
	if len(raw) >= 512 {
		var buf bytes.Buffer
		if zw, err := gzip.NewWriterLevel(&buf, gzip.DefaultCompression); err == nil {
			if _, err := zw.Write(raw); err == nil && zw.Close() == nil {
				gz = buf.Bytes()
			}
		}
	}
	a = &cachedAsset{raw: raw, gz: gz, etag: `"` + hex.EncodeToString(sum[:8]) + `"`}
	s.mu.Lock()
	s.cache[name] = a
	s.mu.Unlock()
	return a, nil
}

func (s *staticHandler) serveCached(w http.ResponseWriter, r *http.Request, name, contentType, cacheControl string) bool {
	a, err := s.getCached(name)
	if err != nil {
		return false
	}
	h := w.Header()
	h.Set("Content-Type", contentType)
	h.Set("Cache-Control", cacheControl)
	h.Set("ETag", a.etag)
	h.Add("Vary", "Accept-Encoding")
	if inm := r.Header.Get("If-None-Match"); inm != "" {
		for _, part := range strings.Split(inm, ",") {
			p := strings.TrimSpace(part)
			if p == "*" || p == a.etag || strings.TrimPrefix(p, "W/") == a.etag {
				w.WriteHeader(http.StatusNotModified)
				return true
			}
		}
	}
	if r.Method != http.MethodHead && len(a.gz) > 0 && len(a.gz) < len(a.raw) && strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") {
		h.Set("Content-Encoding", "gzip")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(a.gz)
		return true
	}
	w.WriteHeader(http.StatusOK)
	if r.Method != http.MethodHead {
		_, _ = w.Write(a.raw)
	}
	return true
}

func (s *staticHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	clean := path.Clean("/" + r.URL.Path)
	if strings.HasPrefix(clean, "/assets/") || strings.HasPrefix(clean, "/fonts/") {
		name := strings.TrimPrefix(clean, "/")
		info, err := fs.Stat(s.fsys, name)
		if err != nil || info.IsDir() {
			http.NotFound(w, r)
			return
		}
		ct := ""
		switch {
		case strings.HasSuffix(name, ".js"):
			ct = "text/javascript; charset=utf-8"
		case strings.HasSuffix(name, ".css"):
			ct = "text/css; charset=utf-8"
		case strings.HasSuffix(name, ".svg"):
			ct = "image/svg+xml"
		case strings.HasSuffix(name, ".json"):
			ct = "application/json; charset=utf-8"
		case strings.HasSuffix(name, ".woff2"):
			ct = "font/woff2"
		case strings.HasSuffix(name, ".png"):
			ct = "image/png"
		case strings.HasSuffix(name, ".ico"):
			ct = "image/x-icon"
		}
		if !s.dev && (strings.HasSuffix(name, ".js") || strings.HasSuffix(name, ".css") || strings.HasSuffix(name, ".svg") || strings.HasSuffix(name, ".json")) {
			if s.serveCached(w, r, name, ct, "public, max-age=31536000, immutable") {
				return
			}
		}
		if s.dev {
			w.Header().Set("Cache-Control", "no-store")
		} else if strings.HasPrefix(name, "fonts/") {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		}
		if ct != "" {
			w.Header().Set("Content-Type", ct)
		}
		r2 := r.Clone(r.Context())
		r2.URL.Path = clean
		s.files.ServeHTTP(w, r2)
		return
	}
	s.serveIndex(w, r)
}

func (s *staticHandler) serveIndex(w http.ResponseWriter, r *http.Request) {
	if !s.dev {
		if s.serveCached(w, r, "index.html", "text/html; charset=utf-8", "no-cache") {
			return
		}
	}
	data, err := fs.ReadFile(s.fsys, "index.html")
	if err != nil {
		http.Error(w, "ui missing", http.StatusInternalServerError)
		return
	}
	if s.snapshot {
		data = injectSnapshotScript(data)
	}
	if s.dev {
		data = injectReloadScript(data)
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	if s.dev {
		w.Header().Set("Cache-Control", "no-store")
	} else {
		w.Header().Set("Cache-Control", "no-cache")
	}
	_, _ = w.Write(data)
}

const snapshotFlagScript = `<script>window.__MEASUREMENTS_SNAPSHOT__=true;</script>`

func injectSnapshotScript(html []byte) []byte {
	lower := strings.ToLower(string(html))
	if i := strings.LastIndex(lower, "</head>"); i >= 0 {
		out := make([]byte, 0, len(html)+len(snapshotFlagScript))
		out = append(out, html[:i]...)
		out = append(out, snapshotFlagScript...)
		out = append(out, html[i:]...)
		return out
	}
	out := make([]byte, 0, len(html)+len(snapshotFlagScript))
	out = append(out, snapshotFlagScript...)
	out = append(out, html...)
	return out
}

const devReloadScript = `<script>
(() => {
  if (!window.EventSource) return;
  const source = new EventSource("/__ui/events");
  let timer;
  source.addEventListener("reload", () => {
    clearTimeout(timer);
    timer = setTimeout(() => location.reload(), 100);
  });
})();
</script>`

func injectReloadScript(html []byte) []byte {
	s := string(html)
	lower := strings.ToLower(s)
	if i := strings.LastIndex(lower, "</body>"); i >= 0 {
		out := make([]byte, 0, len(html)+len(devReloadScript))
		out = append(out, html[:i]...)
		out = append(out, devReloadScript...)
		out = append(out, html[i:]...)
		return out
	}
	out := make([]byte, 0, len(html)+len(devReloadScript))
	out = append(out, html...)
	out = append(out, devReloadScript...)
	return out
}

func DevHandler(dir string) *DevServer {
	return newDevHandler(dir, false)
}

func DevSnapshotHandler(dir string) *DevServer {
	return newDevHandler(dir, true)
}

func newDevHandler(dir string, snapshot bool) *DevServer {
	d := &DevServer{
		static:  newStaticHandler(os.DirFS(dir), true, snapshot),
		dir:     dir,
		clients: make(map[chan struct{}]struct{}),
		stop:    make(chan struct{}),
		done:    make(chan struct{}),
	}
	go d.watch()
	return d
}

type DevServer struct {
	static  *staticHandler
	dir     string
	mu      sync.Mutex
	clients map[chan struct{}]struct{}
	stop    chan struct{}
	done    chan struct{}
	once    sync.Once
}

func (d *DevServer) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path == "/__ui/events" {
		d.serveEvents(w, r)
		return
	}
	d.static.ServeHTTP(w, r)
}

func (d *DevServer) serveEvents(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		w.Header().Set("Allow", "GET")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	flusher, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "streaming unsupported", http.StatusInternalServerError)
		return
	}
	ch := make(chan struct{}, 1)
	d.mu.Lock()
	d.clients[ch] = struct{}{}
	d.mu.Unlock()
	defer func() {
		d.mu.Lock()
		delete(d.clients, ch)
		d.mu.Unlock()
	}()

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")
	_, _ = fmt.Fprint(w, ": connected\n\n")
	flusher.Flush()

	keepAlive := time.NewTicker(15 * time.Second)
	defer keepAlive.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-d.stop:
			return
		case <-ch:
			_, _ = fmt.Fprint(w, "event: reload\ndata: reload\n\n")
			flusher.Flush()
		case <-keepAlive.C:
			_, _ = fmt.Fprint(w, ": keepalive\n\n")
			flusher.Flush()
		}
	}
}

func (d *DevServer) broadcast() {
	d.mu.Lock()
	for ch := range d.clients {
		select {
		case ch <- struct{}{}:
		default:
		}
	}
	d.mu.Unlock()
}

type fileStamp struct {
	size    int64
	modTime int64
}

func scanDir(root string) map[string]fileStamp {
	out := make(map[string]fileStamp)
	_ = filepath.WalkDir(root, func(p string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() {
			return nil
		}
		info, err := entry.Info()
		if err != nil {
			return nil
		}
		rel, err := filepath.Rel(root, p)
		if err != nil {
			return nil
		}
		out[filepath.ToSlash(rel)] = fileStamp{size: info.Size(), modTime: info.ModTime().UnixNano()}
		return nil
	})
	return out
}

func sameSnapshots(a, b map[string]fileStamp) bool {
	if len(a) != len(b) {
		return false
	}
	for name, stamp := range a {
		if b[name] != stamp {
			return false
		}
	}
	return true
}

func (d *DevServer) watch() {
	defer close(d.done)
	const pollInterval = 100 * time.Millisecond
	const settleDelay = 150 * time.Millisecond
	prev := scanDir(d.dir)
	ticker := time.NewTicker(pollInterval)
	defer ticker.Stop()
	var pending bool
	var changedAt time.Time
	for {
		select {
		case <-d.stop:
			return
		case now := <-ticker.C:
			next := scanDir(d.dir)
			if !sameSnapshots(prev, next) {
				prev = next
				pending = true
				changedAt = now
				continue
			}
			if pending && now.Sub(changedAt) >= settleDelay {
				pending = false
				d.broadcast()
			}
		}
	}
}

func (d *DevServer) Close() error {
	d.once.Do(func() {
		close(d.stop)
	})
	<-d.done
	return nil
}
