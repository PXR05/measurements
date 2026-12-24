package api

import (
	"encoding/json"
	"measurements/internal/testfixture"
	"testing"
)

func TestLibraryAndQuality(t *testing.T) {
	live := seededAPI(t, testfixture.Source(t, nil))
	get(t, live, "library?rig=bad", 400)
	var lib struct {
		Models []libraryModel
		Hz     []float64
	}
	if err := json.Unmarshal([]byte(get(t, live, "library?rig=711", 200)), &lib); err != nil || len(lib.Models) != 2 || len(lib.Hz) != 120 {
		t.Fatal(lib, err)
	}
	for _, m := range lib.Models {
		if len(m.Bands) != 6 || len(m.Curve) != 120 || m.Spread != nil {
			t.Fatal(m)
		}
		var traces struct{ Data []trace }
		if err := json.Unmarshal([]byte(get(t, live, "iems/"+m.ID+"/traces", 200)), &traces); err != nil || len(traces.Data) != 1 || len(traces.Data[0].Curve) != 120 {
			t.Fatal(traces, err)
		}
	}
	var report qualityReport
	if err := json.Unmarshal([]byte(get(t, live, "quality?rig=711", 200)), &report); err != nil || report.Total != 2 || len(report.Pairs) != 0 {
		t.Fatal(report, err)
	}
}
