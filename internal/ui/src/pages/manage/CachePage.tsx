import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, fmtBytes, fmtFullDate, fmtInt, toast } from "../../lib/api";
import {
  Button,
  ErrorState,
  LoadingState,
  Note,
  Panel,
  StatGrid,
  Toolbar,
} from "../../components/ui";
import { PxConfirmDialog } from "../../components/px/PxConfirmDialog";

interface CacheStatsResponse {
  data: {
    path: string;
    files: number;
    bytes: number;
    objects: number;
    responses: number;
  };
  initialized?: boolean;
  refreshing?: boolean;
  refreshed_at?: string;
}

export function CachePage() {
  const qc = useQueryClient();
  const [confirmOpen, setConfirmOpen] = useState(false);

  const query = useQuery<CacheStatsResponse>({
    queryKey: ["admin", "cache"],
    queryFn: ({ signal }) => apiFetch<CacheStatsResponse>("/admin/api/cache", { signal }),
    staleTime: 10_000,
    refetchInterval: (q) => (q.state.data?.refreshing ? 1500 : false),
  });

  const refreshMutation = useMutation({
    mutationFn: () =>
      apiFetch<CacheStatsResponse>("/admin/api/cache/refresh", { method: "POST" }),
    onSuccess: (data) => {
      qc.setQueryData(["admin", "cache"], data);
      toast("Cache scan started", "Updating summary in the background.", "info");
    },
    onError: (err: Error) => toast("Refresh failed", err.message, "danger"),
  });

  const purgeMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ ok: boolean; removed: { files: number; bytes: number } }>(
        "/admin/api/cache",
        { method: "DELETE" },
      ),
    onSuccess: (res) => {
      setConfirmOpen(false);
      qc.invalidateQueries({ queryKey: ["admin", "cache"] });
      qc.invalidateQueries({ queryKey: ["admin", "status"] });
      toast(
        "Cache purged",
        `Removed ${fmtInt(res.removed.files)} files (${fmtBytes(res.removed.bytes)}).`,
        "success",
      );
    },
    onError: (err: Error) => {
      setConfirmOpen(false);
      toast("Purge failed", err.message, "danger");
    },
  });

  if (query.isLoading) return <LoadingState label="Loading cache summary…" />;
  if (query.error || !query.data) {
    return (
      <ErrorState
        message={(query.error as Error)?.message || "Unable to load cache stats"}
        onRetry={() => query.refetch()}
      />
    );
  }

  const { data, refreshing, initialized, refreshed_at } = query.data;

  return (
    <Panel
      title="Raw HTTP cache"
      flush
      dataManagePage="cache"
      actions={
        <>
          <Button
            flush
            variant="secondary"
            disabled={Boolean(refreshing) || refreshMutation.isPending}
            onClick={() => refreshMutation.mutate()}
          >
            {refreshing ? "Scanning…" : "Refresh summary"}
          </Button>
          <Button
            flush
            variant="danger"
            disabled={purgeMutation.isPending}
            onClick={() => setConfirmOpen(true)}
          >
            Purge cache
          </Button>
        </>
      }
    >
      <Toolbar>
        <span className="inline-flex items-center px-4 text-muted font-mono text-[11px] min-h-11">
          {refreshing
            ? "Scanning cache directory in background…"
            : refreshed_at
              ? `Last refreshed: ${fmtFullDate(refreshed_at)}`
              : initialized
                ? "Ready"
                : "Not scanned"}
        </span>
      </Toolbar>
      <StatGrid
        items={[
          { label: "Files", value: initialized ? fmtInt(data.files) : "-" },
          { label: "Size", value: initialized ? fmtBytes(data.bytes) : "-" },
          { label: "Objects", value: initialized ? fmtInt(data.objects) : "-" },
          { label: "Responses", value: initialized ? fmtInt(data.responses) : "-" },
        ]}
      />
      <Note>
        Path: <code>{data.path}</code>
      </Note>

      <PxConfirmDialog
        open={confirmOpen}
        title="Purge raw cache?"
        description="Deletes all cached HTTP responses and objects. Published SQLite snapshots are not affected."
        confirmLabel="Purge cache"
        danger
        busy={purgeMutation.isPending}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => purgeMutation.mutate()}
      />
    </Panel>
  );
}
