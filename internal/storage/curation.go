package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

type IEMKey struct {
	BrandKey string `json:"brand_key"`
	IEMKey   string `json:"iem_key"`
}

type Merge struct {
	From IEMKey `json:"from"`
	To   IEMKey `json:"to"`
}

type Rename struct {
	BrandKey string `json:"brand_key"`
	IEMKey   string `json:"iem_key"`
	Brand    string `json:"brand,omitempty"`
	Name     string `json:"name,omitempty"`
}

type Settings struct {
	RegistryURL    string `json:"registry_url"`
	Workers        int    `json:"workers"`
	TimeoutSeconds int    `json:"timeout_seconds"`
}

type Curation struct {
	ExcludedIEMs       []IEMKey `json:"excluded_iems"`
	ExcludedSources    []int64  `json:"excluded_sources"`
	HiddenMeasurements []int64  `json:"hidden_measurements"`
	Merges             []Merge  `json:"merges"`
	Renames            []Rename `json:"renames"`
	Settings           Settings `json:"settings"`
}

func CurationPath(dataDir string) string { return filepath.Join(dataDir, "curation.json") }

func DefaultSettings() Settings {
	return Settings{RegistryURL: "https://squig.link/squigsites.json", Workers: 4, TimeoutSeconds: 30}
}

func LoadCuration(dataDir string) (Curation, error) {
	c := Curation{
		Settings:           DefaultSettings(),
		ExcludedIEMs:       []IEMKey{},
		ExcludedSources:    []int64{},
		HiddenMeasurements: []int64{},
		Merges:             []Merge{},
		Renames:            []Rename{},
	}
	data, err := os.ReadFile(CurationPath(dataDir))
	if errors.Is(err, os.ErrNotExist) {
		return c, nil
	}
	if err != nil {
		return c, err
	}
	if err = json.Unmarshal(data, &c); err != nil {
		return c, err
	}
	if c.ExcludedIEMs == nil {
		c.ExcludedIEMs = []IEMKey{}
	}
	if c.ExcludedSources == nil {
		c.ExcludedSources = []int64{}
	}
	if c.HiddenMeasurements == nil {
		c.HiddenMeasurements = []int64{}
	}
	if c.Merges == nil {
		c.Merges = []Merge{}
	}
	if c.Renames == nil {
		c.Renames = []Rename{}
	}
	if c.Settings.RegistryURL == "" {
		c.Settings.RegistryURL = DefaultSettings().RegistryURL
	}
	if c.Settings.Workers <= 0 {
		c.Settings.Workers = DefaultSettings().Workers
	}
	if c.Settings.TimeoutSeconds <= 0 {
		c.Settings.TimeoutSeconds = DefaultSettings().TimeoutSeconds
	}
	c.ExcludedIEMs = slices.Compact(slices.SortedFunc(slices.Values(c.ExcludedIEMs), compareIEMKey))
	c.ExcludedSources = compactInts(c.ExcludedSources)
	c.HiddenMeasurements = compactInts(c.HiddenMeasurements)
	return c, nil
}

func SaveCuration(dataDir string, c Curation) error {
	c.ExcludedIEMs = slices.Compact(slices.SortedFunc(slices.Values(c.ExcludedIEMs), compareIEMKey))
	c.ExcludedSources = compactInts(c.ExcludedSources)
	c.HiddenMeasurements = compactInts(c.HiddenMeasurements)
	data, err := json.MarshalIndent(c, "", "  ")
	if err != nil {
		return err
	}
	return AtomicWrite(CurationPath(dataDir), append(data, '\n'))
}

func compareIEMKey(a, b IEMKey) int {
	if n := strings.Compare(a.BrandKey, b.BrandKey); n != 0 {
		return n
	}
	return strings.Compare(a.IEMKey, b.IEMKey)
}

func compactInts(in []int64) []int64 {
	if in == nil {
		return []int64{}
	}
	slices.Sort(in)
	return slices.Compact(in)
}

func (c Curation) Validate() error {
	for _, m := range c.Merges {
		if m.From.BrandKey == "" || m.From.IEMKey == "" || m.To.BrandKey == "" || m.To.IEMKey == "" {
			return errors.New("merge keys must not be empty")
		}
		if m.From == m.To {
			return errors.New("cannot merge a model into itself")
		}
	}
	for _, r := range c.Renames {
		if r.BrandKey == "" || r.IEMKey == "" {
			return errors.New("rename keys must not be empty")
		}
	}
	return nil
}

func applyCuration(ctx context.Context, tx *sql.Tx, c Curation) error {
	if _, err := tx.ExecContext(ctx, "DELETE FROM hidden_measurements"); err != nil {
		return err
	}
	for _, id := range c.HiddenMeasurements {
		if _, err := tx.ExecContext(ctx, "INSERT OR IGNORE INTO hidden_measurements(id) VALUES (?)", id); err != nil {
			return err
		}
	}
	for _, m := range c.Merges {
		if _, err := tx.ExecContext(ctx, `
UPDATE phone_catalog
SET brand_key = ?, iem_key = ?,
    brand = COALESCE((SELECT MIN(brand) FROM phone_catalog WHERE brand_key = ? AND iem_key = ?), brand),
    name  = COALESCE((SELECT MIN(name)  FROM phone_catalog WHERE brand_key = ? AND iem_key = ?), name)
WHERE brand_key = ? AND iem_key = ?`,
			m.To.BrandKey, m.To.IEMKey, m.To.BrandKey, m.To.IEMKey, m.To.BrandKey, m.To.IEMKey,
			m.From.BrandKey, m.From.IEMKey); err != nil {
			return err
		}
	}
	for _, r := range c.Renames {
		brand, name := r.Brand, r.Name
		if brand != "" && name != "" {
			if _, err := tx.ExecContext(ctx, `UPDATE phone_catalog SET brand = ?, name = ? WHERE brand_key = ? AND iem_key = ?`, brand, name, r.BrandKey, r.IEMKey); err != nil {
				return err
			}
		} else if brand != "" {
			if _, err := tx.ExecContext(ctx, `UPDATE phone_catalog SET brand = ? WHERE brand_key = ? AND iem_key = ?`, brand, r.BrandKey, r.IEMKey); err != nil {
				return err
			}
		} else if name != "" {
			if _, err := tx.ExecContext(ctx, `UPDATE phone_catalog SET name = ? WHERE brand_key = ? AND iem_key = ?`, name, r.BrandKey, r.IEMKey); err != nil {
				return err
			}
		}
	}
	for _, id := range c.ExcludedSources {
		if _, err := tx.ExecContext(ctx, `DELETE FROM phone_catalog WHERE source_id = ?`, id); err != nil {
			return err
		}
	}
	for _, k := range c.ExcludedIEMs {
		if _, err := tx.ExecContext(ctx, `DELETE FROM phone_catalog WHERE brand_key = ? AND iem_key = ?`, k.BrandKey, k.IEMKey); err != nil {
			return err
		}
	}
	return nil
}
