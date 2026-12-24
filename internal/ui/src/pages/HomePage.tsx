import React, { useContext, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { apiFetch, fmtInt, fmtPrice, pct } from "../lib/api";
import { isSnapshotMode } from "../lib/snapshotMode";
import { classifyTuning } from "../lib/tuning";
import {
  Context,
  Library,
  Measured,
  colors,
  db,
  full,
  price,
  useApp,
} from "../model";
import { Chart } from "../components/Plot";
import { BrandMark } from "../components/BrandMark";
import { ActionLink, StatGrid, cn } from "../components/ui";
import { Compass } from "pixelarticons/react/Compass.js";
import { AudioWaveform } from "pixelarticons/react/AudioWaveform.js";
import { ChartColumnDecreasing } from "pixelarticons/react/ChartColumnDecreasing.js";
import { Map as NavMap } from "pixelarticons/react/Map.js";
import { CheckDouble } from "pixelarticons/react/CheckDouble.js";
import { SlidersHorizontal } from "pixelarticons/react/SlidersHorizontal.js";
import { Moon } from "pixelarticons/react/Moon.js";
import { Sun } from "pixelarticons/react/Sun.js";

interface DashboardSummary {
  snapshot: { version: number; generated_at: string };
  summary: {
    iems: number;
    brands: number;
    measured_iems: number;
    sources: number;
    recordings: number;
    consensus_711: number;
    consensus_5128: number;
    avg_price_usd: number | null;
    median_price_usd: number | null;
  };
  quality: {
    recordings: number;
    normalized: number;
    normalized_pct: number;
    total_points: number;
    avg_points: number;
  };
}

interface PresetDef {
  id: string;
  label: string;
  matchers: string[];
}

const PRESETS: PresetDef[] = [
  {
    id: "neutral-vs-v",
    label: "Reference benchmarks",
    matchers: ["truthear/hexa", "moondrop/blessing 3", "sennheiser/ie600"],
  },
  {
    id: "budget-legends",
    label: "Under $100",
    matchers: ["truthear/gate", "kiwi ears/cadenza", "truthear/pure"],
  },
  {
    id: "planar-hybrid",
    label: "Planar vs. hybrid",
    matchers: ["7hz/timeless", "letshuoer/s12", "thieaudio/hype 4"],
  },
];

function matchModels(models: Measured[], matchers: string[]): Measured[] {
  const chosen: Measured[] = [];
  const used = new Set<string>();
  for (const term of matchers) {
    const found = models.find((m) => {
      if (used.has(m.id)) return false;
      const hay = `${m.id} ${full(m)}`.toLowerCase();
      return hay.includes(term);
    });
    if (found) {
      used.add(found.id);
      chosen.push(found);
    }
  }
  if (chosen.length >= 2) return chosen;
  const fallback = [...models].sort((a, b) => b.sources - a.sources || b.recordings - a.recordings);
  for (const m of fallback) {
    if (chosen.length >= 3) break;
    if (!used.has(m.id)) {
      used.add(m.id);
      chosen.push(m);
    }
  }
  return chosen;
}

const CAPABILITIES = [
  {
    title: "Explorer",
    icon: Compass,
    description: "Filter curves by brand, price, signature, rig, and recordings.",
  },
  {
    title: "Compare",
    icon: AudioWaveform,
    description: "Overlay up to six models with smoothing and difference plots.",
  },
  {
    title: "Analysis",
    icon: ChartColumnDecreasing,
    description: "Inspect prices, band medians, outliers, and cheaper matches.",
  },
  {
    title: "Tuning map",
    icon: NavMap,
    description: "Explore PCA clusters, brand profiles, and rig correlation.",
  },
  {
    title: "Quality",
    icon: CheckDouble,
    description: "Audit channel balance, source residuals, and confidence tiers.",
  },
  {
    title: "Parametric EQ",
    icon: SlidersHorizontal,
    description: "Fit biquad filters to any target with APO export.",
  },
];

export function HomePage() {
  const { theme, setTheme } = useApp();
  const lab = useContext(Context);
  const [presetId, setPresetId] = useState<string>(PRESETS[0].id);
  const snapshot = isSnapshotMode();

  const dashQuery = useQuery<DashboardSummary>({
    queryKey: ["dashboard"],
    queryFn: ({ signal }) => apiFetch<DashboardSummary>("/api/v1/dashboard", { signal }),
    staleTime: Infinity,
  });

  const lab711 = lab?.lib.rig === "711" ? lab.lib : undefined;
  const heroQuery = useQuery<Library>({
    queryKey: snapshot ? ["featured", "711"] : ["library", "711"],
    queryFn: ({ signal }) =>
      apiFetch<Library>(snapshot ? "/api/v1/featured?rig=711" : "/api/v1/library?rig=711", {
        signal,
      }),
    staleTime: Infinity,
    enabled: !lab711,
  });

  const heroLib = lab711 ?? heroQuery.data;
  const heroPool = useMemo(
    () => heroLib?.models.filter((m): m is Measured => !!m.curve) ?? [],
    [heroLib],
  );

  const activePreset = PRESETS.find((p) => p.id === presetId) ?? PRESETS[0];

  const heroModels = useMemo(() => {
    if (!heroPool.length) return [];
    return matchModels(heroPool, activePreset.matchers);
  }, [heroPool, activePreset]);

  const chartOption = useMemo(() => {
    if (!heroLib || !heroModels.length) return null;
    const hz = heroLib.hz;
    return {
      grid: { left: 48, right: 20, top: 44, bottom: 42 },
      legend: {
        type: "scroll",
        top: 8,
        left: 48,
        right: 16,
        itemWidth: 16,
        itemHeight: 3,
        textStyle: { fontSize: 11, fontFamily: "Departure Mono, monospace" },
      },
      tooltip: {
        trigger: "axis",
        confine: true,
        axisPointer: { type: "line" },
      },
      xAxis: {
        type: "log",
        min: 20,
        max: 20000,
        axisLabel: {
          fontFamily: "Departure Mono, monospace",
          fontSize: 10.5,
          formatter: (v: number) => (v >= 1000 ? `${v / 1000}k` : String(v)),
        },
        splitLine: { show: true },
      },
      yAxis: {
        type: "value",
        min: -16,
        max: 16,
        interval: 4,
        axisLabel: {
          fontFamily: "Departure Mono, monospace",
          fontSize: 10.5,
          formatter: (v: number) => `${v > 0 ? "+" : ""}${v}`,
        },
        splitLine: { show: true },
      },
      series: heroModels.map((m, i) => ({
        name: full(m),
        type: "line",
        showSymbol: false,
        smooth: 0.15,
        lineStyle: { width: 2.25, color: colors[i % colors.length] },
        itemStyle: { color: colors[i % colors.length] },
        data: hz.map((f, j) => [f, m.curve[j]]),
      })),
    };
  }, [heroLib, heroModels]);

  const d = dashQuery.data;
  const s = d?.summary;
  const q = d?.quality;

  return (
    <div id="view-home" className="min-h-screen bg-canvas text-fg flex flex-col">
      <header className="sticky top-0 z-30 bg-surface border-b border-edge">
        <div className="flex items-stretch justify-between h-[55px]">
          <Link
            to="/"
            className="flex items-center text-fg no-underline hover:no-underline border-r border-edge min-w-0"
          >
            <span className="inline-grid place-items-center w-[44px] h-[55px] flex-none">
              <BrandMark size={24} />
            </span>
            <span className="flex flex-col min-w-0 pr-4">
              <span className="font-display text-[14px] leading-none tracking-[0.01em] whitespace-nowrap">
                Measurements
              </span>
              {snapshot && (
                <span className="mt-1 font-mono text-[9.5px] leading-none tracking-[0.08em] uppercase text-accent">
                  Snapshot
                </span>
              )}
            </span>
          </Link>

          <div className="flex items-stretch divide-x divide-edge border-l border-edge ml-auto flex-none">
            <button
              type="button"
              aria-label="Change theme"
              title={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
              className="inline-grid place-items-center w-11 sm:w-14 min-h-[55px] border-0 bg-transparent hover:bg-surface-2 text-fg cursor-pointer transition-colors"
            >
              {theme === "dark" ? (
                <Sun width={18} height={18} aria-hidden />
              ) : (
                <Moon width={18} height={18} aria-hidden />
              )}
            </button>
            <ActionLink
              flush
              variant="primary"
              to="/overview"
              className="px-3 sm:px-5 min-h-[55px] text-[11.5px] sm:text-[12px] whitespace-nowrap"
            >
              <span className="sm:hidden">Dashboard →</span>
              <span className="hidden sm:inline">Open dashboard →</span>
            </ActionLink>
          </div>
        </div>
      </header>

      <main className="flex-1 min-w-0">
        <section className="grid grid-cols-1 lg:grid-cols-12 border-b border-edge bg-surface">
          <div className="lg:col-span-5 flex flex-col justify-between min-w-0">
            <div className="p-6 sm:p-8 lg:p-12 flex flex-col gap-5">
              <h1 className="m-0 font-display font-normal text-[clamp(1.75rem,3.4vw,2.75rem)] leading-[1.08] tracking-[-0.02em] text-fg [text-wrap:balance]">
                Every IEM, measured and compared.
              </h1>
              <p className="m-0 text-[15.5px] leading-[1.6] text-muted max-w-[46ch]">
                Consensus frequency responses across 711 and 5128 couplers, quality audits,
                tuning clusters, and parametric EQ.
              </p>
            </div>

            <div className="mt-auto border-t border-edge">
              <ActionLink
                flush
                variant="primary"
                to="/overview"
                className="w-full min-h-12 text-[13px]"
              >
                Enter dashboard →
              </ActionLink>
            </div>
          </div>

          <div className="lg:col-span-7 flex flex-col min-w-0 border-t lg:border-t-0 lg:border-l border-edge bg-surface">
            <div className="flex items-stretch min-h-11 bg-surface-2 border-b border-edge">
              <div
                role="tablist"
                aria-label="Comparison presets"
                className="flex items-stretch overflow-x-auto divide-x divide-edge min-w-0 flex-1"
              >
                {PRESETS.map((p) => {
                  const active = p.id === activePreset.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setPresetId(p.id)}
                      className={cn(
                        "px-3.5 min-h-11 text-left border-0 cursor-pointer transition-colors font-meta text-[11.5px] whitespace-nowrap",
                        active
                          ? "bg-surface text-accent shadow-[inset_0_-2px_var(--px-accent)]"
                          : "bg-transparent text-muted hover:bg-surface-2 hover:text-fg",
                      )}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex-1 min-h-[300px] sm:min-h-[360px] flex flex-col justify-center bg-surface">
              {chartOption ? (
                <Chart
                  className="h-[300px] sm:h-[360px] border-b-0"
                  ariaLabel={`${activePreset.label} frequency response comparison on 711 rig`}
                  options={chartOption}
                />
              ) : (
                <div className="h-[300px] sm:h-[360px] grid place-items-center font-mono text-[12px] text-muted">
                  Loading curves…
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-px bg-edge border-t border-edge">
              {heroModels.map((m, i) => {
                const sig = heroLib
                  ? classifyTuning(m.bands, heroLib.reference, "catalog").signature
                  : "—";
                return (
                  <div
                    key={m.id}
                    className="bg-surface px-4 py-3 flex flex-col gap-1 min-w-0"
                  >
                    <span className="flex items-center gap-2 text-[12.5px] font-medium text-fg truncate">
                      <span
                        className="inline-block w-2.5 h-2.5 flex-none"
                        style={{ backgroundColor: colors[i % colors.length] }}
                        aria-hidden="true"
                      />
                      <span className="truncate">{full(m)}</span>
                    </span>
                    <span className="flex items-center justify-between gap-2 font-mono text-[11px] text-muted tabular-nums">
                      <span>{sig}</span>
                      <span>
                        {price(m.price)} · {db(m.spread)}
                      </span>
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        <StatGrid
          items={[
            {
              label: "Catalog models",
              value: s ? fmtInt(s.iems) : "—",
              color: "var(--px-accent)",
              foot: s ? (
                <>
                  <b>{fmtInt(s.brands)}</b> brands
                </>
              ) : (
                "—"
              ),
            },
            {
              label: "Measured models",
              value: s ? fmtInt(s.measured_iems) : "—",
              color: "var(--px-success)",
              foot: s ? (
                <>
                  <b>{fmtInt(s.consensus_711)}</b> 711 · <b>{fmtInt(s.consensus_5128)}</b> 5128
                </>
              ) : (
                "—"
              ),
            },
            {
              label: "Sources",
              value: s ? fmtInt(s.sources) : "—",
              color: "var(--px-success)",
              foot: q ? (
                <>
                  <b>{fmtInt(q.recordings)}</b> recordings
                </>
              ) : (
                "—"
              ),
            },
            {
              label: "Median price",
              value: s ? fmtPrice(s.median_price_usd) : "—",
              color: "var(--px-warning)",
              foot: s ? (
                <>
                  avg <b>{fmtPrice(s.avg_price_usd)}</b> · <b>{pct(s.measured_iems, s.iems)}%</b> measured
                </>
              ) : (
                "—"
              ),
            },
          ]}
        />

        <section aria-labelledby="home-capabilities" className="border-b border-edge">
          <div className="px-4 sm:px-6 py-3.5 bg-surface-2 border-b border-edge">
            <h2
              id="home-capabilities"
              className="m-0 font-display font-normal text-[14px] text-fg"
            >
              Capabilities
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-px bg-edge">
            {CAPABILITIES.map((cap) => {
              const Icon = cap.icon;
              return (
                <article
                  key={cap.title}
                  className="bg-surface p-6 flex flex-col gap-2.5"
                >
                  <Icon
                    width={20}
                    height={20}
                    aria-hidden
                    className="text-accent flex-none"
                  />
                  <h3 className="m-0 font-display font-normal text-[15px] text-fg">
                    {cap.title}
                  </h3>
                  <p className="m-0 text-[14px] leading-[1.5] text-muted">
                    {cap.description}
                  </p>
                </article>
              );
            })}
          </div>
        </section>
      </main>

      <footer className="mt-auto bg-surface px-4 sm:px-6 py-4 flex items-center justify-between gap-2.5">
        <BrandMark size={16} />
        <a
          href="https://github.com/pxr05/measurements"
          target="_blank"
          rel="noopener noreferrer"
          className="text-sm text-fg hover:text-accent font-semibold">
          GitHub
        </a>
      </footer>
    </div>
  );
}
