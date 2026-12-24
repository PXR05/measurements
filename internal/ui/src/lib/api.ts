import { QueryClient, keepPreviousData } from "@tanstack/react-query";
import { pxToast } from "@polyzero/ui";
import { isSnapshotMode } from "./snapshotMode";

class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  if (failureCount >= 2) return false;
  if (error instanceof ApiError) {
    if ([400, 401, 403, 404, 409, 422].includes(error.status)) return false;
  }
  if (error instanceof DOMException && error.name === "AbortError") return false;
  return true;
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: Infinity,
      gcTime: 30 * 60_000,
      refetchOnWindowFocus: false,
      placeholderData: keepPreviousData,
      retry: shouldRetryQuery,
    },
    mutations: {
      retry: false,
    },
  },
});

interface FetchOptions {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

export async function apiFetch<T = unknown>(
  path: string,
  opts: FetchOptions = {},
): Promise<T> {
  if (isSnapshotMode()) {
    const { snapshotFetch } = await import("./snapshotApi");
    return snapshotFetch<T>(path, opts);
  }
  const method = (opts.method || "GET").toUpperCase();
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(opts.headers || {}),
  };
  let body: BodyInit | undefined;
  if (opts.body !== undefined) {
    if (opts.body instanceof FormData || typeof opts.body === "string") {
      body = opts.body;
      if (typeof opts.body === "string" && !headers["Content-Type"]) {
        headers["Content-Type"] = "application/json";
      }
    } else {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(opts.body);
    }
  }
  if (method !== "GET" && method !== "HEAD") {
    headers["X-Admin-Request"] = "1";
  }

  const res = await fetch(path, {
    method,
    headers,
    body,
    credentials: "same-origin",
    signal: opts.signal,
  });

  const text = await res.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }

  if (!res.ok) {
    const obj = payload as { error?: { message?: string; code?: string } } | null;
    const msg = obj?.error?.message || `Request failed (${res.status})`;
    throw new ApiError(msg, res.status, obj?.error?.code);
  }
  return payload as T;
}

export function toast(
  title: string,
  description = "",
  tone: "info" | "success" | "warning" | "danger" = "info",
  duration = 3800,
) {
  if (typeof window === "undefined") return;
  pxToast({ title, description, tone, duration });
}

export function download(name: string, content: string, type = "text/plain") {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

export function csv(name: string, rows: (string | number | null | undefined)[][]) {
  download(
    name + ".csv",
    rows
      .map((row) =>
        row
          .map(
            (x) =>
              '"' +
              (typeof x === "string" && /^[\s=+@-]/.test(x) ? "'" : "") +
              String(x ?? "").replaceAll('"', '""') +
              '"',
          )
          .join(","),
      )
      .join("\r\n"),
    "text/csv",
  );
}

export const fmtInt = (n: number | null | undefined) =>
  Number(n ?? 0).toLocaleString("en-US");

export const fmtNum = (n: number | null | undefined, d = 2) =>
  n == null || Number.isNaN(Number(n)) ? "-" : Number(n).toFixed(d);

export const fmtPrice = (v: number | null | undefined) =>
  v == null
    ? "-"
    : v.toLocaleString("en-US", {
        style: "currency",
        currency: "USD",
        maximumFractionDigits: 0,
      });

export const fmtBytes = (n: number | null | undefined) => {
  let v = Number(n ?? 0);
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return (i === 0 ? v : v.toFixed(v >= 10 ? 1 : 2)) + " " + units[i];
};

export const fmtDate = (s: string | null | undefined) => {
  if (!s) return "-";
  const d = new Date(s);
  return Number.isNaN(d.getTime())
    ? String(s)
    : d.toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
};

export const fmtFullDate = (s: string | null | undefined) => {
  if (!s) return "-";
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? String(s) : d.toLocaleString();
};

export const pct = (part: number, total: number) =>
  total ? Math.round((part / total) * 1000) / 10 : 0;
