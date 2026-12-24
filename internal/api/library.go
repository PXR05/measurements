package api

import (
	"database/sql"
	"measurements/internal/storage"
	"measurements/internal/storage/curves"
	"net/http"
)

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

func (a *API) Library(r *http.Request) (any, error) {
	v := r.URL.Query()
	if err := validateOnlyKeys(v, "rig"); err != nil {
		return nil, err
	}
	rig := v.Get("rig")
	if rig != "711" && rig != "5128" {
		return nil, invalid("choose rig 711 or 5128")
	}
	d, err := a.loadAnalytics(r.Context())
	if err != nil {
		return nil, err
	}
	models := make([]libraryModel, 0, len(d.items))
	for _, it := range d.items {
		m := libraryModel{ID: iemID(it.brandKey, it.iemKey), Brand: it.brand, Name: it.name}
		if it.hasPrice {
			m.Price = new(round2(it.price))
		}
		if c := it.cons[rig]; c != nil {
			m.Sources, m.Recordings = c.sourceCount, c.measCount
			if c.measCount >= 2 {
				m.Spread = new(c.spread)
			}
			for _, val := range c.normalized {
				m.Curve = append(m.Curve, round2(float64(val)))
			}
			for _, val := range c.bands {
				m.Bands = append(m.Bands, round2(val))
			}
		}
		models = append(models, m)
	}
	freq := make([]float64, curves.GridSize)
	for i := range freq {
		freq[i] = curves.GridFrequency(i)
	}
	return map[string]any{"version": a.snapshotV, "rig": rig, "models": models, "hz": freq, "reference": d.reference[rig]}, nil
}

type trace struct {
	ID      int64     `json:"id"`
	Source  string    `json:"source"`
	Channel string    `json:"channel"`
	Sample  string    `json:"sample"`
	Label   string    `json:"label"`
	Rig     string    `json:"rig"`
	Curve   []float64 `json:"curve"`
}

func (a *API) Traces(r *http.Request) (any, error) {
	if err := validateOnlyKeys(r.URL.Query()); err != nil {
		return nil, err
	}
	b, k, err := parseIEMID(r.PathValue("id"))
	if err != nil {
		return nil, err
	}
	rows := []trace{}
	err = storage.Each(r.Context(), a.db, `SELECT rc.id,p.source,rc.channel,rc.sample,v.file_stem,p.type,mc.curve
 FROM phone_catalog p JOIN recording_catalog rc ON rc.record_id=p.record_id
 JOIN measurements m ON m.id=rc.id JOIN variants v ON v.id=m.variant_id
 LEFT JOIN measurement_curves mc ON mc.measurement_id=m.id
 WHERE p.brand_key=? AND p.iem_key=? ORDER BY p.source,v.id,rc.sample,rc.channel`, func(row *sql.Rows) error {
		var t trace
		var typ string
		var blob []byte
		if err := row.Scan(&t.ID, &t.Source, &t.Channel, &t.Sample, &t.Label, &typ, &blob); err != nil {
			return err
		}
		t.Rig = curves.RigFor(typ)
		if c, ok := curves.DecodeCurve(blob); ok {
			for _, v := range normalizeCurve(c) {
				t.Curve = append(t.Curve, round2(float64(v)))
			}
		}
		rows = append(rows, t)
		return nil
	}, b, k)
	return map[string]any{"data": rows}, err
}
