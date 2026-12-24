package admin

import (
	"cmp"
	"context"
	"database/sql"
	"fmt"
	"net/http"
	"slices"
	"strings"

	"measurements/internal/storage"
)

func (s *Server) getCuration(w http.ResponseWriter, r *http.Request) {
	cur, err := s.loadCuration()
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "internal_error", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"data": cur})
}

func normalizeCuration(c *storage.Curation) {
	seen := map[storage.IEMKey]int{}
	out := c.Merges[:0]
	for _, m := range c.Merges {
		if idx, ok := seen[m.From]; ok {
			out[idx] = m
		} else {
			seen[m.From] = len(out)
			out = append(out, m)
		}
	}
	c.Merges = out
	rseen := map[storage.IEMKey]int{}
	rout := c.Renames[:0]
	for _, rn := range c.Renames {
		key := storage.IEMKey{BrandKey: rn.BrandKey, IEMKey: rn.IEMKey}
		if idx, ok := rseen[key]; ok {
			rout[idx] = rn
		} else {
			rseen[key] = len(rout)
			rout = append(rout, rn)
		}
	}
	kept := rout[:0]
	for _, rn := range rout {
		if rn.Brand != "" || rn.Name != "" {
			kept = append(kept, rn)
		}
	}
	c.Renames = kept
}

func toggleSlice[T comparable](s []T, v T, include bool) []T {
	out := s[:0]
	for _, x := range s {
		if x != v {
			out = append(out, x)
		}
	}
	if include {
		out = append(out, v)
	}
	return out
}

func (s *Server) validateCuration(ctx context.Context, c storage.Curation) error {
	if err := c.Validate(); err != nil {
		return err
	}
	mapping := map[storage.IEMKey]storage.IEMKey{}
	for _, m := range c.Merges {
		mapping[m.From] = m.To
	}
	for start := range mapping {
		cur := start
		for i := 0; i <= len(mapping); i++ {
			next, ok := mapping[cur]
			if !ok {
				break
			}
			if next == start {
				return fmt.Errorf("merge rules contain a cycle involving %s / %s", start.BrandKey, start.IEMKey)
			}
			cur = next
		}
	}
	db, err := storage.Open(s.currentPath(), true)
	if err != nil {
		return fmt.Errorf("open active snapshot: %w", err)
	}
	defer db.Close()
	known := map[storage.IEMKey]bool{}
	rows, err := db.QueryContext(ctx, `SELECT DISTINCT brand_key, iem_key FROM phone_catalog`)
	if err != nil {
		return err
	}
	for rows.Next() {
		var k storage.IEMKey
		if err = rows.Scan(&k.BrandKey, &k.IEMKey); err != nil {
			rows.Close()
			return err
		}
		known[k] = true
	}
	rows.Close()
	for _, m := range c.Merges {
		if !known[m.To] {
			if _, chained := mapping[m.To]; !chained {
				return fmt.Errorf("merge target %q / %q does not exist", m.To.BrandKey, m.To.IEMKey)
			}
		}
	}
	for _, r := range c.Renames {
		k := storage.IEMKey{BrandKey: r.BrandKey, IEMKey: r.IEMKey}
		if !known[k] {
			return fmt.Errorf("rename target %q / %q does not exist", r.BrandKey, r.IEMKey)
		}
	}
	for _, id := range c.ExcludedSources {
		if id < 1 {
			return fmt.Errorf("invalid source id %d", id)
		}
	}
	for _, id := range c.HiddenMeasurements {
		if id < 1 {
			return fmt.Errorf("invalid measurement id %d", id)
		}
	}
	return nil
}

func (s *Server) mutateCuration(w http.ResponseWriter, r *http.Request, action string, fn func(*storage.Curation) error) {
	s.jobMu.Lock()
	running := s.runningID
	s.jobMu.Unlock()
	if running != "" {
		writeErr(w, http.StatusConflict, "job_running", "Cannot update catalog while import job "+running+" is running")
		return
	}
	unlock, err := storage.Lock(s.cfg.DataDir)
	if err != nil {
		msg := err.Error()
		if op := s.currentActiveOp(); op != nil {
			msg = fmt.Sprintf("Busy: %s (%s)", op.Label, op.Phase)
		}
		writeErr(w, http.StatusConflict, "busy", msg)
		return
	}
	defer unlock()
	s.beginOp("republish", "Updating catalog ("+action+")", "validating", "Validating curation rules…")
	defer s.endOp()
	cur, err := s.loadCuration()
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "internal_error", err.Error())
		return
	}
	if err = fn(&cur); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid_request", err.Error())
		return
	}
	normalizeCuration(&cur)
	if err = s.validateCuration(r.Context(), cur); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid_request", err.Error())
		return
	}
	version, err := storage.RepublishCurationWithProgress(context.WithoutCancel(r.Context()), s.cfg.DBPath, cur, s.updateOp)
	if err != nil {
		if strings.Contains(err.Error(), "curation would remove every model") {
			writeErr(w, http.StatusBadRequest, "invalid_request", err.Error())
		} else {
			writeErr(w, http.StatusInternalServerError, "republish_failed", err.Error())
		}
		return
	}
	s.updateOp("saving", "Saving curation rules…")
	if err = storage.SaveCuration(s.cfg.DataDir, cur); err != nil {
		writeErr(w, http.StatusInternalServerError, "internal_error", err.Error())
		return
	}
	s.audit(userFrom(r), action, fmt.Sprintf("version=%d", version))
	s.hub.Publish("curation", map[string]any{"version": version, "curation": cur})
	s.hub.Publish("snapshot", map[string]any{"version": version, "source": "curation"})
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "version": version, "curation": cur})
}

func (s *Server) replaceCuration(w http.ResponseWriter, r *http.Request) {
	var incoming storage.Curation
	if !decodeJSON(w, r, &incoming) {
		return
	}
	s.mutateCuration(w, r, "replace_curation", func(cur *storage.Curation) error {
		incoming.Settings = cur.Settings
		if incoming.Settings.RegistryURL == "" {
			incoming.Settings = storage.DefaultSettings()
		}
		*cur = incoming
		return nil
	})
}

func (s *Server) curationMerge(w http.ResponseWriter, r *http.Request) {
	var body struct {
		FromBrandKey string `json:"from_brand_key"`
		FromIEMKey   string `json:"from_iem_key"`
		ToBrandKey   string `json:"to_brand_key"`
		ToIEMKey     string `json:"to_iem_key"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	s.mutateCuration(w, r, "merge", func(cur *storage.Curation) error {
		m := storage.Merge{
			From: storage.IEMKey{BrandKey: strings.TrimSpace(body.FromBrandKey), IEMKey: strings.TrimSpace(body.FromIEMKey)},
			To:   storage.IEMKey{BrandKey: strings.TrimSpace(body.ToBrandKey), IEMKey: strings.TrimSpace(body.ToIEMKey)},
		}
		if m.From.BrandKey == "" || m.From.IEMKey == "" || m.To.BrandKey == "" || m.To.IEMKey == "" {
			return fmt.Errorf("all merge keys are required")
		}
		if m.From == m.To {
			return fmt.Errorf("cannot merge a model into itself")
		}
		cur.Merges = append(cur.Merges, m)
		return nil
	})
}

func (s *Server) curationRename(w http.ResponseWriter, r *http.Request) {
	var body struct {
		BrandKey string `json:"brand_key"`
		IEMKey   string `json:"iem_key"`
		Brand    string `json:"brand"`
		Name     string `json:"name"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	s.mutateCuration(w, r, "rename", func(cur *storage.Curation) error {
		if strings.TrimSpace(body.BrandKey) == "" || strings.TrimSpace(body.IEMKey) == "" {
			return fmt.Errorf("brand_key and iem_key are required")
		}
		cur.Renames = append(cur.Renames, storage.Rename{
			BrandKey: strings.TrimSpace(body.BrandKey), IEMKey: strings.TrimSpace(body.IEMKey),
			Brand: strings.TrimSpace(body.Brand), Name: strings.TrimSpace(body.Name),
		})
		return nil
	})
}

func (s *Server) curationExclude(w http.ResponseWriter, r *http.Request) {
	var body struct {
		BrandKey string `json:"brand_key"`
		IEMKey   string `json:"iem_key"`
		Excluded bool   `json:"excluded"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	s.mutateCuration(w, r, "exclude", func(cur *storage.Curation) error {
		key := storage.IEMKey{BrandKey: strings.TrimSpace(body.BrandKey), IEMKey: strings.TrimSpace(body.IEMKey)}
		if key.BrandKey == "" || key.IEMKey == "" {
			return fmt.Errorf("brand_key and iem_key are required")
		}
		cur.ExcludedIEMs = toggleSlice(cur.ExcludedIEMs, key, body.Excluded)
		return nil
	})
}

func (s *Server) curationSource(w http.ResponseWriter, r *http.Request) {
	var body struct {
		SourceID int64 `json:"source_id"`
		Excluded bool  `json:"excluded"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	s.mutateCuration(w, r, "exclude_source", func(cur *storage.Curation) error {
		if body.SourceID < 1 {
			return fmt.Errorf("source_id must be positive")
		}
		cur.ExcludedSources = toggleSlice(cur.ExcludedSources, body.SourceID, body.Excluded)
		return nil
	})
}

func (s *Server) curationMeasurement(w http.ResponseWriter, r *http.Request) {
	var body struct {
		MeasurementID int64 `json:"measurement_id"`
		Hidden        bool  `json:"hidden"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	s.mutateCuration(w, r, "hide_measurement", func(cur *storage.Curation) error {
		if body.MeasurementID < 1 {
			return fmt.Errorf("measurement_id must be positive")
		}
		cur.HiddenMeasurements = toggleSlice(cur.HiddenMeasurements, body.MeasurementID, body.Hidden)
		return nil
	})
}

func (s *Server) curationReset(w http.ResponseWriter, r *http.Request) {
	s.mutateCuration(w, r, "reset_curation", func(cur *storage.Curation) error {
		settings := cur.Settings
		*cur = storage.Curation{Settings: settings}
		return nil
	})
}

func (s *Server) curationBatch(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Merges []struct {
			FromBrandKey string `json:"from_brand_key"`
			FromIEMKey   string `json:"from_iem_key"`
			ToBrandKey   string `json:"to_brand_key"`
			ToIEMKey     string `json:"to_iem_key"`
		} `json:"merges"`
		HideMeasurements []int64 `json:"hide_measurements"`
		SourceUpdates    []struct {
			SourceID int64 `json:"source_id"`
			Excluded bool  `json:"excluded"`
		} `json:"source_updates"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	if len(body.Merges) == 0 && len(body.HideMeasurements) == 0 && len(body.SourceUpdates) == 0 {
		writeErr(w, http.StatusBadRequest, "invalid_request", "at least one merge, hidden measurement, or source update is required")
		return
	}
	s.mutateCuration(w, r, "review_batch", func(cur *storage.Curation) error {
		for _, item := range body.Merges {
			m := storage.Merge{
				From: storage.IEMKey{BrandKey: strings.TrimSpace(item.FromBrandKey), IEMKey: strings.TrimSpace(item.FromIEMKey)},
				To:   storage.IEMKey{BrandKey: strings.TrimSpace(item.ToBrandKey), IEMKey: strings.TrimSpace(item.ToIEMKey)},
			}
			if m.From.BrandKey == "" || m.From.IEMKey == "" || m.To.BrandKey == "" || m.To.IEMKey == "" {
				return fmt.Errorf("all merge keys are required")
			}
			if m.From == m.To {
				return fmt.Errorf("cannot merge a model into itself")
			}
			cur.Merges = append(cur.Merges, m)
		}
		for _, id := range body.HideMeasurements {
			if id < 1 {
				return fmt.Errorf("measurement_id must be positive")
			}
			cur.HiddenMeasurements = toggleSlice(cur.HiddenMeasurements, id, true)
		}
		for _, u := range body.SourceUpdates {
			if u.SourceID < 1 {
				return fmt.Errorf("source_id must be positive")
			}
			cur.ExcludedSources = toggleSlice(cur.ExcludedSources, u.SourceID, u.Excluded)
		}
		return nil
	})
}

type adminSource struct {
	ID           int64  `json:"id"`
	Username     string `json:"username"`
	Name         string `json:"name"`
	Type         string `json:"type"`
	IEMCount     int    `json:"iem_count"`
	Measurements int    `json:"measurements"`
	Excluded     bool   `json:"excluded"`
}

func (s *Server) listAdminSources(w http.ResponseWriter, r *http.Request) {
	cur, err := s.loadCuration()
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "internal_error", err.Error())
		return
	}
	excluded := map[int64]bool{}
	for _, id := range cur.ExcludedSources {
		excluded[id] = true
	}
	db, err := storage.Open(s.currentPath(), true)
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"data": []adminSource{}})
		return
	}
	defer db.Close()
	rows, err := db.QueryContext(r.Context(), `
SELECT p.source_id, MIN(p.source), MIN(p.source_name), MIN(p.type),
       COUNT(DISTINCT p.brand_key || char(1) || p.iem_key),
       COUNT(rc.id)
FROM phone_catalog p LEFT JOIN recording_catalog rc ON rc.record_id = p.record_id
GROUP BY p.source_id ORDER BY MIN(p.source) COLLATE NOCASE`)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "internal_error", err.Error())
		return
	}
	defer rows.Close()
	out := []adminSource{}
	for rows.Next() {
		var src adminSource
		if err = rows.Scan(&src.ID, &src.Username, &src.Name, &src.Type, &src.IEMCount, &src.Measurements); err != nil {
			writeErr(w, http.StatusInternalServerError, "internal_error", err.Error())
			return
		}
		src.Excluded = excluded[src.ID]
		delete(excluded, src.ID)
		out = append(out, src)
	}
	if err := rows.Err(); err != nil {
		writeErr(w, http.StatusInternalServerError, "internal_error", err.Error())
		return
	}
	for _, id := range cur.ExcludedSources {
		if !excluded[id] {
			continue
		}
		src := adminSource{ID: id, Excluded: true}
		err := db.QueryRowContext(r.Context(), `SELECT st.username, st.name, s.type FROM sources s JOIN sites st ON st.id=s.site_id WHERE s.id=?`, id).Scan(&src.Username, &src.Name, &src.Type)
		if err == sql.ErrNoRows {
			src.Name = fmt.Sprintf("Source #%d", id)
		} else if err != nil {
			writeErr(w, http.StatusInternalServerError, "internal_error", err.Error())
			return
		}
		out = append(out, src)
	}
	slices.SortFunc(out, func(a, b adminSource) int {
		aEmpty := a.Username == ""
		bEmpty := b.Username == ""
		if aEmpty != bEmpty {
			if aEmpty {
				return 1
			}
			return -1
		}
		if c := strings.Compare(strings.ToLower(a.Username), strings.ToLower(b.Username)); c != 0 {
			return c
		}
		return cmp.Compare(a.ID, b.ID)
	})
	writeJSON(w, http.StatusOK, map[string]any{"data": out})
}

func (s *Server) getSettings(w http.ResponseWriter, r *http.Request) {
	cur, err := s.loadCuration()
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "internal_error", err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"data": cur.Settings})
}

func (s *Server) putSettings(w http.ResponseWriter, r *http.Request) {
	var settings storage.Settings
	if !decodeJSON(w, r, &settings) {
		return
	}
	settings.RegistryURL = strings.TrimSpace(settings.RegistryURL)
	if !strings.HasPrefix(settings.RegistryURL, "http://") && !strings.HasPrefix(settings.RegistryURL, "https://") {
		writeErr(w, http.StatusBadRequest, "invalid_request", "registry_url must start with http:// or https://")
		return
	}
	if settings.Workers < 1 || settings.Workers > 64 {
		writeErr(w, http.StatusBadRequest, "invalid_request", "workers must be between 1 and 64")
		return
	}
	if settings.TimeoutSeconds < 1 || settings.TimeoutSeconds > 600 {
		writeErr(w, http.StatusBadRequest, "invalid_request", "timeout_seconds must be between 1 and 600")
		return
	}
	unlock, err := storage.Lock(s.cfg.DataDir)
	if err != nil {
		writeErr(w, http.StatusConflict, "busy", err.Error())
		return
	}
	defer unlock()
	s.curMu.Lock()
	cur, err := storage.LoadCuration(s.cfg.DataDir)
	if err == nil {
		cur.Settings = settings
		err = storage.SaveCuration(s.cfg.DataDir, cur)
	}
	s.curMu.Unlock()
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "internal_error", err.Error())
		return
	}
	s.audit(userFrom(r), "update_settings", fmt.Sprintf("workers=%d timeout=%d", settings.Workers, settings.TimeoutSeconds))
	s.hub.Publish("settings", settings)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "settings": settings})
}
