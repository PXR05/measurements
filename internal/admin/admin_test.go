package admin

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"measurements/internal/ingest"
	"measurements/internal/storage"
	"measurements/internal/testfixture"
)

type adminHarness struct {
	t      *testing.T
	server *Server
	http   *httptest.Server
	client *http.Client
	o      ingest.Options
}

func newHarness(t *testing.T, enabled bool) *adminHarness {
	t.Helper()
	o := testfixture.Source(t, nil)
	if _, err := ingest.Seed(t.Context(), o); err != nil {
		t.Fatal(err)
	}
	cur, err := storage.LoadCuration(o.DataDir)
	if err != nil {
		t.Fatal(err)
	}
	cur.Settings.RegistryURL = o.RegistryURL
	cur.Settings.Workers = 1
	cur.Settings.TimeoutSeconds = 10
	if err = storage.SaveCuration(o.DataDir, cur); err != nil {
		t.Fatal(err)
	}
	cfg := Config{DataDir: o.DataDir, DBPath: filepath.Join(o.DataDir, "measurements.sqlite"), SessionTTL: time.Hour}
	if enabled {
		cfg.Username, cfg.Password = "admin", "secret"
	}
	srv := New(cfg, nil)
	ts := httptest.NewServer(srv)
	t.Cleanup(ts.Close)
	jar, err := cookiejar.New(nil)
	if err != nil {
		t.Fatal(err)
	}
	return &adminHarness{t: t, server: srv, http: ts, client: &http.Client{Jar: jar}, o: o}
}

func (h *adminHarness) request(method, path string, body any, csrf bool) (int, map[string]any, []byte) {
	h.t.Helper()
	var reader *bytes.Reader
	if body != nil {
		data, err := json.Marshal(body)
		if err != nil {
			h.t.Fatal(err)
		}
		reader = bytes.NewReader(data)
	} else {
		reader = bytes.NewReader(nil)
	}
	req, err := http.NewRequest(method, h.http.URL+path, reader)
	if err != nil {
		h.t.Fatal(err)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if csrf {
		req.Header.Set("X-Admin-Request", "1")
	}
	resp, err := h.client.Do(req)
	if err != nil {
		h.t.Fatal(err)
	}
	defer resp.Body.Close()
	var raw bytes.Buffer
	_, _ = raw.ReadFrom(resp.Body)
	var parsed map[string]any
	if raw.Len() > 0 {
		_ = json.Unmarshal(raw.Bytes(), &parsed)
	}
	return resp.StatusCode, parsed, raw.Bytes()
}

func (h *adminHarness) login() {
	h.t.Helper()
	status, _, raw := h.request("POST", "/admin/api/session", map[string]string{"username": "admin", "password": "secret"}, false)
	if status != 200 {
		h.t.Fatalf("login: %d %s", status, raw)
	}
}

func errCode(m map[string]any) string {
	e, _ := m["error"].(map[string]any)
	code, _ := e["code"].(string)
	return code
}

func TestAdminDisabled(t *testing.T) {
	h := newHarness(t, false)
	status, body, _ := h.request("GET", "/admin/api/me", nil, false)
	if status != 200 || body["enabled"] != false || body["authenticated"] != false {
		t.Fatalf("me: %d %v", status, body)
	}
	status, body, _ = h.request("POST", "/admin/api/session", map[string]string{"username": "admin", "password": "x"}, false)
	if status != 503 || errCode(body) != "admin_disabled" {
		t.Fatalf("login disabled: %d %v", status, body)
	}
	status, body, _ = h.request("GET", "/admin/api/status", nil, false)
	if status != 503 || errCode(body) != "admin_disabled" {
		t.Fatalf("status disabled: %d %v", status, body)
	}
}

func TestSnapshotActionsRespectImportLock(t *testing.T) {
	h := newHarness(t, true)
	h.login()
	unlock, err := storage.Lock(h.o.DataDir)
	if err != nil {
		t.Fatal(err)
	}
	defer unlock()
	for method, path := range map[string]string{
		"POST":   "/admin/api/snapshots/1/activate",
		"DELETE": "/admin/api/snapshots/2",
	} {
		if status, _, raw := h.request(method, path, nil, true); status != 409 {
			t.Fatalf("%s: %d %s", path, status, raw)
		}
	}
}

func TestRestoreSourceAbsentFromCatalog(t *testing.T) {
	h := newHarness(t, true)
	h.login()
	if err := storage.SaveCuration(h.o.DataDir, storage.Curation{ExcludedSources: []int64{999}}); err != nil {
		t.Fatal(err)
	}
	status, _, raw := h.request("GET", "/admin/api/sources", nil, false)
	var res struct{ Data []adminSource }
	if status != 200 || json.Unmarshal(raw, &res) != nil || len(res.Data) != 2 || res.Data[1].ID != 999 || !res.Data[1].Excluded {
		t.Fatalf("missing excluded source: %d %s", status, raw)
	}
	status, _, raw = h.request("POST", "/admin/api/curation/source", map[string]any{"source_id": 999, "excluded": false}, true)
	if status != 200 {
		t.Fatalf("restore: %d %s", status, raw)
	}
}

func TestAdminAuthAndCSRF(t *testing.T) {
	h := newHarness(t, true)
	status, body, _ := h.request("GET", "/admin/api/me", nil, false)
	if status != 200 || body["enabled"] != true || body["authenticated"] != false {
		t.Fatalf("me: %d %v", status, body)
	}
	status, body, _ = h.request("GET", "/admin/api/status", nil, false)
	if status != 401 || errCode(body) != "unauthorized" {
		t.Fatalf("status unauth: %d %v", status, body)
	}
	status, body, _ = h.request("POST", "/admin/api/session", map[string]string{"username": "admin", "password": "wrong"}, false)
	if status != 401 || errCode(body) != "unauthorized" {
		t.Fatalf("bad login: %d %v", status, body)
	}
	h.login()
	status, body, _ = h.request("GET", "/admin/api/me", nil, false)
	if status != 200 || body["authenticated"] != true || body["username"] != "admin" {
		t.Fatalf("me after login: %d %v", status, body)
	}
	status, body, _ = h.request("POST", "/admin/api/jobs", map[string]any{"offline": true}, false)
	if status != 403 || errCode(body) != "csrf_failed" {
		t.Fatalf("csrf: %d %v", status, body)
	}
	status, body, _ = h.request("GET", "/admin/api/status", nil, true)
	if status != 200 || body["snapshot_version"].(float64) != 1 {
		t.Fatalf("status: %d %v", status, body)
	}
	req, _ := http.NewRequest("GET", h.http.URL+"/admin/api/events", nil)
	resp, err := h.client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	if resp.StatusCode != 200 || !strings.HasPrefix(resp.Header.Get("Content-Type"), "text/event-stream") {
		t.Fatalf("events: %d %s", resp.StatusCode, resp.Header.Get("Content-Type"))
	}
	resp.Body.Close()
	status, _, _ = h.request("DELETE", "/admin/api/session", nil, true)
	if status != 200 {
		t.Fatalf("logout: %d", status)
	}
	status, _, _ = h.request("GET", "/admin/api/status", nil, false)
	if status != 401 {
		t.Fatalf("status after logout: %d", status)
	}
}

func TestAdminLoginRateLimit(t *testing.T) {
	h := newHarness(t, true)
	for i := 0; i < 5; i++ {
		status, body, _ := h.request("POST", "/admin/api/session", map[string]string{"username": "admin", "password": "wrong"}, false)
		if status != 401 {
			t.Fatalf("attempt %d: %d %v", i, status, body)
		}
	}
	status, body, _ := h.request("POST", "/admin/api/session", map[string]string{"username": "admin", "password": "secret"}, false)
	if status != 429 || errCode(body) != "rate_limited" {
		t.Fatalf("expected rate limit, got %d %v", status, body)
	}
	if status, _, _ := h.request("DELETE", "/admin/api/session", nil, false); status != 403 {
		t.Fatalf("logout without CSRF header: %d", status)
	}
}

func TestAdminImportJob(t *testing.T) {
	h := newHarness(t, true)
	h.login()
	events, cancel := h.server.Hub().Subscribe()
	defer cancel()

	status, job, raw := h.request("POST", "/admin/api/jobs", map[string]any{
		"offline": true, "workers": 1, "timeout_seconds": 10,
	}, true)
	if status != 202 {
		t.Fatalf("start job: %d %s", status, raw)
	}
	id, _ := job["id"].(string)
	if id == "" || job["status"] != "running" {
		t.Fatalf("unexpected job: %s", raw)
	}
	status, body, _ := h.request("POST", "/admin/api/jobs", map[string]any{"offline": true}, true)
	if status != 409 || errCode(body) != "job_running" {
		t.Fatalf("concurrent job: %d %v", status, body)
	}

	deadline := time.Now().Add(20 * time.Second)
	var final map[string]any
	for time.Now().Before(deadline) {
		status, res, raw := h.request("GET", "/admin/api/jobs/"+id, nil, false)
		if status != 200 {
			t.Fatalf("get job: %d %s", status, raw)
		}
		data, _ := res["data"].(map[string]any)
		final = data
		if st, _ := data["status"].(string); st != "" && st != "running" {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	if final == nil || final["status"] != "complete" {
		raw, _ := json.Marshal(final)
		t.Fatalf("job did not complete: %s", raw)
	}
	evs, _ := final["events"].([]any)
	if len(evs) == 0 {
		t.Fatalf("expected job events: %v", final)
	}

	gotJobEvent := false
	timeout := time.After(3 * time.Second)
	for !gotJobEvent {
		select {
		case frame := <-events:
			if strings.Contains(frame, "event: job") {
				gotJobEvent = true
			}
		case <-timeout:
			t.Fatal("no job event published on admin hub")
		}
	}

	status, res, raw := h.request("GET", "/admin/api/jobs", nil, false)
	if status != 200 || !strings.Contains(string(raw), id) {
		t.Fatalf("jobs list: %d %s", status, raw)
	}
	_ = res
	_ = body
}

type itemJSON struct {
	BrandKey     string   `json:"brand_key"`
	IEMKey       string   `json:"iem_key"`
	Brand        string   `json:"brand"`
	Name         string   `json:"name"`
	PriceUSD     *float64 `json:"price_usd"`
	Sources      int      `json:"sources"`
	Measurements int      `json:"measurements"`
}

func (h *adminHarness) items(query string) (int, []itemJSON) {
	h.t.Helper()
	path := "/admin/api/items?limit=50"
	if query != "" {
		path += "&q=" + url.QueryEscape(query)
	}
	status, res, raw := h.request("GET", path, nil, false)
	if status != 200 {
		h.t.Fatalf("items: %d %s", status, raw)
	}
	total := int(res["total"].(float64))
	arr, _ := res["data"].([]any)
	out := make([]itemJSON, 0, len(arr))
	for _, v := range arr {
		b, _ := json.Marshal(v)
		var it itemJSON
		if err := json.Unmarshal(b, &it); err != nil {
			h.t.Fatal(err)
		}
		out = append(out, it)
	}
	return total, out
}

func TestAdminCurationAndSnapshots(t *testing.T) {
	h := newHarness(t, true)
	h.login()
	events, cancel := h.server.Hub().Subscribe()
	defer cancel()

	total, items := h.items("")
	if total != 2 || len(items) != 2 {
		t.Fatalf("initial items: %d %+v", total, items)
	}
	a, b := items[0], items[1]

	status, res, raw := h.request("POST", "/admin/api/curation/rename", map[string]any{
		"brand_key": a.BrandKey, "iem_key": a.IEMKey, "brand": "Renamed Brand", "name": "Renamed Model",
	}, true)
	if status != 200 {
		t.Fatalf("rename: %d %s", status, raw)
	}
	version := int64(res["version"].(float64))
	if version < 2 {
		t.Fatalf("rename version = %d", version)
	}
	total, found := h.items("Renamed Model")
	if total != 1 || len(found) != 1 || found[0].Name != "Renamed Model" || found[0].Brand != "Renamed Brand" {
		t.Fatalf("renamed items: %d %+v", total, found)
	}

	sawCuration := false
	timeout := time.After(3 * time.Second)
	for !sawCuration {
		select {
		case frame := <-events:
			if strings.Contains(frame, "event: curation") {
				sawCuration = true
			}
		case <-timeout:
			t.Fatal("no curation event published")
		}
	}

	brandA, iemA := a.BrandKey, a.IEMKey
	if brandA == b.BrandKey && iemA == b.IEMKey {
		t.Fatal("fixture models unexpectedly identical")
	}
	status, res, raw = h.request("POST", "/admin/api/curation/merge", map[string]any{
		"from_brand_key": b.BrandKey, "from_iem_key": b.IEMKey,
		"to_brand_key": brandA, "to_iem_key": iemA,
	}, true)
	if status != 200 {
		t.Fatalf("merge: %d %s", status, raw)
	}
	total, _ = h.items("")
	if total != 1 {
		t.Fatalf("after merge total = %d, want 1", total)
	}

	status, body, _ := h.request("POST", "/admin/api/curation/merge", map[string]any{
		"from_brand_key": a.BrandKey, "from_iem_key": a.IEMKey,
		"to_brand_key": "nope", "to_iem_key": "nope",
	}, true)
	if status != 400 {
		t.Fatalf("invalid merge: %d %v", status, body)
	}

	status, res, raw = h.request("POST", "/admin/api/curation/reset", map[string]any{}, true)
	if status != 200 {
		t.Fatalf("reset: %d %s", status, raw)
	}
	total, _ = h.items("")
	if total != 2 {
		t.Fatalf("after reset total = %d, want 2", total)
	}

	status, srcRes, raw := h.request("GET", "/admin/api/sources", nil, false)
	if status != 200 {
		t.Fatalf("sources: %d %s", status, raw)
	}
	srcs := srcRes["data"].([]any)
	if len(srcs) != 1 {
		t.Fatalf("expected one source, got %v", srcs)
	}
	srcID := srcs[0].(map[string]any)["id"].(float64)
	status, body, _ = h.request("POST", "/admin/api/curation/source", map[string]any{"source_id": srcID, "excluded": true}, true)
	if status != 400 || errCode(body) != "invalid_request" {
		t.Fatalf("exclude only source: %d %v", status, body)
	}
	total, _ = h.items("")
	if total != 2 {
		t.Fatalf("after refused source exclusion total = %d, want 2", total)
	}
	status, curRes, raw := h.request("GET", "/admin/api/curation", nil, false)
	if status != 200 {
		t.Fatalf("get curation after refused source exclusion: %d %s", status, raw)
	}
	if srcs := curRes["data"].(map[string]any)["excluded_sources"].([]any); len(srcs) != 0 {
		t.Fatalf("refused exclusion was persisted: %v", srcs)
	}

	status, _, raw = h.request("POST", "/admin/api/curation/measurement", map[string]any{"measurement_id": 1, "hidden": true}, true)
	if status != 200 {
		t.Fatalf("hide measurement: %d %s", status, raw)
	}
	status, curRes, raw = h.request("GET", "/admin/api/curation", nil, false)
	if status != 200 {
		t.Fatalf("get curation: %d %s", status, raw)
	}
	cur := curRes["data"].(map[string]any)
	hidden, _ := cur["hidden_measurements"].([]any)
	if len(hidden) != 1 || hidden[0].(float64) != 1 {
		t.Fatalf("hidden measurements: %v", hidden)
	}

	status, snapsRes, raw := h.request("GET", "/admin/api/snapshots", nil, false)
	if status != 200 {
		t.Fatalf("snapshots: %d %s", status, raw)
	}
	snaps := snapsRes["data"].([]any)
	if len(snaps) < 2 {
		t.Fatalf("expected at least 2 snapshots, got %d", len(snaps))
	}
	var activeV, archivedV float64
	for _, sv := range snaps {
		s := sv.(map[string]any)
		if s["active"] == true {
			activeV = s["version"].(float64)
		} else if archivedV == 0 {
			archivedV = s["version"].(float64)
		}
	}
	if activeV == 0 || archivedV == 0 {
		t.Fatalf("could not determine active/archived snapshots: %v", snaps)
	}
	status, body, _ = h.request("DELETE", "/admin/api/snapshots/"+itoa(int(activeV)), nil, true)
	if status != 409 || errCode(body) != "snapshot_active" {
		t.Fatalf("delete active: %d %v", status, body)
	}
	status, _, raw = h.request("POST", "/admin/api/snapshots/"+itoa(int(archivedV))+"/activate", nil, true)
	if status != 200 {
		t.Fatalf("activate: %d %s", status, raw)
	}
	status, _, raw = h.request("DELETE", "/admin/api/snapshots/"+itoa(int(activeV)), nil, true)
	if status != 200 {
		t.Fatalf("delete archived: %d %s", status, raw)
	}
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	neg := n < 0
	if neg {
		n = -n
	}
	var buf [20]byte
	i := len(buf)
	for n > 0 {
		i--
		buf[i] = byte('0' + n%10)
		n /= 10
	}
	if neg {
		i--
		buf[i] = '-'
	}
	return string(buf[i:])
}

func TestAdminCacheSettingsRunsAudit(t *testing.T) {
	h := newHarness(t, true)
	h.login()

	var status int
	var cacheRes map[string]any
	var raw []byte
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		status, cacheRes, raw = h.request("GET", "/admin/api/cache", nil, false)
		if status != 200 {
			t.Fatalf("cache: %d %s", status, raw)
		}
		if init, _ := cacheRes["initialized"].(bool); init {
			if ref, _ := cacheRes["refreshing"].(bool); !ref {
				break
			}
		}
		time.Sleep(15 * time.Millisecond)
	}
	cache := cacheRes["data"].(map[string]any)
	if cache["files"].(float64) == 0 {
		t.Fatalf("expected cached files: %v", cache)
	}
	status, _, raw = h.request("DELETE", "/admin/api/cache", nil, true)
	if status != 200 {
		t.Fatalf("purge cache: %d %s", status, raw)
	}
	status, cacheRes, _ = h.request("GET", "/admin/api/cache", nil, false)
	if status != 200 || cacheRes["data"].(map[string]any)["files"].(float64) != 0 {
		t.Fatalf("cache after purge: %d %v", status, cacheRes)
	}

	status, body, _ := h.request("PUT", "/admin/api/settings", map[string]any{
		"registry_url": "https://example.test/sites.json", "workers": 0, "timeout_seconds": 30,
	}, true)
	if status != 400 {
		t.Fatalf("invalid settings: %d %v", status, body)
	}
	status, body, _ = h.request("PUT", "/admin/api/settings", map[string]any{
		"registry_url": "https://example.test/sites.json", "workers": 6, "timeout_seconds": 45,
	}, true)
	if status != 200 {
		t.Fatalf("save settings: %d %v", status, body)
	}
	status, setRes, _ := h.request("GET", "/admin/api/settings", nil, false)
	if status != 200 {
		t.Fatalf("get settings: %d", status)
	}
	settings := setRes["data"].(map[string]any)
	if settings["registry_url"] != "https://example.test/sites.json" || settings["workers"].(float64) != 6 || settings["timeout_seconds"].(float64) != 45 {
		t.Fatalf("settings mismatch: %v", settings)
	}

	status, runsRes, raw := h.request("GET", "/admin/api/runs", nil, false)
	if status != 200 {
		t.Fatalf("runs: %d %s", status, raw)
	}
	runs := runsRes["data"].([]any)
	if len(runs) == 0 {
		t.Fatal("expected at least one run")
	}
	runID := runs[0].(map[string]any)["id"].(float64)
	status, _, raw = h.request("GET", "/admin/api/runs/"+itoa(int(runID))+"/issues", nil, false)
	if status != 200 {
		t.Fatalf("run issues: %d %s", status, raw)
	}
	status, body, _ = h.request("GET", "/admin/api/runs/not-a-number/issues", nil, false)
	if status != 400 {
		t.Fatalf("invalid run id: %d %v", status, body)
	}

	status, auditRes, raw := h.request("GET", "/admin/api/audit", nil, false)
	if status != 200 {
		t.Fatalf("audit: %d %s", status, raw)
	}
	entries := auditRes["data"].([]any)
	if len(entries) == 0 {
		t.Fatal("expected audit entries")
	}
	foundLogin := false
	for _, e := range entries {
		if e.(map[string]any)["action"] == "login" {
			foundLogin = true
		}
	}
	if !foundLogin {
		t.Fatalf("expected login audit entry: %v", entries)
	}
}

func TestCurationBatch(t *testing.T) {
	h := newHarness(t, true)
	h.login()

	status, body, _ := h.request("POST", "/admin/api/curation/batch", map[string]any{
		"merges":            []any{},
		"hide_measurements": []any{},
	}, true)
	if status != 400 || errCode(body) != "invalid_request" {
		t.Fatalf("empty batch: %d %v", status, body)
	}

	_, items := h.items("")
	if len(items) < 2 {
		t.Fatalf("expected at least 2 items in fixture, got %d", len(items))
	}
	a, b := items[0], items[1]

	status, res, raw := h.request("POST", "/admin/api/curation/batch", map[string]any{
		"merges": []map[string]string{
			{
				"from_brand_key": b.BrandKey, "from_iem_key": b.IEMKey,
				"to_brand_key": a.BrandKey, "to_iem_key": a.IEMKey,
			},
		},
		"hide_measurements": []int64{1},
		"source_updates": []map[string]any{
			{"source_id": 999, "excluded": true},
		},
	}, true)
	if status != 200 || res["ok"] != true {
		t.Fatalf("batch apply: %d %s", status, raw)
	}
	v1, _ := res["version"].(float64)
	if v1 < 2 {
		t.Fatalf("expected version bump, got %v", res["version"])
	}

	status, curRes, raw := h.request("GET", "/admin/api/curation", nil, false)
	if status != 200 {
		t.Fatalf("get curation: %d %s", status, raw)
	}
	data := curRes["data"].(map[string]any)
	merges, _ := data["merges"].([]any)
	hidden, _ := data["hidden_measurements"].([]any)
	exSrc, _ := data["excluded_sources"].([]any)
	if len(merges) != 1 || len(hidden) != 1 || int64(hidden[0].(float64)) != 1 || len(exSrc) != 1 || int64(exSrc[0].(float64)) != 999 {
		t.Fatalf("unexpected persisted curation: %s", raw)
	}

	status, stRes, raw := h.request("GET", "/admin/api/status", nil, false)
	if status != 200 {
		t.Fatalf("status: %d %s", status, raw)
	}
	if _, ok := stRes["active_op"]; !ok {
		t.Fatalf("expected active_op field in status: %s", raw)
	}
	if stRes["active_op"] != nil {
		t.Fatalf("expected idle active_op to be nil, got %v", stRes["active_op"])
	}
}
