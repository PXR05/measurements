package api

import (
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"math"
	"slices"
	"strings"
	"unicode/utf8"

	"measurements/internal/storage"
	"measurements/internal/storage/curves"
	"measurements/internal/storage/dbgen"
)

type BrandRef struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type Brand struct {
	BrandRef
	IEMCount    int `json:"iem_count"`
	SourceCount int `json:"source_count"`
}

type IEMReference struct {
	ID    string   `json:"id"`
	Name  string   `json:"name"`
	Brand BrandRef `json:"brand"`
}

type IEM struct {
	IEMReference
	PriceUSD    *float64 `json:"price_usd"`
	SourceCount int      `json:"source_count"`
}

type IEMDetail struct {
	IEM
	Consensus []ConsensusCurve `json:"consensus"`
	Similar   []SimilarIEM     `json:"similar"`
	Sources   []Source         `json:"sources"`
}

type ConsensusCurve struct {
	RigType          string           `json:"rig_type"`
	SourceCount      int              `json:"source_count"`
	MeasurementCount int              `json:"measurement_count"`
	SpreadDB         float64          `json:"spread_db"`
	Points           []ConsensusPoint `json:"points"`
}

type ConsensusPoint struct {
	FrequencyHz float64 `json:"frequency_hz"`
	MedianDB    float64 `json:"median_db"`
	MinDB       float64 `json:"min_db"`
	MaxDB       float64 `json:"max_db"`
	P25DB       float64 `json:"p25_db"`
	P75DB       float64 `json:"p75_db"`
}

type SimilarIEM struct {
	IEM
	RigType    string  `json:"rig_type"`
	DistanceDB float64 `json:"distance_db"`
}

type Source struct {
	ID              int64         `json:"id"`
	Username        string        `json:"username"`
	Name            string        `json:"name"`
	Type            string        `json:"type"`
	Folder          string        `json:"folder"`
	DataURL         string        `json:"data_url"`
	RigDescription  *string       `json:"rig_description"`
	CalibrationFile *string       `json:"calibration_file"`
	BrandName       string        `json:"brand_name"`
	IEMName         string        `json:"iem_name"`
	Price           string        `json:"price"`
	ReviewScore     string        `json:"review_score"`
	ReviewLink      string        `json:"review_link"`
	ShopLink        string        `json:"shop_link"`
	Measurements    []Measurement `json:"measurements"`
}

type Measurement struct {
	ID           int64    `json:"id"`
	Label        string   `json:"label"`
	FileStem     string   `json:"file_stem"`
	Channel      string   `json:"channel"`
	Sample       string   `json:"sample"`
	PointCount   int      `json:"point_count"`
	NormOffsetDB *float64 `json:"norm_offset_db"`
	URL          string   `json:"url"`
	FetchedAt    string   `json:"fetched_at"`
}

type catalogIndex struct {
	brands      []*entry
	models      []*entry
	sources     []*entry
	knownBrands map[string]bool
	byKey       map[[2]string]*entry
}

type sourceInfo struct {
	ID               int64  `json:"id"`
	Username         string `json:"username"`
	Name             string `json:"name"`
	Type             string `json:"type"`
	Rig              string `json:"rig"`
	Folder           string `json:"folder"`
	DataURL          string `json:"data_url"`
	IEMCount         int    `json:"iem_count"`
	MeasurementCount int64  `json:"measurement_count"`
}

type entry struct {
	name, brand  string
	search       []string
	compact      []term
	prefix       string
	sources      map[int64]*sourceInfo
	measuredBy   map[int64]bool
	modelCount   int
	measurements int64
	price        *float64
	data         any
}

func (a *API) snapshot(ctx context.Context) (*catalogIndex, error) {
	a.indexMu.Lock()
	defer a.indexMu.Unlock()
	if a.index != nil {
		return a.index, nil
	}
	c := &catalogIndex{knownBrands: map[string]bool{}, byKey: map[[2]string]*entry{}}
	sources := map[int64]*sourceInfo{}
	var brand, model *entry
	var b *Brand
	var item *IEM
	var sum float64
	var prices int

	err := storage.Each(ctx, a.db, dbgen.ListCatalog, func(rs *sql.Rows) error {
		var brandKey, modelKey, label, name string
		var price sql.NullFloat64
		var count int64
		var source sourceInfo
		if err := rs.Scan(&brandKey, &modelKey, &label, &name, &price, &source.ID, &source.Username,
			&source.Name, &source.Type, &source.Folder, &source.DataURL, &count); err != nil {
			return err
		}

		src := sources[source.ID]
		if src == nil {
			src = &source
			src.Rig = curves.RigFor(src.Type)
			sources[src.ID] = src
			e := newEntry(strings.ToLower(src.Username), "", src.Username, src.Name)
			e.sources[src.ID] = src
			e.data = src
			c.sources = append(c.sources, e)
		}
		if brand == nil || brand.name != brandKey {
			brand = newEntry(brandKey, "", label)
			b = &Brand{BrandRef: BrandRef{ID: brandID(brandKey), Name: label}}
			brand.data = b
			c.knownBrands[brandKey] = true
			c.brands = append(c.brands, brand)
		}
		if model == nil || model.brand != brandKey || model.name != modelKey {
			model = newEntry(modelKey, brandKey, name, label+" "+name)
			item = &IEM{IEMReference: reference(brandKey, modelKey, label, name)}
			model.data = item
			c.models = append(c.models, model)
			c.byKey[[2]string{brandKey, modelKey}] = model
			brand.modelCount++
			b.IEMCount = brand.modelCount
			sum, prices = 0, 0
		}
		if model.sources[src.ID] == nil {
			src.IEMCount++
		}
		src.MeasurementCount += count
		for _, e := range []*entry{brand, model} {
			e.sources[src.ID] = src
			e.measurements += count
			if count > 0 {
				e.measuredBy[src.ID] = true
			}
		}
		b.SourceCount = len(brand.sources)
		item.SourceCount = len(model.sources)
		if price.Valid {
			sum += price.Float64
			prices++
			if model.price == nil {
				model.price = new(float64)
				item.PriceUSD = model.price
			}
			*model.price = round2(sum / float64(prices))
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	for _, e := range c.sources {
		src := e.data.(*sourceInfo)
		e.measurements = src.MeasurementCount
		e.measuredBy[src.ID] = e.measurements > 0
		e.modelCount = src.IEMCount
	}
	byName := listFilter{}
	slices.SortStableFunc(c.models, byName.compare)
	slices.SortStableFunc(c.sources, byName.compare)
	a.index = c
	return c, nil
}

func newEntry(name, brand string, labels ...string) *entry {
	e := &entry{prefix: compactName(brand), name: name, brand: brand, sources: map[int64]*sourceInfo{}, measuredBy: map[int64]bool{}}
	for _, label := range labels {
		e.search = append(e.search, strings.ToLower(label))
		e.compact = append(e.compact, searchTerm(label))
	}
	return e
}

func round2(v float64) float64 {
	return math.Round(v*100) / 100
}

func reference(brand, key, brandName, name string) IEMReference {
	return IEMReference{ID: iemID(brand, key), Name: name, Brand: BrandRef{ID: brandID(brand), Name: brandName}}
}

func brandID(name string) string {
	return "brand_" + base64.RawURLEncoding.EncodeToString([]byte(name))
}

func parseBrandID(id string) (string, error) {
	if !strings.HasPrefix(id, "brand_") || len(id) > 4096 {
		return "", invalid("invalid brand id")
	}
	data, err := base64.RawURLEncoding.DecodeString(strings.TrimPrefix(id, "brand_"))
	if err != nil {
		return "", invalid("invalid brand id")
	}
	name := string(data)
	if !utf8.Valid(data) || name == "" || name != normalizeName(name) || brandID(name) != id {
		return "", invalid("invalid brand id")
	}
	return name, nil
}

func iemID(brand, name string) string {
	data, _ := json.Marshal([]string{brand, name})
	return "iem_" + base64.RawURLEncoding.EncodeToString(data)
}

func parseIEMID(id string) (brand, name string, err error) {
	if !strings.HasPrefix(id, "iem_") || len(id) > 4096 {
		return "", "", invalid("invalid IEM id")
	}

	data, decodeErr := base64.RawURLEncoding.DecodeString(strings.TrimPrefix(id, "iem_"))

	var parts []string
	if decodeErr != nil || json.Unmarshal(data, &parts) != nil || len(parts) != 2 {
		return "", "", invalid("invalid IEM id")
	}

	if parts[0] == "" || parts[0] != normalizeName(parts[0]) || parts[1] != normalizeName(parts[1]) || parts[1] == "" || iemID(parts[0], parts[1]) != id {
		return "", "", invalid("invalid IEM id")
	}

	return parts[0], parts[1], nil
}
