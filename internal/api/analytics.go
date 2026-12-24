package api

import (
	"cmp"
	"context"
	"database/sql"
	"math"
	"net/http"
	"net/url"
	"slices"
	"sort"
	"time"

	"measurements/internal/storage/curves"
)

type consEntry struct {
	rig         string
	sourceCount int
	measCount   int
	spread      float64
	bands       [6]float64
	normalized  []float32
}

type analyticsIEM struct {
	brandKey, iemKey, brand, name string
	price                         float64
	hasPrice                      bool
	sourceCount                   int
	measurements                  int
	sourceCounts                  map[int64]int
	cons                          map[string]*consEntry
}

type sourceStat struct {
	ID           int64  `json:"id"`
	Username     string `json:"username"`
	Name         string `json:"name"`
	Rig          string `json:"rig"`
	IEMCount     int    `json:"iem_count"`
	Measurements int    `json:"measurements"`
}

type simEdge struct {
	from, to *analyticsIEM
	rig      string
	distance float64
}

type analyticsData struct {
	reference   map[string][6]float64
	items       []*analyticsIEM
	byKey       map[[2]string]*analyticsIEM
	sources     []sourceStat
	edges       []simEdge
	recordings  int
	normalized  int
	totalPoints int64
	issues      int
}

func (a *API) loadAnalytics(ctx context.Context) (*analyticsData, error) {
	a.dataMu.Lock()
	defer a.dataMu.Unlock()
	if a.data != nil {
		return a.data, nil
	}
	d := &analyticsData{byKey: map[[2]string]*analyticsIEM{}}

	rows, err := a.db.QueryContext(ctx, `
SELECT p.brand_key, p.iem_key, MIN(p.brand), MIN(p.name), AVG(p.price_usd)
FROM phone_catalog p GROUP BY p.brand_key, p.iem_key`)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		it := &analyticsIEM{sourceCounts: map[int64]int{}, cons: map[string]*consEntry{}}
		var price sql.NullFloat64
		if err = rows.Scan(&it.brandKey, &it.iemKey, &it.brand, &it.name, &price); err != nil {
			rows.Close()
			return nil, err
		}
		if price.Valid {
			it.price, it.hasPrice = price.Float64, true
		}
		d.items = append(d.items, it)
		d.byKey[[2]string{it.brandKey, it.iemKey}] = it
	}
	if err = rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()

	srcCounts := map[int64][2]int{}
	rows, err = a.db.QueryContext(ctx, `SELECT p.brand_key, p.iem_key, p.source_id, COUNT(rc.id)
FROM phone_catalog p LEFT JOIN recording_catalog rc ON rc.record_id = p.record_id
GROUP BY p.brand_key, p.iem_key, p.source_id`)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var bk, ik string
		var sid int64
		var count int
		if err = rows.Scan(&bk, &ik, &sid, &count); err != nil {
			rows.Close()
			return nil, err
		}
		if it := d.byKey[[2]string{bk, ik}]; it != nil {
			if _, seen := it.sourceCounts[sid]; !seen {
				it.sourceCount++
			}
			it.sourceCounts[sid] = count
			it.measurements += count
		}
		st := srcCounts[sid]
		st[0]++
		st[1] += count
		srcCounts[sid] = st
	}
	if err = rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()

	rows, err = a.db.QueryContext(ctx, `
SELECT p.source_id, MIN(p.source), MIN(p.source_name), MIN(p.type)
FROM phone_catalog p GROUP BY p.source_id ORDER BY p.source_id`)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var s sourceStat
		var typ string
		if err = rows.Scan(&s.ID, &s.Username, &s.Name, &typ); err != nil {
			rows.Close()
			return nil, err
		}
		st := srcCounts[s.ID]
		s.IEMCount = st[0]
		s.Measurements = st[1]
		s.Rig = curves.RigFor(typ)
		d.sources = append(d.sources, s)
	}
	if err = rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()

	rows, err = a.db.QueryContext(ctx, `SELECT brand_key, iem_key, rig_type, source_count, measurement_count, spread_db, median_curve FROM iem_consensus`)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var bk, ik, rig string
		var sc, mc int
		var spread float64
		var blob []byte
		if err = rows.Scan(&bk, &ik, &rig, &sc, &mc, &spread, &blob); err != nil {
			rows.Close()
			return nil, err
		}
		it := d.byKey[[2]string{bk, ik}]
		curve, ok := curves.DecodeCurve(blob)
		if it == nil || !ok {
			continue
		}
		it.cons[rig] = &consEntry{rig: rig, sourceCount: sc, measCount: mc, spread: spread, normalized: normalizeCurve(curve)}
		it.cons[rig].bands = bandLevels(it.cons[rig].normalized)
	}
	if err = rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()

	rows, err = a.db.QueryContext(ctx, `SELECT brand_key, iem_key, similar_brand_key, similar_iem_key, rig_type, distance_db FROM iem_similarities`)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var e simEdge
		var aKey, bKey [2]string
		if err = rows.Scan(&aKey[0], &aKey[1], &bKey[0], &bKey[1], &e.rig, &e.distance); err != nil {
			rows.Close()
			return nil, err
		}
		e.from, e.to = d.byKey[aKey], d.byKey[bKey]
		d.edges = append(d.edges, e)
	}
	if err = rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()
	slices.SortFunc(d.edges, func(a, b simEdge) int {
		if c := cmp.Compare(a.distance, b.distance); c != 0 {
			return c
		}
		if c := cmp.Compare(a.rig, b.rig); c != 0 {
			return c
		}
		var ab, ai, bb, bi, atb, ati, btb, bti string
		if a.from != nil {
			ab, ai = a.from.brandKey, a.from.iemKey
		}
		if b.from != nil {
			bb, bi = b.from.brandKey, b.from.iemKey
		}
		if a.to != nil {
			atb, ati = a.to.brandKey, a.to.iemKey
		}
		if b.to != nil {
			btb, bti = b.to.brandKey, b.to.iemKey
		}
		return cmp.Or(cmp.Compare(ab, bb), cmp.Compare(ai, bi), cmp.Compare(atb, btb), cmp.Compare(ati, bti))
	})

	if err = a.db.QueryRowContext(ctx, `SELECT COUNT(*), COALESCE(SUM(normalized),0), COALESCE(SUM(point_count),0) FROM recording_catalog`).Scan(&d.recordings, &d.normalized, &d.totalPoints); err != nil {
		return nil, err
	}
	if err = a.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM issues`).Scan(&d.issues); err != nil {
		return nil, err
	}
	d.reference = catalogMedians(d.items)
	a.data = d
	return d, nil
}

func normalizeCurve(c []float32) []float32 {
	var sum float64
	var n int
	for i, v := range c {
		f := curves.GridFrequency(i)
		if f >= 500 && f <= 1000 {
			sum += float64(v)
			n++
		}
	}
	mean := float32(0)
	if n > 0 {
		mean = float32(sum / float64(n))
	}
	out := make([]float32, len(c))
	for i, v := range c {
		out[i] = v - mean
	}
	return out
}

type analyticsFilter struct {
	rig        string
	brands     map[string]bool
	minSources int
	minPrice   sql.NullFloat64
	maxPrice   sql.NullFloat64
}

func parseAnalyticsFilterFromValues(v url.Values) (analyticsFilter, error) {
	p := params{Values: v}
	f := analyticsFilter{rig: p.rig()}
	f.minSources = p.integer("min_sources", 0)
	f.minPrice, f.maxPrice = p.bounds("price")
	if p.err != nil {
		return f, p.err
	}
	if v.Has("brand") {
		brands, err := nameSet(v, "brand")
		if err != nil {
			return f, err
		}
		f.brands = brands
	}
	return f, nil
}

func parseAnalyticsFilter(r *http.Request) (analyticsFilter, error) {
	v := r.URL.Query()
	if err := validateKeys(v, "rig", "brand", "min_price", "max_price", "min_sources"); err != nil {
		return analyticsFilter{}, err
	}
	return parseAnalyticsFilterFromValues(v)
}

func (f analyticsFilter) accepts(it *analyticsIEM) bool {
	if len(f.brands) > 0 && !f.brands[it.brandKey] {
		return false
	}
	if it.sourceCount < f.minSources {
		return false
	}
	if (f.minPrice.Valid || f.maxPrice.Valid) && !it.hasPrice {
		return false
	}
	if f.minPrice.Valid && it.price < f.minPrice.Float64 {
		return false
	}
	if f.maxPrice.Valid && it.price > f.maxPrice.Float64 {
		return false
	}
	if f.rig != "" {
		if _, ok := it.cons[f.rig]; !ok {
			return false
		}
	}
	return true
}

type HistogramBucket struct {
	Label string  `json:"label"`
	Min   float64 `json:"min"`
	Max   float64 `json:"max,omitempty"`
	Count int     `json:"count"`
}

func makeHistogram(values []float64, edges []float64, labels []string) []HistogramBucket {
	out := make([]HistogramBucket, len(edges)-1)
	for i := range out {
		out[i] = HistogramBucket{Label: labels[i], Min: edges[i], Max: edges[i+1]}
		if i == len(out)-1 {
			out[i].Max = 0
		}
	}
	for _, v := range values {
		for i := 0; i < len(edges)-1; i++ {
			last := i == len(edges)-2
			if v >= edges[i] && (last && v <= edges[i+1] || !last && v < edges[i+1]) {
				out[i].Count++
				break
			}
		}
	}
	return out
}

type BrandStat struct {
	BrandKey     string   `json:"brand_key"`
	Brand        string   `json:"brand"`
	IEMCount     int      `json:"iem_count"`
	Measured     int      `json:"measured"`
	Sources      int      `json:"sources"`
	AvgPrice     *float64 `json:"avg_price"`
	Measurements int      `json:"measurements"`
}

type CurvePoint struct {
	FrequencyHz float64 `json:"frequency_hz"`
	MeanDB      float64 `json:"mean_db"`
	P25DB       float64 `json:"p25_db"`
	P75DB       float64 `json:"p75_db"`
}

type RigSummary struct {
	Rig              string       `json:"rig"`
	IEMCount         int          `json:"iem_count"`
	Repeated         int          `json:"repeated"`
	MeasurementCount int          `json:"measurement_count"`
	AvgSpreadDB      float64      `json:"avg_spread_db"`
	AvgSources       float64      `json:"avg_sources"`
	Curve            []CurvePoint `json:"curve"`
}

type ScatterPoint struct {
	ID           string   `json:"id"`
	Brand        string   `json:"brand"`
	Name         string   `json:"name"`
	Price        *float64 `json:"price"`
	Sources      int      `json:"sources"`
	Measurements int      `json:"measurements"`
	Spread711    *float64 `json:"spread_711"`
	Spread5128   *float64 `json:"spread_5128"`
}

type RunInfo struct {
	ID         int64  `json:"id"`
	StartedAt  string `json:"started_at"`
	FinishedAt string `json:"finished_at"`
	Status     string `json:"status"`
	Issues     int    `json:"issues"`
}

type SnapshotInfo struct {
	Version   int64  `json:"version"`
	Generated string `json:"generated_at"`
}

type similarityStats struct {
	Edges     int               `json:"edges"`
	AvgDB     float64           `json:"avg_distance_db"`
	MedianDB  float64           `json:"median_distance_db"`
	Histogram []HistogramBucket `json:"histogram"`
}

func (a *API) recentRuns(ctx context.Context) ([]RunInfo, error) {
	rows, err := a.db.QueryContext(ctx, `
SELECT r.id, r.started_at, COALESCE(r.finished_at, ''), r.status,
       (SELECT COUNT(*) FROM issues i WHERE i.run_id = r.id)
FROM runs r ORDER BY r.id DESC LIMIT 8`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	runs := []RunInfo{}
	for rows.Next() {
		var r RunInfo
		if err = rows.Scan(&r.ID, &r.StartedAt, &r.FinishedAt, &r.Status, &r.Issues); err != nil {
			return nil, err
		}
		runs = append(runs, r)
	}
	return runs, rows.Err()
}

func rigSummaries(items []*analyticsIEM) []RigSummary {
	out := []RigSummary{}
	for _, rig := range []string{"711", "5128"} {
		var entries []*consEntry
		var totalSpread, totalSources float64
		repeated := 0
		meas := 0
		for _, it := range items {
			if c := it.cons[rig]; c != nil {
				entries = append(entries, c)
				if c.measCount > 1 {
					totalSpread += c.spread
					repeated++
				}
				totalSources += float64(c.sourceCount)
				meas += c.measCount
			}
		}
		if len(entries) == 0 {
			continue
		}
		points := make([]CurvePoint, curves.GridSize)
		vals := make([]float64, len(entries))
		for g := 0; g < curves.GridSize; g++ {
			var sum float64
			for i, c := range entries {
				v := float64(c.normalized[g])
				vals[i] = v
				sum += v
			}
			sort.Float64s(vals)
			points[g] = CurvePoint{
				FrequencyHz: curves.GridFrequency(g),
				MeanDB:      round2(sum / float64(len(entries))),
				P25DB:       round2(percentile(vals, 0.25)),
				P75DB:       round2(percentile(vals, 0.75)),
			}
		}
		out = append(out, RigSummary{
			Rig: rig, Repeated: repeated, IEMCount: len(entries), MeasurementCount: meas,
			AvgSpreadDB: round2(totalSpread / float64(max(1, repeated))),
			AvgSources:  round2(totalSources / float64(len(entries))),
			Curve:       points,
		})
	}
	return out
}

func percentile(sorted []float64, p float64) float64 {
	if len(sorted) == 0 {
		return 0
	}
	if len(sorted) == 1 {
		return sorted[0]
	}
	pos := p * float64(len(sorted)-1)
	lo := int(math.Floor(pos))
	hi := int(math.Ceil(pos))
	if lo == hi {
		return sorted[lo]
	}
	return sorted[lo] + (pos-float64(lo))*(sorted[hi]-sorted[lo])
}

func medianSorted(sorted []float64) float64 { return percentile(sorted, 0.5) }

func buildSummary(d *analyticsData, items []*analyticsIEM) map[string]any {
	type brandAgg struct {
		stat     BrandStat
		priceSum float64
		priceN   int
		sources  map[int64]bool
	}
	brands := map[string]*brandAgg{}
	sources := map[int64]bool{}
	var prices []float64
	measured, cons711, cons5128, consTotal, recTotal := 0, 0, 0, 0, 0
	for _, it := range items {
		if it.measurements > 0 {
			measured++
		}
		recTotal += it.measurements
		b := brands[it.brandKey]
		if b == nil {
			b = &brandAgg{
				stat:    BrandStat{BrandKey: it.brandKey, Brand: it.brand},
				sources: map[int64]bool{},
			}
			brands[it.brandKey] = b
		}
		b.stat.IEMCount++
		b.stat.Measurements += it.measurements
		if it.measurements > 0 {
			b.stat.Measured++
		}
		for sid := range it.sourceCounts {
			sources[sid] = true
			b.sources[sid] = true
		}
		if it.hasPrice {
			prices = append(prices, it.price)
			b.priceSum += it.price
			b.priceN++
		}
		if it.cons["711"] != nil {
			cons711++
		}
		if it.cons["5128"] != nil {
			cons5128++
		}
		if len(it.cons) > 0 {
			consTotal++
		}
	}

	brandStats := make([]BrandStat, 0, len(brands))
	for _, b := range brands {
		b.stat.Sources = len(b.sources)
		if b.priceN > 0 {
			v := round2(b.priceSum / float64(b.priceN))
			b.stat.AvgPrice = &v
		}
		brandStats = append(brandStats, b.stat)
	}
	sort.Slice(brandStats, func(i, j int) bool {
		if brandStats[i].IEMCount != brandStats[j].IEMCount {
			return brandStats[i].IEMCount > brandStats[j].IEMCount
		}
		if brandStats[i].Measured != brandStats[j].Measured {
			return brandStats[i].Measured > brandStats[j].Measured
		}
		return brandStats[i].Brand < brandStats[j].Brand
	})

	var priceAvg, priceMedian *float64
	if len(prices) > 0 {
		sum := 0.0
		for _, p := range prices {
			sum += p
		}
		a := round2(sum / float64(len(prices)))
		sort.Float64s(prices)
		m := round2(medianSorted(prices))
		priceAvg, priceMedian = &a, &m
	}

	histogramValues := prices
	return map[string]any{
		"iems": len(items), "brands": len(brands), "measured_iems": measured,
		"sources": len(sources), "recordings": recTotal,
		"consensus_711": cons711, "consensus_5128": cons5128, "consensus_total": consTotal,
		"priced_iems": len(prices), "avg_price_usd": priceAvg, "median_price_usd": priceMedian,
		"price_histogram": makeHistogram(histogramValues,
			[]float64{0, 50, 100, 200, 300, 500, 1000, 2000, 5000, 1e9},
			[]string{"<$50", "$50-100", "$100-200", "$200-300", "$300-500", "$500-1k", "$1k-2k", "$2k-5k", "$5k+"}),
		"top_brands": brandStats[:min(15, len(brandStats))],
		"rigs":       rigSummaries(items),
	}
}

func (a *API) Dashboard(r *http.Request) (any, error) {
	if err := validateOnlyKeys(r.URL.Query()); err != nil {
		return nil, err
	}
	d, err := a.loadAnalytics(r.Context())
	if err != nil {
		return nil, err
	}
	runs, err := a.recentRuns(r.Context())
	if err != nil {
		return nil, err
	}
	summary := buildSummary(d, d.items)
	limitedSources := make([]sourceStat, len(d.sources))
	copy(limitedSources, d.sources)
	sort.Slice(limitedSources, func(i, j int) bool {
		if limitedSources[i].Measurements != limitedSources[j].Measurements {
			return limitedSources[i].Measurements > limitedSources[j].Measurements
		}
		return limitedSources[i].Username < limitedSources[j].Username
	})
	if len(limitedSources) > 20 {
		limitedSources = limitedSources[:20]
	}
	normPct := 0.0
	if d.recordings > 0 {
		normPct = round2(100 * float64(d.normalized) / float64(d.recordings))
	}
	return map[string]any{
		"snapshot":    map[string]any{"version": a.snapshotV, "generated_at": time.Now().UTC().Format(time.RFC3339)},
		"summary":     summary,
		"sources":     limitedSources,
		"recent_runs": runs,
		"issues":      d.issues,
		"quality": map[string]any{
			"recordings": d.recordings, "normalized": d.normalized, "normalized_pct": normPct,
			"total_points": d.totalPoints, "avg_points": func() float64 {
				if d.recordings == 0 {
					return 0
				}
				return round2(float64(d.totalPoints) / float64(d.recordings))
			}(),
		},
	}, nil
}

func (a *API) Analytics(r *http.Request) (any, error) {
	f, err := parseAnalyticsFilter(r)
	if err != nil {
		return nil, err
	}
	d, err := a.loadAnalytics(r.Context())
	if err != nil {
		return nil, err
	}

	items := make([]*analyticsIEM, 0, len(d.items))
	included := map[*analyticsIEM]bool{}
	selected := map[int64]sourceStat{}
	var spreads [2][]float64
	var sourcesList []float64
	for _, it := range d.items {
		if !f.accepts(it) {
			continue
		}
		items = append(items, it)
		included[it] = true
		for sid, count := range it.sourceCounts {
			stat := selected[sid]
			stat.IEMCount++
			stat.Measurements += count
			selected[sid] = stat
		}
		sourcesList = append(sourcesList, float64(it.sourceCount))
		for i, rig := range []string{"711", "5128"} {
			if c := it.cons[rig]; c != nil && c.measCount > 1 && (f.rig == "" || rig == f.rig) {
				spreads[i] = append(spreads[i], c.spread)
			}
		}
	}

	summary := buildSummary(d, items)
	summary["source_histogram"] = makeHistogram(sourcesList,
		[]float64{1, 2, 3, 5, 1000}, []string{"1", "2", "3-4", "5+"})

	var distances []float64
	var sum float64
	matches := []priceMatch{}
	for _, e := range d.edges {
		if included[e.from] && included[e.to] && (f.rig == "" || f.rig == e.rig) {
			if len(matches) < 10 && e.from.hasPrice && e.to.hasPrice && e.to.price <= e.from.price*0.75 {
				matches = append(matches, priceMatch{e.rig, modelName(e.from), modelName(e.to), round2(e.from.price), round2(e.to.price), e.distance})
			}
			distances = append(distances, e.distance)
			sum += e.distance
		}
	}
	sim := similarityStats{Edges: len(distances)}
	if len(distances) > 0 {
		sim.AvgDB = round2(sum / float64(len(distances)))
		sim.MedianDB = round2(medianSorted(distances))
	}
	sim.Histogram = makeHistogram(distances,
		[]float64{0, .5, 1, 1.5, 2, 3, 4, 6, 1e9},
		[]string{"<0.5", "0.5-1", "1-1.5", "1.5-2", "2-3", "3-4", "4-6", "6+"})

	spreadHist := map[string][]HistogramBucket{}
	for i, rig := range []string{"711", "5128"} {
		spreadHist[rig] = makeHistogram(spreads[i],
			[]float64{0, .5, 1, 2, 3, 5, 10, 100}, []string{"<0.5", "0.5-1", "1-2", "2-3", "3-5", "5-10", "10+"})
	}

	priced := make([]*analyticsIEM, 0, len(items))
	for _, it := range items {
		if !it.hasPrice {
			continue
		}
		for rig, c := range it.cons {
			if c.measCount >= 2 && (f.rig == "" || f.rig == rig) {
				priced = append(priced, it)
				break
			}
		}
	}
	n := min(len(priced), 600)
	scatter := make([]ScatterPoint, 0, n)
	for i := range n {
		it := priced[i*len(priced)/n]
		sp := ScatterPoint{
			ID: iemID(it.brandKey, it.iemKey), Brand: it.brand, Name: it.name,
			Sources: it.sourceCount, Measurements: it.measurements,
		}
		if it.hasPrice {
			p := round2(it.price)
			sp.Price = &p
		}
		if c := it.cons["711"]; c != nil && c.measCount > 1 && (f.rig == "" || f.rig == "711") {
			v := round2(c.spread)
			sp.Spread711 = &v
		}
		if c := it.cons["5128"]; c != nil && c.measCount > 1 && (f.rig == "" || f.rig == "5128") {
			v := round2(c.spread)
			sp.Spread5128 = &v
		}
		scatter = append(scatter, sp)
	}

	src := make([]sourceStat, 0, len(selected))
	for _, s := range d.sources {
		if stat, ok := selected[s.ID]; ok {
			s.IEMCount, s.Measurements = stat.IEMCount, stat.Measurements
			src = append(src, s)
		}
	}
	sort.SliceStable(src, func(i, j int) bool { return src[i].Measurements > src[j].Measurements })

	brandOpts := allBrandOptions(d)
	out := map[string]any{
		"generated_at": time.Now().UTC().Format(time.RFC3339),
		"snapshot":     map[string]any{"version": a.snapshotV},
		"filters": map[string]any{
			"rig": f.rig, "brands": keysOf(f.brands), "min_price": nullFloat(f.minPrice),
			"max_price": nullFloat(f.maxPrice), "min_sources": f.minSources,
		},
		"summary":          summary,
		"similarity":       sim,
		"price_matches":    matches,
		"profiles":         rigProfiles(d.reference, items, f.rig),
		"spread_histogram": spreadHist,
		"scatter":          scatter,
		"brands":           brandOpts,
		"sources":          src,
		"quality": map[string]any{
			"configured_iems": len(d.items), "selected_iems": len(items),
			"recordings_total": d.recordings,
			"issues":           d.issues,
		},
	}
	return out, nil
}

func keysOf(m map[string]bool) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

func nullFloat(n sql.NullFloat64) *float64 {
	if !n.Valid {
		return nil
	}
	v := round2(n.Float64)
	return &v
}

func (a *API) Events(w http.ResponseWriter, r *http.Request) {
	if err := validateOnlyKeys(r.URL.Query()); err != nil {
		writeError(w, r, err)
		return
	}
	a.hub.ServeHTTP(w, r)
}

type brandOption struct {
	BrandKey string `json:"brand_key"`
	Brand    string `json:"brand"`
	IEMs     int    `json:"iems"`
}

func allBrandOptions(d *analyticsData) []brandOption {
	m := map[string]*brandOption{}
	for _, it := range d.items {
		b := m[it.brandKey]
		if b == nil {
			b = &brandOption{BrandKey: it.brandKey, Brand: it.brand}
			m[it.brandKey] = b
		}
		b.IEMs++
	}
	out := make([]brandOption, 0, len(m))
	for _, b := range m {
		out = append(out, *b)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].IEMs != out[j].IEMs {
			return out[i].IEMs > out[j].IEMs
		}
		return out[i].Brand < out[j].Brand
	})
	return out
}
