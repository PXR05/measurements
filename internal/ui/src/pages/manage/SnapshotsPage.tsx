import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, fmtBytes, fmtDate, fmtInt, toast } from "../../lib/api";
import {
  ActionCell,
  Button,
  EmptyState,
  ErrorState,
  LoadingState,
  Pagination,
  Panel,
  StatusTag,
  TD_CLASS,
  TH_CLASS,
  TableWrap,
  cn,
} from "../../components/ui";
import { PxConfirmDialog } from "../../components/px/PxConfirmDialog";

interface SnapshotRow {
  version: number;
  active: boolean;
  valid: boolean;
  size_bytes: number;
  modified_at: string;
  iems: number;
  measurements: number;
  sources: number;
}

interface DiffChange {
  kind: string;
  model: string;
  before: number;
  after: number;
}

export function SnapshotsPage() {
  const qc = useQueryClient();
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  const [diffVersion, setDiffVersion] = useState<number | null>(null);
  const [diffPage, setDiffPage] = useState(0);
  const DIFF_PAGE_SIZE = 50;

  const query = useQuery<{ data: SnapshotRow[] }>({
    queryKey: ["admin", "snapshots"],
    queryFn: ({ signal }) => apiFetch<{ data: SnapshotRow[] }>("/admin/api/snapshots", { signal }),
    staleTime: 10_000,
  });

  const diffQuery = useQuery<{ changes: DiffChange[] }>({
    queryKey: ["admin", "diff", diffVersion],
    queryFn: ({ signal }) =>
      apiFetch<{ changes: DiffChange[] }>(`/admin/api/diff?from=${diffVersion}`, { signal }),
    enabled: diffVersion != null,
    staleTime: 10_000,
  });

  const activateMutation = useMutation({
    mutationFn: (version: number) =>
      apiFetch(`/admin/api/snapshots/${version}/activate`, { method: "POST" }),
    onSuccess: (_, version) => {
      qc.invalidateQueries({ queryKey: ["admin", "snapshots"] });
      qc.invalidateQueries({ queryKey: ["admin", "status"] });
      toast("Snapshot activated", `Now serving v${version}.`, "success");
    },
    onError: (err: Error) => toast("Activation failed", err.message, "danger"),
  });

  const deleteMutation = useMutation({
    mutationFn: (version: number) =>
      apiFetch(`/admin/api/snapshots/${version}`, { method: "DELETE" }),
    onSuccess: () => {
      setConfirmDelete(null);
      qc.invalidateQueries({ queryKey: ["admin", "snapshots"] });
      toast("Snapshot deleted", "", "success");
    },
    onError: (err: Error) => {
      setConfirmDelete(null);
      toast("Delete failed", err.message, "danger");
    },
  });

  if (query.isLoading) return <LoadingState label="Loading snapshots…" />;
  if (query.error) {
    return (
      <ErrorState
        message={(query.error as Error).message}
        onRetry={() => query.refetch()}
      />
    );
  }

  const rows = query.data?.data || [];

  return (
    <div data-manage-page="snapshots" className="min-w-0">
      <Panel title="Published snapshots" flush>
        {!rows.length ? (
          <EmptyState title="No snapshots found" />
        ) : (
          <TableWrap ariaLabel="Published snapshots" className="border-b-0">
            <table className="w-full border-separate border-spacing-0">
              <thead>
                <tr>
                  <th className={TH_CLASS}>Version</th>
                  <th className={TH_CLASS}>State</th>
                  <th className={cn(TH_CLASS, "text-right")}>Models</th>
                  <th className={cn(TH_CLASS, "text-right")}>Measurements</th>
                  <th className={cn(TH_CLASS, "text-right")}>Size</th>
                  <th className={TH_CLASS}>Modified</th>
                  <th className={cn(TH_CLASS, "text-right")}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((s) => (
                  <tr key={s.version} className="hover:bg-surface-2/60">
                    <td className={TD_CLASS}>
                      <strong>v{s.version}</strong>
                    </td>
                    <td className={TD_CLASS}>
                      {s.active ? (
                        <StatusTag status="active">active</StatusTag>
                      ) : s.valid ? (
                        <StatusTag status="ready">ready</StatusTag>
                      ) : (
                        <StatusTag status="invalid">invalid</StatusTag>
                      )}
                    </td>
                    <td className={cn(TD_CLASS, "text-right tabular-nums whitespace-nowrap")}>
                      {fmtInt(s.iems)}
                    </td>
                    <td className={cn(TD_CLASS, "text-right tabular-nums whitespace-nowrap")}>
                      {fmtInt(s.measurements)}
                    </td>
                    <td className={cn(TD_CLASS, "text-right tabular-nums whitespace-nowrap")}>
                      {fmtBytes(s.size_bytes)}
                    </td>
                    <td className={cn(TD_CLASS, "whitespace-nowrap")}>
                      {fmtDate(s.modified_at)}
                    </td>
                    <ActionCell minWidth="min-w-[14.5rem]">
                      {!s.active && s.valid && (
                        <Button
                          flush
                          variant="secondary"
                          className="px-3"
                          onClick={() => {
                            setDiffVersion(s.version);
                            setDiffPage(0);
                          }}
                        >
                          Diff
                        </Button>
                      )}
                      {!s.active && s.valid && (
                        <Button
                          flush
                          variant="primary"
                          className="px-3"
                          onClick={() => activateMutation.mutate(s.version)}
                        >
                          Activate
                        </Button>
                      )}
                      {!s.active && (
                        <Button
                          flush
                          variant="danger"
                          className="px-3"
                          onClick={() => setConfirmDelete(s.version)}
                        >
                          Delete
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

      {diffVersion != null && (
        <Panel
          title={`Changes since v${diffVersion}`}
          flush
          actions={
            <Button flush variant="ghost" onClick={() => setDiffVersion(null)}>
              Close
            </Button>
          }
        >
          {diffQuery.isLoading ? (
            <LoadingState label={`Comparing v${diffVersion} to active snapshot…`} />
          ) : diffQuery.error ? (
            <ErrorState
              message={(diffQuery.error as Error).message}
              onRetry={() => diffQuery.refetch()}
            />
          ) : !diffQuery.data?.changes.length ? (
            <EmptyState
              title="No differences"
              description="Model records match the active snapshot."
            />
          ) : (
            <>
              <TableWrap ariaLabel="Snapshot diff">
                <table className="w-full border-collapse">
                  <thead>
                    <tr>
                      <th className={TH_CLASS}>Change</th>
                      <th className={TH_CLASS}>Model</th>
                      <th className={cn(TH_CLASS, "text-right")}>Before</th>
                      <th className={cn(TH_CLASS, "text-right")}>After</th>
                    </tr>
                  </thead>
                  <tbody>
                    {diffQuery.data.changes
                      .slice(diffPage * DIFF_PAGE_SIZE, (diffPage + 1) * DIFF_PAGE_SIZE)
                      .map((c, i) => (
                        <tr key={`${c.model}-${i}`} className="hover:bg-surface-2/60">
                          <td className={TD_CLASS}>
                            <StatusTag status={c.kind} />
                          </td>
                          <td className={TD_CLASS}>{c.model}</td>
                          <td className={cn(TD_CLASS, "text-right tabular-nums whitespace-nowrap")}>
                            {fmtInt(c.before)}
                          </td>
                          <td className={cn(TD_CLASS, "text-right tabular-nums whitespace-nowrap")}>
                            {fmtInt(c.after)}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </TableWrap>
              <Pagination
                page={diffPage}
                pageSize={DIFF_PAGE_SIZE}
                total={diffQuery.data.changes.length}
                onPage={setDiffPage}
              />
            </>
          )}
        </Panel>
      )}

      <PxConfirmDialog
        open={confirmDelete != null}
        title={`Delete snapshot v${confirmDelete}?`}
        description="Removes this snapshot file from disk. Active snapshots cannot be deleted."
        confirmLabel="Delete"
        danger
        busy={deleteMutation.isPending}
        onCancel={() => setConfirmDelete(null)}
        onConfirm={() => confirmDelete != null && deleteMutation.mutate(confirmDelete)}
      />
    </div>
  );
}
