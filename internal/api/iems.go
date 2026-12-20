package api

import (
	"context"
	"database/sql"
	"net/http"
	"slices"

	"measurements/internal/ingest/squiglink"
	"measurements/internal/storage/curves"
	"measurements/internal/storage/dbgen"
)

func (a *API) sourceConfig(sourceID int64, body []byte) [2]*string {
	if v, ok := a.configs.Load(sourceID); ok {
		return v.([2]*string)
	}
	rig, cal := squiglink.SourceDetails(body)
	cfg := [2]*string{rig, cal}
	a.configs.Store(sourceID, cfg)
	return cfg
}

func (a *API) Detail(r *http.Request) (any, error) {
	if err := validateOnlyKeys(r.URL.Query()); err != nil {
		return nil, err
	}
	brand, name, err := parseIEMID(r.PathValue("id"))
	if err != nil {
		return nil, err
	}
	ctx := r.Context()
	item, similar, err := a.iem(ctx, brand, name)
	if err != nil {
		return nil, err
	}
	detail := IEMDetail{IEM: item, Similar: similar[:min(len(similar), 10)], Consensus: []ConsensusCurve{}, Sources: []Source{}}
	q := dbgen.New(a.db)
	consensus, err := q.ListConsensus(ctx, brand, name)
	if err != nil {
		return nil, err
	}
	for _, row := range consensus {
		c := ConsensusCurve{RigType: row.RigType, SourceCount: int(row.SourceCount), MeasurementCount: int(row.MeasurementCount), SpreadDB: round2(row.SpreadDB)}
		blobs := [...][]byte{row.MedianCurve, row.MinCurve, row.MaxCurve, row.P25Curve, row.P75Curve}
		var lines [5][]float32
		for i, blob := range blobs {
			lines[i], _ = curves.DecodeCurve(blob)
		}
		if slices.ContainsFunc(lines[:], func(v []float32) bool { return v == nil }) {
			continue
		}
		c.Points = make([]ConsensusPoint, curves.GridSize)
		for i := range c.Points {
			c.Points[i] = ConsensusPoint{curves.GridFrequency(i), round2(float64(lines[0][i])),
				round2(float64(lines[1][i])), round2(float64(lines[2][i])), round2(float64(lines[3][i])), round2(float64(lines[4][i]))}
		}
		detail.Consensus = append(detail.Consensus, c)
	}
	recordings, err := q.ListMeasurements(ctx, brand, name)
	if err != nil {
		return nil, err
	}
	byRecord := map[int64][]Measurement{}
	for _, row := range recordings {
		byRecord[row.RecordID] = append(byRecord[row.RecordID], Measurement{
			ID: row.ID, Label: row.Suffix, FileStem: row.FileStem, Channel: row.Channel, Sample: row.Sample,
			PointCount: int(row.PointCount), NormOffsetDB: optional(row.NormOffsetDB), URL: row.URL, FetchedAt: row.FetchedAt,
		})
	}
	sources, err := q.ListSources(ctx, brand, name)
	if err != nil {
		return nil, err
	}
	for _, row := range sources {
		cfg := a.sourceConfig(row.SourceID, row.Body)
		measurements := byRecord[row.RecordID]
		if measurements == nil {
			measurements = []Measurement{}
		}
		detail.Sources = append(detail.Sources, Source{
			ID: row.SourceID, Username: row.Source, Name: row.SourceName, Type: row.Type, Folder: row.Folder, DataURL: row.DataURL,
			BrandName: row.RawBrand, IEMName: row.RawName, Price: row.Price, ReviewScore: row.ReviewScore, ReviewLink: row.ReviewLink, ShopLink: row.ShopLink,
			RigDescription: cfg[0], CalibrationFile: cfg[1], Measurements: measurements,
		})
	}
	return map[string]any{"data": detail}, nil
}

func optional(n sql.NullFloat64) *float64 {
	if !n.Valid {
		return nil
	}
	return new(round2(n.Float64))
}

func (a *API) iem(ctx context.Context, brand, name string) (IEM, []SimilarIEM, error) {
	c, err := a.snapshot(ctx)
	if err != nil {
		return IEM{}, nil, err
	}
	e := c.byKey[[2]string{brand, name}]
	if e == nil {
		return IEM{}, nil, sql.ErrNoRows
	}
	item := *e.data.(*IEM)
	rows, err := dbgen.New(a.db).ListSimilar(ctx, brand, name)
	if err != nil {
		return IEM{}, nil, err
	}
	similar := make([]SimilarIEM, len(rows))
	for i, r := range rows {
		similar[i] = SimilarIEM{RigType: r.RigType, DistanceDB: round2(r.DistanceDB), IEM: IEM{
			IEMReference: reference(r.SimilarBrandKey, r.SimilarIEMKey, r.SimilarBrand, r.SimilarName),
			SourceCount:  int(r.SimilarSourceCount), PriceUSD: optional(r.SimilarPriceUSD),
		}}
	}
	return item, similar, nil
}

func (a *API) Similar(r *http.Request) (any, error) {
	values := r.URL.Query()
	if err := validateOnlyKeys(values, "rig", "min_price", "max_price", "min_sources", "max_distance", "cheaper", "limit", "offset"); err != nil {
		return nil, err
	}
	brand, name, err := parseIEMID(r.PathValue("id"))
	if err != nil {
		return nil, err
	}
	p := params{Values: values}
	options := p.options(nil, "", 10, 25)
	rig := p.rig()
	lo, hi := p.bounds("price")
	cheaper := p.boolean("cheaper")
	sources := p.integer("min_sources", 0)
	distance := p.number("max_distance")
	if p.err != nil {
		return nil, p.err
	}

	target, rows, err := a.iem(r.Context(), brand, name)
	if err != nil {
		return nil, err
	}
	items := rows[:0]
	for _, item := range rows {
		if rig != "" && rig != item.RigType || item.SourceCount < sources {
			continue
		}
		if distance.Valid && item.DistanceDB > distance.Float64 {
			continue
		}
		if !inRange(item.PriceUSD, lo, hi) {
			continue
		}
		if cheaper && (target.PriceUSD == nil || item.PriceUSD == nil || *item.PriceUSD >= *target.PriceUSD) {
			continue
		}
		items = append(items, item)
	}
	return paginate(items, options), nil
}
