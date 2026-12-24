package api

import (
	"sort"
	"strings"

	"measurements/internal/storage/curves"
)

type priceMatch struct {
	Rig              string  `json:"rig"`
	Model            string  `json:"model"`
	Alternative      string  `json:"alternative"`
	Price            float64 `json:"price"`
	AlternativePrice float64 `json:"alternative_price"`
	Distance         float64 `json:"distance_db"`
}

func modelName(it *analyticsIEM) string { return strings.TrimSpace(it.brand + " " + it.name) }

var bandLimits = [...]float64{20, 60, 250, 500, 2000, 4000, 8000}

func bandLevels(curve []float32) (out [6]float64) {
	var counts [6]int
	for i, v := range curve {
		hz := curves.GridFrequency(i)
		for b := range out {
			if hz >= bandLimits[b] && hz < bandLimits[b+1] {
				out[b] += float64(v)
				counts[b]++
				break
			}
		}
	}
	for b := range out {
		out[b] /= float64(max(1, counts[b]))
	}
	return out
}

type bandSummary struct {
	Low     float64 `json:"low_hz"`
	High    float64 `json:"high_hz"`
	Median  float64 `json:"median_db"`
	Catalog float64 `json:"catalog_db"`
	P25     float64 `json:"p25_db"`
	P75     float64 `json:"p75_db"`
}

type priceTier struct {
	Label        string     `json:"label"`
	Models       int        `json:"models"`
	Repeated     int        `json:"repeated"`
	MedianSpread *float64   `json:"median_spread_db"`
	Levels       [6]float64 `json:"levels_db"`
}

type spreadModel struct {
	Model      string  `json:"model"`
	Recordings int     `json:"recordings"`
	Spread     float64 `json:"spread_db"`
}

type rigProfile struct {
	Rig          string        `json:"rig"`
	Models       int           `json:"models"`
	Repeated     int           `json:"repeated"`
	MedianSpread *float64      `json:"median_spread_db"`
	P90Spread    *float64      `json:"p90_spread_db"`
	Bands        []bandSummary `json:"bands"`
	Tiers        []priceTier   `json:"tiers"`
	Widest       []spreadModel `json:"widest"`
}

func sortedLevels(entries []*consEntry, band int) []float64 {
	vals := make([]float64, len(entries))
	for i, e := range entries {
		vals[i] = e.bands[band]
	}
	sort.Float64s(vals)
	return vals
}

func spreadQuantile(sorted []float64, q float64) *float64 {
	if len(sorted) == 0 {
		return nil
	}
	v := round2(percentile(sorted, q))
	return &v
}

func catalogMedians(items []*analyticsIEM) map[string][6]float64 {
	out := map[string][6]float64{}
	for _, rig := range []string{"711", "5128"} {
		var entries []*consEntry
		for _, it := range items {
			if c := it.cons[rig]; c != nil {
				entries = append(entries, c)
			}
		}
		var levels [6]float64
		for b := range levels {
			levels[b] = round2(medianSorted(sortedLevels(entries, b)))
		}
		out[rig] = levels
	}
	return out
}

func rigProfiles(reference map[string][6]float64, items []*analyticsIEM, filter string) []rigProfile {
	profiles := []rigProfile{}
	for _, rig := range []string{"711", "5128"} {
		if filter != "" && filter != rig {
			continue
		}
		p := rigProfile{Rig: rig, Tiers: []priceTier{}, Widest: []spreadModel{}}
		var selected []*consEntry
		tierBounds := [...]float64{50, 150, 500, 1000}
		var tiers [len(tierBounds) + 1][]*consEntry
		var spread []float64
		for _, item := range items {
			c := item.cons[rig]
			if c == nil {
				continue
			}
			selected = append(selected, c)
			if c.measCount >= 2 {
				spread = append(spread, c.spread)
				p.Widest = append(p.Widest, spreadModel{modelName(item), c.measCount, c.spread})
			}
			if item.hasPrice {
				i := sort.Search(len(tierBounds), func(i int) bool { return item.price < tierBounds[i] })
				tiers[i] = append(tiers[i], c)
			}
		}
		if len(selected) == 0 {
			continue
		}
		p.Models, p.Repeated = len(selected), len(spread)
		sort.Float64s(spread)
		p.MedianSpread = spreadQuantile(spread, .5)
		p.P90Spread = spreadQuantile(spread, .9)
		sort.SliceStable(p.Widest, func(i, j int) bool { return p.Widest[i].Spread > p.Widest[j].Spread })
		p.Widest = p.Widest[:min(5, len(p.Widest))]
		for b := range reference[rig] {
			vals := sortedLevels(selected, b)
			p.Bands = append(p.Bands, bandSummary{
				Low: bandLimits[b], High: bandLimits[b+1],
				Median: round2(medianSorted(vals)), Catalog: reference[rig][b],
				P25: round2(percentile(vals, .25)), P75: round2(percentile(vals, .75)),
			})
		}
		for i, entries := range tiers {
			if len(entries) == 0 {
				continue
			}
			t := priceTier{Label: [...]string{"<$50", "$50–149", "$150–499", "$500–999", "$1,000+"}[i], Models: len(entries)}
			var values []float64
			for _, e := range entries {
				if e.measCount >= 2 {
					values = append(values, e.spread)
				}
			}
			sort.Float64s(values)
			t.Repeated = len(values)
			t.MedianSpread = spreadQuantile(values, .5)
			for b := range t.Levels {
				t.Levels[b] = round2(medianSorted(sortedLevels(entries, b)))
			}
			p.Tiers = append(p.Tiers, t)
		}
		profiles = append(profiles, p)
	}
	return profiles
}
