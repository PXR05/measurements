import React, { useEffect, useMemo, useState } from "react";
import { Outlet, ScrollRestoration, useLocation, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "../lib/api";
import { isSnapshotMode } from "../lib/snapshotMode";
import { classifyTuning, TuningSignature } from "../lib/tuning";
import { useSnapshotSync } from "../lib/useSnapshotSync";
import {
  AppContext,
  Context,
  Library,
  Measured,
  Rig,
  useLocal,
} from "../model";
import { CommandPalette } from "./CommandPalette";
import { ErrorBoundary } from "./ErrorBoundary";
import { MobileBar } from "./MobileBar";
import { Sidebar } from "./Sidebar";

const ALT_SHORTCUTS = [
  "/overview",
  "/explorer",
  "/compare",
  "/analysis",
  "/research",
  "/quality",
  "/recommendations",
  "/eq",
  "/manage/jobs",
];

function legacyHashToPath(hash: string): string | null {
  if (!hash || !hash.startsWith("#/")) return null;
  const raw = hash.slice(2);
  const [pathPart, queryPart] = raw.split("?");
  const segs = pathPart.split("/");
  const view = segs[0];
  const rest = segs.slice(1).join("/");
  const qs = queryPart ? `?${queryPart}` : "";
  switch (view) {
    case "overview":
      return `/overview${qs}`;
    case "":
      return `/${qs}`;
    case "explorer":
      return rest ? `/models/${rest}${qs}` : `/explorer${qs}`;
    case "compare":
      return `/compare${qs}`;
    case "analysis":
      return `/analysis${qs}`;
    case "research":
      return `/research${qs}`;
    case "quality":
      return `/quality${qs}`;
    case "match":
      return `/recommendations${qs}`;
    case "eq":
      return `/eq${qs}`;
    case "manage":
      return `/manage/jobs${qs}`;
    default:
      return null;
  }
}

export function AppProvider() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const qc = useQueryClient();

  const [theme, setTheme] = useLocal<"dark" | "light">("iemlab-theme", "dark");
  const [rig, setRig] = useLocal<Rig>("lab-rig", "711");
  const [compare, setCompare] = useLocal<string[]>("lab-compare", []);
  const [target711, change711] = useLocal<number[]>(
    "target711",
    Array(120).fill(0),
  );
  const [target5128, change5128] = useLocal<number[]>(
    "target5128",
    Array(120).fill(0),
  );
  const [paletteOpen, setPaletteOpen] = useState(false);

  const snapshotVersion = useSnapshotSync(qc);

  useEffect(() => {
    const redirectHash = () => {
      const target = legacyHashToPath(window.location.hash);
      if (target) {
        navigate(target, { replace: true });
      }
    };
    redirectHash();
    window.addEventListener("hashchange", redirectHash);
    return () => window.removeEventListener("hashchange", redirectHash);
  }, [navigate]);

  useEffect(() => {
    document.documentElement.dataset.pxMode = theme;
  }, [theme]);

  const meQuery = useQuery<{ enabled: boolean; authenticated: boolean; username?: string }>({
    queryKey: ["admin", "me"],
    queryFn: ({ signal }) => apiFetch("/admin/api/me", { signal }),
    staleTime: 15_000,
    retry: false,
  });
  const adminEnabled = Boolean(meQuery.data?.enabled);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen(true);
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        const idx = Number(e.key) - 1;
        if (idx >= 0 && idx < ALT_SHORTCUTS.length) {
          const dest = ALT_SHORTCUTS[idx];
          if (dest.startsWith("/manage") && !adminEnabled) return;
          e.preventDefault();
          navigate(dest);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate, adminEnabled]);

  const needFullLibrary =
    !isSnapshotMode() ||
    paletteOpen ||
    (pathname !== "/" && pathname !== "/overview");

  const libQuery = useQuery<Library>({
    queryKey: ["library", rig],
    queryFn: ({ signal }) =>
      apiFetch<Library>(`/api/v1/library?rig=${rig}`, { signal }),
    staleTime: Infinity,
    enabled: needFullLibrary,
  });

  const lib = libQuery.data;
  const models = useMemo(
    () => lib?.models.filter((m): m is Measured => !!m.curve) ?? [],
    [lib],
  );
  const byID = useMemo(
    () => new Map(lib?.models.map((m) => [m.id, m]) ?? []),
    [lib],
  );
  const signatures = useMemo(() => {
    const map = new Map<string, TuningSignature>();
    if (!lib) return map;
    for (const m of lib.models) {
      map.set(m.id, classifyTuning(m.bands, lib.reference, "catalog").signature);
    }
    return map;
  }, [lib]);

  const labValue = useMemo(
    () =>
      lib
        ? {
            lib,
            models,
            byID,
            signatures,
            compare,
            setCompare,
            target: rig === "711" ? target711 : target5128,
            setTarget: rig === "711" ? change711 : change5128,
          }
        : null,
    [lib, models, byID, signatures, compare, setCompare, rig, target711, target5128, change711, change5128],
  );

  return (
    <AppContext.Provider
      value={{
        rig,
        setRig,
        theme,
        setTheme,
        compare,
        setCompare,
        target711,
        change711,
        target5128,
        change5128,
        snapshotVersion,
        adminEnabled,
        openPalette: () => setPaletteOpen(true),
      }}
    >
      <Context.Provider value={labValue}>
        <Outlet />

        <CommandPalette
          open={paletteOpen}
          onClose={() => setPaletteOpen(false)}
          models={lib?.models ?? []}
        />

        <ScrollRestoration />
      </Context.Provider>
    </AppContext.Provider>
  );
}

export function WorkspaceShell() {
  const { theme, setTheme, compare, openPalette } = React.useContext(AppContext)!;
  const [railCollapsed, setRailCollapsed] = useLocal<boolean>(
    "iemlab-rail-collapsed",
    false,
  );
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div
      className="workspace grid grid-cols-1 grid-rows-[auto_minmax(0,1fr)] lg:grid-rows-none lg:grid-cols-[240px_minmax(0,1fr)] data-[rail-collapsed=true]:lg:grid-cols-[45px_minmax(0,1fr)] min-h-screen bg-canvas text-fg"
      data-rail-collapsed={railCollapsed ? "true" : undefined}
    >
      <MobileBar
        onOpenMenu={() => setMobileOpen(true)}
        onOpenPalette={openPalette}
      />

      <Sidebar
        compareCount={compare.length}
        theme={theme}
        onToggleTheme={() => setTheme(theme === "dark" ? "light" : "dark")}
        onOpenPalette={openPalette}
        collapsed={railCollapsed}
        onToggleCollapse={() => setRailCollapsed(!railCollapsed)}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
      />

      <main className="min-w-0 w-full m-0 p-0">
        <ErrorBoundary>
          <Outlet />
        </ErrorBoundary>
      </main>
    </div>
  );
}

export function AppShell() {
  return <AppProvider />;
}
