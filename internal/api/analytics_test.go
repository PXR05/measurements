package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"measurements/internal/storage"
	"measurements/internal/testfixture"
)

func TestDashboardSummary(t *testing.T) {
	live := seededAPI(t, testfixture.Source(t, nil))
	body := get(t, live, "dashboard", 200)
	var dash struct {
		Snapshot struct {
			Version int64 `json:"version"`
		} `json:"snapshot"`
		Summary struct {
			IEMs           int               `json:"iems"`
			Brands         int               `json:"brands"`
			Measured       int               `json:"measured_iems"`
			Sources        int               `json:"sources"`
			Recordings     int               `json:"recordings"`
			Consensus711   int               `json:"consensus_711"`
			PriceHistogram []HistogramBucket `json:"price_histogram"`
			TopBrands      []BrandStat       `json:"top_brands"`
			Rigs           []RigSummary      `json:"rigs"`
		} `json:"summary"`
		Sources []sourceStat `json:"sources"`
		Quality struct {
			Recordings int `json:"recordings"`
			Normalized int `json:"normalized"`
		} `json:"quality"`
	}
	if err := json.Unmarshal([]byte(body), &dash); err != nil {
		t.Fatal(err)
	}
	if dash.Snapshot.Version != 1 {
		t.Fatalf("snapshot version = %d, want 1", dash.Snapshot.Version)
	}
	s := dash.Summary
	if s.IEMs != 2 || s.Measured != 2 || s.Sources != 1 || s.Recordings != 2 || s.Consensus711 != 2 {
		t.Fatalf("unexpected summary: %+v", s)
	}
	if len(s.PriceHistogram) != 9 || len(s.TopBrands) == 0 || len(dash.Sources) != 1 {
		t.Fatalf("unexpected histogram/brands/sources: %+v %+v %+v", s.PriceHistogram, s.TopBrands, dash.Sources)
	}
	if len(s.Rigs) != 1 || s.Rigs[0].Rig != "711" || len(s.Rigs[0].Curve) != 120 {
		t.Fatalf("unexpected rig summaries: %+v", s.Rigs)
	}
	if dash.Quality.Recordings != 2 || dash.Quality.Normalized != 2 {
		t.Fatalf("unexpected quality: %+v", dash.Quality)
	}
}

func TestAnalyticsFilters(t *testing.T) {
	live := seededAPI(t, testfixture.Source(t, nil))
	body := get(t, live, "analytics", 200)
	var all struct {
		Summary map[string]any `json:"summary"`
		Brands  []brandOption  `json:"brands"`
		Scatter []ScatterPoint `json:"scatter"`
		Filters map[string]any `json:"filters"`
	}
	if err := json.Unmarshal([]byte(body), &all); err != nil {
		t.Fatal(err)
	}
	if len(all.Brands) != 2 {
		t.Fatalf("expected 2 brand options, got %+v", all.Brands)
	}
	if len(all.Scatter) != 0 {
		t.Fatal("single recordings cannot establish recording spread")
	}
	key := all.Brands[0].BrandKey

	filtered := get(t, live, "analytics?brand="+url.QueryEscape(key)+"&min_sources=1&min_price=10&max_price=200&rig=711", 200)
	var out struct {
		Sources []sourceStat   `json:"sources"`
		Summary map[string]any `json:"summary"`
		Scatter []ScatterPoint `json:"scatter"`
		Filters map[string]any `json:"filters"`
		Quality map[string]any `json:"quality"`
	}
	if err := json.Unmarshal([]byte(filtered), &out); err != nil {
		t.Fatal(err)
	}
	if int(out.Summary["iems"].(float64)) != all.Brands[0].IEMs {
		t.Fatalf("brand filter selected %v models, want %d", out.Summary["iems"], all.Brands[0].IEMs)
	}
	if len(out.Sources) != 1 || out.Sources[0].IEMCount != 1 || out.Sources[0].Measurements != 1 {
		t.Fatalf("filtered source totals: %+v", out.Sources)
	}
	if out.Filters["rig"] != "711" {
		t.Fatalf("filters: %+v", out.Filters)
	}

	empty := get(t, live, "analytics?min_price=100000", 200)
	var none struct {
		Summary map[string]any `json:"summary"`
		Quality map[string]any `json:"quality"`
	}
	if err := json.Unmarshal([]byte(empty), &none); err != nil {
		t.Fatal(err)
	}
	if int(none.Quality["selected_iems"].(float64)) != 0 || int(none.Summary["iems"].(float64)) != 0 {
		t.Fatalf("expected zero selected models, got %+v %+v", none.Summary, none.Quality)
	}

	for _, path := range []string{
		"dashboard?x=1", "analytics?rig=bad", "analytics?min_price=NaN", "analytics?min_price=200&max_price=100",
		"analytics?min_sources=abc", "analytics?brand=", "analytics?unknown=1",
	} {
		get(t, live, path, 400)
	}
}

func TestAnalyticsSnapshotVersionAndEvent(t *testing.T) {
	o := testfixture.Source(t, nil)
	live := seededAPI(t, o)
	events, cancel := live.Hub().Subscribe()
	defer cancel()
	if body := get(t, live, "dashboard", 200); !strings.Contains(body, `"version":1`) {
		t.Fatalf("expected version 1 dashboard: %s", body)
	}
	base := filepath.Join(o.DataDir, "measurements.sqlite")
	version, err := republishWithFirstRename(t, base, o.DataDir, "Aria 2 Special")
	if err != nil {
		t.Fatal(err)
	}
	if version < 2 {
		t.Fatalf("expected new catalog version >= 2, got %d", version)
	}
	if err := live.reload(t.Context()); err != nil {
		t.Fatal(err)
	}
	select {
	case frame := <-events:
		if !strings.Contains(frame, "event: snapshot") {
			t.Fatalf("expected snapshot event, got %q", frame)
		}
		if !strings.Contains(frame, `"version":`) {
			t.Fatalf("snapshot event missing version: %q", frame)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for snapshot event")
	}
	if body := get(t, live, "analytics", 200); !strings.Contains(body, "Aria 2 Special") && !strings.Contains(body, `"selected_iems":2`) {
		t.Fatalf("reloaded analytics unexpected: %s", body)
	}
}

func republishWithFirstRename(t *testing.T, base, dataDir, newName string) (int64, error) {
	t.Helper()
	db, err := storage.Open(base, true)
	if err != nil {
		return 0, err
	}
	var bk, ik string
	err = db.QueryRowContext(t.Context(), `SELECT brand_key, iem_key FROM phone_catalog ORDER BY record_id LIMIT 1`).Scan(&bk, &ik)
	db.Close()
	if err != nil {
		return 0, err
	}
	cur, err := storage.LoadCuration(dataDir)
	if err != nil {
		return 0, err
	}
	cur.Renames = []storage.Rename{{BrandKey: bk, IEMKey: ik, Brand: "Moondrop", Name: newName}}
	if err = storage.SaveCuration(dataDir, cur); err != nil {
		return 0, err
	}
	return storage.RepublishCuration(t.Context(), base, cur)
}

func TestEventsEndpointValidation(t *testing.T) {
	live := seededAPI(t, testfixture.Source(t, nil))
	w := httptest.NewRecorder()
	live.ServeHTTP(w, httptest.NewRequest("GET", "/api/v1/events?bad=1", nil))
	if w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400, got %d: %s", w.Code, w.Body)
	}
	w = httptest.NewRecorder()
	live.ServeHTTP(w, httptest.NewRequest("POST", "/api/v1/analytics", nil))
	if w.Code != http.StatusMethodNotAllowed {
		t.Fatalf("expected 405, got %d", w.Code)
	}
}

func TestProfileBaselinesAndPriceTiers(t *testing.T) {
	item := func(price, level float64, recordings int) *analyticsIEM {
		c := &consEntry{measCount: recordings, spread: level}
		for i := range c.bands {
			c.bands[i] = level
		}
		return &analyticsIEM{price: price, hasPrice: true, cons: map[string]*consEntry{"711": c}}
	}
	all := []*analyticsIEM{item(49, 1, 1), item(50, 2, 2), item(150, 3, 4), item(1000, 4, 2)}
	profiles := rigProfiles(catalogMedians(all), all[:2], "711")
	if len(profiles) != 1 {
		t.Fatal(profiles)
	}
	p := profiles[0]
	if p.Repeated != 1 || *p.MedianSpread != 2 || len(p.Widest) != 1 || len(p.Tiers) != 2 || p.Tiers[0].MedianSpread != nil {
		t.Fatal(p)
	}
	if p.Bands[0].Catalog != 2.5 || p.Bands[0].Median != 1.5 || p.Bands[0].P25 != 1.25 || p.Bands[0].P75 != 1.75 {
		t.Fatal(p.Bands)
	}
	if len(rigProfiles(catalogMedians(all), all, "5128")) != 0 {
		t.Fatal("unexpected rig")
	}
}

func TestAnalysisMatchesStayWithinSelectionAndRig(t *testing.T) {
	model := func(brand string, price float64) *analyticsIEM {
		return &analyticsIEM{brandKey: brand, brand: brand, price: price, hasPrice: true,
			cons: map[string]*consEntry{"711": {measCount: 2, spread: 1, normalized: make([]float32, 120)}},
		}
	}
	a, b, c := model("a", 100), model("b", 75), model("c", 80)
	api := &API{data: &analyticsData{items: []*analyticsIEM{a, b, c}, edges: []simEdge{
		{a, b, "711", .5}, {a, c, "711", .75}, {b, a, "711", .8}, {a, c, "5128", 1},
	}}}
	for query, want := range map[string]int{"?rig=711": 1, "?brand=a": 0, "?brand=a&brand=c&rig=711": 0} {
		res, err := api.Analytics(httptest.NewRequest("GET", "/api/v1/analytics"+query, nil))
		if err != nil {
			t.Fatal(err)
		}
		out := res.(map[string]any)
		if got := len(out["price_matches"].([]priceMatch)); got != want {
			t.Fatalf("query %s matches %d, want %d", query, got, want)
		}
		if query == "?rig=711" && out["similarity"].(similarityStats).Edges != 3 {
			t.Fatal("included another rig")
		}
		if query == "?brand=a" && out["similarity"].(similarityStats).Edges != 0 {
			t.Fatal("included unselected neighbor")
		}
	}
}
