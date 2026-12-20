package api

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"time"

	"measurements/internal/storage"
	"measurements/internal/storage/curves"
	"measurements/internal/storage/dbgen"
)

type measurementItem struct {
	Measurement
	IEM      IEMReference `json:"iem"`
	SourceID int64        `json:"source_id"`
	Source   string       `json:"source"`
	Rig      string       `json:"rig"`
}

func jsonList(p *params, key string) string {
	if !p.Has(key) {
		return "[]"
	}
	values := make([]any, 0, len(p.Values[key]))
	for _, value := range p.Values[key] {
		switch key {
		case "source_id":
			id, err := positiveID(value, key)
			if err != nil {
				p.invalid("%s", err)
				return ""
			}
			values = append(values, id)
		case "sample":
			values = append(values, value)
		default:
			name := normalizeName(value)
			if name == "" {
				p.invalid("%s must not be empty", key)
			}
			values = append(values, name)
		}
	}
	data, _ := json.Marshal(values)
	return string(data)
}

func recordingFilter(v url.Values) (dbgen.RecordingPageParams, error) {
	p := params{Values: v}
	opts := p.options(map[string]string{"id": "id", "name": "name", "brand": "brand", "points": "points", "source": "source", "fetched_at": "fetched_at"}, "id", 50, 200)
	f := dbgen.RecordingPageParams{
		SortKey: opts.sort, PageSize: int64(opts.limit), PageOffset: int64(opts.offset),
		Brands: jsonList(&p, "brand"), Sources: jsonList(&p, "source"), SourceIDs: jsonList(&p, "source_id"),
		Channels: jsonList(&p, "channel"), Samples: jsonList(&p, "sample"),
		Rig: p.rig(), MinPoints: int64(p.integer("min_points", 0)), Search: p.searchText(), Normalized: -1,
	}
	if opts.order == "DESC" {
		f.Descending = 1
	}
	if p.Has("normalized") {
		f.Normalized = p.boolean("normalized")
	}
	if p.Has("iem") {
		b, n, err := parseIEMID(p.Get("iem"))
		if err != nil {
			return f, err
		}
		f.IEMBrand, f.IEM = b, n
	}
	return f, p.err
}

func (a *API) Measurements(r *http.Request) (any, error) {
	ctx := r.Context()
	q := dbgen.New(a.db)
	v := r.URL.Query()
	id := r.PathValue("id")
	var ids string
	page := Page[measurementItem]{Data: []measurementItem{}}
	if id != "" {
		if err := validateOnlyKeys(v); err != nil {
			return nil, err
		}
		n, err := positiveID(id, "id")
		if err != nil {
			return nil, err
		}
		ids = strconv.FormatInt(n, 10)
	} else {
		if err := validateKeys(v, "brand", "iem", "source", "source_id", "rig", "channel", "sample", "q", "normalized", "min_points"); err != nil {
			return nil, err
		}
		f, err := recordingFilter(v)
		if err != nil {
			return nil, err
		}
		var result dbgen.RecordingPageRow
		if f.SortKey == "id" && f.Descending == 0 && validateKeys(v) == nil {
			var row dbgen.RecordingPageByIDRow
			row, err = q.RecordingPageByID(ctx, f.PageOffset, f.PageSize)
			result = dbgen.RecordingPageRow(row)
		} else {
			result, err = q.RecordingPage(ctx, f)
		}
		if err != nil {
			return nil, err
		}
		ids = result.IDs
		page.Pagination = newPagination(int(f.PageSize), int(f.PageOffset), result.Total)
		if f.PageOffset >= result.Total {
			return page, nil
		}
	}
	rows, err := q.GetRecordings(ctx, ids)
	if err != nil {
		return nil, err
	}
	page.Data = make([]measurementItem, len(rows))
	for i, m := range rows {
		item := measurementItem{
			Measurement: Measurement{
				ID: m.ID, Label: m.Suffix, FileStem: m.FileStem, Channel: m.Channel, Sample: m.Sample,
				PointCount: int(m.PointCount), URL: m.URL, FetchedAt: m.FetchedAt,
			},
			IEM:      reference(m.BrandKey, m.IEMKey, m.Brand, m.Name),
			SourceID: m.SourceID, Source: m.Source, Rig: curves.RigFor(m.Type),
		}
		if m.NormOffsetDB.Valid {
			item.NormOffsetDB = new(round2(m.NormOffsetDB.Float64))
		}
		page.Data[i] = item
	}
	if id != "" {
		if len(page.Data) == 0 {
			return nil, sql.ErrNoRows
		}
		return map[string]any{"data": page.Data[0]}, nil
	}
	return page, nil
}

type Point struct {
	Index       int      `json:"index"`
	LineNumber  int      `json:"line_number"`
	FrequencyHz float64  `json:"frequency_hz"`
	SPLDB       float64  `json:"spl_db"`
	Phase       *float64 `json:"phase_degrees"`
	Values      any      `json:"values"`
}

func (a *API) Points(r *http.Request) (any, error) {
	values := r.URL.Query()
	if err := validateKeys(values, "min_frequency", "max_frequency", "normalized"); err != nil {
		return nil, err
	}

	id, err := positiveID(r.PathValue("id"), "id")
	if err != nil {
		return nil, err
	}

	p := params{Values: values}
	normalized := p.boolean("normalized")
	options := p.options(map[string]string{"index": "index", "frequency": "frequency"}, "index", 1000, 10000)
	minimum, maximum := p.bounds("frequency")
	if p.err != nil {
		return nil, p.err
	}
	if normalized {
		blob, err := dbgen.New(a.db).GetCurve(r.Context(), id)
		if err != nil {
			return nil, err
		}
		vals, ok := curves.DecodeCurve(blob)
		if !ok {
			return nil, sql.ErrNoRows
		}
		all := make([]Point, 0, curves.GridSize)
		for i, v := range vals {
			freq := curves.GridFrequency(i)
			if minimum.Valid && freq < minimum.Float64 {
				continue
			}
			if maximum.Valid && freq > maximum.Float64 {
				continue
			}
			spl := round2(float64(v))

			all = append(all, Point{
				Index:       i,
				LineNumber:  i + 1,
				FrequencyHz: freq,
				SPLDB:       spl,
				Values:      [2]float64{freq, spl},
			})
		}
		if options.order == "DESC" {
			slices.Reverse(all)
		}
		return paginate(all, options), nil
	}

	lo, hi := -math.MaxFloat64, math.MaxFloat64
	if minimum.Valid {
		lo = minimum.Float64
	}
	if maximum.Valid {
		hi = maximum.Float64
	}
	ctx := r.Context()
	q := dbgen.New(a.db)
	total, err := q.CountPoints(ctx, lo, hi, id)
	if err != nil {
		return nil, err
	}
	page := Page[Point]{Data: []Point{}, Pagination: newPagination(options.limit, options.offset, total)}
	if int64(options.offset) >= total {
		return page, nil
	}
	statement := dbgen.PointsByIndex
	if options.sort == "frequency" {
		statement = dbgen.PointsByFrequency
		if options.order == "DESC" {
			statement = dbgen.PointsByFrequencyDesc
		}
	} else if options.order == "DESC" {
		statement = dbgen.PointsByIndexDesc
	}
	page.Data = make([]Point, 0, min(options.limit, int(total)-options.offset))
	var rawValues string

	err = storage.Each(ctx, a.db, statement, func(rows *sql.Rows) error {
		page.Data = append(page.Data, Point{})
		point := &page.Data[len(page.Data)-1]
		if err := rows.Scan(&point.Index, &point.LineNumber, &point.FrequencyHz, &point.SPLDB, &point.Phase, &rawValues); err != nil {
			return err
		}
		point.Values = json.RawMessage(rawValues)

		return nil
	}, id, lo, hi, options.offset, options.limit)
	return page, err
}

func (a *API) Raw(w http.ResponseWriter, r *http.Request) error {
	if err := validateOnlyKeys(r.URL.Query()); err != nil {
		return err
	}

	id, err := positiveID(r.PathValue("id"), "id")
	if err != nil {
		return err
	}

	raw, err := dbgen.New(a.db).GetRaw(r.Context(), id)
	if err != nil {
		return err
	}

	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("ETag", `"`+raw.SHA256+`"`)
	modified, _ := time.Parse(time.RFC3339Nano, raw.FetchedAt)
	http.ServeContent(w, r, fmt.Sprintf("measurement-%d.txt", id), modified, bytes.NewReader(raw.Body))
	return nil
}
