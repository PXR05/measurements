import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, fmtDate, fmtInt, toast } from "../../lib/api";
import {
  ActionCell,
  Button,
  EmptyState,
  ErrorState,
  FilterActions,
  FormField,
  FormGrid,
  INPUT_FLUSH,
  LoadingState,
  Panel,
  StatusTag,
  SwitchCell,
  TD_CLASS,
  TH_CLASS,
  TableWrap,
  cn,
} from "../../components/ui";

interface JobOptions {
  resume?: boolean;
  site?: string;
  phone?: string;
  refresh?: boolean;
  offline?: boolean;
  workers?: number;
  timeout_seconds?: number;
}

interface JobProgress {
  phase?: string;
  message?: string;
  done?: number;
  total?: number;
}

interface JobEvent {
  time: string;
  phase: string;
  message?: string;
  done?: number;
  total?: number;
}

interface JobRow {
  id: string;
  status: string;
  started_at?: string;
  finished_at?: string;
  options: JobOptions;
  progress?: JobProgress;
  events?: JobEvent[];
  error?: string;
}

interface PlanResponse {
  checkpoint: { site: string; phone: string; refresh: boolean } | null;
}

function formatScope(opts?: JobOptions) {
  if (!opts) return "Full catalog";
  if (opts.resume) return "Resume checkpoint";
  const parts: string[] = [];
  if (opts.site) parts.push(`site:${opts.site}`);
  if (opts.phone) parts.push(`phone:${opts.phone}`);
  if (opts.refresh) parts.push("refresh");
  if (opts.offline) parts.push("offline");
  return parts.length ? parts.join(" · ") : "Full catalog";
}

export function JobsPage() {
  const qc = useQueryClient();
  const [site, setSite] = useState("");
  const [phone, setPhone] = useState("");
  const [refresh, setRefresh] = useState(false);
  const [offline, setOffline] = useState(false);

  const jobsQuery = useQuery<{ data: JobRow[] }>({
    queryKey: ["admin", "jobs"],
    queryFn: ({ signal }) => apiFetch<{ data: JobRow[] }>("/admin/api/jobs", { signal }),
    staleTime: 3000,
    refetchInterval: 3000,
  });

  const planQuery = useQuery<PlanResponse>({
    queryKey: ["admin", "plan"],
    queryFn: ({ signal }) => apiFetch<PlanResponse>("/admin/api/import-plan", { signal }),
    staleTime: 10_000,
  });

  const startMutation = useMutation({
    mutationFn: (body: JobOptions) => apiFetch("/admin/api/jobs", { method: "POST", body }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin", "jobs"] });
      qc.invalidateQueries({ queryKey: ["admin", "status"] });
      toast("Import job started", "", "success");
    },
    onError: (err: Error) => toast("Could not start job", err.message, "danger"),
  });

  const cancelMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/admin/api/jobs/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin", "jobs"] });
      toast("Cancel requested", "", "info");
    },
    onError: (err: Error) => toast("Cancel failed", err.message, "danger"),
  });

  const jobs = jobsQuery.data?.data || [];
  const runningJob = jobs.find((j) => j.status === "running") || null;
  const checkpoint = planQuery.data?.checkpoint || null;
  const prog = runningJob?.progress;
  const pct =
    prog?.total && prog.total > 0
      ? Math.min(100, Math.round(((prog.done ?? 0) / prog.total) * 100))
      : 0;

  return (
    <div data-manage-page="jobs" className="min-w-0">
      <Panel
        title="Start import job"
        flush
        actions={
          checkpoint ? (
            <Button
              flush
              variant="secondary"
              disabled={Boolean(runningJob) || startMutation.isPending}
              onClick={() => startMutation.mutate({ resume: true })}
            >
              Resume checkpoint
            </Button>
          ) : undefined
        }
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            startMutation.mutate({
              site: site.trim(),
              phone: phone.trim(),
              refresh,
              offline,
            });
          }}
        >
          <FormGrid cols={5} className="border-b-0">
            <FormField label="Site filter" htmlFor="job-site">
              <input
                id="job-site"
                className={INPUT_FLUSH}
                placeholder="All sites"
                value={site}
                onChange={(e) => setSite(e.target.value)}
              />
            </FormField>
            <FormField label="Phone filter" htmlFor="job-phone">
              <input
                id="job-phone"
                className={INPUT_FLUSH}
                placeholder="All models"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
            </FormField>
            <SwitchCell
              label="Refresh cached"
              checked={refresh}
              disabled={offline}
              onChange={(on) => {
                setRefresh(on);
                if (on) setOffline(false);
              }}
            />
            <SwitchCell
              label="Offline only"
              checked={offline}
              disabled={refresh}
              onChange={(on) => {
                setOffline(on);
                if (on) setRefresh(false);
              }}
            />
            <FilterActions>
              <Button
                type="submit"
                flush
                variant="primary"
                disabled={Boolean(runningJob) || startMutation.isPending}
              >
                {startMutation.isPending ? "Starting…" : "Start import"}
              </Button>
            </FilterActions>
          </FormGrid>
        </form>
      </Panel>

      {runningJob && (
        <Panel
          title={`Running job · ${runningJob.id}`}
          flush
          actions={
            <Button
              flush
              variant="danger"
              disabled={cancelMutation.isPending}
              onClick={() => cancelMutation.mutate(runningJob.id)}
            >
              Cancel
            </Button>
          }
        >
          <div className="px-4 py-3 border-b border-edge space-y-2">
            <div className="flex items-center justify-between gap-3 font-meta text-[11px] text-fg">
              <span>
                {prog?.phase || "running"}
                {prog?.message ? ` · ${prog.message}` : ""}
              </span>
              <span className="tabular-nums text-muted">
                {prog?.total
                  ? `${fmtInt(prog.done ?? 0)} / ${fmtInt(prog.total)} (${pct}%)`
                  : "Working…"}
              </span>
            </div>
            <progress
              className="px-progress w-full"
              value={prog?.total ? pct : undefined}
              max={100}
            />
          </div>
          {runningJob.events && runningJob.events.length > 0 && (
            <TableWrap ariaLabel="Job events" className="border-b-0">
              <table className="w-full border-collapse">
                <thead>
                  <tr>
                    <th className={TH_CLASS}>Time</th>
                    <th className={TH_CLASS}>Phase</th>
                    <th className={TH_CLASS}>Message</th>
                    <th className={cn(TH_CLASS, "text-right")}>Progress</th>
                  </tr>
                </thead>
                <tbody>
                  {[...runningJob.events]
                    .reverse()
                    .slice(0, 8)
                    .map((ev, i) => (
                      <tr key={`${ev.time}-${i}`} className="hover:bg-surface-2/60">
                        <td className={cn(TD_CLASS, "font-mono text-[11px] whitespace-nowrap")}>
                          {ev.time}
                        </td>
                        <td className={TD_CLASS}>{ev.phase}</td>
                        <td className={cn(TD_CLASS, "font-mono text-[11px] text-muted")}>
                          {ev.message || "-"}
                        </td>
                        <td className={cn(TD_CLASS, "text-right font-mono text-[11px] tabular-nums")}>
                          {ev.total ? `${fmtInt(ev.done ?? 0)} / ${fmtInt(ev.total)}` : "-"}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </TableWrap>
          )}
        </Panel>
      )}

      <Panel title="Job history" flush>
        {jobsQuery.isLoading ? (
          <LoadingState label="Loading jobs…" />
        ) : jobsQuery.error ? (
          <ErrorState
            message={(jobsQuery.error as Error).message}
            onRetry={() => jobsQuery.refetch()}
          />
        ) : !jobs.length ? (
          <EmptyState
            title="No jobs yet"
            description="Start an import job above to update the catalog."
          />
        ) : (
          <TableWrap ariaLabel="Job history" className="border-b-0">
            <table className="w-full border-separate border-spacing-0">
              <thead>
                <tr>
                  <th className={TH_CLASS}>ID</th>
                  <th className={TH_CLASS}>Scope</th>
                  <th className={TH_CLASS}>Status</th>
                  <th className={TH_CLASS}>Phase / Result</th>
                  <th className={TH_CLASS}>Started</th>
                  <th className={cn(TH_CLASS, "text-right")}>Action</th>
                </tr>
              </thead>
              <tbody>
                {jobs.map((j) => (
                  <tr key={j.id} className="hover:bg-surface-2/60">
                    <td className={cn(TD_CLASS, "font-mono text-[11px]")}>{j.id}</td>
                    <td className={cn(TD_CLASS, "font-mono text-[11px]")}>
                      {formatScope(j.options)}
                    </td>
                    <td className={TD_CLASS}>
                      <StatusTag status={j.status} />
                    </td>
                    <td className={cn(TD_CLASS, "text-muted font-mono text-[11px]")}>
                      {j.error || j.progress?.message || j.progress?.phase || "-"}
                    </td>
                    <td className={cn(TD_CLASS, "whitespace-nowrap")}>
                      {fmtDate(j.started_at)}
                    </td>
                    <ActionCell>
                      {j.status === "running" && (
                        <Button
                          flush
                          variant="danger"
                          className="px-3.5"
                          onClick={() => cancelMutation.mutate(j.id)}
                        >
                          Cancel
                        </Button>
                      )}
                    </ActionCell>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </Panel>
    </div>
  );
}
