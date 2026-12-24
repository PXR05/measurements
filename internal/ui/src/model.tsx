import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { apiFetch, csv, download, fmtPrice } from "./lib/api";
import type { TuningSignature } from "./lib/tuning";
import { Button, ErrorState, LoadingState, cn } from "./components/ui";

export { csv, download };

export type Rig = "711" | "5128";
export type Model = {
  id: string;
  brand: string;
  name: string;
  price: number | null;
  sources: number;
  recordings: number;
  bands: number[] | null;
  curve: number[] | null;
  spread: number | null;
};
export type Measured = Model & { bands: number[]; curve: number[] };
export type Library = {
  version: number;
  rig: Rig;
  models: Model[];
  hz: number[];
  reference: number[];
};
export type Trace = {
  id: number;
  source: string;
  channel: string;
  sample: string;
  label: string;
  rig: Rig;
  curve: number[] | null;
};
export type Lab = {
  lib: Library;
  models: Measured[];
  byID: Map<string, Model>;
  signatures: Map<string, TuningSignature>;
  compare: string[];
  setCompare: (ids: string[]) => void;
  target: number[];
  setTarget: (v: number[]) => void;
};

export type AppShellState = {
  rig: Rig;
  setRig: (r: Rig) => void;
  theme: "dark" | "light";
  setTheme: (t: "dark" | "light") => void;
  compare: string[];
  setCompare: (ids: string[]) => void;
  target711: number[];
  change711: (v: number[]) => void;
  target5128: number[];
  change5128: (v: number[]) => void;
  snapshotVersion: number | null;
  adminEnabled: boolean;
  openPalette: () => void;
};

export const Context = createContext<Lab | null>(null);
export const AppContext = createContext<AppShellState | null>(null);

export const useLab = () => useContext(Context)!;
export const useApp = () => useContext(AppContext)!;

export function useLocal<T>(key: string, initial: T) {
  const [v, set] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      if (raw == null) return initial;
      return (JSON.parse(raw) as T) ?? initial;
    } catch {
      return initial;
    }
  });
  function save(next: T) {
    set(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
    }
  }
  return [v, save] as const;
}

export function useData<T>(url: string) {
  const query = useQuery<T>({
    queryKey: ["fetch", url],
    queryFn: ({ signal }) => apiFetch<T>(url, { signal }),
    enabled: Boolean(url),
  });
  const fallback = query.error ? (
    <ErrorState
      message={(query.error as Error).message}
      onRetry={() => query.refetch()}
    />
  ) : (
    <LoadingState />
  );
  return [query.data, fallback, query] as const;
}

export const full = (m: Pick<Model, "brand" | "name">) =>
  `${m.brand} ${m.name}`.trim();
export const price = fmtPrice;
export const db = (v: number | null | undefined) =>
  v == null || !Number.isFinite(v) ? "-" : `${v.toFixed(2)} dB`;
export const average = (v: number[]) =>
  v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0;
export const rms = (v: number[]) => Math.sqrt(average(v.map((x) => x * x)));

export const bandNames = [
  "Sub-bass",
  "Bass",
  "Low mids",
  "Mids",
  "Upper mids",
  "Treble",
];

export const colors = [
  "#6d9ec4",
  "#cc9652",
  "#6e9e68",
  "#a47eb8",
  "#c86d6a",
  "#4fa19b",
];

export function Spark({ values }: { values: number[] | null }) {
  if (!values || !values.length) return <>-</>;
  return (
    <svg className="block w-[115px] h-[38px] text-accent" viewBox="0 0 120 38" aria-label="Frequency response">
      <path d="M0 21H120" stroke="var(--px-border)" />
      <polyline
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        points={values.map((y, i) => `${i},${21 - y}`).join(" ")}
      />
    </svg>
  );
}

export function Toggle({ id, flush = false }: { id: string; flush?: boolean }) {
  const { compare, setCompare } = useApp();
  const on = compare.includes(id);
  return (
    <Button
      variant={on ? "primary" : flush ? "secondary" : "outline"}
      size={flush ? undefined : "sm"}
      flush={flush}
      aria-pressed={on}
      disabled={!on && compare.length >= 6}
      title={on ? "Remove from comparison" : "Compare up to six models"}
      onClick={() =>
        setCompare(on ? compare.filter((x) => x !== id) : [...compare, id])
      }
    >
      {on ? "Added" : "+ Compare"}
    </Button>
  );
}

export const link = (id: string) => `/models/${encodeURIComponent(id)}`;

export const matches = (m: Model, q: string) =>
  q
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .every((word) => full(m).toLowerCase().includes(word));

export function ModelLink({ m }: { m: Pick<Model, "id" | "brand" | "name"> }) {
  return <Link to={link(m.id)}>{full(m)}</Link>;
}

export function Pill({
  ids,
  remove,
}: {
  ids: string[];
  remove: (id: string) => void;
}) {
  const { byID } = useLab();
  if (!ids.length) return null;
  return (
    <div className="flex flex-wrap gap-px bg-edge border-b border-edge">
      {ids.map((id, i) => (
        <button
          type="button"
          key={id}
          onClick={() => remove(id)}
          className="flex-1 min-h-11 px-4 border-0 bg-surface hover:bg-surface-2 text-fg font-meta text-[12px] inline-flex items-center justify-between gap-3 cursor-pointer whitespace-nowrap"
        >
          <span>
            <b style={{ color: colors[i % colors.length] }}>■</b>{" "}
            {byID.has(id) ? full(byID.get(id)!) : "Unavailable"}
          </span>
          <span className="text-muted" aria-hidden="true">×</span>
        </button>
      ))}
    </div>
  );
}

export function RigToggle() {
  const { rig, setRig } = useApp();
  const groupRef = useRef<HTMLElement>(null);
  const rigRef = useRef(rig);
  rigRef.current = rig;
  const setRigRef = useRef(setRig);
  setRigRef.current = setRig;

  useEffect(() => {
    const el = groupRef.current;
    if (!el) return;
    const handle = (e: Event) => {
      const value = (e as CustomEvent<{ value?: string }>).detail?.value;
      if (value === "711" || value === "5128") {
        setRigRef.current(value);
      } else {
        el.querySelectorAll<HTMLElement>("px-toggle").forEach((t) => {
          if (t.textContent?.trim() === rigRef.current) {
            t.toggleAttribute("pressed", true);
          }
        });
      }
    };
    el.addEventListener("px-change", handle);
    return () => el.removeEventListener("px-change", handle);
  }, []);

  useEffect(() => {
    const el = groupRef.current;
    if (!el) return;
    el.querySelectorAll<HTMLElement>("px-toggle").forEach((t) => {
      t.toggleAttribute("pressed", t.textContent?.trim() === rig);
    });
  }, [rig]);

  return (
    <px-toggle-group
      ref={groupRef}
      aria-label="Measurement rig"
      className="px-rig-toggle"
    >
      <px-toggle>711</px-toggle>
      <px-toggle>5128</px-toggle>
    </px-toggle-group>
  );
}
