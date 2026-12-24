package api

import (
	"encoding/json"
	"strings"
	"testing"

	"measurements/internal/testfixture"
)

func TestAnalyticsDetailEndpoints(t *testing.T) {
	live := seededAPI(t, testfixture.Source(t, nil))

	body := get(t, live, "analytics/brands?limit=1&offset=0&sort=brand&order=asc", 200)
	var brandsResp struct {
		Total int `json:"total"`
		Data  []struct {
			Brand string `json:"brand"`
		} `json:"data"`
	}
	if err := json.Unmarshal([]byte(body), &brandsResp); err != nil {
		t.Fatal(err)
	}
	if brandsResp.Total != 2 || len(brandsResp.Data) != 1 {
		t.Fatalf("brands pagination mismatch: %+v", brandsResp)
	}

	csvBody := get(t, live, "analytics/brands?format=csv", 200)
	if !strings.HasPrefix(csvBody, "Brand,Models,Measured,Sources,Recordings") {
		t.Fatalf("unexpected brands CSV header: %q", csvBody)
	}

	srcBody := get(t, live, "analytics/sources?sort=measurements&order=desc", 200)
	var srcResp struct {
		Total int `json:"total"`
	}
	if err := json.Unmarshal([]byte(srcBody), &srcResp); err != nil {
		t.Fatal(err)
	}
	if srcResp.Total != 1 {
		t.Fatalf("expected 1 source, got %d", srcResp.Total)
	}

	outBody := get(t, live, "analytics/outliers?rig=711&limit=10", 200)
	var outResp struct {
		Total int `json:"total"`
		Data  []struct {
			DistanceDB float64    `json:"distance_db"`
			Deltas     [6]float64 `json:"deltas"`
		} `json:"data"`
	}
	if err := json.Unmarshal([]byte(outBody), &outResp); err != nil {
		t.Fatal(err)
	}
	if outResp.Total != 2 || len(outResp.Data) != 2 {
		t.Fatalf("unexpected outliers: %+v", outResp)
	}

	get(t, live, "analytics/brands?limit=999", 400)
	get(t, live, "analytics/brands?format=xml", 400)
	get(t, live, "analytics/alternatives?limit=10", 200)
	get(t, live, "analytics/spread?limit=10", 200)
}
