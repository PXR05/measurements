package admin

import (
	"encoding/json"
	"measurements/internal/storage"
	"testing"
	"time"
)

func TestPlanResumeAndReview(t *testing.T) {
	h := newHarness(t, true)
	h.login()
	for _, path := range []string{"/admin/api/import-plan", "/admin/api/review", "/admin/api/diff?from=1"} {
		status, body, raw := h.request("GET", path, nil, false)
		if status != 200 {
			t.Fatalf("%s: %d %s", path, status, raw)
		}
		if path == "/admin/api/diff?from=1" && len(body["changes"].([]any)) != 0 {
			t.Fatal(body)
		}
	}
	if status, _, _ := h.request("PUT", "/admin/api/import-plan", map[string]int{"hours": 1}, true); status != 400 {
		t.Fatal(status)
	}
	status, _, raw := h.request("PUT", "/admin/api/import-plan", plan{Hours: 24}, true)
	if status != 200 {
		t.Fatal(status, string(raw))
	}
	p, err := h.server.readPlan()
	if err != nil || p.Hours != 24 || !p.Next.After(time.Now()) {
		t.Fatal(p, err)
	}
	db, err := storage.Open(h.server.cfg.DBPath, false)
	if err != nil {
		t.Fatal(err)
	}
	scope, _ := json.Marshal([]string{h.o.RegistryURL, "lab", "aria"})
	_, err = db.Exec("UPDATE import_state SET scope=?,started=0", string(scope))
	db.Close()
	if err != nil {
		t.Fatal(err)
	}
	if err = h.server.tick(t.Context(), p.Next); err != nil {
		t.Fatal(err)
	}
	if q, _ := h.server.readPlan(); !q.Next.Equal(p.Next) {
		t.Fatal("schedule overwrote unfinished import")
	}
	status, _, raw = h.request("POST", "/admin/api/jobs", JobOptions{Resume: true}, true)
	if status != 202 {
		t.Fatal(status, string(raw))
	}
	var job Job
	if err = json.Unmarshal(raw, &job); err != nil || job.Options.Site != "lab" || job.Options.Phone != "aria" {
		t.Fatal(job, err)
	}
	waitDone := func() {
		deadline := time.Now().Add(10 * time.Second)
		for time.Now().Before(deadline) {
			h.server.jobMu.Lock()
			done := h.server.runningID == ""
			h.server.jobMu.Unlock()
			if done {
				return
			}
			time.Sleep(20 * time.Millisecond)
		}
		t.Fatal("job did not finish")
	}
	waitDone()
	if cp, err := h.server.checkpoint(t.Context()); err != nil || cp != nil {
		t.Fatal(cp, err)
	}
	if err = h.server.tick(t.Context(), p.Next); err != nil {
		t.Fatal(err)
	}
	waitDone()
	if q, _ := h.server.readPlan(); !q.Next.After(p.Next) {
		t.Fatal("schedule not advanced")
	}
}
