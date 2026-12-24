import { useEffect, useState } from "react";
import type { QueryClient } from "@tanstack/react-query";
import { apiFetch, toast } from "./api";
import { isSnapshotMode } from "./snapshotMode";

export function useSnapshotSync(qc: QueryClient): number | null {
  const [snapshotVersion, setSnapshotVersion] = useState<number | null>(null);

  useEffect(() => {
    let last: number | undefined;
    let seq = 0;

    function accept(n: number) {
      if (last !== undefined && n !== last) {
        qc.invalidateQueries({
          predicate: (q) => q.queryKey[0] !== "admin",
        });
        toast("Catalog updated", `Snapshot v${n}`, "info");
      }
      last = n;
      setSnapshotVersion(n);
    }

    async function check() {
      const i = ++seq;
      try {
        const d = await qc.query<{ snapshot: { version: number } }>({
          queryKey: ["dashboard"],
          queryFn: ({ signal }) =>
            apiFetch<{ snapshot: { version: number } }>("/api/v1/dashboard", {
              signal,
            }),
          staleTime: 60_000,
        });
        if (i === seq && d?.snapshot?.version != null) {
          accept(d.snapshot.version);
        }
      } catch {
      }
    }

    if (isSnapshotMode()) {
      void check();
      return;
    }

    const es =
      typeof EventSource !== "undefined"
        ? new EventSource("/api/v1/events")
        : null;
    es?.addEventListener("hello", () => {
      check();
    });
    es?.addEventListener("snapshot", (e) => {
      seq++;
      try {
        const data = JSON.parse((e as MessageEvent).data) as { version: number };
        if (data?.version != null) accept(data.version);
      } catch {
      }
    });
    const timer = setInterval(() => {
      if (!document.hidden && es?.readyState !== 1) check();
    }, 15_000);
    return () => {
      clearInterval(timer);
      es?.close();
    };
  }, [qc]);

  return snapshotVersion;
}
