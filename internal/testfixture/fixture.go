package testfixture

import (
	_ "embed"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"measurements/internal/ingest"
)

func Source(t testing.TB, intercept func(http.ResponseWriter, *http.Request) bool) ingest.Options {
	t.Helper()
	curve := func(base, period int) string {
		var out strings.Builder
		for i := range 24 {
			fmt.Fprintf(&out, "%d %d\n", 20+400*i, base+i%period)
		}
		return out.String()
	}
	files := map[string]string{
		"/config.js": `const default_channels = ["L"]; const rig_description = "Test rig";`,
		"/data/phone_book.json": `[
  {"name":"Moondrop","phones":[{"name":"Aria-2","price":"$80","file":"aria"}]},
  {"name":"Moon Drop","phones":[{"name":"Aria 2","price":"60","file":"other"}]}
]`,
		"/data/aria L.txt":  curve(80, 5),
		"/data/other L.txt": curve(79, 3),
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if intercept != nil && intercept(w, r) {
			return
		}
		if r.URL.Path == "/registry" {
			fmt.Fprintf(w, `[{"username":"lab","name":"Lab","urlType":"altDomain","altDomain":"http://%s","dbs":[{"type":"IEMs","folder":"/"}]}]`, r.Host)
			return
		}
		data, ok := files[r.URL.Path]
		if !ok {
			http.NotFound(w, r)
			return
		}
		http.ServeContent(w, r, r.URL.Path, time.Unix(1700000000, 0), strings.NewReader(data))
	}))
	t.Cleanup(srv.Close)
	return ingest.Options{DataDir: t.TempDir(), RegistryURL: srv.URL + "/registry", Workers: 1, Logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
}

//go:embed sql/guard_phones.sql
var GuardPhones string

//go:embed sql/point_count.sql
var PointCount string

//go:embed sql/fail_catalog.sql
var FailCatalog string

//go:embed sql/catalog_state.sql
var CatalogState string
