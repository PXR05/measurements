package admin

import (
	"database/sql"
	"errors"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"

	"measurements/internal/storage"
)

type snapshotInfo struct {
	Version         int64  `json:"version"`
	Path            string `json:"path"`
	Active          bool   `json:"active"`
	SizeBytes       int64  `json:"size_bytes"`
	ModifiedAt      string `json:"modified_at"`
	SchemaVersion   int    `json:"schema_version"`
	CatalogRevision int64  `json:"catalog_revision"`
	IEMs            int    `json:"iems"`
	Measurements    int    `json:"measurements"`
	Sources         int    `json:"sources"`
	Valid           bool   `json:"valid"`
}

func parseVersion(s string) (int64, bool) {
	v, err := strconv.ParseInt(s, 10, 64)
	return v, err == nil && v > 0
}

type cachedSnapshotInfo struct {
	modTime time.Time
	size    int64
	info    snapshotInfo
}

type cacheSnapshot struct {
	data        cacheInfo
	initialized bool
	refreshing  bool
	refreshedAt string
}

type cacheResponse struct {
	Data        cacheInfo `json:"data"`
	Initialized bool      `json:"initialized"`
	Refreshing  bool      `json:"refreshing"`
	RefreshedAt string    `json:"refreshed_at,omitempty"`
}

func (s *Server) currentCacheSummary() cacheResponse {
	s.cacheMu.Lock()
	defer s.cacheMu.Unlock()
	return cacheResponse{
		Data:        s.cacheState.data,
		Initialized: s.cacheState.initialized,
		Refreshing:  s.cacheState.refreshing,
		RefreshedAt: s.cacheState.refreshedAt,
	}
}

func (s *Server) triggerCacheRefresh() cacheResponse {
	s.cacheMu.Lock()
	if s.cacheState.refreshing {
		resp := cacheResponse{
			Data:        s.cacheState.data,
			Initialized: s.cacheState.initialized,
			Refreshing:  true,
			RefreshedAt: s.cacheState.refreshedAt,
		}
		s.cacheMu.Unlock()
		return resp
	}
	s.cacheState.refreshing = true
	resp := cacheResponse{
		Data:        s.cacheState.data,
		Initialized: s.cacheState.initialized,
		Refreshing:  true,
		RefreshedAt: s.cacheState.refreshedAt,
	}
	s.cacheMu.Unlock()
	s.hub.Publish("activity", map[string]any{"kind": "cache", "phase": "scanning"})

	go func() {
		info := cacheStatsFor(s.cfg.DataDir)
		now := time.Now().UTC().Format(time.RFC3339)
		s.cacheMu.Lock()
		s.cacheState.data = info
		s.cacheState.initialized = true
		s.cacheState.refreshing = false
		s.cacheState.refreshedAt = now
		s.cacheMu.Unlock()
		s.hub.Publish("cache", map[string]any{"refreshed_at": now})
		s.hub.Publish("activity", map[string]any{"active_op": nil})
	}()
	return resp
}

func (s *Server) listSnapshots(w http.ResponseWriter, r *http.Request) {
	activePath, _ := storage.Current(s.cfg.DBPath)
	base := filepath.Clean(s.cfg.DBPath) + ".v"
	entries, _ := filepath.Glob(base + "*")
	versions := []int64{}
	for _, p := range entries {
		clean := filepath.Clean(p)
		if !strings.HasPrefix(clean, base) {
			continue
		}
		if v, ok := parseVersion(strings.TrimPrefix(clean, base)); ok {
			versions = append(versions, v)
		}
	}
	sort.Slice(versions, func(i, j int) bool { return versions[i] > versions[j] })
	out := make([]snapshotInfo, 0, len(versions))
	for _, v := range versions {
		p := storage.SnapshotPath(s.cfg.DBPath, v)
		st, err := os.Stat(p)
		if err != nil {
			continue
		}
		s.snapMu.Lock()
		if s.snapCache == nil {
			s.snapCache = map[string]cachedSnapshotInfo{}
		}
		cached, ok := s.snapCache[p]
		s.snapMu.Unlock()

		var info snapshotInfo
		if ok && cached.size == st.Size() && cached.modTime.Equal(st.ModTime()) {
			info = cached.info
			info.Active = p == activePath
		} else {
			info = snapshotInfo{
				Version: v, Path: p, Active: p == activePath, SizeBytes: st.Size(),
				ModifiedAt: st.ModTime().UTC().Format(time.RFC3339),
			}
			if db, err := storage.Open(p, true); err == nil {
				ver, _, merr := storage.Metadata(r.Context(), db)
				if merr == nil {
					info.SchemaVersion = ver
					info.Valid = true
				}
				_ = db.QueryRowContext(r.Context(), `SELECT revision FROM catalog_state WHERE id = 1`).Scan(&info.CatalogRevision)
				_ = db.QueryRowContext(r.Context(), `SELECT COUNT(DISTINCT brand_key || char(1) || iem_key), COUNT(DISTINCT source_id) FROM phone_catalog`).Scan(&info.IEMs, &info.Sources)
				_ = db.QueryRowContext(r.Context(), `SELECT COUNT(*) FROM recording_catalog`).Scan(&info.Measurements)
				db.Close()
			}
			s.snapMu.Lock()
			s.snapCache[p] = cachedSnapshotInfo{modTime: st.ModTime(), size: st.Size(), info: info}
			s.snapMu.Unlock()
		}
		out = append(out, info)
	}
	writeJSON(w, http.StatusOK, map[string]any{"data": out, "active": activePath})
}

func (s *Server) activateSnapshot(w http.ResponseWriter, r *http.Request) {
	v, ok := parseVersion(r.PathValue("version"))
	if !ok {
		writeErr(w, http.StatusBadRequest, "invalid_request", "invalid snapshot version")
		return
	}
	s.beginOp("snapshot", "Activating snapshot v"+strconv.FormatInt(v, 10), "activating", "Switching active catalog snapshot…")
	defer s.endOp()
	if err := storage.Activate(r.Context(), s.cfg.DBPath, v); err != nil {
		writeErr(w, http.StatusConflict, "activation_failed", err.Error())
		return
	}
	s.audit(userFrom(r), "activate_snapshot", strconv.FormatInt(v, 10))
	s.hub.Publish("snapshot_activate", map[string]any{"version": v})
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "version": v})
}

func (s *Server) deleteSnapshot(w http.ResponseWriter, r *http.Request) {
	v, ok := parseVersion(r.PathValue("version"))
	if !ok {
		writeErr(w, http.StatusBadRequest, "invalid_request", "invalid snapshot version")
		return
	}
	unlock, err := storage.Lock(filepath.Dir(s.cfg.DBPath))
	if err != nil {
		writeErr(w, http.StatusConflict, "snapshot_busy", err.Error())
		return
	}
	defer unlock()
	activePath, err := storage.Current(s.cfg.DBPath)
	if err != nil {
		writeErr(w, http.StatusConflict, "snapshot_unavailable", err.Error())
		return
	}
	target := storage.SnapshotPath(s.cfg.DBPath, v)
	if target == activePath {
		writeErr(w, http.StatusConflict, "snapshot_active", "cannot delete the active snapshot; activate another version first")
		return
	}
	if err := os.Remove(target); err != nil {
		if errors.Is(err, os.ErrNotExist) {
			writeErr(w, http.StatusNotFound, "not_found", "snapshot not found")
		} else {
			writeErr(w, http.StatusInternalServerError, "internal_error", err.Error())
		}
		return
	}
	s.audit(userFrom(r), "delete_snapshot", strconv.FormatInt(v, 10))
	s.hub.Publish("snapshots", map[string]any{"deleted": v})
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) openBaseReadOnly() (*sql.DB, error) {
	if _, err := os.Stat(s.cfg.DBPath); err != nil {
		return nil, err
	}
	return storage.Open(s.cfg.DBPath, true)
}

type runRow struct {
	ID         int64  `json:"id"`
	StartedAt  string `json:"started_at"`
	FinishedAt string `json:"finished_at"`
	Status     string `json:"status"`
	Issues     int    `json:"issues"`
}

func (s *Server) listRuns(w http.ResponseWriter, r *http.Request) {
	db, err := s.openBaseReadOnly()
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"data": []runRow{}})
		return
	}
	defer db.Close()
	rows, err := db.QueryContext(r.Context(), `
SELECT r.id, r.started_at, COALESCE(r.finished_at,''), r.status,
       (SELECT COUNT(*) FROM issues i WHERE i.run_id = r.id)
FROM runs r ORDER BY r.id DESC LIMIT 100`)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "internal_error", err.Error())
		return
	}
	defer rows.Close()
	out := []runRow{}
	for rows.Next() {
		var row runRow
		if err = rows.Scan(&row.ID, &row.StartedAt, &row.FinishedAt, &row.Status, &row.Issues); err != nil {
			writeErr(w, http.StatusInternalServerError, "internal_error", err.Error())
			return
		}
		out = append(out, row)
	}
	writeJSON(w, http.StatusOK, map[string]any{"data": out})
}

func (s *Server) listIssues(w http.ResponseWriter, r *http.Request) {
	id, ok := parseVersion(r.PathValue("id"))
	if !ok {
		writeErr(w, http.StatusBadRequest, "invalid_request", "invalid run id")
		return
	}
	db, err := s.openBaseReadOnly()
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"data": []any{}})
		return
	}
	defer db.Close()
	rows, err := db.QueryContext(r.Context(), `SELECT id, url, message FROM issues WHERE run_id = ? ORDER BY id LIMIT 1000`, id)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "internal_error", err.Error())
		return
	}
	defer rows.Close()
	type issue struct {
		ID      int64  `json:"id"`
		URL     string `json:"url"`
		Message string `json:"message"`
	}
	out := []issue{}
	for rows.Next() {
		var it issue
		if err = rows.Scan(&it.ID, &it.URL, &it.Message); err != nil {
			writeErr(w, http.StatusInternalServerError, "internal_error", err.Error())
			return
		}
		out = append(out, it)
	}
	writeJSON(w, http.StatusOK, map[string]any{"data": out})
}

type cacheInfo struct {
	Path      string `json:"path"`
	Files     int64  `json:"files"`
	Bytes     int64  `json:"bytes"`
	Objects   int64  `json:"objects"`
	Responses int64  `json:"responses"`
}

func cacheStatsFor(dataDir string) cacheInfo {
	root := filepath.Join(dataDir, "raw_cache")
	info := cacheInfo{Path: root}
	_ = filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return nil
		}
		if fi, e := d.Info(); e == nil {
			info.Files++
			info.Bytes += fi.Size()
		}
		rel, _ := filepath.Rel(root, path)
		rel = filepath.ToSlash(rel)
		switch {
		case strings.HasPrefix(rel, "objects/"):
			info.Objects++
		case strings.HasPrefix(rel, "responses/"):
			info.Responses++
		}
		return nil
	})
	return info
}

func (s *Server) cacheStats(w http.ResponseWriter, r *http.Request) {
	if r.URL.Query().Get("refresh") == "1" {
		writeJSON(w, http.StatusOK, s.triggerCacheRefresh())
		return
	}
	resp := s.currentCacheSummary()
	if !resp.Initialized && !resp.Refreshing {
		resp = s.triggerCacheRefresh()
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) refreshCache(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.triggerCacheRefresh())
}

func (s *Server) purgeCache(w http.ResponseWriter, r *http.Request) {
	s.jobMu.Lock()
	running := s.runningID
	s.jobMu.Unlock()
	if running != "" {
		writeErr(w, http.StatusConflict, "job_running", "cannot purge cache while an import is running")
		return
	}
	unlock, err := storage.Lock(s.cfg.DataDir)
	if err != nil {
		writeErr(w, http.StatusConflict, "busy", err.Error())
		return
	}
	defer unlock()
	info := cacheStatsFor(s.cfg.DataDir)
	if err := os.RemoveAll(info.Path); err != nil {
		writeErr(w, http.StatusInternalServerError, "internal_error", err.Error())
		return
	}
	s.cacheMu.Lock()
	s.cacheState = cacheSnapshot{
		data:        cacheInfo{Path: info.Path},
		initialized: true,
		refreshing:  false,
		refreshedAt: time.Now().UTC().Format(time.RFC3339),
	}
	s.cacheMu.Unlock()
	s.audit(userFrom(r), "purge_cache", "files="+strconv.FormatInt(info.Files, 10)+" bytes="+strconv.FormatInt(info.Bytes, 10))
	s.hub.Publish("cache", map[string]any{"purged": true})
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "removed": info})
}

type itemRow struct {
	BrandKey     string   `json:"brand_key"`
	IEMKey       string   `json:"iem_key"`
	Brand        string   `json:"brand"`
	Name         string   `json:"name"`
	PriceUSD     *float64 `json:"price_usd"`
	Sources      int      `json:"sources"`
	Measurements int      `json:"measurements"`
}

func (s *Server) listItems(w http.ResponseWriter, r *http.Request) {
	q := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("q")))
	limit := 50
	if n, err := strconv.Atoi(r.URL.Query().Get("limit")); err == nil && n > 0 && n <= 200 {
		limit = n
	}
	offset := 0
	if n, err := strconv.Atoi(r.URL.Query().Get("offset")); err == nil && n > 0 && n <= 1_000_000 {
		offset = n
	}
	db, err := storage.Open(s.currentPath(), true)
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"data": []itemRow{}, "total": 0})
		return
	}
	defer db.Close()
	where := ""
	args := []any{}
	if q != "" {
		where = `WHERE instr(lower(p.brand || ' ' || p.name), ?) > 0`
		args = append(args, q)
	}
	var total int
	_ = db.QueryRowContext(r.Context(), `SELECT COUNT(*) FROM (SELECT 1 FROM phone_catalog p `+where+` GROUP BY p.brand_key, p.iem_key)`, args...).Scan(&total)
	args = append(args, limit, offset)
	rows, err := db.QueryContext(r.Context(), `
SELECT p.brand_key, p.iem_key, MIN(p.brand), MIN(p.name), AVG(p.price_usd),
       COUNT(DISTINCT p.source_id),
       COUNT(rc.id)
FROM phone_catalog p LEFT JOIN recording_catalog rc ON rc.record_id = p.record_id `+where+`
GROUP BY p.brand_key, p.iem_key
ORDER BY MIN(p.brand) COLLATE NOCASE, MIN(p.name) COLLATE NOCASE
LIMIT ? OFFSET ?`, args...)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "internal_error", err.Error())
		return
	}
	defer rows.Close()
	out := []itemRow{}
	for rows.Next() {
		var it itemRow
		var price sql.NullFloat64
		if err = rows.Scan(&it.BrandKey, &it.IEMKey, &it.Brand, &it.Name, &price, &it.Sources, &it.Measurements); err != nil {
			writeErr(w, http.StatusInternalServerError, "internal_error", err.Error())
			return
		}
		if price.Valid {
			v := price.Float64
			it.PriceUSD = &v
		}
		out = append(out, it)
	}
	writeJSON(w, http.StatusOK, map[string]any{"data": out, "total": total})
}

func (s *Server) currentPath() string {
	path, err := storage.Current(s.cfg.DBPath)
	if err != nil {
		return s.cfg.DBPath
	}
	return path
}
