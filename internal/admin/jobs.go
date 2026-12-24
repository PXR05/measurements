package admin

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"measurements/internal/ingest"
)

type JobOptions struct {
	Resume         bool   `json:"resume"`
	Site           string `json:"site"`
	Phone          string `json:"phone"`
	Refresh        bool   `json:"refresh"`
	Offline        bool   `json:"offline"`
	Workers        int    `json:"workers"`
	TimeoutSeconds int    `json:"timeout_seconds"`
}

type JobEvent struct {
	Time    string `json:"time"`
	Phase   string `json:"phase"`
	Message string `json:"message,omitempty"`
	Done    int    `json:"done,omitempty"`
	Total   int    `json:"total,omitempty"`
}

type Job struct {
	ID         string          `json:"id"`
	Status     string          `json:"status"`
	StartedAt  string          `json:"started_at"`
	FinishedAt string          `json:"finished_at,omitempty"`
	Options    JobOptions      `json:"options"`
	Progress   ingest.Progress `json:"progress"`
	Stats      ingest.Stats    `json:"stats"`
	Events     []JobEvent      `json:"events"`
	Error      string          `json:"error,omitempty"`
}

func randomID() string {
	buf := make([]byte, 6)
	_, _ = rand.Read(buf)
	return hex.EncodeToString(buf)
}

func (s *Server) startJob(w http.ResponseWriter, r *http.Request) {
	var opts JobOptions
	if !decodeJSON(w, r, &opts) {
		return
	}
	cur, err := s.loadCuration()
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "internal_error", err.Error())
		return
	}
	registry := cur.Settings.RegistryURL
	if opts.Resume {
		checkpoint, err := s.checkpoint(r.Context())
		if err != nil || checkpoint == nil {
			writeErr(w, 409, "resume_unavailable", "No resumable import found")
			return
		}
		registry = checkpoint.Registry
		opts = JobOptions{Site: checkpoint.Site, Phone: checkpoint.Phone, Refresh: checkpoint.Refresh, Resume: true}
	}
	if opts.Workers == 0 {
		opts.Workers = cur.Settings.Workers
	}
	if opts.TimeoutSeconds == 0 {
		opts.TimeoutSeconds = cur.Settings.TimeoutSeconds
	}
	if opts.Workers < 1 || opts.Workers > 64 {
		writeErr(w, http.StatusBadRequest, "invalid_request", "workers must be between 1 and 64")
		return
	}
	if opts.TimeoutSeconds < 1 || opts.TimeoutSeconds > 600 {
		writeErr(w, http.StatusBadRequest, "invalid_request", "timeout_seconds must be between 1 and 600")
		return
	}
	if opts.Offline && opts.Refresh {
		writeErr(w, http.StatusBadRequest, "invalid_request", "offline and refresh cannot be combined")
		return
	}
	opts.Site = strings.TrimSpace(opts.Site)
	opts.Phone = strings.TrimSpace(opts.Phone)

	job, busy := s.launch(opts, registry, userFrom(r))
	if busy != "" {
		writeErr(w, http.StatusConflict, "job_running", "import job "+busy+" is already running")
		return
	}
	writeJSON(w, http.StatusAccepted, job)
}

func (s *Server) launch(opts JobOptions, registry, user string) (Job, string) {
	s.jobMu.Lock()
	if s.runningID != "" {
		id := s.runningID
		s.jobMu.Unlock()
		return Job{}, id
	}
	id := randomID()
	job := &Job{
		ID: id, Status: "running", StartedAt: time.Now().UTC().Format(time.RFC3339),
		Options: opts, Events: []JobEvent{},
	}
	s.jobs[id] = job
	s.jobOrder = append(s.jobOrder, id)
	if len(s.jobOrder) > 100 {
		delete(s.jobs, s.jobOrder[0])
		s.jobOrder = s.jobOrder[1:]
	}
	ctx, cancel := context.WithCancel(context.Background())
	s.runningID, s.cancelFn = id, cancel
	s.jobMu.Unlock()

	s.audit(user, "start_import", fmt.Sprintf("site=%s phone=%s refresh=%v offline=%v workers=%d", opts.Site, opts.Phone, opts.Refresh, opts.Offline, opts.Workers))
	snapshot := *job
	go s.runJob(ctx, id, opts, registry)
	return snapshot, ""
}

func (s *Server) runJob(ctx context.Context, id string, opts JobOptions, registry string) {
	var lastPublish time.Time
	progress := func(p ingest.Progress) {
		s.jobMu.Lock()
		job := s.jobs[id]
		if job == nil {
			s.jobMu.Unlock()
			return
		}
		job.Progress = p
		job.Stats = p.Stats
		if len(job.Events) == 0 || job.Events[len(job.Events)-1].Message != p.Message || job.Events[len(job.Events)-1].Phase != p.Phase {
			job.Events = append(job.Events, JobEvent{
				Time: time.Now().UTC().Format("15:04:05"), Phase: p.Phase, Message: p.Message, Done: p.Done, Total: p.Total,
			})
			if len(job.Events) > 200 {
				job.Events = job.Events[len(job.Events)-200:]
			}
		} else {
			last := &job.Events[len(job.Events)-1]
			last.Done, last.Total = p.Done, p.Total
		}
		snapshot := *job
		snapshot.Events = append([]JobEvent(nil), job.Events...)
		s.jobMu.Unlock()
		if time.Since(lastPublish) > 150*time.Millisecond || p.Phase == "complete" || p.Phase == "publishing" {
			lastPublish = time.Now()
			s.hub.Publish("job", snapshot)
		}
	}

	if registry == "" {
		registry = ingest.RegistryURL
	}
	o := ingest.Options{
		DataDir: s.cfg.DataDir, RegistryURL: registry,
		Site: opts.Site, Phone: opts.Phone, Refresh: opts.Refresh, Offline: opts.Offline,
		Workers: opts.Workers, Timeout: time.Duration(opts.TimeoutSeconds) * time.Second,
		Logger:   slog.New(slog.NewTextHandler(io.Discard, nil)),
		Progress: progress,
	}
	stats, err := ingest.Seed(ctx, o)

	s.jobMu.Lock()
	job := s.jobs[id]
	if job != nil {
		job.FinishedAt = time.Now().UTC().Format(time.RFC3339)
		job.Stats = stats
		job.Progress.Stats = stats
		switch {
		case errors.Is(ctx.Err(), context.Canceled):
			job.Status = "canceled"
			job.Error = "canceled by user"
		case err != nil:
			job.Status = "failed"
			job.Error = err.Error()
		default:
			job.Status = "complete"
		}
		if job.Status != "complete" {
			job.Events = append(job.Events, JobEvent{Time: time.Now().UTC().Format("15:04:05"), Phase: job.Status, Message: job.Error})
		}
		snapshot := *job
		snapshot.Events = append([]JobEvent(nil), job.Events...)
		s.jobMu.Unlock()
		s.hub.Publish("job", snapshot)
		s.audit("system", "import_"+job.Status, fmt.Sprintf("job=%s stats=%+v error=%s", id, stats, job.Error))
	} else {
		s.jobMu.Unlock()
	}
	s.jobMu.Lock()
	if s.runningID == id {
		s.runningID, s.cancelFn = "", nil
	}
	s.jobMu.Unlock()
}

func (s *Server) listJobs(w http.ResponseWriter, r *http.Request) {
	s.jobMu.Lock()
	jobs := make([]Job, 0, len(s.jobOrder))
	for i := len(s.jobOrder) - 1; i >= 0; i-- {
		if j := s.jobs[s.jobOrder[i]]; j != nil {
			cp := *j
			cp.Events = append([]JobEvent(nil), j.Events...)
			jobs = append(jobs, cp)
		}
	}
	s.jobMu.Unlock()
	writeJSON(w, http.StatusOK, map[string]any{"data": jobs})
}

func (s *Server) getJob(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	s.jobMu.Lock()
	job := s.jobs[id]
	var cp *Job
	if job != nil {
		c := *job
		c.Events = append([]JobEvent(nil), job.Events...)
		cp = &c
	}
	s.jobMu.Unlock()
	if cp == nil {
		writeErr(w, http.StatusNotFound, "not_found", "job not found")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"data": cp})
}

func (s *Server) cancelJob(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	s.jobMu.Lock()
	if s.runningID != id || s.cancelFn == nil {
		_, exists := s.jobs[id]
		s.jobMu.Unlock()
		if !exists {
			writeErr(w, http.StatusNotFound, "not_found", "job not found")
		} else {
			writeErr(w, http.StatusConflict, "not_running", "job is not running")
		}
		return
	}
	cancel := s.cancelFn
	s.jobMu.Unlock()
	cancel()
	s.audit(userFrom(r), "cancel_import", "job="+id)
	writeJSON(w, http.StatusAccepted, map[string]any{"ok": true, "id": id})
}
