import React, { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, fmtDate, fmtFullDate, fmtInt, toast } from "../../lib/api";
import {
  ActionBar,
  ActionCell,
  Button,
  EmptyState,
  ErrorState,
  FilterActions,
  FormField,
  FormGrid,
  Grid,
  INPUT_FLUSH,
  KvGrid,
  LoadingState,
  Pagination,
  Panel,
  StatGrid,
  StatusTag,
  SwitchCell,
  TD_CLASS,
  TH_CLASS,
  TableWrap,
  Toolbar,
  cn,
} from "../../components/ui";
import { PxNumberField } from "../../components/px/PxNumberField";
import { PxSelect } from "../../components/px/PxSelect";
import { PxConfirmDialog } from "../../components/px/PxConfirmDialog";

const ADMIN_STALE = 10_000;

interface PlanResponse {
  schedule: {
    hours: number;
    next: string;
    site: string;
    phone: string;
    refresh: boolean;
  };
  checkpoint: {
    site: string;
    phone: string;
    refresh: boolean;
  } | null;
  checkpoint_unavailable: boolean;
}

export function SchedulePage() {
  const qc = useQueryClient();
  const query = useQuery<PlanResponse>({
    queryKey: ["admin", "plan"],
    queryFn: ({ signal }) => apiFetch<PlanResponse>("/admin/api/import-plan", { signal }),
    staleTime: ADMIN_STALE,
  });

  const [hours, setHours] = useState("0");
  const [site, setSite] = useState("");
  const [phone, setPhone] = useState("");
  const [refresh, setRefresh] = useState(false);

  useEffect(() => {
    const s = query.data?.schedule;
    if (!s) return;
    setHours(String(s.hours ?? 0));
    setSite(s.site || "");
    setPhone(s.phone || "");
    setRefresh(Boolean(s.refresh));
  }, [query.data]);

  const saveMutation = useMutation({
    mutationFn: () =>
      apiFetch("/admin/api/import-plan", {
        method: "PUT",
        body: {
          hours: Number(hours),
          site: site.trim(),
          phone: phone.trim(),
          refresh,
        },
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin", "plan"] });
      toast("Schedule saved", "", "success");
    },
    onError: (err: Error) => toast("Save failed", err.message, "danger"),
  });

  if (query.isLoading) return <LoadingState label="Loading schedule…" />;
  if (query.error || !query.data) {
    return (
      <ErrorState
        message={(query.error as Error)?.message || "Unable to load schedule"}
        onRetry={() => query.refetch()}
      />
    );
  }

  const { schedule, checkpoint } = query.data;
  const hasNext = schedule.hours > 0 && schedule.next && !schedule.next.startsWith("0001-");

  return (
    <div data-manage-page="schedule" className="min-w-0">
      <Panel title="Scheduled imports" flush>
        <KvGrid
          items={[
            { k: "Status", v: schedule.hours > 0 ? "Active" : "Off" },
            { k: "Next run", v: hasNext ? fmtFullDate(schedule.next) : "-" },
            {
              k: "Checkpoint",
              v: checkpoint
                ? `${checkpoint.site || "all sites"} / ${checkpoint.phone || "all models"}`
                : "None",
            },
          ]}
        />
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveMutation.mutate();
          }}
        >
          <FormGrid cols={5} className="border-b-0">
            <FormField label="Interval" htmlFor="sched-hours">
              <PxSelect
                id="sched-hours"
                value={hours}
                onChange={setHours}
                options={[
                  { value: "0", label: "Off" },
                  { value: "6", label: "Every 6 hours" },
                  { value: "24", label: "Daily" },
                  { value: "168", label: "Weekly" },
                ]}
              />
            </FormField>
            <FormField label="Site filter" htmlFor="sched-site">
              <input
                id="sched-site"
                className={INPUT_FLUSH}
                placeholder="All sites"
                value={site}
                onChange={(e) => setSite(e.target.value)}
              />
            </FormField>
            <FormField label="Phone filter" htmlFor="sched-phone">
              <input
                id="sched-phone"
                className={INPUT_FLUSH}
                placeholder="All models"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
            </FormField>
            <SwitchCell
              label="Refresh cached"
              checked={refresh}
              onChange={setRefresh}
            />
            <FilterActions>
              <Button type="submit" flush variant="primary" disabled={saveMutation.isPending}>
                {saveMutation.isPending ? "Saving…" : "Save schedule"}
              </Button>
            </FilterActions>
          </FormGrid>
        </form>
      </Panel>
    </div>
  );
}

interface ReviewCandidate {
  brand_key: string;
  iem_key: string;
  name: string;
}

interface ReviewResponse {
  suggestions: [ReviewCandidate, ReviewCandidate][];
  diagnostics: { id: number; source: string; file: string; issues: string }[];
}

type MergeDirection = "left" | "right";

interface StagedMerge {
  direction: MergeDirection;
  from: ReviewCandidate;
  to: ReviewCandidate;
}

const REVIEW_PAGE_SIZE = 50;

export function ReviewPage() {
  const qc = useQueryClient();
  const [dupQ, setDupQ] = useState("");
  const [diagQ, setDiagQ] = useState("");
  const [dupPage, setDupPage] = useState(0);
  const [diagPage, setDiagPage] = useState(0);
  const [stagedMerges, setStagedMerges] = useState<Record<string, StagedMerge>>({});
  const [stagedHides, setStagedHides] = useState<number[]>([]);

  const query = useQuery<ReviewResponse>({
    queryKey: ["admin", "review"],
    queryFn: ({ signal }) => apiFetch<ReviewResponse>("/admin/api/review", { signal }),
    staleTime: ADMIN_STALE,
  });

  const pairKey = (left: ReviewCandidate, right: ReviewCandidate) =>
    `${left.brand_key}\0${left.iem_key}\0${right.brand_key}\0${right.iem_key}`;

  const stageMerge = (
    left: ReviewCandidate,
    right: ReviewCandidate,
    direction: MergeDirection,
  ) => {
    const key = pairKey(left, right);
    setStagedMerges((prev) => {
      if (prev[key]?.direction === direction) {
        const next = { ...prev };
        delete next[key];
        return next;
      }
      const from = direction === "left" ? right : left;
      const to = direction === "left" ? left : right;
      return { ...prev, [key]: { direction, from, to } };
    });
  };

  const stageMany = (pairs: [ReviewCandidate, ReviewCandidate][]) => {
    setStagedMerges((prev) => {
      const next = { ...prev };
      for (const [left, right] of pairs) {
        const key = pairKey(left, right);
        next[key] = { direction: "right", from: left, to: right };
      }
      return next;
    });
  };

  const toggleHide = (id: number) => {
    setStagedHides((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const stagedMergeCount = Object.keys(stagedMerges).length;
  const stagedHideCount = stagedHides.length;
  const totalStaged = stagedMergeCount + stagedHideCount;

  const applyMutation = useMutation({
    mutationFn: async (): Promise<{ ok: boolean; version: number }> => {
      const mergeEntries = Object.values(stagedMerges);
      try {
        return await apiFetch<{ ok: boolean; version: number }>(
          "/admin/api/curation/batch",
          {
            method: "POST",
            body: {
              merges: mergeEntries.map(({ from, to }) => ({
                from_brand_key: from.brand_key,
                from_iem_key: from.iem_key,
                to_brand_key: to.brand_key,
                to_iem_key: to.iem_key,
              })),
              hide_measurements: stagedHides,
            },
          },
        );
      } catch (err) {
        if ((err as { status?: number })?.status !== 404) throw err;
        const current = await apiFetch<{ data: CurationData }>("/admin/api/curation");
        const cur = current.data;
        const nextHidden = Array.from(
          new Set([...(cur.hidden_measurements || []), ...stagedHides]),
        );
        return await apiFetch<{ ok: boolean; version: number }>(
          "/admin/api/curation",
          {
            method: "PUT",
            body: {
              ...cur,
              merges: [
                ...(cur.merges || []),
                ...mergeEntries.map(({ from, to }) => ({
                  from: { brand_key: from.brand_key, iem_key: from.iem_key },
                  to: { brand_key: to.brand_key, iem_key: to.iem_key },
                })),
              ],
              hidden_measurements: nextHidden,
            },
          },
        );
      }
    },
    onSuccess: (res) => {
      const count = totalStaged;
      setStagedMerges({});
      setStagedHides([]);
      qc.invalidateQueries({ queryKey: ["admin", "review"] });
      qc.invalidateQueries({ queryKey: ["admin", "curation"] });
      qc.invalidateQueries({ queryKey: ["admin", "status"] });
      qc.invalidateQueries({ queryKey: ["admin", "snapshots"] });
      toast(
        "Review changes published",
        `Applied ${fmtInt(count)} change${count === 1 ? "" : "s"} in snapshot v${res.version}.`,
        "success",
      );
    },
    onError: (err: Error) => toast("Publish failed", err.message, "danger"),
  });

  const suggestions = useMemo(() => {
    const n = dupQ.toLowerCase().trim();
    return (query.data?.suggestions || []).filter(
      ([a, b]) => !n || a.name.toLowerCase().includes(n) || b.name.toLowerCase().includes(n),
    );
  }, [query.data, dupQ]);

  const diagnostics = useMemo(() => {
    const n = diagQ.toLowerCase().trim();
    return (query.data?.diagnostics || []).filter(
      (d) =>
        !n ||
        d.source.toLowerCase().includes(n) ||
        d.file.toLowerCase().includes(n) ||
        d.issues.toLowerCase().includes(n),
    );
  }, [query.data, diagQ]);

  const dupTotalPages = Math.max(1, Math.ceil(suggestions.length / REVIEW_PAGE_SIZE));
  const clampedDupPage = Math.min(dupPage, dupTotalPages - 1);
  const visibleSuggestions = suggestions.slice(
    clampedDupPage * REVIEW_PAGE_SIZE,
    (clampedDupPage + 1) * REVIEW_PAGE_SIZE,
  );

  const diagTotalPages = Math.max(1, Math.ceil(diagnostics.length / REVIEW_PAGE_SIZE));
  const clampedDiagPage = Math.min(diagPage, diagTotalPages - 1);
  const visibleDiagnostics = diagnostics.slice(
    clampedDiagPage * REVIEW_PAGE_SIZE,
    (clampedDiagPage + 1) * REVIEW_PAGE_SIZE,
  );

  if (query.isLoading) return <LoadingState label="Loading review queue…" />;
  if (query.error || !query.data) {
    return (
      <ErrorState
        message={(query.error as Error)?.message || "Unable to load review queue"}
        onRetry={() => query.refetch()}
      />
    );
  }

  return (
    <div data-manage-page="review" className="min-w-0">
      <StatGrid
        items={[
          {
            label: "Duplicate suggestions",
            value: fmtInt(query.data.suggestions.length),
            color: "var(--px-accent)",
          },
          {
            label: "Recording diagnostics",
            value: fmtInt(query.data.diagnostics.length),
            color: "var(--px-warning)",
          },
        ]}
      />

      <Toolbar className="sticky top-14 lg:top-0 z-10 bg-surface-2">
        <span
          className={cn(
            "inline-flex items-center px-4 min-h-11 font-meta text-[11px] flex-1 min-w-0",
            totalStaged > 0 ? "text-fg" : "text-muted",
          )}
        >
          {totalStaged > 0
            ? `${fmtInt(stagedMergeCount)} merge${stagedMergeCount === 1 ? "" : "s"} · ${fmtInt(stagedHideCount)} hide${stagedHideCount === 1 ? "" : "s"} staged`
            : "No changes staged"}
        </span>
        <ActionBar className="border-t lg:border-t-0 lg:border-l border-edge [&>*]:flex-1 lg:[&>*]:flex-none">
          <Button
            flush
            variant="secondary"
            disabled={totalStaged === 0 || applyMutation.isPending}
            onClick={() => {
              setStagedMerges({});
              setStagedHides([]);
            }}
          >
            Discard
          </Button>
          <Button
            flush
            variant="primary"
            disabled={totalStaged === 0 || applyMutation.isPending}
            onClick={() => applyMutation.mutate()}
          >
            {applyMutation.isPending
              ? "Publishing…"
              : totalStaged > 0
                ? `Apply & publish (${fmtInt(totalStaged)})`
                : "Apply & publish"}
          </Button>
        </ActionBar>
      </Toolbar>

      <Panel title="Duplicate model suggestions" flush>
        <Toolbar>
          <input
            type="search"
            className={cn(INPUT_FLUSH, "flex-1")}
            placeholder="Filter suggestions…"
            aria-label="Filter duplicate suggestions"
            value={dupQ}
            onChange={(e) => {
              setDupQ(e.target.value);
              setDupPage(0);
            }}
          />
          <span className="inline-flex items-center px-4 text-muted font-mono text-[11px] whitespace-nowrap border-t lg:border-t-0 lg:border-l border-edge min-h-11">
            {fmtInt(suggestions.length)} shown
          </span>
          <ActionBar className="border-t lg:border-t-0 lg:border-l border-edge [&>*]:flex-1 lg:[&>*]:flex-none">
            <Button
              flush
              variant="secondary"
              disabled={!visibleSuggestions.length || applyMutation.isPending}
              onClick={() => stageMany(visibleSuggestions)}
            >
              Merge page →
            </Button>
            <Button
              flush
              variant="secondary"
              disabled={!suggestions.length || applyMutation.isPending}
              onClick={() => stageMany(suggestions)}
            >
              Merge all →
            </Button>
          </ActionBar>
        </Toolbar>
        {!suggestions.length ? (
          <EmptyState title="No duplicate suggestions" />
        ) : (
          <>
          <TableWrap ariaLabel="Duplicate model suggestions">
            <table className="w-full border-separate border-spacing-0">
              <thead>
                <tr>
                  <th className={cn(TH_CLASS, "w-1/2 border-r border-edge")}>Model A</th>
                  <th className={cn(TH_CLASS, "w-1/2")}>Model B</th>
                </tr>
              </thead>
              <tbody>
                {visibleSuggestions.map(([left, right], i) => {
                  const staged = stagedMerges[pairKey(left, right)];
                  return (
                    <tr key={`${pairKey(left, right)}-${i}`}>
                      <td className="p-0 border-b border-r border-edge align-top">
                        <button
                          type="button"
                          disabled={applyMutation.isPending}
                          aria-pressed={staged?.direction === "left"}
                          title="Keep Model A, merge Model B into Model A"
                          onClick={() => stageMerge(left, right, "left")}
                          className={cn(
                            "block w-full h-full text-left px-4 py-2.5 border-0 cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-focus focus-visible:-outline-offset-2",
                            staged?.direction === "left"
                              ? "bg-accent/15 hover:bg-accent/20 shadow-[inset_3px_0_var(--px-accent)]"
                              : staged?.direction === "right"
                                ? "bg-surface-2/40 hover:bg-surface-2/70 opacity-75"
                                : "bg-transparent hover:bg-surface-2/80",
                          )}
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <strong
                              className={cn(
                                staged?.direction === "right" && "line-through opacity-70",
                              )}
                            >
                              {left.name}
                            </strong>
                            {staged?.direction === "left" && (
                              <StatusTag status="active">keep</StatusTag>
                            )}
                            {staged?.direction === "right" && (
                              <StatusTag status="running">merge →</StatusTag>
                            )}
                          </div>
                          <div className="text-muted font-mono text-[11px]">
                            {left.brand_key} / {left.iem_key}
                          </div>
                        </button>
                      </td>
                      <td className="p-0 border-b border-edge align-top">
                        <button
                          type="button"
                          disabled={applyMutation.isPending}
                          aria-pressed={staged?.direction === "right"}
                          title="Keep Model B, merge Model A into Model B"
                          onClick={() => stageMerge(left, right, "right")}
                          className={cn(
                            "block w-full h-full text-left px-4 py-2.5 border-0 cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-focus focus-visible:-outline-offset-2",
                            staged?.direction === "right"
                              ? "bg-accent/15 hover:bg-accent/20 shadow-[inset_3px_0_var(--px-accent)]"
                              : staged?.direction === "left"
                                ? "bg-surface-2/40 hover:bg-surface-2/70 opacity-75"
                                : "bg-transparent hover:bg-surface-2/80",
                          )}
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <strong
                              className={cn(
                                staged?.direction === "left" && "line-through opacity-70",
                              )}
                            >
                              {right.name}
                            </strong>
                            {staged?.direction === "right" && (
                              <StatusTag status="active">keep</StatusTag>
                            )}
                            {staged?.direction === "left" && (
                              <StatusTag status="running">← merge</StatusTag>
                            )}
                          </div>
                          <div className="text-muted font-mono text-[11px]">
                            {right.brand_key} / {right.iem_key}
                          </div>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableWrap>
          <Pagination
            page={clampedDupPage}
            pageSize={REVIEW_PAGE_SIZE}
            total={suggestions.length}
            onPage={setDupPage}
          />
          </>
        )}
      </Panel>

      <Panel title="Recording parse diagnostics" flush>
        <Toolbar>
          <input
            type="search"
            className={cn(INPUT_FLUSH, "flex-1")}
            placeholder="Filter diagnostics…"
            aria-label="Filter recording diagnostics"
            value={diagQ}
            onChange={(e) => {
              setDiagQ(e.target.value);
              setDiagPage(0);
            }}
          />
          <span className="inline-flex items-center px-4 text-muted font-mono text-[11px] whitespace-nowrap border-t lg:border-t-0 lg:border-l border-edge min-h-11">
            {fmtInt(diagnostics.length)} shown
          </span>
        </Toolbar>
        {!diagnostics.length ? (
          <EmptyState title="No diagnostics found" />
        ) : (
          <>
          <TableWrap ariaLabel="Recording parse diagnostics">
            <table className="w-full border-separate border-spacing-0">
              <thead>
                <tr>
                  <th className={TH_CLASS}>Source</th>
                  <th className={TH_CLASS}>File</th>
                  <th className={TH_CLASS}>Issues</th>
                  <th className={cn(TH_CLASS, "text-right")}>Action</th>
                </tr>
              </thead>
              <tbody>
                {visibleDiagnostics.map((d) => {
                  const isStaged = stagedHides.includes(d.id);
                  return (
                    <tr
                      key={d.id}
                      className={cn(
                        isStaged ? "bg-danger/10 hover:bg-danger/15" : "hover:bg-surface-2/60",
                      )}
                    >
                      <td className={TD_CLASS}>
                        <div className="flex flex-wrap items-center gap-2">
                          <strong>{d.source}</strong>
                          {isStaged && <StatusTag status="failed">staged</StatusTag>}
                        </div>
                      </td>
                      <td className={cn(TD_CLASS, "font-mono text-[11px]")}>{d.file}</td>
                      <td className={cn(TD_CLASS, "font-mono text-[11px] text-muted")}>{d.issues}</td>
                      <ActionCell minWidth="min-w-[5.5rem]">
                        <Button
                          flush
                          variant={isStaged ? "secondary" : "danger"}
                          className="px-4"
                          disabled={applyMutation.isPending}
                          onClick={() => toggleHide(d.id)}
                        >
                          {isStaged ? "Undo" : "Hide"}
                        </Button>
                      </ActionCell>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableWrap>
          <Pagination
            page={clampedDiagPage}
            pageSize={REVIEW_PAGE_SIZE}
            total={diagnostics.length}
            onPage={setDiagPage}
          />
          </>
        )}
      </Panel>
    </div>
  );
}

interface CurationKey {
  brand_key: string;
  iem_key: string;
}

interface CurationData {
  merges: { from: CurationKey; to: CurationKey }[];
  renames: { brand_key: string; iem_key: string; brand: string; name: string }[];
  excluded_iems: CurationKey[];
  excluded_sources: number[];
  hidden_measurements: number[];
}

export function CurationPage() {
  const qc = useQueryClient();
  const [confirmReset, setConfirmReset] = useState(false);
  const [mergeForm, setMergeForm] = useState({ fromB: "", fromI: "", toB: "", toI: "" });
  const [renameForm, setRenameForm] = useState({ brandKey: "", iemKey: "", brand: "", name: "" });

  const query = useQuery<{ data: CurationData }>({
    queryKey: ["admin", "curation"],
    queryFn: ({ signal }) => apiFetch<{ data: CurationData }>("/admin/api/curation", { signal }),
    staleTime: ADMIN_STALE,
  });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["admin", "curation"] });
    qc.invalidateQueries({ queryKey: ["admin", "sources"] });
    qc.invalidateQueries({ queryKey: ["admin", "review"] });
  };

  const mergeMutation = useMutation({
    mutationFn: () =>
      apiFetch("/admin/api/curation/merge", {
        method: "POST",
        body: {
          from_brand_key: mergeForm.fromB,
          from_iem_key: mergeForm.fromI,
          to_brand_key: mergeForm.toB,
          to_iem_key: mergeForm.toI,
        },
      }),
    onSuccess: () => {
      setMergeForm({ fromB: "", fromI: "", toB: "", toI: "" });
      refresh();
      toast("Merge saved", "", "success");
    },
    onError: (err: Error) => toast("Merge failed", err.message, "danger"),
  });

  const renameMutation = useMutation({
    mutationFn: () =>
      apiFetch("/admin/api/curation/rename", {
        method: "POST",
        body: {
          brand_key: renameForm.brandKey,
          iem_key: renameForm.iemKey,
          brand: renameForm.brand,
          name: renameForm.name,
        },
      }),
    onSuccess: () => {
      setRenameForm({ brandKey: "", iemKey: "", brand: "", name: "" });
      refresh();
      toast("Rename saved", "", "success");
    },
    onError: (err: Error) => toast("Rename failed", err.message, "danger"),
  });

  const restoreIEM = useMutation({
    mutationFn: (k: CurationKey) =>
      apiFetch("/admin/api/curation/exclude", {
        method: "POST",
        body: { brand_key: k.brand_key, iem_key: k.iem_key, excluded: false },
      }),
    onSuccess: () => {
      refresh();
      toast("Model restored", "", "success");
    },
    onError: (err: Error) => toast("Restore failed", err.message, "danger"),
  });

  const restoreSource = useMutation({
    mutationFn: (id: number) =>
      apiFetch("/admin/api/curation/source", {
        method: "POST",
        body: { source_id: id, excluded: false },
      }),
    onSuccess: () => {
      refresh();
      toast("Source restored", "", "success");
    },
    onError: (err: Error) => toast("Restore failed", err.message, "danger"),
  });

  const unhideMeas = useMutation({
    mutationFn: (id: number) =>
      apiFetch("/admin/api/curation/measurement", {
        method: "POST",
        body: { measurement_id: id, hidden: false },
      }),
    onSuccess: () => {
      refresh();
      toast("Recording restored", "", "success");
    },
    onError: (err: Error) => toast("Restore failed", err.message, "danger"),
  });

  const resetMutation = useMutation({
    mutationFn: () => apiFetch("/admin/api/curation/reset", { method: "POST", body: {} }),
    onSuccess: () => {
      setConfirmReset(false);
      refresh();
      toast("Curation reset", "", "success");
    },
    onError: (err: Error) => {
      setConfirmReset(false);
      toast("Reset failed", err.message, "danger");
    },
  });

  if (query.isLoading) return <LoadingState label="Loading curation rules…" />;
  if (query.error || !query.data) {
    return (
      <ErrorState
        message={(query.error as Error)?.message || "Unable to load curation rules"}
        onRetry={() => query.refetch()}
      />
    );
  }

  const cur = query.data.data;
  const merges = cur.merges || [];
  const renames = cur.renames || [];
  const excludedIEMs = cur.excluded_iems || [];
  const excludedSources = cur.excluded_sources || [];
  const hiddenMeas = cur.hidden_measurements || [];

  return (
    <div data-manage-page="curation" className="min-w-0">
      <Panel
        title="Active overrides"
        flush
        actions={
          <Button flush variant="danger" onClick={() => setConfirmReset(true)}>
            Reset all curation
          </Button>
        }
      >
        <KvGrid
          items={[
            { k: "Merges", v: fmtInt(merges.length) },
            { k: "Renames", v: fmtInt(renames.length) },
            { k: "Excluded models", v: fmtInt(excludedIEMs.length) },
            { k: "Excluded sources", v: fmtInt(excludedSources.length) },
            { k: "Hidden recordings", v: fmtInt(hiddenMeas.length) },
          ]}
        />
      </Panel>

      <Panel title="Merge models" flush>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            mergeMutation.mutate();
          }}
        >
          <FormGrid cols={5} className={merges.length ? undefined : "border-b-0"}>
            <FormField label="From brand key" htmlFor="cur-fb">
              <input
                id="cur-fb"
                className={INPUT_FLUSH}
                required
                value={mergeForm.fromB}
                onChange={(e) => setMergeForm({ ...mergeForm, fromB: e.target.value })}
              />
            </FormField>
            <FormField label="From IEM key" htmlFor="cur-fi">
              <input
                id="cur-fi"
                className={INPUT_FLUSH}
                required
                value={mergeForm.fromI}
                onChange={(e) => setMergeForm({ ...mergeForm, fromI: e.target.value })}
              />
            </FormField>
            <FormField label="To brand key" htmlFor="cur-tb">
              <input
                id="cur-tb"
                className={INPUT_FLUSH}
                required
                value={mergeForm.toB}
                onChange={(e) => setMergeForm({ ...mergeForm, toB: e.target.value })}
              />
            </FormField>
            <FormField label="To IEM key" htmlFor="cur-ti">
              <input
                id="cur-ti"
                className={INPUT_FLUSH}
                required
                value={mergeForm.toI}
                onChange={(e) => setMergeForm({ ...mergeForm, toI: e.target.value })}
              />
            </FormField>
            <FilterActions>
              <Button type="submit" flush variant="primary" disabled={mergeMutation.isPending}>
                Merge
              </Button>
            </FilterActions>
          </FormGrid>
        </form>
        {merges.length > 0 && (
          <TableWrap ariaLabel="Active merges" className="border-b-0">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className={TH_CLASS}>From</th>
                  <th className={TH_CLASS}>To</th>
                </tr>
              </thead>
              <tbody>
                {merges.map((m, i) => (
                  <tr key={i} className="hover:bg-surface-2/60">
                    <td className={cn(TD_CLASS, "font-mono text-[11px]")}>
                      {m.from.brand_key} / {m.from.iem_key}
                    </td>
                    <td className={cn(TD_CLASS, "font-mono text-[11px]")}>
                      {m.to.brand_key} / {m.to.iem_key}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </Panel>

      <Panel title="Rename model" flush>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            renameMutation.mutate();
          }}
        >
          <FormGrid cols={5} className={renames.length ? undefined : "border-b-0"}>
            <FormField label="Brand key" htmlFor="cur-rbk">
              <input
                id="cur-rbk"
                className={INPUT_FLUSH}
                required
                value={renameForm.brandKey}
                onChange={(e) => setRenameForm({ ...renameForm, brandKey: e.target.value })}
              />
            </FormField>
            <FormField label="IEM key" htmlFor="cur-rik">
              <input
                id="cur-rik"
                className={INPUT_FLUSH}
                required
                value={renameForm.iemKey}
                onChange={(e) => setRenameForm({ ...renameForm, iemKey: e.target.value })}
              />
            </FormField>
            <FormField label="Display brand" htmlFor="cur-rb">
              <input
                id="cur-rb"
                className={INPUT_FLUSH}
                value={renameForm.brand}
                onChange={(e) => setRenameForm({ ...renameForm, brand: e.target.value })}
              />
            </FormField>
            <FormField label="Display name" htmlFor="cur-rn">
              <input
                id="cur-rn"
                className={INPUT_FLUSH}
                value={renameForm.name}
                onChange={(e) => setRenameForm({ ...renameForm, name: e.target.value })}
              />
            </FormField>
            <FilterActions>
              <Button type="submit" flush variant="primary" disabled={renameMutation.isPending}>
                Rename
              </Button>
            </FilterActions>
          </FormGrid>
        </form>
        {renames.length > 0 && (
          <TableWrap ariaLabel="Active renames" className="border-b-0">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className={TH_CLASS}>Key</th>
                  <th className={TH_CLASS}>Display brand</th>
                  <th className={TH_CLASS}>Display name</th>
                </tr>
              </thead>
              <tbody>
                {renames.map((r, i) => (
                  <tr key={i} className="hover:bg-surface-2/60">
                    <td className={cn(TD_CLASS, "font-mono text-[11px]")}>
                      {r.brand_key} / {r.iem_key}
                    </td>
                    <td className={TD_CLASS}>{r.brand || "-"}</td>
                    <td className={TD_CLASS}>{r.name || "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </Panel>

      {(excludedIEMs.length > 0 || excludedSources.length > 0 || hiddenMeas.length > 0) && (
        <Grid cols={3}>
          <Panel title={`Excluded models (${excludedIEMs.length})`} flush>
            {!excludedIEMs.length ? (
              <EmptyState title="None" />
            ) : (
              <TableWrap ariaLabel="Excluded models" className="border-b-0">
                <table className="w-full border-separate border-spacing-0">
                  <tbody>
                    {excludedIEMs.map((k, i) => (
                      <tr key={i} className="hover:bg-surface-2/60">
                        <td className={cn(TD_CLASS, "font-mono text-[11px]")}>
                          {k.brand_key} / {k.iem_key}
                        </td>
                        <ActionCell minWidth="min-w-[6rem]">
                          <Button flush variant="secondary" className="px-3.5" onClick={() => restoreIEM.mutate(k)}>
                            Restore
                          </Button>
                        </ActionCell>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            )}
          </Panel>

          <Panel title={`Excluded sources (${excludedSources.length})`} flush>
            {!excludedSources.length ? (
              <EmptyState title="None" />
            ) : (
              <TableWrap ariaLabel="Excluded sources" className="border-b-0">
                <table className="w-full border-separate border-spacing-0">
                  <tbody>
                    {excludedSources.map((id) => (
                      <tr key={id} className="hover:bg-surface-2/60">
                        <td className={cn(TD_CLASS, "font-mono text-[11px]")}>Source #{id}</td>
                        <ActionCell minWidth="min-w-[6rem]">
                          <Button
                            flush
                            variant="secondary"
                            className="px-3.5"
                            onClick={() => restoreSource.mutate(id)}
                          >
                            Restore
                          </Button>
                        </ActionCell>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            )}
          </Panel>

          <Panel title={`Hidden recordings (${hiddenMeas.length})`} flush>
            {!hiddenMeas.length ? (
              <EmptyState title="None" />
            ) : (
              <TableWrap ariaLabel="Hidden recordings" className="border-b-0">
                <table className="w-full border-separate border-spacing-0">
                  <tbody>
                    {hiddenMeas.map((id) => (
                      <tr key={id} className="hover:bg-surface-2/60">
                        <td className={cn(TD_CLASS, "font-mono text-[11px]")}>Recording #{id}</td>
                        <ActionCell minWidth="min-w-[6rem]">
                          <Button flush variant="secondary" className="px-3.5" onClick={() => unhideMeas.mutate(id)}>
                            Unhide
                          </Button>
                        </ActionCell>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            )}
          </Panel>
        </Grid>
      )}

      <PxConfirmDialog
        open={confirmReset}
        title="Reset all curation rules?"
        description="Clears all merges, renames, exclusions, and hidden recordings and republishes the catalog snapshot."
        confirmLabel="Reset all"
        danger
        busy={resetMutation.isPending}
        onCancel={() => setConfirmReset(false)}
        onConfirm={() => resetMutation.mutate()}
      />
    </div>
  );
}

interface AdminSourceRow {
  id: number;
  username: string;
  name: string;
  type: string;
  iem_count: number;
  measurements: number;
  excluded: boolean;
}

export function SourcesPage() {
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const [stagedSources, setStagedSources] = useState<Record<number, boolean>>({});
  const query = useQuery<{ data: AdminSourceRow[] }>({
    queryKey: ["admin", "sources"],
    queryFn: ({ signal }) => apiFetch("/admin/api/sources", { signal }),
    staleTime: ADMIN_STALE,
  });

  const stageSource = (row: AdminSourceRow) => {
    const nextExcluded = !row.excluded;
    setStagedSources((prev) => {
      if (row.id in prev) {
        const next = { ...prev };
        delete next[row.id];
        return next;
      }
      return { ...prev, [row.id]: nextExcluded };
    });
  };

  const stagedEntries = Object.entries(stagedSources).map(([id, excluded]) => ({
    source_id: Number(id),
    excluded,
  }));
  const stagedCount = stagedEntries.length;

  const applyMutation = useMutation({
    mutationFn: async (): Promise<{ ok: boolean; version: number }> => {
      try {
        return await apiFetch<{ ok: boolean; version: number }>(
          "/admin/api/curation/batch",
          {
            method: "POST",
            body: { source_updates: stagedEntries },
          },
        );
      } catch (err) {
        if ((err as { status?: number })?.status !== 404) throw err;
        const current = await apiFetch<{ data: CurationData }>("/admin/api/curation");
        const cur = current.data;
        const nextExcluded = new Set<number>(cur.excluded_sources || []);
        for (const u of stagedEntries) {
          if (u.excluded) nextExcluded.add(u.source_id);
          else nextExcluded.delete(u.source_id);
        }
        return await apiFetch<{ ok: boolean; version: number }>(
          "/admin/api/curation",
          {
            method: "PUT",
            body: {
              ...cur,
              excluded_sources: Array.from(nextExcluded),
            },
          },
        );
      }
    },
    onSuccess: (res) => {
      const count = stagedCount;
      setStagedSources({});
      qc.invalidateQueries({ queryKey: ["admin", "sources"] });
      qc.invalidateQueries({ queryKey: ["admin", "curation"] });
      qc.invalidateQueries({ queryKey: ["admin", "status"] });
      qc.invalidateQueries({ queryKey: ["admin", "snapshots"] });
      toast(
        "Source changes published",
        `Applied ${fmtInt(count)} change${count === 1 ? "" : "s"} in snapshot v${res.version}.`,
        "success",
      );
    },
    onError: (err: Error) => toast("Publish failed", err.message, "danger"),
  });

  const rows = useMemo(() => {
    const n = q.toLowerCase().trim();
    return (query.data?.data || []).filter(
      (r) =>
        !n ||
        (r.username || "").toLowerCase().includes(n) ||
        (r.name || "").toLowerCase().includes(n) ||
        (r.type || "").toLowerCase().includes(n),
    );
  }, [query.data, q]);

  if (query.isLoading) return <LoadingState label="Loading sources…" />;
  if (query.error) {
    return (
      <ErrorState
        message={(query.error as Error).message}
        onRetry={() => query.refetch()}
      />
    );
  }

  return (
    <div data-manage-page="sources" className="min-w-0">
      <Toolbar className="sticky top-14 lg:top-0 z-10 bg-surface-2">
        <span
          className={cn(
            "inline-flex items-center px-4 min-h-11 font-meta text-[11px] flex-1 min-w-0",
            stagedCount > 0 ? "text-fg" : "text-muted",
          )}
        >
          {stagedCount > 0
            ? `${fmtInt(stagedCount)} source change${stagedCount === 1 ? "" : "s"} staged`
            : "No changes staged"}
        </span>
        <ActionBar className="border-t lg:border-t-0 lg:border-l border-edge [&>*]:flex-1 lg:[&>*]:flex-none">
          <Button
            flush
            variant="secondary"
            disabled={stagedCount === 0 || applyMutation.isPending}
            onClick={() => setStagedSources({})}
          >
            Discard
          </Button>
          <Button
            flush
            variant="primary"
            disabled={stagedCount === 0 || applyMutation.isPending}
            onClick={() => applyMutation.mutate()}
          >
            {applyMutation.isPending
              ? "Publishing…"
              : stagedCount > 0
                ? `Apply & publish (${fmtInt(stagedCount)})`
                : "Apply & publish"}
          </Button>
        </ActionBar>
      </Toolbar>

      <Panel title={`Configured sources (${rows.length})`} flush>
        <Toolbar>
          <input
            type="search"
            className={cn(INPUT_FLUSH, "flex-1")}
            placeholder="Filter sources…"
            aria-label="Filter sources"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </Toolbar>
        {!rows.length ? (
          <EmptyState title="No matching sources" />
        ) : (
          <TableWrap ariaLabel="Configured sources" className="border-b-0">
            <table className="w-full border-separate border-spacing-0">
              <thead>
                <tr>
                  <th className={TH_CLASS}>Source</th>
                  <th className={TH_CLASS}>Display name</th>
                  <th className={TH_CLASS}>Type</th>
                  <th className={cn(TH_CLASS, "text-right")}>Models</th>
                  <th className={cn(TH_CLASS, "text-right")}>Measurements</th>
                  <th className={TH_CLASS}>Status</th>
                  <th className={cn(TH_CLASS, "text-right")}>Action</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const isStaged = r.id in stagedSources;
                  const targetExcluded = isStaged ? stagedSources[r.id] : r.excluded;
                  return (
                    <tr
                      key={r.id}
                      className={cn(
                        isStaged
                          ? targetExcluded
                            ? "bg-danger/10 hover:bg-danger/15"
                            : "bg-accent/10 hover:bg-accent/15"
                          : "hover:bg-surface-2/60",
                      )}
                    >
                      <td className={TD_CLASS}>
                        <strong>{r.username || "-"}</strong>
                      </td>
                      <td className={TD_CLASS}>{r.name || "-"}</td>
                      <td className={TD_CLASS}>{r.type || "-"}</td>
                      <td className={cn(TD_CLASS, "text-right tabular-nums whitespace-nowrap")}>
                        {fmtInt(r.iem_count)}
                      </td>
                      <td className={cn(TD_CLASS, "text-right tabular-nums whitespace-nowrap")}>
                        {fmtInt(r.measurements)}
                      </td>
                      <td className={TD_CLASS}>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <StatusTag status={r.excluded ? "excluded" : "active"} />
                          {isStaged && (
                            <StatusTag status={targetExcluded ? "failed" : "running"}>
                              {targetExcluded ? "will exclude" : "will restore"}
                            </StatusTag>
                          )}
                        </div>
                      </td>
                      <ActionCell minWidth="min-w-[6rem]">
                        <Button
                          flush
                          variant={isStaged ? "secondary" : r.excluded ? "secondary" : "danger"}
                          className="px-3.5"
                          disabled={applyMutation.isPending}
                          onClick={() => stageSource(r)}
                        >
                          {isStaged ? "Undo" : r.excluded ? "Restore" : "Exclude"}
                        </Button>
                      </ActionCell>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableWrap>
        )}
      </Panel>
    </div>
  );
}

export function RunsPage() {
  const [selectedRun, setSelectedRun] = useState<number | null>(null);
  const query = useQuery<{
    data: { id: number; started_at: string; finished_at: string; status: string; issues: number }[];
  }>({
    queryKey: ["admin", "runs"],
    queryFn: ({ signal }) => apiFetch("/admin/api/runs", { signal }),
    staleTime: ADMIN_STALE,
  });

  const issuesQuery = useQuery<{ data: { id: number; url: string; message: string }[] }>({
    queryKey: ["admin", "issues", selectedRun],
    queryFn: ({ signal }) => apiFetch(`/admin/api/runs/${selectedRun}/issues`, { signal }),
    enabled: selectedRun != null,
    staleTime: ADMIN_STALE,
  });

  if (query.isLoading) return <LoadingState label="Loading runs…" />;
  if (query.error) {
    return (
      <ErrorState
        message={(query.error as Error).message}
        onRetry={() => query.refetch()}
      />
    );
  }

  return (
    <div data-manage-page="runs" className="min-w-0">
      <Panel title="Import runs" flush>
        <TableWrap ariaLabel="Import runs" className="border-b-0">
          <table className="w-full border-separate border-spacing-0">
            <thead>
              <tr>
                <th className={TH_CLASS}>Run</th>
                <th className={TH_CLASS}>Started</th>
                <th className={TH_CLASS}>Status</th>
                <th className={cn(TH_CLASS, "text-right")}>Issues</th>
                <th className={cn(TH_CLASS, "text-right")}>Inspect</th>
              </tr>
            </thead>
            <tbody>
              {(query.data?.data || []).map((r) => (
                <tr key={r.id} className="hover:bg-surface-2/60">
                  <td className={TD_CLASS}>#{r.id}</td>
                  <td className={cn(TD_CLASS, "whitespace-nowrap")}>{fmtDate(r.started_at)}</td>
                  <td className={TD_CLASS}>
                    <StatusTag status={r.status} />
                  </td>
                  <td className={cn(TD_CLASS, "text-right tabular-nums whitespace-nowrap")}>
                    {fmtInt(r.issues)}
                  </td>
                  <ActionCell minWidth="min-w-[7.5rem]">
                    <Button flush variant="secondary" className="px-3.5" onClick={() => setSelectedRun(r.id)}>
                      View issues
                    </Button>
                  </ActionCell>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      </Panel>

      {selectedRun != null && (
        <Panel
          title={`Issues for run #${selectedRun}`}
          flush
          actions={
            <Button flush variant="ghost" onClick={() => setSelectedRun(null)}>
              Close
            </Button>
          }
        >
          {issuesQuery.isLoading ? (
            <LoadingState label="Loading issues…" />
          ) : !issuesQuery.data?.data.length ? (
            <EmptyState title="No issues recorded for this run" />
          ) : (
            <TableWrap ariaLabel="Run issues" className="border-b-0">
              <table className="w-full border-collapse">
                <thead>
                  <tr>
                    <th className={TH_CLASS}>URL</th>
                    <th className={TH_CLASS}>Message</th>
                  </tr>
                </thead>
                <tbody>
                  {issuesQuery.data.data.map((it) => (
                    <tr key={it.id} className="hover:bg-surface-2/60">
                      <td className={cn(TD_CLASS, "font-mono text-[11px] break-all")}>{it.url}</td>
                      <td className={cn(TD_CLASS, "font-mono text-[11px]")}>{it.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )}
        </Panel>
      )}
    </div>
  );
}

export function SettingsPage() {
  const qc = useQueryClient();
  const query = useQuery<{
    data: { registry_url?: string; workers?: number; timeout_seconds?: number };
  }>({
    queryKey: ["admin", "settings"],
    queryFn: ({ signal }) => apiFetch("/admin/api/settings", { signal }),
    staleTime: ADMIN_STALE,
  });

  const [registryUrl, setRegistryUrl] = useState("");
  const [workers, setWorkers] = useState("4");
  const [timeoutSec, setTimeoutSec] = useState("30");

  useEffect(() => {
    const s = query.data?.data;
    if (!s) return;
    setRegistryUrl(s.registry_url || "");
    setWorkers(String(s.workers ?? 4));
    setTimeoutSec(String(s.timeout_seconds ?? 30));
  }, [query.data]);

  const saveMutation = useMutation({
    mutationFn: () =>
      apiFetch("/admin/api/settings", {
        method: "PUT",
        body: {
          registry_url: registryUrl.trim(),
          workers: Number(workers),
          timeout_seconds: Number(timeoutSec),
        },
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admin", "settings"] });
      toast("Settings saved", "", "success");
    },
    onError: (err: Error) => toast("Save failed", err.message, "danger"),
  });

  if (query.isLoading) return <LoadingState label="Loading settings…" />;
  if (query.error) {
    return (
      <ErrorState
        message={(query.error as Error).message}
        onRetry={() => query.refetch()}
      />
    );
  }

  return (
    <Panel title="Crawler settings" flush dataManagePage="settings">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          saveMutation.mutate();
        }}
      >
        <FormGrid cols={5} className="border-b-0">
          <FormField label="Registry URL" htmlFor="set-reg" span={2}>
            <input
              id="set-reg"
              className={INPUT_FLUSH}
              value={registryUrl}
              onChange={(e) => setRegistryUrl(e.target.value)}
            />
          </FormField>
          <FormField label="Workers" htmlFor="set-workers">
            <PxNumberField
              id="set-workers"
              min={1}
              max={64}
              step={1}
              value={workers}
              onChange={setWorkers}
            />
          </FormField>
          <FormField label="Timeout" htmlFor="set-timeout">
            <PxNumberField
              id="set-timeout"
              min={1}
              max={600}
              step={1}
              unit="s"
              value={timeoutSec}
              onChange={setTimeoutSec}
            />
          </FormField>
          <FilterActions>
            <Button type="submit" flush variant="primary" disabled={saveMutation.isPending}>
              {saveMutation.isPending ? "Saving…" : "Save settings"}
            </Button>
          </FilterActions>
        </FormGrid>
      </form>
    </Panel>
  );
}

export function AuditPage() {
  const [q, setQ] = useState("");
  const [auditPage, setAuditPage] = useState(0);
  const AUDIT_PAGE_SIZE = 50;
  const query = useQuery<{
    data: { time: string; user: string; action: string; detail: string }[];
  }>({
    queryKey: ["admin", "audit"],
    queryFn: ({ signal }) => apiFetch("/admin/api/audit", { signal }),
    staleTime: ADMIN_STALE,
  });

  const rows = useMemo(() => {
    const n = q.toLowerCase().trim();
    return [...(query.data?.data || [])]
      .reverse()
      .filter(
        (e) =>
          !n ||
          e.user.toLowerCase().includes(n) ||
          e.action.toLowerCase().includes(n) ||
          e.detail.toLowerCase().includes(n),
      );
  }, [query.data, q]);

  const clampedPage = Math.min(auditPage, Math.max(0, Math.ceil(rows.length / AUDIT_PAGE_SIZE) - 1));
  const visibleRows = rows.slice(clampedPage * AUDIT_PAGE_SIZE, (clampedPage + 1) * AUDIT_PAGE_SIZE);

  if (query.isLoading) return <LoadingState label="Loading audit log…" />;
  if (query.error) {
    return (
      <ErrorState
        message={(query.error as Error).message}
        onRetry={() => query.refetch()}
      />
    );
  }

  return (
    <Panel title="Audit log" flush dataManagePage="audit">
      <Toolbar>
        <input
          type="search"
          className={cn(INPUT_FLUSH, "flex-1")}
          placeholder="Filter audit events…"
          aria-label="Filter audit events"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setAuditPage(0);
          }}
        />
        <span className="inline-flex items-center px-4 text-muted font-mono text-[11px] whitespace-nowrap border-t lg:border-t-0 lg:border-l border-edge min-h-11">
          {fmtInt(rows.length)} events
        </span>
      </Toolbar>
      {!rows.length ? (
        <EmptyState title="No audit events found" />
      ) : (
        <>
          <TableWrap ariaLabel="Audit log">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className={TH_CLASS}>Time</th>
                  <th className={TH_CLASS}>User</th>
                  <th className={TH_CLASS}>Action</th>
                  <th className={TH_CLASS}>Detail</th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((e, i) => (
                  <tr key={`${e.time}-${i}`} className="hover:bg-surface-2/60">
                    <td className={cn(TD_CLASS, "whitespace-nowrap font-mono text-[11px]")}>
                      {fmtDate(e.time)}
                    </td>
                    <td className={TD_CLASS}>{e.user}</td>
                    <td className={TD_CLASS}>
                      <strong>{e.action}</strong>
                    </td>
                    <td className={cn(TD_CLASS, "font-mono text-[11px] text-muted")}>
                      {e.detail}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
          <Pagination
            sticky
            page={clampedPage}
            pageSize={AUDIT_PAGE_SIZE}
            total={rows.length}
            onPage={(p) => {
              setAuditPage(p);
              window.scrollTo(0, 0);
            }}
          />
        </>
      )}
    </Panel>
  );
}
