package admin

import (
	"bufio"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"time"

	"measurements/internal/realtime"
	"measurements/internal/storage"
)

type Config struct {
	DataDir    string
	DBPath     string
	Username   string
	Password   string
	SessionTTL time.Duration
}

type ActiveOp struct {
	Kind      string `json:"kind"`
	Label     string `json:"label"`
	Phase     string `json:"phase"`
	Message   string `json:"message,omitempty"`
	Done      int    `json:"done,omitempty"`
	Total     int    `json:"total,omitempty"`
	StartedAt string `json:"started_at"`
	JobID     string `json:"job_id,omitempty"`
}

type Server struct {
	cfg  Config
	hub  *realtime.Hub
	auth *authState

	jobMu     sync.Mutex
	jobs      map[string]*Job
	jobOrder  []string
	runningID string
	cancelFn  func()

	opMu     sync.Mutex
	activeOp *ActiveOp

	scheduleMu sync.Mutex
	curMu      sync.Mutex

	cacheMu    sync.Mutex
	cacheState cacheSnapshot

	snapMu    sync.Mutex
	snapCache map[string]cachedSnapshotInfo

	mux http.Handler
}

func (s *Server) beginOp(kind, label, phase, message string) {
	s.opMu.Lock()
	s.activeOp = &ActiveOp{
		Kind:      kind,
		Label:     label,
		Phase:     phase,
		Message:   message,
		StartedAt: time.Now().UTC().Format(time.RFC3339),
	}
	cp := *s.activeOp
	s.opMu.Unlock()
	s.hub.Publish("activity", cp)
}

func (s *Server) updateOp(phase, message string) {
	s.opMu.Lock()
	if s.activeOp == nil {
		s.opMu.Unlock()
		return
	}
	s.activeOp.Phase = phase
	s.activeOp.Message = message
	cp := *s.activeOp
	s.opMu.Unlock()
	s.hub.Publish("activity", cp)
}

func (s *Server) endOp() {
	s.opMu.Lock()
	s.activeOp = nil
	s.opMu.Unlock()
	s.hub.Publish("activity", map[string]any{"active_op": nil})
}

func (s *Server) currentActiveOp() *ActiveOp {
	s.jobMu.Lock()
	if s.runningID != "" {
		if j := s.jobs[s.runningID]; j != nil {
			phase := j.Progress.Phase
			if phase == "" {
				phase = "running"
			}
			op := &ActiveOp{
				Kind:      "import",
				Label:     "Import job " + j.ID,
				Phase:     phase,
				Message:   j.Progress.Message,
				Done:      j.Progress.Done,
				Total:     j.Progress.Total,
				StartedAt: j.StartedAt,
				JobID:     j.ID,
			}
			s.jobMu.Unlock()
			return op
		}
	}
	s.jobMu.Unlock()

	s.opMu.Lock()
	if s.activeOp != nil {
		cp := *s.activeOp
		s.opMu.Unlock()
		return &cp
	}
	s.opMu.Unlock()

	s.cacheMu.Lock()
	refreshing := s.cacheState.refreshing
	s.cacheMu.Unlock()
	if refreshing {
		return &ActiveOp{
			Kind:    "cache",
			Label:   "HTTP cache scan",
			Phase:   "scanning",
			Message: "Counting cached files and responses…",
		}
	}
	return nil
}

func New(cfg Config, hub *realtime.Hub) *Server {
	if cfg.SessionTTL <= 0 {
		cfg.SessionTTL = 24 * time.Hour
	}
	if hub == nil {
		hub = realtime.NewHub()
	}
	s := &Server{cfg: cfg, hub: hub, auth: newAuth(), jobs: map[string]*Job{}}
	s.mux = s.buildMux()
	return s
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	s.mux.ServeHTTP(w, r)
}

func (s *Server) Hub() *realtime.Hub { return s.hub }

func (s *Server) Enabled() bool { return s.enabled() }

func (s *Server) buildMux() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /admin/api/me", s.handleMe)
	mux.HandleFunc("POST /admin/api/session", s.handleLogin)
	mux.HandleFunc("DELETE /admin/api/session", s.handleLogout)

	mux.HandleFunc("GET /admin/api/events", s.requireAuth(s.handleEvents))
	mux.HandleFunc("GET /admin/api/status", s.requireAuth(s.handleStatus))

	mux.HandleFunc("GET /admin/api/import-plan", s.requireAuth(s.getPlan))
	mux.HandleFunc("PUT /admin/api/import-plan", s.requireAuth(s.putPlan))
	mux.HandleFunc("GET /admin/api/review", s.requireAuth(s.review))
	mux.HandleFunc("GET /admin/api/diff", s.requireAuth(s.diff))
	mux.HandleFunc("GET /admin/api/jobs", s.requireAuth(s.listJobs))
	mux.HandleFunc("POST /admin/api/jobs", s.requireAuth(s.startJob))
	mux.HandleFunc("GET /admin/api/jobs/{id}", s.requireAuth(s.getJob))
	mux.HandleFunc("DELETE /admin/api/jobs/{id}", s.requireAuth(s.cancelJob))

	mux.HandleFunc("GET /admin/api/snapshots", s.requireAuth(s.listSnapshots))
	mux.HandleFunc("POST /admin/api/snapshots/{version}/activate", s.requireAuth(s.activateSnapshot))
	mux.HandleFunc("DELETE /admin/api/snapshots/{version}", s.requireAuth(s.deleteSnapshot))

	mux.HandleFunc("GET /admin/api/runs", s.requireAuth(s.listRuns))
	mux.HandleFunc("GET /admin/api/runs/{id}/issues", s.requireAuth(s.listIssues))

	mux.HandleFunc("GET /admin/api/cache", s.requireAuth(s.cacheStats))
	mux.HandleFunc("POST /admin/api/cache/refresh", s.requireAuth(s.refreshCache))
	mux.HandleFunc("DELETE /admin/api/cache", s.requireAuth(s.purgeCache))

	mux.HandleFunc("GET /admin/api/curation", s.requireAuth(s.getCuration))
	mux.HandleFunc("PUT /admin/api/curation", s.requireAuth(s.replaceCuration))
	mux.HandleFunc("POST /admin/api/curation/merge", s.requireAuth(s.curationMerge))
	mux.HandleFunc("POST /admin/api/curation/batch", s.requireAuth(s.curationBatch))
	mux.HandleFunc("POST /admin/api/curation/rename", s.requireAuth(s.curationRename))
	mux.HandleFunc("POST /admin/api/curation/exclude", s.requireAuth(s.curationExclude))
	mux.HandleFunc("POST /admin/api/curation/source", s.requireAuth(s.curationSource))
	mux.HandleFunc("POST /admin/api/curation/measurement", s.requireAuth(s.curationMeasurement))
	mux.HandleFunc("POST /admin/api/curation/reset", s.requireAuth(s.curationReset))

	mux.HandleFunc("GET /admin/api/items", s.requireAuth(s.listItems))
	mux.HandleFunc("GET /admin/api/sources", s.requireAuth(s.listAdminSources))
	mux.HandleFunc("GET /admin/api/settings", s.requireAuth(s.getSettings))
	mux.HandleFunc("PUT /admin/api/settings", s.requireAuth(s.putSettings))
	mux.HandleFunc("GET /admin/api/audit", s.requireAuth(s.getAudit))

	return mux
}

func (s *Server) handleEvents(w http.ResponseWriter, r *http.Request) {
	s.hub.ServeHTTP(w, r)
}

func (s *Server) loadCuration() (storage.Curation, error) {
	s.curMu.Lock()
	defer s.curMu.Unlock()
	return storage.LoadCuration(s.cfg.DataDir)
}

func (s *Server) audit(user, action, detail string) {
	entry := map[string]string{
		"time": time.Now().UTC().Format(time.RFC3339), "user": user, "action": action, "detail": detail,
	}
	data, _ := json.Marshal(entry)
	f, err := os.OpenFile(filepath.Join(s.cfg.DataDir, "audit.jsonl"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		return
	}
	defer f.Close()
	_, _ = f.Write(append(data, '\n'))
}

func (s *Server) getAudit(w http.ResponseWriter, r *http.Request) {
	f, err := os.Open(filepath.Join(s.cfg.DataDir, "audit.jsonl"))
	if os.IsNotExist(err) {
		writeJSON(w, http.StatusOK, map[string]any{"data": []any{}})
		return
	}
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "internal_error", err.Error())
		return
	}
	defer f.Close()
	var entries []map[string]any
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 64*1024), 1024*1024)
	for sc.Scan() {
		var e map[string]any
		if json.Unmarshal(sc.Bytes(), &e) == nil {
			entries = append(entries, e)
		}
	}
	if len(entries) > 200 {
		entries = entries[len(entries)-200:]
	}
	if entries == nil {
		entries = []map[string]any{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"data": entries})
}

func (s *Server) handleStatus(w http.ResponseWriter, r *http.Request) {
	cur, _ := s.loadCuration()
	version := int64(0)
	if path, err := storage.Current(s.cfg.DBPath); err == nil {
		base := s.cfg.DBPath + ".v"
		if len(path) > len(base) {
			if v, ok := parseVersion(path[len(base):]); ok {
				version = v
			}
		}
	}
	s.jobMu.Lock()
	running := s.runningID
	s.jobMu.Unlock()
	cacheResp := s.currentCacheSummary()
	writeJSON(w, http.StatusOK, map[string]any{
		"data_dir": s.cfg.DataDir, "db_path": s.cfg.DBPath,
		"snapshot_version": version, "running_job": running,
		"active_op": s.currentActiveOp(),
		"curation": cur, "settings": cur.Settings, "cache": cacheResp.Data,
		"cache_meta": map[string]any{
			"initialized":  cacheResp.Initialized,
			"refreshing":   cacheResp.Refreshing,
			"refreshed_at": cacheResp.RefreshedAt,
		},
		"admin_enabled": s.enabled(),
		"superuser":     false,
	})
}
