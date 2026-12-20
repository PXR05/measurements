package api

import (
	"fmt"
	"net/http"
	"testing"

	"measurements/internal/testfixture"
)

func TestPossibleMatches(t *testing.T) {
	live := seededAPI(t, testfixture.Source(t, nil))
	type result struct {
		Matches []struct{ Score int } `json:"possible_matches"`
	}
	for path, want := range map[string]int{
		"brands?q=moondorp&matches=1": 88,
		"iems?q=aria-2&matches=1":     100,
		"iems?q=aria2&matches=0":      0,
		"iems?q=aria2&min_price=90":   0,
	} {
		hits := getJSON[result](t, live, path).Matches
		if hits == nil || want == 0 && len(hits) > 0 || want > 0 && single(t, hits).Score != want {
			t.Errorf("%s: %v", path, hits)
		}
	}
}

func TestIEMDetail(t *testing.T) {
	live := seededAPI(t, testfixture.Source(t, nil))
	page := getJSON[Page[IEM]](t, live, "iems?brand=moondrop")
	id := single(t, page.Data).ID
	d := getJSON[struct{ Data IEMDetail }](t, live, "iems/"+id).Data
	if d.ID != id || len(d.Consensus) != 1 || len(d.Consensus[0].Points) != 120 || len(d.Similar) != 1 || len(d.Sources) != 1 {
		t.Fatal("incomplete IEM detail")
	}
	source := d.Sources[0]
	if source.RigDescription == nil || *source.RigDescription != "Test rig" || len(source.Measurements) != 1 || source.Measurements[0].PointCount != 24 {
		t.Fatalf("unexpected source: %+v", source)
	}

	similar := getJSON[Page[SimilarIEM]](t, live, "iems/"+id+"/similar?cheaper=true")
	if len(similar.Data) != 1 || similar.Data[0].Name != "Aria 2" {
		t.Fatal(similar)
	}
}

func TestCatalogAcrossSources(t *testing.T) {
	o := testfixture.Source(t, func(w http.ResponseWriter, r *http.Request) bool {
		switch r.URL.Path {
		case "/registry":
			fmt.Fprintf(w, `[
 {"username":"one","urlType":"altDomain","altDomain":"http://%[1]s","dbs":[{"type":"IEMs","folder":"/"}]},
 {"username":"two","urlType":"altDomain","altDomain":"http://%[1]s","dbs":[{"type":"5128","folder":"/two"}]}]`, r.Host)
		case "/two/data/phone_book.json":
			fmt.Fprint(w, `[{"name":"MOONDROP","phones":[{"name":"aria-2","price":100,"file":"second"}]}]`)
		default:
			return false
		}
		return true
	})
	live := seededAPI(t, o)

	page := getJSON[Page[IEM]](t, live, "iems?min_sources=2&min_price=90&max_price=90")
	if len(page.Data) != 1 || page.Data[0].SourceCount != 2 || page.Data[0].PriceUSD == nil || *page.Data[0].PriceUSD != 90 {
		t.Fatal(page)
	}
	for path, total := range map[string]int64{
		"sources?rig=5128": 1, "brands?source=one&rig=5128": 0, "iems?source=one&source=two": 2, "iems?source=one&measured=true": 2,
	} {
		if got := getJSON[Page[any]](t, live, path).Pagination.Total; got != total {
			t.Errorf("%s: got %d, want %d", path, got, total)
		}
	}
}
