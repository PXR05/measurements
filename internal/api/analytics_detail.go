package api

import (
	"bytes"
	"encoding/csv"
	"fmt"
	"math"
	"net/http"
	"sort"
	"strconv"
	"strings"
)

type detailQuery struct {
	filter analyticsFilter
	q      string
	sort   string
	order  string
	limit  int
	offset int
	format string
	all    bool
}

func parseDetailQuery(r *http.Request, defaultSort string) (detailQuery, error) {
	v := r.URL.Query()
	if err := validateKeys(v, "rig", "brand", "min_price", "max_price", "min_sources", "q", "sort", "order", "limit", "offset", "format", "all"); err != nil {
		return detailQuery{}, err
	}
	f, err := parseAnalyticsFilterFromValues(v)
	if err != nil {
		return detailQuery{}, err
	}

	limit := 50
	if raw := v.Get("limit"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 1 || n > 500 {
			return detailQuery{}, invalid("limit must be between 1 and 500")
		}
		limit = n
	}
	offset := 0
	if raw := v.Get("offset"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 0 || n > 1_000_000 {
			return detailQuery{}, invalid("offset must be non-negative")
		}
		offset = n
	}
	sortKey := strings.ToLower(strings.TrimSpace(v.Get("sort")))
	if sortKey == "" {
		sortKey = defaultSort
	}
	order := strings.ToLower(strings.TrimSpace(v.Get("order")))
	if order != "asc" && order != "desc" {
		order = "desc"
	}
	format := strings.ToLower(strings.TrimSpace(v.Get("format")))
	if format == "" {
		format = "json"
	}
	if format != "json" && format != "csv" {
		return detailQuery{}, invalid("format must be json or csv")
	}
	all := v.Get("all") == "1" || format == "csv"

	return detailQuery{
		filter: f,
		q:      strings.ToLower(strings.TrimSpace(v.Get("q"))),
		sort:   sortKey,
		order:  order,
		limit:  limit,
		offset: offset,
		format: format,
		all:    all,
	}, nil
}

func compareFloatPtr(a, b *float64) bool {
	var av, bv float64
	if a != nil {
		av = *a
	}
	if b != nil {
		bv = *b
	}
	return av < bv
}

func serveDetail[T any](
	w http.ResponseWriter,
	r *http.Request,
	dq detailQuery,
	version int64,
	list []T,
	less func(i, j int) bool,
	csvName string,
	csvHeaders []string,
	csvRow func(T) []string,
) {
	asc := dq.order == "asc"
	sort.SliceStable(list, func(i, j int) bool {
		if asc {
			return less(i, j)
		}
		return !less(i, j)
	})

	total := len(list)
	if !dq.all {
		start := min(dq.offset, total)
		end := min(start+dq.limit, total)
		list = list[start:end]
	}

	if dq.format == "csv" {
		rows := make([][]string, len(list))
		for i, item := range list {
			rows[i] = csvRow(item)
		}
		writeCSVDownload(w, csvName, csvHeaders, rows)
		return
	}

	writeJSONForRequest(w, r, http.StatusOK, map[string]any{
		"snapshot": map[string]any{"version": version},
		"total":    total,
		"limit":    dq.limit,
		"offset":   dq.offset,
		"data":     list,
	})
}

func writeCSVDownload(w http.ResponseWriter, filename string, headers []string, rows [][]string) {
	var buf bytes.Buffer
	cw := csv.NewWriter(&buf)
	_ = cw.Write(headers)
	for _, r := range rows {
		safe := make([]string, len(r))
		for i, s := range r {
			if len(s) > 0 && (s[0] == '=' || s[0] == '+' || s[0] == '@' || (s[0] == '-' && (len(s) == 1 || (s[1] < '0' || s[1] > '9')))) {
				safe[i] = "'" + s
			} else {
				safe[i] = s
			}
		}
		_ = cw.Write(safe)
	}
	cw.Flush()
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(buf.Bytes())
}

func fmtFloatPtr(p *float64) string {
	if p == nil {
		return ""
	}
	return strconv.FormatFloat(*p, 'f', 2, 64)
}

func (a *API) handleAnalyticsBrands(w http.ResponseWriter, r *http.Request) {
	dq, err := parseDetailQuery(r, "iem_count")
	if err != nil {
		writeError(w, r, err)
		return
	}
	d, err := a.loadAnalytics(r.Context())
	if err != nil {
		writeError(w, r, err)
		return
	}

	type brandDetail struct {
		BrandKey     string      `json:"brand_key"`
		Brand        string      `json:"brand"`
		IEMCount     int         `json:"iem_count"`
		Measured     int         `json:"measured"`
		Sources      int         `json:"sources"`
		Measurements int         `json:"measurements"`
		AvgPrice     *float64    `json:"avg_price"`
		Bands        *[6]float64 `json:"bands"`
		bandSums     [6]float64
		bandCount    int
		priceSum     float64
		priceCount   int
		srcSet       map[int64]bool
	}

	byBrand := map[string]*brandDetail{}
	for _, it := range d.items {
		if !dq.filter.accepts(it) {
			continue
		}
		b := byBrand[it.brandKey]
		if b == nil {
			b = &brandDetail{BrandKey: it.brandKey, Brand: it.brand, srcSet: map[int64]bool{}}
			byBrand[it.brandKey] = b
		}
		b.IEMCount++
		b.Measurements += it.measurements
		if it.measurements > 0 {
			b.Measured++
		}
		if it.hasPrice {
			b.priceSum += it.price
			b.priceCount++
		}
		for sid := range it.sourceCounts {
			b.srcSet[sid] = true
		}
		rig := dq.filter.rig
		if rig == "" {
			if it.cons["711"] != nil {
				rig = "711"
			} else if it.cons["5128"] != nil {
				rig = "5128"
			}
		}
		if c := it.cons[rig]; c != nil {
			for i := 0; i < 6; i++ {
				b.bandSums[i] += c.bands[i] - d.reference[rig][i]
			}
			b.bandCount++
		}
	}

	list := make([]brandDetail, 0, len(byBrand))
	for _, b := range byBrand {
		if dq.q != "" && !strings.Contains(strings.ToLower(b.Brand), dq.q) {
			continue
		}
		b.Sources = len(b.srcSet)
		if b.priceCount > 0 {
			v := round2(b.priceSum / float64(b.priceCount))
			b.AvgPrice = &v
		}
		if b.bandCount > 0 {
			var arr [6]float64
			for i := 0; i < 6; i++ {
				arr[i] = round2(b.bandSums[i] / float64(b.bandCount))
			}
			b.Bands = &arr
		}
		list = append(list, *b)
	}

	serveDetail(w, r, dq, a.snapshotV, list, func(i, j int) bool {
		switch dq.sort {
		case "brand":
			return strings.ToLower(list[i].Brand) < strings.ToLower(list[j].Brand)
		case "measured":
			return list[i].Measured < list[j].Measured
		case "sources":
			return list[i].Sources < list[j].Sources
		case "measurements":
			return list[i].Measurements < list[j].Measurements
		case "avg_price":
			return compareFloatPtr(list[i].AvgPrice, list[j].AvgPrice)
		default:
			return list[i].IEMCount < list[j].IEMCount
		}
	}, "analytics-brands.csv",
		[]string{"Brand", "Models", "Measured", "Sources", "Recordings", "Avg Price USD", "Sub-bass dB", "Bass dB", "Low mids dB", "Mids dB", "Upper mids dB", "Treble dB"},
		func(b brandDetail) []string {
			bands := []string{"", "", "", "", "", ""}
			if b.Bands != nil {
				for k := 0; k < 6; k++ {
					bands[k] = strconv.FormatFloat(b.Bands[k], 'f', 2, 64)
				}
			}
			return append([]string{
				b.Brand, strconv.Itoa(b.IEMCount), strconv.Itoa(b.Measured),
				strconv.Itoa(b.Sources), strconv.Itoa(b.Measurements), fmtFloatPtr(b.AvgPrice),
			}, bands...)
		})
}

func (a *API) handleAnalyticsSources(w http.ResponseWriter, r *http.Request) {
	dq, err := parseDetailQuery(r, "measurements")
	if err != nil {
		writeError(w, r, err)
		return
	}
	d, err := a.loadAnalytics(r.Context())
	if err != nil {
		writeError(w, r, err)
		return
	}
	selected := map[int64]sourceStat{}
	for _, it := range d.items {
		if !dq.filter.accepts(it) {
			continue
		}
		for sid, count := range it.sourceCounts {
			st := selected[sid]
			st.IEMCount++
			st.Measurements += count
			selected[sid] = st
		}
	}
	list := make([]sourceStat, 0, len(selected))
	for _, s := range d.sources {
		st, ok := selected[s.ID]
		if !ok {
			continue
		}
		s.IEMCount = st.IEMCount
		s.Measurements = st.Measurements
		if dq.q != "" && !strings.Contains(strings.ToLower(s.Username+" "+s.Name+" "+s.Rig), dq.q) {
			continue
		}
		list = append(list, s)
	}
	serveDetail(w, r, dq, a.snapshotV, list, func(i, j int) bool {
		switch dq.sort {
		case "username":
			return strings.ToLower(list[i].Username) < strings.ToLower(list[j].Username)
		case "rig":
			return list[i].Rig < list[j].Rig
		case "iem_count":
			return list[i].IEMCount < list[j].IEMCount
		default:
			return list[i].Measurements < list[j].Measurements
		}
	}, "analytics-sources.csv",
		[]string{"Username", "Name", "Rig", "Models", "Measurements"},
		func(s sourceStat) []string {
			return []string{s.Username, s.Name, s.Rig, strconv.Itoa(s.IEMCount), strconv.Itoa(s.Measurements)}
		})
}

func (a *API) handleAnalyticsAlternatives(w http.ResponseWriter, r *http.Request) {
	dq, err := parseDetailQuery(r, "distance_db")
	if err != nil {
		writeError(w, r, err)
		return
	}
	if r.URL.Query().Get("order") == "" {
		dq.order = "asc"
	}
	d, err := a.loadAnalytics(r.Context())
	if err != nil {
		writeError(w, r, err)
		return
	}
	included := map[*analyticsIEM]bool{}
	for _, it := range d.items {
		if dq.filter.accepts(it) {
			included[it] = true
		}
	}
	type altRow struct {
		Rig              string  `json:"rig"`
		ModelID          string  `json:"model_id"`
		Model            string  `json:"model"`
		AlternativeID    string  `json:"alternative_id"`
		Alternative      string  `json:"alternative"`
		Price            float64 `json:"price"`
		AlternativePrice float64 `json:"alternative_price"`
		Savings          float64 `json:"savings"`
		DistanceDB       float64 `json:"distance_db"`
	}
	list := make([]altRow, 0, 128)
	for _, e := range d.edges {
		if !included[e.from] || !included[e.to] || (dq.filter.rig != "" && dq.filter.rig != e.rig) {
			continue
		}
		if !e.from.hasPrice || !e.to.hasPrice || e.to.price > e.from.price*0.75 {
			continue
		}
		mName := modelName(e.from)
		aName := modelName(e.to)
		if dq.q != "" && !strings.Contains(strings.ToLower(mName+" "+aName), dq.q) {
			continue
		}
		list = append(list, altRow{
			Rig:              e.rig,
			ModelID:          iemID(e.from.brandKey, e.from.iemKey),
			Model:            mName,
			AlternativeID:    iemID(e.to.brandKey, e.to.iemKey),
			Alternative:      aName,
			Price:            round2(e.from.price),
			AlternativePrice: round2(e.to.price),
			Savings:          round2(e.from.price - e.to.price),
			DistanceDB:       round2(e.distance),
		})
	}
	serveDetail(w, r, dq, a.snapshotV, list, func(i, j int) bool {
		switch dq.sort {
		case "price":
			return list[i].Price < list[j].Price
		case "alternative_price":
			return list[i].AlternativePrice < list[j].AlternativePrice
		case "savings":
			return list[i].Savings < list[j].Savings
		case "model":
			return strings.ToLower(list[i].Model) < strings.ToLower(list[j].Model)
		default:
			return list[i].DistanceDB < list[j].DistanceDB
		}
	}, "analytics-alternatives.csv",
		[]string{"Rig", "Model", "Price USD", "Alternative", "Alt Price USD", "Savings USD", "Distance dB"},
		func(row altRow) []string {
			return []string{
				row.Rig, row.Model, strconv.FormatFloat(row.Price, 'f', 2, 64),
				row.Alternative, strconv.FormatFloat(row.AlternativePrice, 'f', 2, 64),
				strconv.FormatFloat(row.Savings, 'f', 2, 64),
				strconv.FormatFloat(row.DistanceDB, 'f', 2, 64),
			}
		})
}

func (a *API) handleAnalyticsSpread(w http.ResponseWriter, r *http.Request) {
	dq, err := parseDetailQuery(r, "spread_db")
	if err != nil {
		writeError(w, r, err)
		return
	}
	d, err := a.loadAnalytics(r.Context())
	if err != nil {
		writeError(w, r, err)
		return
	}
	type spreadRow struct {
		ID         string   `json:"id"`
		Brand      string   `json:"brand"`
		Name       string   `json:"name"`
		Rig        string   `json:"rig"`
		Price      *float64 `json:"price"`
		Sources    int      `json:"sources"`
		Recordings int      `json:"recordings"`
		SpreadDB   float64  `json:"spread_db"`
	}
	list := make([]spreadRow, 0, 256)
	for _, it := range d.items {
		if !dq.filter.accepts(it) {
			continue
		}
		for _, rig := range []string{"711", "5128"} {
			if dq.filter.rig != "" && dq.filter.rig != rig {
				continue
			}
			c := it.cons[rig]
			if c == nil || c.measCount < 2 {
				continue
			}
			if dq.q != "" && !strings.Contains(strings.ToLower(modelName(it)), dq.q) {
				continue
			}
			var pr *float64
			if it.hasPrice {
				v := round2(it.price)
				pr = &v
			}
			list = append(list, spreadRow{
				ID: iemID(it.brandKey, it.iemKey), Brand: it.brand, Name: it.name,
				Rig: rig, Price: pr, Sources: c.sourceCount, Recordings: c.measCount,
				SpreadDB: round2(c.spread),
			})
		}
	}
	serveDetail(w, r, dq, a.snapshotV, list, func(i, j int) bool {
		switch dq.sort {
		case "name":
			return strings.ToLower(list[i].Brand+" "+list[i].Name) < strings.ToLower(list[j].Brand+" "+list[j].Name)
		case "recordings":
			return list[i].Recordings < list[j].Recordings
		case "sources":
			return list[i].Sources < list[j].Sources
		case "price":
			return compareFloatPtr(list[i].Price, list[j].Price)
		default:
			return list[i].SpreadDB < list[j].SpreadDB
		}
	}, "analytics-spread.csv",
		[]string{"Brand", "Model", "Rig", "Price USD", "Sources", "Recordings", "Spread dB"},
		func(row spreadRow) []string {
			return []string{row.Brand, row.Name, row.Rig, fmtFloatPtr(row.Price), strconv.Itoa(row.Sources), strconv.Itoa(row.Recordings), strconv.FormatFloat(row.SpreadDB, 'f', 2, 64)}
		})
}

func (a *API) handleAnalyticsOutliers(w http.ResponseWriter, r *http.Request) {
	dq, err := parseDetailQuery(r, "distance_db")
	if err != nil {
		writeError(w, r, err)
		return
	}
	d, err := a.loadAnalytics(r.Context())
	if err != nil {
		writeError(w, r, err)
		return
	}
	type outlierRow struct {
		ID         string     `json:"id"`
		Brand      string     `json:"brand"`
		Name       string     `json:"name"`
		Rig        string     `json:"rig"`
		Price      *float64   `json:"price"`
		Recordings int        `json:"recordings"`
		SpreadDB   *float64   `json:"spread_db"`
		DistanceDB float64    `json:"distance_db"`
		Deltas     [6]float64 `json:"deltas"`
	}
	list := make([]outlierRow, 0, 256)
	for _, it := range d.items {
		if !dq.filter.accepts(it) {
			continue
		}
		for _, rig := range []string{"711", "5128"} {
			if dq.filter.rig != "" && dq.filter.rig != rig {
				continue
			}
			c := it.cons[rig]
			if c == nil {
				continue
			}
			if dq.q != "" && !strings.Contains(strings.ToLower(modelName(it)), dq.q) {
				continue
			}
			var deltas [6]float64
			var sq float64
			for i := 0; i < 6; i++ {
				diff := c.bands[i] - d.reference[rig][i]
				deltas[i] = round2(diff)
				sq += diff * diff
			}
			dist := round2(math.Sqrt(sq / 6))
			var pr, sp *float64
			if it.hasPrice {
				v := round2(it.price)
				pr = &v
			}
			if c.measCount >= 2 {
				v := round2(c.spread)
				sp = &v
			}
			list = append(list, outlierRow{
				ID: iemID(it.brandKey, it.iemKey), Brand: it.brand, Name: it.name,
				Rig: rig, Price: pr, Recordings: c.measCount, SpreadDB: sp,
				DistanceDB: dist, Deltas: deltas,
			})
		}
	}
	serveDetail(w, r, dq, a.snapshotV, list, func(i, j int) bool {
		switch dq.sort {
		case "name":
			return strings.ToLower(list[i].Brand+" "+list[i].Name) < strings.ToLower(list[j].Brand+" "+list[j].Name)
		case "recordings":
			return list[i].Recordings < list[j].Recordings
		case "price":
			return compareFloatPtr(list[i].Price, list[j].Price)
		default:
			return list[i].DistanceDB < list[j].DistanceDB
		}
	}, "analytics-outliers.csv",
		[]string{"Brand", "Model", "Rig", "Price USD", "Recordings", "Spread dB", "RMS Distance dB", "Sub-bass Δ", "Bass Δ", "Low mids Δ", "Mids Δ", "Upper mids Δ", "Treble Δ"},
		func(row outlierRow) []string {
			return []string{
				row.Brand, row.Name, row.Rig, fmtFloatPtr(row.Price),
				strconv.Itoa(row.Recordings), fmtFloatPtr(row.SpreadDB),
				strconv.FormatFloat(row.DistanceDB, 'f', 2, 64),
				strconv.FormatFloat(row.Deltas[0], 'f', 2, 64),
				strconv.FormatFloat(row.Deltas[1], 'f', 2, 64),
				strconv.FormatFloat(row.Deltas[2], 'f', 2, 64),
				strconv.FormatFloat(row.Deltas[3], 'f', 2, 64),
				strconv.FormatFloat(row.Deltas[4], 'f', 2, 64),
				strconv.FormatFloat(row.Deltas[5], 'f', 2, 64),
			}
		})
}
