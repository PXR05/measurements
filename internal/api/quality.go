package api

import (
	"database/sql"
	"math"
	"measurements/internal/storage"
	"measurements/internal/storage/curves"
	"net/http"
	"sort"
	"strings"
)

type pairResult struct {
	ID      string  `json:"id"`
	Source  string  `json:"source"`
	Variant string  `json:"variant"`
	Sample  string  `json:"sample"`
	RMS     float64 `json:"rms"`
}

type residual struct {
	Source string     `json:"source"`
	Models int        `json:"models"`
	Bands  [6]float64 `json:"bands"`
}

type qualityReport struct {
	Pairs    []pairResult `json:"pairs"`
	Bias     []residual   `json:"bias"`
	Failed   int          `json:"failed"`
	Warnings int          `json:"warnings"`
	Total    int          `json:"total"`
}

type bandMean struct {
	sum [6]float64
	n   int
}

type rigQualityAcc struct {
	report *qualityReport
	pairs  map[qualityPairKey]*qualityChannels
	models map[string]map[int64]*bandMean
	names  map[int64]string
}

type qualityPairKey struct {
	variant int64
	sample  string
}

type qualityChannels struct{ left, right []float32 }

func newRigQualityAcc() *rigQualityAcc {
	return &rigQualityAcc{
		report: &qualityReport{Pairs: []pairResult{}, Bias: []residual{}},
		pairs:  map[qualityPairKey]*qualityChannels{},
		models: map[string]map[int64]*bandMean{},
		names:  map[int64]string{},
	}
}

func (acc *rigQualityAcc) finalize() *qualityReport {
	report := acc.report
	sort.SliceStable(report.Pairs, func(i, j int) bool { return report.Pairs[i].RMS > report.Pairs[j].RMS })
	bias := map[int64]*residual{}
	for _, sources := range acc.models {
		if len(sources) < 2 {
			continue
		}
		for sid, own := range sources {
			if bias[sid] == nil {
				bias[sid] = &residual{Source: acc.names[sid]}
			}
			b := bias[sid]
			b.Models++
			for i, x := range own.sum {
				var other float64
				for id, peer := range sources {
					if id != sid {
						other += peer.sum[i] / float64(peer.n)
					}
				}
				b.Bands[i] += x/float64(own.n) - other/float64(len(sources)-1)
			}
		}
	}
	for _, b := range bias {
		for i, x := range b.Bands {
			b.Bands[i] = round2(x / float64(b.Models))
		}
		report.Bias = append(report.Bias, *b)
	}
	sort.Slice(report.Bias, func(i, j int) bool { return report.Bias[i].Models > report.Bias[j].Models })
	return report
}

func (a *API) Quality(r *http.Request) (any, error) {
	v := r.URL.Query()
	if err := validateOnlyKeys(v, "rig"); err != nil {
		return nil, err
	}
	rig := v.Get("rig")
	if rig != "711" && rig != "5128" {
		return nil, invalid("choose rig 711 or 5128")
	}
	a.qualityMu.Lock()
	defer a.qualityMu.Unlock()
	if cached := a.quality[rig]; cached != nil {
		return cached, nil
	}

	accs := map[string]*rigQualityAcc{
		"711":  newRigQualityAcc(),
		"5128": newRigQualityAcc(),
	}
	err := storage.Each(r.Context(), a.db, `SELECT p.brand_key,p.iem_key,p.source_id,p.source,p.type,m.variant_id,v.file_stem,rc.sample,rc.channel,mc.curve,coalesce(json_array_length(m.parse_issues_json),0)
 FROM recording_catalog rc JOIN phone_catalog p ON p.record_id=rc.record_id JOIN measurements m ON m.id=rc.id JOIN variants v ON v.id=m.variant_id LEFT JOIN measurement_curves mc ON mc.measurement_id=m.id ORDER BY rc.id`, func(row *sql.Rows) error {
		var b, k, name, typ, label, sample, ch string
		var sid, variant int64
		var blob []byte
		var issues int
		if err := row.Scan(&b, &k, &sid, &name, &typ, &variant, &label, &sample, &ch, &blob, &issues); err != nil {
			return err
		}
		acc := accs[curves.RigFor(typ)]
		if acc == nil {
			return nil
		}
		acc.report.Total++
		if issues > 0 {
			acc.report.Warnings++
		}
		c, ok := curves.DecodeCurve(blob)
		if !ok {
			acc.report.Failed++
			return nil
		}
		id := iemID(b, k)
		acc.names[sid] = name
		if acc.models[id] == nil {
			acc.models[id] = map[int64]*bandMean{}
		}
		if acc.models[id][sid] == nil {
			acc.models[id][sid] = &bandMean{}
		}
		m := acc.models[id][sid]
		m.n++
		for i, x := range bandLevels(normalizeCurve(c)) {
			m.sum[i] += x
		}
		pk := qualityPairKey{variant, sample}
		if acc.pairs[pk] == nil {
			acc.pairs[pk] = &qualityChannels{}
		}
		pair := acc.pairs[pk]
		switch strings.ToLower(ch) {
		case "l", "left":
			pair.left = c
		case "r", "right":
			pair.right = c
		}
		if pair.left != nil && pair.right != nil {
			var sum float64
			n := 0
			for i, x := range pair.left {
				if curves.GridFrequency(i) > 8000 {
					break
				}
				d := float64(x - pair.right[i])
				sum += d * d
				n++
			}
			acc.report.Pairs = append(acc.report.Pairs, pairResult{id, name, label, sample, round2(math.Sqrt(sum / float64(n)))})
			delete(acc.pairs, pk)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	if a.quality == nil {
		a.quality = map[string]*qualityReport{}
	}
	a.quality["711"] = accs["711"].finalize()
	a.quality["5128"] = accs["5128"].finalize()
	return a.quality[rig], nil
}
