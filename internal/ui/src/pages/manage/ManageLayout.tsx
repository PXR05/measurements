import React, { useEffect, useState } from "react";
import { Outlet } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, toast } from "../../lib/api";
import {
  ActionBar,
  ActionLink,
  Alert,
  Button,
  ErrorState,
  FilterActions,
  FormField,
  FormGrid,
  INPUT_FLUSH,
  LoadingState,
  PageHeader,
  Panel,
  SectionTabs,
  cn,
} from "../../components/ui";
import { NotFoundPage } from "../NotFoundPage";

interface MeResponse {
  enabled: boolean;
  authenticated: boolean;
  username?: string;
}

interface ActiveOp {
  kind: "import" | "republish" | "snapshot" | "cache";
  label: string;
  phase: string;
  message?: string;
  done?: number;
  total?: number;
  started_at?: string;
  job_id?: string;
}

interface StatusResponse {
  snapshot_version: number;
  running_job: string;
  active_op?: ActiveOp | null;
}

function formatElapsed(startedAt?: string, nowMs = Date.now()): string {
  if (!startedAt) return "";
  const start = Date.parse(startedAt);
  if (!Number.isFinite(start)) return "";
  const sec = Math.max(0, Math.floor((nowMs - start) / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  return `${min}m ${sec % 60}s`;
}

const MANAGE_TABS = [
  { to: "/manage/jobs", label: "Jobs" },
  { to: "/manage/schedule", label: "Schedule" },
  { to: "/manage/review", label: "Review" },
  { to: "/manage/snapshots", label: "Snapshots" },
  { to: "/manage/curation", label: "Curation" },
  { to: "/manage/sources", label: "Sources" },
  { to: "/manage/cache", label: "Cache" },
  { to: "/manage/runs", label: "Runs & issues" },
  { to: "/manage/settings", label: "Settings" },
  { to: "/manage/audit", label: "Audit" },
];

export function ManageLayout() {
  const qc = useQueryClient();
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState("");

  const meQuery = useQuery<MeResponse>({
    queryKey: ["admin", "me"],
    queryFn: ({ signal }) => apiFetch<MeResponse>("/admin/api/me", { signal }),
    staleTime: 15_000,
  });

  const authenticated = Boolean(meQuery.data?.enabled && meQuery.data?.authenticated);

  const statusQuery = useQuery<StatusResponse>({
    queryKey: ["admin", "status"],
    queryFn: ({ signal }) => apiFetch<StatusResponse>("/admin/api/status", { signal }),
    enabled: authenticated,
    refetchInterval: authenticated
      ? (q) => (q.state.data?.active_op ? 1500 : 10_000)
      : false,
  });

  const activeOp = statusQuery.data?.active_op ?? null;
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!activeOp?.started_at) return;
    setNowMs(Date.now());
    const t = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [activeOp?.started_at]);

  const cancelJobMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/admin/api/jobs/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin", "jobs"] });
      qc.invalidateQueries({ queryKey: ["admin", "status"] });
      toast("Cancel requested", "", "info");
    },
    onError: (err: Error) => toast("Cancel failed", err.message, "danger"),
  });

  useEffect(() => {
    if (!authenticated || typeof EventSource === "undefined") return;
    const es = new EventSource("/admin/api/events");
    const invalidate = (key: string) => qc.invalidateQueries({ queryKey: ["admin", key] });
    es.addEventListener("activity", () => invalidate("status"));
    es.addEventListener("job", () => {
      invalidate("jobs");
      invalidate("status");
    });
    es.addEventListener("jobs", () => {
      invalidate("jobs");
      invalidate("status");
    });
    es.addEventListener("snapshots", () => {
      invalidate("snapshots");
      invalidate("status");
    });
    es.addEventListener("snapshot_activate", () => {
      invalidate("snapshots");
      invalidate("status");
    });
    es.addEventListener("cache", () => {
      invalidate("cache");
      invalidate("status");
    });
    es.addEventListener("curation", () => {
      invalidate("curation");
      invalidate("review");
      invalidate("sources");
      invalidate("status");
    });
    es.addEventListener("settings", () => invalidate("settings"));
    return () => es.close();
  }, [authenticated, qc]);

  const loginMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ username: string }>("/admin/api/session", {
        method: "POST",
        body: { username, password },
      }),
    onSuccess: (res) => {
      setPassword("");
      setLoginError("");
      qc.setQueryData(["admin", "me"], {
        enabled: true,
        authenticated: true,
        username: res.username,
      });
      toast("Signed in", `Welcome, ${res.username}`, "success");
    },
    onError: (err: Error) => {
      setLoginError(err.message || "Sign in failed");
    },
  });

  const logoutMutation = useMutation({
    mutationFn: () => apiFetch("/admin/api/session", { method: "DELETE" }),
    onSettled: () => {
      qc.removeQueries({ queryKey: ["admin"] });
      qc.setQueryData(["admin", "me"], { enabled: true, authenticated: false });
      toast("Signed out", "", "info");
    },
  });

  if (meQuery.isLoading) {
    return (
      <section id="view-manage" className="min-w-0">
        <PageHeader title="Management" />
        <LoadingState label="Checking admin session…" />
      </section>
    );
  }

  if (meQuery.error) {
    return (
      <section id="view-manage" className="min-w-0">
        <PageHeader title="Management" />
        <ErrorState
          message={(meQuery.error as Error).message}
          onRetry={() => meQuery.refetch()}
        />
      </section>
    );
  }

  if (!meQuery.data?.enabled) {
    return <NotFoundPage />;
  }

  if (!meQuery.data.authenticated) {
    return (
      <section id="view-manage" className="min-w-0">
        <PageHeader title="Management" />
        <Panel title="Admin sign in" flush>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              loginMutation.mutate();
            }}
          >
            <FormGrid cols={3} className="border-b-0">
              <FormField label="Username" htmlFor="login-user">
                <input
                  id="login-user"
                  className={INPUT_FLUSH}
                  placeholder="admin"
                  autoComplete="username"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                />
              </FormField>
              <FormField label="Password" htmlFor="login-pass">
                <input
                  id="login-pass"
                  type="password"
                  className={INPUT_FLUSH}
                  placeholder="Enter password…"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </FormField>
              <FilterActions>
                <Button
                  type="submit"
                  flush
                  variant="primary"
                  disabled={loginMutation.isPending}
                >
                  {loginMutation.isPending ? "Signing in…" : "Sign in"}
                </Button>
              </FilterActions>
            </FormGrid>
          </form>
          {loginError && <Alert tone="danger">{loginError}</Alert>}
        </Panel>
      </section>
    );
  }

  const statusLabel = activeOp
    ? activeOp.kind === "import"
      ? "importing"
      : activeOp.kind === "republish"
        ? "republishing"
        : activeOp.kind === "cache"
          ? "scanning"
          : "busy"
    : statusQuery.data?.running_job
      ? "job running"
      : "idle";

  const opPct =
    activeOp?.total && activeOp.total > 0
      ? Math.min(100, Math.round(((activeOp.done ?? 0) / activeOp.total) * 100))
      : null;

  return (
    <section id="view-manage" className="min-w-0">
      <PageHeader title="Management">
        <span className="inline-flex items-center justify-center px-3 min-h-11 font-meta text-[11px] text-muted bg-surface whitespace-nowrap">
          snapshot {statusQuery.data ? `v${statusQuery.data.snapshot_version}` : "-"}
        </span>
        <span
          className={cn(
            "inline-flex items-center justify-center gap-1.5 px-3 min-h-11 font-meta text-[11px] whitespace-nowrap",
            activeOp ? "bg-accent/14 text-accent" : "bg-surface text-muted",
          )}
        >
          {activeOp && <span className="w-1.5 h-1.5 bg-accent animate-pulse" aria-hidden="true" />}
          {statusLabel}
        </span>
        <Button flush variant="secondary" onClick={() => logoutMutation.mutate()}>
          Sign out
        </Button>
      </PageHeader>

      <SectionTabs label="Management sections" items={MANAGE_TABS} />

      {activeOp && (
        <div
          role="status"
          aria-live="polite"
          data-active-op={activeOp.kind}
          className="relative bg-accent/10 border-b border-edge"
        >
          <div className="flex flex-col sm:flex-row sm:items-stretch sm:justify-between min-h-11">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 flex-1 min-w-0">
              <span className="w-2 h-2 bg-accent animate-pulse flex-none" aria-hidden="true" />
              <strong className="font-meta text-[11.5px] text-fg">{activeOp.label}</strong>
              <span className="font-mono text-[11px] text-muted">
                {activeOp.phase}
                {activeOp.message ? ` · ${activeOp.message}` : ""}
              </span>
              {opPct !== null && (
                <span className="font-mono text-[11px] text-fg tabular-nums">
                  {activeOp.done ?? 0}/{activeOp.total} ({opPct}%)
                </span>
              )}
              {activeOp.started_at && (
                <span className="font-mono text-[11px] text-muted tabular-nums">
                  {formatElapsed(activeOp.started_at, nowMs)}
                </span>
              )}
            </div>
            {activeOp.kind === "import" && activeOp.job_id && (
              <ActionBar className="border-t sm:border-t-0 sm:border-l border-edge">
                <ActionLink flush variant="secondary" to="/manage/jobs">
                  View job
                </ActionLink>
                <Button
                  flush
                  variant="danger"
                  disabled={cancelJobMutation.isPending}
                  onClick={() => cancelJobMutation.mutate(activeOp.job_id!)}
                >
                  Cancel
                </Button>
              </ActionBar>
            )}
          </div>
          <div className="w-full h-[3px] bg-surface-2 overflow-hidden">
            {opPct !== null ? (
              <div
                className="h-full bg-accent transition-[width] duration-200"
                style={{ width: `${opPct}%` }}
              />
            ) : (
              <div className="h-full w-full bg-accent animate-pulse" />
            )}
          </div>
        </div>
      )}

      <Outlet />
    </section>
  );
}
