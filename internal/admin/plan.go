package admin

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"measurements/internal/storage"
	"net/http"
	"os"
	"path/filepath"
	"time"
)

type checkpoint struct {
	Registry string `json:"-"`
	Site     string `json:"site"`
	Phone    string `json:"phone"`
	Refresh  bool   `json:"refresh"`
}

func (s *Server) checkpoint(ctx context.Context) (*checkpoint, error) {
	db, err := s.openBaseReadOnly()
	if err != nil {
		return nil, err
	}
	defer db.Close()
	var scope string
	var started int64
	err = db.QueryRowContext(ctx, "SELECT scope, started FROM import_state WHERE id=1").Scan(&scope, &started)
	if err != nil || scope == "" {
		return nil, err
	}
	var parts []string
	if json.Unmarshal([]byte(scope), &parts) != nil || len(parts) != 3 {
		return nil, fmt.Errorf("invalid checkpoint")
	}
	return &checkpoint{parts[0], parts[1], parts[2], started > 0}, nil
}

type plan struct {
	Hours   int       `json:"hours"`
	Next    time.Time `json:"next"`
	Site    string    `json:"site"`
	Phone   string    `json:"phone"`
	Refresh bool      `json:"refresh"`
}

func (s *Server) planPath() string { return filepath.Join(s.cfg.DataDir, "schedule.json") }
func (s *Server) readPlan() (plan, error) {
	var p plan
	b, err := os.ReadFile(s.planPath())
	if os.IsNotExist(err) {
		return p, nil
	}
	if err == nil {
		err = json.Unmarshal(b, &p)
	}
	return p, err
}
func (s *Server) writePlan(p plan) error {
	b, err := json.Marshal(p)
	if err != nil {
		return err
	}
	return storage.AtomicWrite(s.planPath(), b)
}
func (s *Server) getPlan(w http.ResponseWriter, r *http.Request) {
	p, err := s.readPlan()
	if err != nil {
		writeErr(w, 500, "plan", err.Error())
		return
	}
	cp, err := s.checkpoint(r.Context())
	writeJSON(w, 200, map[string]any{"schedule": p, "checkpoint": cp, "checkpoint_unavailable": err != nil})
}
func (s *Server) putPlan(w http.ResponseWriter, r *http.Request) {
	var p plan
	if !decodeJSON(w, r, &p) {
		return
	}
	if p.Hours != 0 && p.Hours != 6 && p.Hours != 24 && p.Hours != 168 {
		writeErr(w, 400, "invalid_request", "Choose 6 hours, daily, weekly or off")
		return
	}
	s.scheduleMu.Lock()
	defer s.scheduleMu.Unlock()
	p.Next = time.Time{}
	if p.Hours > 0 {
		p.Next = time.Now().UTC().Add(time.Duration(p.Hours) * time.Hour)
	}
	if err := s.writePlan(p); err != nil {
		writeErr(w, 500, "plan", err.Error())
		return
	}
	s.audit(userFrom(r), "schedule", fmt.Sprintf("hours=%d", p.Hours))
	writeJSON(w, 200, p)
}
func (s *Server) Schedule(ctx context.Context) {
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-ticker.C:
			if err := s.tick(ctx, now); err != nil {
				slog.Warn("scheduled import", "error", err)
			}
		}
	}
}
func (s *Server) tick(ctx context.Context, now time.Time) error {
	s.scheduleMu.Lock()
	defer s.scheduleMu.Unlock()
	p, err := s.readPlan()
	if err != nil || p.Hours <= 0 || now.Before(p.Next) {
		return err
	}
	s.jobMu.Lock()
	busy := s.runningID != ""
	s.jobMu.Unlock()
	if busy {
		return nil
	}
	cp, err := s.checkpoint(ctx)
	if err != nil || cp != nil {
		return err
	}
	cur, err := s.loadCuration()
	if err != nil {
		return err
	}
	previous := p.Next
	p.Next = now.UTC().Add(time.Duration(p.Hours) * time.Hour)
	if err = s.writePlan(p); err != nil {
		return err
	}
	_, conflict := s.launch(JobOptions{Site: p.Site, Phone: p.Phone, Refresh: p.Refresh, Workers: cur.Settings.Workers, TimeoutSeconds: cur.Settings.TimeoutSeconds}, cur.Settings.RegistryURL, "schedule")
	if conflict != "" {
		p.Next = previous
		return s.writePlan(p)
	}
	return nil
}
