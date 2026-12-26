package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"flag"
	"fmt"
	"hash/fnv"
	"math"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"measurements/internal/storage"
	"measurements/internal/storage/curves"
)

const modelBucketCount = 64

var bandLimits = [...]float64{20, 60, 250, 500, 2000, 4000, 8000}

var heroFeaturedIDs = []string{
	"truthear/hexa",
	"moondrop/blessing 3",
	"sennheiser/ie600",
	"truthear/gate",
	"kiwi ears/cadenza",
	"truthear/pure",
	"7hz/timeless",
	"letshuoer/s12",
	"thieaudio/hype 4",
	"truthear/nova",
	"aful/explorer",
	"kiwi ears/ke4",
	"moondrop/chu 2",
	"simgot/ea1000",
	"softears/volume s",
	"aful/magic one",
}

type rigEntry struct {
	Sources    int        `json:"sources"`
	Recordings int        `json:"recordings"`
	Spread     *float64   `json:"spread"`
	Bands      [6]float64 `json:"bands"`
	curve      []float64
}

type modelItem struct {
	ID           string              `json:"id"`
	BrandKey     string              `json:"brand_key"`
	Brand        string              `json:"brand"`
	Name         string              `json:"name"`
	Price        *float64            `json:"price"`
	SourceCounts map[string]int      `json:"source_counts"`
	Measurements int                 `json:"measurements"`
	Rigs         map[string]rigEntry `json:"rigs"`
}

type libraryModel struct {
	ID         string    `json:"id"`
	Brand      string    `json:"brand"`
	Name       string    `json:"name"`
	Price      *float64  `json:"price"`
	Sources    int       `json:"sources"`
	Recordings int       `json:"recordings"`
	Bands      []float64 `json:"bands"`
	Curve      []float64 `json:"curve"`
	Spread     *float64  `json:"spread"`
}

type sourceMeta struct {
	ID       int64  `json:"id"`
	Username string `json:"username"`
	Name     string `json:"name"`
	Rig      string `json:"rig"`
}

type sourceStat struct {
	ID           int64  `json:"id"`
	Username     string `json:"username"`
	Name         string `json:"name"`
	Rig          string `json:"rig"`
	IEMCount     int    `json:"iem_count"`
	Measurements int    `json:"measurements"`
}

type brandStat struct {
	BrandKey     string   `json:"brand_key"`
	Brand        string   `json:"brand"`
	IEMCount     int      `json:"iem_count"`
	Measured     int      `json:"measured"`
	Sources      int      `json:"sources"`
	Measurements int      `json:"measurements"`
	AvgPrice     *float64 `json:"avg_price"`
}

type rigCurvePoint struct {
	FrequencyHZ float64 `json:"frequency_hz"`
	MeanDB      float64 `json:"mean_db"`
	P25DB       float64 `json:"p25_db"`
	P75DB       float64 `json:"p75_db"`
}

type rigSummary struct {
	Rig              string          `json:"rig"`
	IEMCount         int             `json:"iem_count"`
	Repeated         int             `json:"repeated"`
	MeasurementCount int             `json:"measurement_count"`
	AvgSpreadDB      float64         `json:"avg_spread_db"`
	AvgSources       float64         `json:"avg_sources"`
	Curve            []rigCurvePoint `json:"curve"`
}

type histogramBucket struct {
	Label string `json:"label"`
	Count int    `json:"count"`
}

type runItem struct {
	ID        int64  `json:"id"`
	StartedAt string `json:"started_at"`
	Status    string `json:"status"`
	Issues    int    `json:"issues"`
}

type snapshotStats struct {
	TotalPoints int64 `json:"total_points"`
	Issues      int   `json:"issues"`
	Recordings  int   `json:"recordings"`
	Normalized  int   `json:"normalized"`
}

type snapshotTrace struct {
	ID      int64     `json:"id"`
	Source  string    `json:"source"`
	Channel string    `json:"channel"`
	Sample  string    `json:"sample"`
	Label   string    `json:"label"`
	Rig     string    `json:"rig"`
	Curve   []float64 `json:"curve"`
}

type modelSourceEntry struct {
	Username     string          `json:"username"`
	Price        string          `json:"price"`
	Measurements []measurementID `json:"measurements"`
}

type measurementID struct {
	ID int64 `json:"id"`
}

type modelBucketEntry struct {
	Sources []modelSourceEntry `json:"sources"`
	Traces  []snapshotTrace    `json:"traces"`
}

type qualityPair struct {
	ID      string  `json:"id"`
	Source  string  `json:"source"`
	Variant string  `json:"variant"`
	Sample  string  `json:"sample"`
	RMS     float64 `json:"rms"`
}

type qualityBias struct {
	Source string     `json:"source"`
	Models int        `json:"models"`
	Bands  [6]float64 `json:"bands"`
}

type qualityReport struct {
	Pairs    []qualityPair `json:"pairs"`
	Bias     []qualityBias `json:"bias"`
	Failed   int           `json:"failed"`
	Warnings int           `json:"warnings"`
	Total    int           `json:"total"`
}

func round2(v float64) float64 {
	return math.Round(v*100) / 100
}

func normalizeCurve(raw []float32) []float32 {
	var sum float64
	var count int
	for i, v := range raw {
		hz := curves.GridFrequency(i)
		if hz >= 500 && hz <= 1000 {
			sum += float64(v)
			count++
		}
	}
	offset := 0.0
	if count > 0 {
		offset = sum / float64(count)
	}
	out := make([]float32, len(raw))
	for i, v := range raw {
		out[i] = float32(float64(v) - offset)
	}
	return out
}

func bandLevels(curve []float32) [6]float64 {
	var out [6]float64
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

func percentileSorted(sorted []float64, p float64) float64 {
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

func makeHistogram(values []float64, edges []float64, labels []string) []histogramBucket {
	counts := make([]int, len(labels))
	for _, v := range values {
		for i := range labels {
			if v >= edges[i] && (i == len(labels)-1 || v < edges[i+1]) {
				counts[i]++
				break
			}
		}
	}
	out := make([]histogramBucket, len(labels))
	for i, label := range labels {
		out[i] = histogramBucket{Label: label, Count: counts[i]}
	}
	return out
}

func modelBucket(id string) int {
	h := fnv.New32a()
	_, _ = h.Write([]byte(id))
	return int(h.Sum32() & (modelBucketCount - 1))
}

func writeJSON(path string, v any) (int64, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return 0, err
	}
	data, err := json.Marshal(v)
	if err != nil {
		return 0, err
	}
	if err := os.WriteFile(path, data, 0o644); err != nil {
		return 0, err
	}
	return int64(len(data)), nil
}

func main() {
	dbPath := flag.String("db", "internal/data/measurements.sqlite", "base SQLite database path")
	outDir := flag.String("out", "internal/ui/snapshot", "output snapshot directory")
	limit := flag.Int("limit", 0, "optional cap on exported models (0 = all)")
	flag.Parse()

	if err := export(*dbPath, *outDir, *limit); err != nil {
		fmt.Fprintf(os.Stderr, "export failed: %v\n", err)
		os.Exit(1)
	}
}

func export(dbPath, outDir string, limit int) error {
	ctx := context.Background()
	snapPath, err := storage.Current(dbPath)
	if err != nil {
		return err
	}
	db, err := storage.Open(snapPath, true)
	if err != nil {
		return err
	}
	defer db.Close()

	var version int64 = 1
	_ = db.QueryRowContext(ctx, `SELECT version FROM catalog_state LIMIT 1`).Scan(&version)
	generatedAt := time.Now().UTC().Format(time.RFC3339)

	items, byKey, err := loadModels(ctx, db, limit)
	if err != nil {
		return err
	}
	if len(items) == 0 {
		return fmt.Errorf("no models found in %s", snapPath)
	}

	sort.Slice(items, func(i, j int) bool {
		if items[i].ID != items[j].ID {
			return items[i].ID < items[j].ID
		}
		return items[i].Brand < items[j].Brand
	})

	indexByID := make(map[string]int, len(items))
	for i, m := range items {
		indexByID[m.ID] = i
	}

	sourceSet := map[int64]bool{}
	err = storage.Each(ctx, db, `SELECT p.brand_key, p.iem_key, p.source_id, COUNT(rc.id)
FROM phone_catalog p LEFT JOIN recording_catalog rc ON rc.record_id = p.record_id
GROUP BY p.brand_key, p.iem_key, p.source_id`, func(row *sql.Rows) error {
		var bk, ik string
		var sid int64
		var count int
		if err := row.Scan(&bk, &ik, &sid, &count); err != nil {
			return err
		}
		m := byKey[[2]string{bk, ik}]
		if m == nil {
			return nil
		}
		key := fmt.Sprintf("%d", sid)
		m.SourceCounts[key] += count
		m.Measurements += count
		sourceSet[sid] = true
		return nil
	})
	if err != nil {
		return err
	}

	sources := []sourceMeta{}
	err = storage.Each(ctx, db, `SELECT p.source_id, MIN(p.source), MIN(p.source_name), MIN(p.type)
FROM phone_catalog p GROUP BY p.source_id ORDER BY p.source_id`, func(row *sql.Rows) error {
		var s sourceMeta
		var typ string
		if err := row.Scan(&s.ID, &s.Username, &s.Name, &typ); err != nil {
			return err
		}
		if !sourceSet[s.ID] {
			return nil
		}
		s.Rig = curves.RigFor(typ)
		sources = append(sources, s)
		return nil
	})
	if err != nil {
		return err
	}

	err = storage.Each(ctx, db, `SELECT brand_key, iem_key, rig_type, source_count, measurement_count, spread_db, median_curve
FROM iem_consensus`, func(row *sql.Rows) error {
		var bk, ik, rig string
		var sc, mc int
		var spread float64
		var blob []byte
		if err := row.Scan(&bk, &ik, &rig, &sc, &mc, &spread, &blob); err != nil {
			return err
		}
		m := byKey[[2]string{bk, ik}]
		if m == nil {
			return nil
		}
		raw, ok := curves.DecodeCurve(blob)
		if !ok {
			return nil
		}
		norm := normalizeCurve(raw)
		curve := make([]float64, len(norm))
		for i, v := range norm {
			curve[i] = round2(float64(v))
		}
		rawBands := bandLevels(norm)
		var bands [6]float64
		for i := range bands {
			bands[i] = round2(rawBands[i])
		}
		var sp *float64
		if mc >= 2 {
			v := round2(spread)
			sp = &v
		}
		m.Rigs[rig] = rigEntry{
			Sources:    sc,
			Recordings: mc,
			Spread:     sp,
			Bands:      bands,
			curve:      curve,
		}
		return nil
	})
	if err != nil {
		return err
	}

	hz := make([]float64, curves.GridSize)
	for i := range hz {
		hz[i] = curves.GridFrequency(i)
	}

	reference := map[string][6]float64{}
	for _, rig := range []string{"711", "5128"} {
		var ref [6]float64
		for b := range 6 {
			vals := make([]float64, 0, len(items))
			for _, m := range items {
				if rd, ok := m.Rigs[rig]; ok {
					vals = append(vals, rd.Bands[b])
				}
			}
			sort.Float64s(vals)
			ref[b] = round2(percentileSorted(vals, 0.5))
		}
		reference[rig] = ref
	}

	rigSummariesOut := computeRigSummaries(items, hz)

	type edgeRow struct {
		from, to int
		rigFlag  int
		dist     float64
	}
	var edgeRows []edgeRow
	err = storage.Each(ctx, db, `SELECT brand_key, iem_key, similar_brand_key, similar_iem_key, rig_type, distance_db
FROM iem_similarities ORDER BY distance_db ASC`, func(row *sql.Rows) error {
		var bk, ik, sbk, sik, rig string
		var dist float64
		if err := row.Scan(&bk, &ik, &sbk, &sik, &rig, &dist); err != nil {
			return err
		}
		from := byKey[[2]string{bk, ik}]
		to := byKey[[2]string{sbk, sik}]
		if from == nil || to == nil {
			return nil
		}
		flag := 0
		if rig == "5128" {
			flag = 1
		}
		edgeRows = append(edgeRows, edgeRow{
			from:    indexByID[from.ID],
			to:      indexByID[to.ID],
			rigFlag: flag,
			dist:    round2(dist),
		})
		return nil
	})
	if err != nil {
		return err
	}
	edges := make([][4]any, len(edgeRows))
	for i, e := range edgeRows {
		edges[i] = [4]any{e.from, e.to, e.rigFlag, e.dist}
	}

	buckets, quality, stats, err := loadTracesAndQuality(ctx, db, byKey)
	if err != nil {
		return err
	}

	runs := []runItem{}
	_ = storage.Each(ctx, db, `SELECT r.id, r.started_at, r.status, COUNT(i.id)
FROM runs r LEFT JOIN issues i ON i.run_id = r.id
GROUP BY r.id ORDER BY r.id DESC LIMIT 6`, func(row *sql.Rows) error {
		var r runItem
		if err := row.Scan(&r.ID, &r.StartedAt, &r.Status, &r.Issues); err != nil {
			return err
		}
		runs = append(runs, r)
		return nil
	})
	_ = db.QueryRowContext(ctx, `SELECT COUNT(*) FROM issues`).Scan(&stats.Issues)

	if err := os.RemoveAll(outDir); err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Join(outDir, "models"), 0o755); err != nil {
		return err
	}

	var totalBytes int64
	var maxBytes int64
	var maxFile string
	var fileCount int
	record := func(name string, n int64) {
		fileCount++
		totalBytes += n
		if n > maxBytes {
			maxBytes = n
			maxFile = name
		}
	}

	dashboardPayload := buildDashboard(version, generatedAt, items, sources, rigSummariesOut, runs, stats)
	n, err := writeJSON(filepath.Join(outDir, "dashboard.json"), dashboardPayload)
	if err != nil {
		return err
	}
	record("dashboard.json", n)

	featuredPayload := buildFeatured(version, hz, reference, items)
	n, err = writeJSON(filepath.Join(outDir, "featured.json"), featuredPayload)
	if err != nil {
		return err
	}
	record("featured.json", n)

	for _, rig := range []string{"711", "5128"} {
		libModels := make([]libraryModel, len(items))
		for i, m := range items {
			lm := libraryModel{ID: m.ID, Brand: m.Brand, Name: m.Name, Price: m.Price}
			if rd, ok := m.Rigs[rig]; ok {
				lm.Sources = rd.Sources
				lm.Recordings = rd.Recordings
				lm.Spread = rd.Spread
				lm.Bands = rd.Bands[:]
				lm.Curve = rd.curve
			}
			libModels[i] = lm
		}
		name := "library-" + rig + ".json"
		n, err = writeJSON(filepath.Join(outDir, name), map[string]any{
			"version":   version,
			"rig":       rig,
			"hz":        hz,
			"reference": reference[rig],
			"models":    libModels,
		})
		if err != nil {
			return err
		}
		record(name, n)
	}

	analyticsPayload := map[string]any{
		"version":            version,
		"generated_at":       generatedAt,
		"hz":                 hz,
		"reference":          reference,
		"sources":            sources,
		"default_rig_curves": rigSummariesOut,
		"stats":              stats,
		"models":             items,
	}
	n, err = writeJSON(filepath.Join(outDir, "analytics.json"), analyticsPayload)
	if err != nil {
		return err
	}
	record("analytics.json", n)

	n, err = writeJSON(filepath.Join(outDir, "edges.json"), edges)
	if err != nil {
		return err
	}
	record("edges.json", n)

	for _, rig := range []string{"711", "5128"} {
		name := "quality-" + rig + ".json"
		n, err = writeJSON(filepath.Join(outDir, name), quality[rig])
		if err != nil {
			return err
		}
		record(name, n)
	}

	for b := range modelBucketCount {
		name := fmt.Sprintf("models/%02x.json", b)
		n, err = writeJSON(filepath.Join(outDir, name), buckets[b])
		if err != nil {
			return err
		}
		record(name, n)
	}

	fmt.Printf("exported %d models, %d sources, %d edges across %d files to %s (total %.2f MB, largest %s %.2f MB)\n",
		len(items), len(sources), len(edges), fileCount, outDir,
		float64(totalBytes)/(1024*1024), maxFile, float64(maxBytes)/(1024*1024))
	return nil
}

func loadModels(ctx context.Context, db *sql.DB, limit int) ([]*modelItem, map[[2]string]*modelItem, error) {
	items := []*modelItem{}
	byKey := map[[2]string]*modelItem{}
	err := storage.Each(ctx, db, `SELECT p.brand_key, p.iem_key, MIN(p.brand), MIN(p.name), AVG(p.price_usd)
FROM phone_catalog p GROUP BY p.brand_key, p.iem_key`, func(row *sql.Rows) error {
		var bk, ik, brand, name string
		var price sql.NullFloat64
		if err := row.Scan(&bk, &ik, &brand, &name, &price); err != nil {
			return err
		}
		var p *float64
		if price.Valid && price.Float64 > 0 {
			v := round2(price.Float64)
			p = &v
		}
		m := &modelItem{
			ID:           bk + "/" + ik,
			BrandKey:     bk,
			Brand:        brand,
			Name:         name,
			Price:        p,
			SourceCounts: map[string]int{},
			Rigs:         map[string]rigEntry{},
		}
		items = append(items, m)
		byKey[[2]string{bk, ik}] = m
		return nil
	})
	if err != nil {
		return nil, nil, err
	}
	if limit > 0 && len(items) > limit {
		items = items[:limit]
		filtered := make(map[[2]string]*modelItem, len(items))
		for _, m := range items {
			filtered[[2]string{m.BrandKey, m.ID[len(m.BrandKey)+1:]}] = m
		}
		byKey = filtered
	}
	return items, byKey, nil
}

func computeRigSummaries(items []*modelItem, hz []float64) []rigSummary {
	out := []rigSummary{}
	for _, rig := range []string{"711", "5128"} {
		selected := []rigEntry{}
		measTotal := 0
		srcTotal := 0
		repeated := 0
		spreadSum := 0.0
		for _, m := range items {
			r, ok := m.Rigs[rig]
			if !ok {
				continue
			}
			selected = append(selected, r)
			measTotal += r.Recordings
			srcTotal += r.Sources
			if r.Recordings >= 2 && r.Spread != nil {
				repeated++
				spreadSum += *r.Spread
			}
		}
		if len(selected) == 0 {
			continue
		}
		curve := make([]rigCurvePoint, len(hz))
		vals := make([]float64, len(selected))
		for i, f := range hz {
			sum := 0.0
			for j, s := range selected {
				v := s.curve[i]
				vals[j] = v
				sum += v
			}
			sort.Float64s(vals)
			curve[i] = rigCurvePoint{
				FrequencyHZ: f,
				MeanDB:      round2(sum / float64(len(selected))),
				P25DB:       round2(percentileSorted(vals, 0.25)),
				P75DB:       round2(percentileSorted(vals, 0.75)),
			}
		}
		avgSpread := 0.0
		if repeated > 0 {
			avgSpread = round2(spreadSum / float64(repeated))
		}
		out = append(out, rigSummary{
			Rig:              rig,
			IEMCount:         len(selected),
			Repeated:         repeated,
			MeasurementCount: measTotal,
			AvgSpreadDB:      avgSpread,
			AvgSources:       round2(float64(srcTotal) / float64(len(selected))),
			Curve:            curve,
		})
	}
	return out
}

func buildDashboard(
	version int64,
	generatedAt string,
	items []*modelItem,
	sources []sourceMeta,
	rigSummariesOut []rigSummary,
	runs []runItem,
	stats snapshotStats,
) map[string]any {
	type brandAgg struct {
		stat     brandStat
		priceSum float64
		priceN   int
		sources  map[string]bool
	}
	brands := map[string]*brandAgg{}
	sourceCounts := map[string][2]int{}
	sourceSet := map[string]bool{}
	var prices []float64
	measured, cons711, cons5128, consTotal, recTotal := 0, 0, 0, 0, 0
	for _, m := range items {
		if m.Measurements > 0 {
			measured++
		}
		recTotal += m.Measurements
		b := brands[m.BrandKey]
		if b == nil {
			b = &brandAgg{
				stat:    brandStat{BrandKey: m.BrandKey, Brand: m.Brand},
				sources: map[string]bool{},
			}
			brands[m.BrandKey] = b
		}
		b.stat.IEMCount++
		b.stat.Measurements += m.Measurements
		if m.Measurements > 0 {
			b.stat.Measured++
		}
		for sid, n := range m.SourceCounts {
			sourceSet[sid] = true
			b.sources[sid] = true
			sc := sourceCounts[sid]
			sc[0]++
			sc[1] += n
			sourceCounts[sid] = sc
		}
		if m.Price != nil {
			prices = append(prices, *m.Price)
			b.priceSum += *m.Price
			b.priceN++
		}
		if _, ok := m.Rigs["711"]; ok {
			cons711++
		}
		if _, ok := m.Rigs["5128"]; ok {
			cons5128++
		}
		if len(m.Rigs) > 0 {
			consTotal++
		}
	}

	brandList := make([]brandStat, 0, len(brands))
	for _, b := range brands {
		b.stat.Sources = len(b.sources)
		if b.priceN > 0 {
			v := round2(b.priceSum / float64(b.priceN))
			b.stat.AvgPrice = &v
		}
		brandList = append(brandList, b.stat)
	}
	sort.Slice(brandList, func(i, j int) bool {
		if brandList[i].IEMCount != brandList[j].IEMCount {
			return brandList[i].IEMCount > brandList[j].IEMCount
		}
		if brandList[i].Measured != brandList[j].Measured {
			return brandList[i].Measured > brandList[j].Measured
		}
		return brandList[i].Brand < brandList[j].Brand
	})
	if len(brandList) > 15 {
		brandList = brandList[:15]
	}

	var avgPrice, medianPrice *float64
	if len(prices) > 0 {
		sum := 0.0
		for _, p := range prices {
			sum += p
		}
		a := round2(sum / float64(len(prices)))
		sort.Float64s(prices)
		med := round2(percentileSorted(prices, 0.5))
		avgPrice, medianPrice = &a, &med
	}

	srcList := make([]sourceStat, 0, len(sources))
	for _, s := range sources {
		key := fmt.Sprintf("%d", s.ID)
		sc := sourceCounts[key]
		if sc[0] == 0 {
			continue
		}
		srcList = append(srcList, sourceStat{
			ID:           s.ID,
			Username:     s.Username,
			Name:         s.Name,
			Rig:          s.Rig,
			IEMCount:     sc[0],
			Measurements: sc[1],
		})
	}
	sort.Slice(srcList, func(i, j int) bool {
		if srcList[i].Measurements != srcList[j].Measurements {
			return srcList[i].Measurements > srcList[j].Measurements
		}
		return srcList[i].Username < srcList[j].Username
	})
	if len(srcList) > 20 {
		srcList = srcList[:20]
	}

	normPct := 0.0
	avgPoints := 0.0
	if stats.Recordings > 0 {
		normPct = round2(100 * float64(stats.Normalized) / float64(stats.Recordings))
		avgPoints = round2(float64(stats.TotalPoints) / float64(stats.Recordings))
	}

	return map[string]any{
		"snapshot": map[string]any{"version": version, "generated_at": generatedAt},
		"summary": map[string]any{
			"iems":             len(items),
			"brands":           len(brands),
			"measured_iems":    measured,
			"sources":          len(sourceSet),
			"recordings":       recTotal,
			"consensus_711":    cons711,
			"consensus_5128":   cons5128,
			"consensus_total":  consTotal,
			"priced_iems":      len(prices),
			"avg_price_usd":    avgPrice,
			"median_price_usd": medianPrice,
			"price_histogram": makeHistogram(
				prices,
				[]float64{0, 50, 100, 200, 300, 500, 1000, 2000, 5000, 1e9},
				[]string{"<$50", "$50-100", "$100-200", "$200-300", "$300-500", "$500-1k", "$1k-2k", "$2k-5k", "$5k+"},
			),
			"top_brands": brandList,
			"rigs":       rigSummariesOut,
		},
		"sources":     srcList,
		"recent_runs": runs,
		"issues":      stats.Issues,
		"quality": map[string]any{
			"recordings":     stats.Recordings,
			"normalized":     stats.Normalized,
			"normalized_pct": normPct,
			"total_points":   stats.TotalPoints,
			"avg_points":     avgPoints,
		},
	}
}

func canonID(s string) string {
	r := strings.NewReplacer(" ", "", "-", "", "_", "", ".", "")
	return r.Replace(strings.ToLower(s))
}

func buildFeatured(
	version int64,
	hz []float64,
	reference map[string][6]float64,
	items []*modelItem,
) map[string]any {
	byLowerID := make(map[string]*modelItem, len(items))
	byCanonID := make(map[string]*modelItem, len(items))
	for _, m := range items {
		byLowerID[strings.ToLower(m.ID)] = m
		ck := canonID(m.ID)
		if byCanonID[ck] == nil {
			byCanonID[ck] = m
		}
	}
	picked := []*modelItem{}
	seen := map[string]bool{}
	for _, id := range heroFeaturedIDs {
		m := byLowerID[id]
		if m == nil {
			m = byCanonID[canonID(id)]
		}
		if m != nil && !seen[m.ID] {
			seen[m.ID] = true
			picked = append(picked, m)
		}
	}
	if len(picked) < 12 {
		dual := []*modelItem{}
		for _, m := range items {
			if !seen[m.ID] && len(m.Rigs) == 2 {
				dual = append(dual, m)
			}
		}
		sort.SliceStable(dual, func(i, j int) bool {
			return len(dual[i].SourceCounts) > len(dual[j].SourceCounts)
		})
		for _, m := range dual {
			if len(picked) >= 16 {
				break
			}
			seen[m.ID] = true
			picked = append(picked, m)
		}
	}

	rigsOut := map[string][]libraryModel{}
	for _, rig := range []string{"711", "5128"} {
		list := make([]libraryModel, 0, len(picked))
		for _, m := range picked {
			lm := libraryModel{ID: m.ID, Brand: m.Brand, Name: m.Name, Price: m.Price}
			if rd, ok := m.Rigs[rig]; ok {
				lm.Sources = rd.Sources
				lm.Recordings = rd.Recordings
				lm.Spread = rd.Spread
				lm.Bands = rd.Bands[:]
				lm.Curve = rd.curve
			}
			list = append(list, lm)
		}
		rigsOut[rig] = list
	}
	return map[string]any{
		"version":   version,
		"hz":        hz,
		"reference": reference,
		"rigs":      rigsOut,
	}
}

type bandMean struct {
	sum [6]float64
	n   int
}

type pairKey struct {
	variant int64
	sample  string
}

type pairChannels struct {
	left, right []float32
}

type rigAcc struct {
	report qualityReport
	pairs  map[pairKey]*pairChannels
	models map[string]map[int64]*bandMean
	names  map[int64]string
}

func newRigAcc() *rigAcc {
	return &rigAcc{
		report: qualityReport{Pairs: []qualityPair{}, Bias: []qualityBias{}},
		pairs:  map[pairKey]*pairChannels{},
		models: map[string]map[int64]*bandMean{},
		names:  map[int64]string{},
	}
}

func (acc *rigAcc) finalize() qualityReport {
	sort.SliceStable(acc.report.Pairs, func(i, j int) bool {
		return acc.report.Pairs[i].RMS > acc.report.Pairs[j].RMS
	})
	bias := map[int64]*qualityBias{}
	for _, srcs := range acc.models {
		if len(srcs) < 2 {
			continue
		}
		for sid, own := range srcs {
			if bias[sid] == nil {
				bias[sid] = &qualityBias{Source: acc.names[sid]}
			}
			b := bias[sid]
			b.Models++
			for i, x := range own.sum {
				var other float64
				for id, peer := range srcs {
					if id != sid {
						other += peer.sum[i] / float64(peer.n)
					}
				}
				b.Bands[i] += x/float64(own.n) - other/float64(len(srcs)-1)
			}
		}
	}
	for _, b := range bias {
		for i, x := range b.Bands {
			b.Bands[i] = round2(x / float64(b.Models))
		}
		acc.report.Bias = append(acc.report.Bias, *b)
	}
	sort.Slice(acc.report.Bias, func(i, j int) bool {
		return acc.report.Bias[i].Models > acc.report.Bias[j].Models
	})
	return acc.report
}

func channelPairRMS(a, b []float32) float64 {
	var sum float64
	var n int
	for i := range a {
		if curves.GridFrequency(i) > 10000 {
			break
		}
		d := float64(a[i] - b[i])
		sum += d * d
		n++
	}
	if n == 0 {
		return 0
	}
	return round2(math.Sqrt(sum / float64(n)))
}

type rawTrace struct {
	id        int64
	source    string
	channel   string
	sample    string
	label     string
	rig       string
	price     string
	variantID int64
	norm      []float32
}

func loadTracesAndQuality(
	ctx context.Context,
	db *sql.DB,
	byKey map[[2]string]*modelItem,
) ([modelBucketCount]map[string]modelBucketEntry, map[string]qualityReport, snapshotStats, error) {
	accs := map[string]*rigAcc{"711": newRigAcc(), "5128": newRigAcc()}
	var stats snapshotStats
	var buckets [modelBucketCount]map[string]modelBucketEntry
	for i := range buckets {
		buckets[i] = map[string]modelBucketEntry{}
	}
	collected := map[string]map[string][]rawTrace{}

	err := storage.Each(ctx, db, `SELECT p.brand_key, p.iem_key, p.source_id, p.source, p.type, p.price,
rc.id, rc.channel, rc.sample, m.variant_id, v.file_stem, m.point_count,
COALESCE(json_array_length(m.parse_issues_json), 0), mc.curve
FROM recording_catalog rc
JOIN phone_catalog p ON p.record_id = rc.record_id
JOIN measurements m ON m.id = rc.id
JOIN variants v ON v.id = m.variant_id
LEFT JOIN measurement_curves mc ON mc.measurement_id = m.id
ORDER BY rc.id`, func(row *sql.Rows) error {
		var bk, ik, srcName, typ, priceStr, ch, sample, label string
		var sid, recID, variantID int64
		var pointCount, issues int
		var blob []byte
		if err := row.Scan(&bk, &ik, &sid, &srcName, &typ, &priceStr, &recID, &ch, &sample, &variantID, &label, &pointCount, &issues, &blob); err != nil {
			return err
		}
		m := byKey[[2]string{bk, ik}]
		if m == nil {
			return nil
		}
		rig := curves.RigFor(typ)
		acc := accs[rig]
		if acc == nil {
			return nil
		}
		stats.Recordings++
		stats.TotalPoints += int64(pointCount)
		acc.report.Total++
		if issues > 0 {
			acc.report.Warnings++
		}
		raw, ok := curves.DecodeCurve(blob)
		if !ok {
			acc.report.Failed++
			return nil
		}
		stats.Normalized++
		norm := normalizeCurve(raw)
		id := m.ID
		acc.names[sid] = srcName
		if acc.models[id] == nil {
			acc.models[id] = map[int64]*bandMean{}
		}
		if acc.models[id][sid] == nil {
			acc.models[id][sid] = &bandMean{}
		}
		bm := acc.models[id][sid]
		bm.n++
		for i, x := range bandLevels(norm) {
			bm.sum[i] += x
		}

		pk := pairKey{variant: variantID, sample: sample}
		if acc.pairs[pk] == nil {
			acc.pairs[pk] = &pairChannels{}
		}
		pc := acc.pairs[pk]
		chLower := strings.ToLower(strings.TrimSpace(ch))
		switch chLower {
		case "l", "left":
			pc.left = norm
		case "r", "right":
			pc.right = norm
		}
		if pc.left != nil && pc.right != nil {
			acc.report.Pairs = append(acc.report.Pairs, qualityPair{
				ID:      id,
				Source:  srcName,
				Variant: label,
				Sample:  sample,
				RMS:     channelPairRMS(pc.left, pc.right),
			})
			delete(acc.pairs, pk)
		}

		if collected[id] == nil {
			collected[id] = map[string][]rawTrace{}
		}
		collected[id][rig] = append(collected[id][rig], rawTrace{
			id:        recID,
			source:    srcName,
			channel:   ch,
			sample:    sample,
			label:     label,
			rig:       rig,
			price:     priceStr,
			variantID: variantID,
			norm:      norm,
		})
		return nil
	})
	if err != nil {
		return buckets, nil, stats, err
	}

	for id, byRig := range collected {
		var traces []snapshotTrace
		srcMap := map[string]*modelSourceEntry{}
		for _, rig := range []string{"711", "5128"} {
			pool := byRig[rig]
			if len(pool) == 0 {
				continue
			}
			picked := pickTracesPerSource(pool)
			for _, t := range picked {
				c := make([]float64, len(t.norm))
				for i, v := range t.norm {
					c[i] = round2(float64(v))
				}
				traces = append(traces, snapshotTrace{
					ID:      t.id,
					Source:  t.source,
					Channel: t.channel,
					Sample:  t.sample,
					Label:   t.label,
					Rig:     t.rig,
					Curve:   c,
				})
				se := srcMap[t.source]
				if se == nil {
					se = &modelSourceEntry{Username: t.source, Price: t.price, Measurements: []measurementID{}}
					srcMap[t.source] = se
				}
				se.Measurements = append(se.Measurements, measurementID{ID: t.id})
			}
		}
		if len(traces) > 0 {
			sources := make([]modelSourceEntry, 0, len(srcMap))
			for _, se := range srcMap {
				sources = append(sources, *se)
			}
			sort.Slice(sources, func(i, j int) bool { return sources[i].Username < sources[j].Username })
			b := modelBucket(id)
			buckets[b][id] = modelBucketEntry{Sources: sources, Traces: traces}
		}
	}

	quality := map[string]qualityReport{
		"711":  accs["711"].finalize(),
		"5128": accs["5128"].finalize(),
	}
	return buckets, quality, stats, nil
}

func pickTracesPerSource(pool []rawTrace) []rawTrace {
	bySource := map[string][]rawTrace{}
	for _, t := range pool {
		bySource[t.source] = append(bySource[t.source], t)
	}
	sources := make([]string, 0, len(bySource))
	for s := range bySource {
		sources = append(sources, s)
	}
	sort.Strings(sources)

	var out []rawTrace
	for _, s := range sources {
		srcTraces := bySource[s]
		sort.Slice(srcTraces, func(i, j int) bool {
			if srcTraces[i].variantID != srcTraces[j].variantID {
				return srcTraces[i].variantID < srcTraces[j].variantID
			}
			if srcTraces[i].sample != srcTraces[j].sample {
				return srcTraces[i].sample < srcTraces[j].sample
			}
			if srcTraces[i].channel != srcTraces[j].channel {
				return srcTraces[i].channel < srcTraces[j].channel
			}
			return srcTraces[i].id < srcTraces[j].id
		})

		type grpKey struct {
			variantID int64
			sample    string
		}
		var order []grpKey
		groups := map[grpKey][]rawTrace{}
		for _, t := range srcTraces {
			k := grpKey{variantID: t.variantID, sample: t.sample}
			if _, exists := groups[k]; !exists {
				order = append(order, k)
			}
			groups[k] = append(groups[k], t)
		}

		var left, right *rawTrace
		for _, k := range order {
			var l, r *rawTrace
			grp := groups[k]
			for i := range grp {
				c := strings.ToLower(strings.TrimSpace(grp[i].channel))
				if l == nil && (c == "l" || c == "left") {
					l = &grp[i]
				} else if r == nil && (c == "r" || c == "right") {
					r = &grp[i]
				}
			}
			if l != nil && r != nil {
				left, right = l, r
				break
			}
		}

		if left != nil && right != nil {
			out = append(out, *left, *right)
		} else if len(srcTraces) > 0 {
			out = append(out, srcTraces[0])
		}
	}
	return out
}
