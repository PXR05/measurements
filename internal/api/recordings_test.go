package api

import (
	"fmt"
	"strings"
	"testing"

	"measurements/internal/testfixture"
)

func TestRecordings(t *testing.T) {
	live := seededAPI(t, testfixture.Source(t, nil))
	model := single(t, getJSON[Page[IEM]](t, live, "iems?brand=moondrop").Data)
	for filter, total := range map[string]int64{
		"iem=" + model.ID: 1, "iem=" + model.ID + "&brand=other": 0,
		"normalized=true&channel=L": 2, "normalized=false": 0, "brand=moondrop&source_id=2": 0,
		"brand=other&brand=Moondrop&source=LAB&source_id=1&sample=&channel=l&rig=711&min_points=24&q=aria": 1,
	} {
		page := getJSON[Page[Measurement]](t, live, "measurements?"+filter)
		if page.Pagination.Total != total || int64(len(page.Data)) != total || page.Data == nil {
			t.Errorf("%s: %+v", filter, page)
		}
	}
	item := getJSON[struct{ Data Measurement }](t, live, "measurements/1").Data
	if item.Channel != "L" || !strings.Contains(get(t, live, "measurements/1/raw", 200), "20 80") {
		t.Fatal(item)
	}
}

func TestRecordingPagination(t *testing.T) {
	live := seededAPI(t, testfixture.Source(t, nil))
	for filter, ids := range map[string][2]int64{
		"sort=id":    {1, 2},
		"order=desc": {2, 1},
		"source_id=2&source_id=1&sort=points&order=desc": {1, 2},
		"sort=brand&order=desc":                          {1, 2},
	} {
		for offset, want := range ids {
			path := fmt.Sprintf("measurements?%s&limit=1&offset=%d", filter, offset)
			page := getJSON[Page[Measurement]](t, live, path)
			meta := Pagination{Limit: 1, Offset: offset, Total: 2, HasMore: offset == 0}
			if page.Pagination != meta || single(t, page.Data).ID != want {
				t.Errorf("%s: %+v", path, page)
			}
		}
	}
	end := getJSON[Page[Measurement]](t, live, "measurements?offset=2")
	if end.Data == nil || len(end.Data) != 0 || end.Pagination != (Pagination{Limit: 50, Offset: 2, Total: 2}) {
		t.Fatal(end)
	}
}

func TestPoints(t *testing.T) {
	live := seededAPI(t, testfixture.Source(t, nil))
	for _, tc := range []struct {
		filter string
		total  int64
		hz     float64
	}{
		{"normalized=true", 120, 20}, {"max_frequency=30", 1, 20},
		{"min_frequency=20&max_frequency=420&sort=frequency&order=desc", 2, 420},
		{"order=desc&offset=1", 24, 8820}, {"sort=frequency&offset=1", 24, 420},
	} {
		page := getJSON[Page[Point]](t, live, "measurements/1/points?limit=1&"+tc.filter)
		if page.Pagination.Total != tc.total || single(t, page.Data).FrequencyHz != tc.hz {
			t.Errorf("%s: %+v", tc.filter, page)
		}
	}
	end := getJSON[Page[Point]](t, live, "measurements/1/points?offset=24")
	if end.Data == nil || len(end.Data) != 0 || end.Pagination.Total != 24 {
		t.Fatal(end)
	}
}
