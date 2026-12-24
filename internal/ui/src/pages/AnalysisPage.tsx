import React, { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { apiFetch, fmtInt, fmtPrice, pct, toast } from "../lib/api";
import { Chart, frequencyCurveOption, histogramOption, scatterOption } from "../components/Plot";
import { describePriceTier, describeSpread } from "../lib/tuning";
import { PxSelect } from "../components/px/PxSelect";
import { PxCombobox } from "../components/px/PxCombobox";
import { PxNumberField } from "../components/px/PxNumberField";
import {
  Button,
  ErrorState,
  FilterActions,
  FilterBar,
  FormField,
  Grid,
  HelpTip,
  INPUT_FLUSH,
  LoadingState,
  PageHeader,
  Panel,
  PanelLink,
  StatGrid,
  TD_CLASS,
  TH_CLASS,
  TableWrap,
  Toolbar,
  cn,
} from "../components/ui";
import { download, useLocal } from "../model";

export interface AnalyticsResponse {
  generated_at: string;
  snapshot: { version: number };
  filters: {
    rig: string;
    brands: string[];
    min_price: number | null;
    max_price: number | null;
    min_sources: number;
  };
  summary: {
    iems: number;
    brands: number;
    measured_iems: number;
    sources: number;
    recordings: number;
    priced_iems: number;
    avg_price_usd: number | null;
    median_price_usd: number | null;
    price_histogram: { label: string; count: number }[];
    source_histogram: { label: string; count: number }[];
    top_brands: {
      brand: string;
      brand_key: string;
      iem_count: number;
      measured: number;
      sources: number;
      avg_price: number | null;
    }[];
    rigs: {
      rig: string;
      iem_count: number;
      repeated: number;
      measurement_count: number;
      avg_spread_db: number;
      avg_sources: number;
      curve: { frequency_hz: number; mean_db: number; p25_db: number; p75_db: number }[];
    }[];
  };
  similarity: {
    edges: number;
    avg_distance_db: number;
    median_distance_db: number;
    histogram: { label: string; count: number }[];
  };
  price_matches: {
    rig: string;
    model: string;
    alternative: string;
    price: number;
    alternative_price: number;
    distance_db: number;
  }[];
  profiles: {
    rig: string;
    models: number;
    repeated: number;
    median_spread_db: number | null;
    p90_spread_db: number | null;
    bands: {
      low_hz: number;
      high_hz: number;
      median_db: number;
      catalog_db: number;
      p25_db: number;
      p75_db: number;
    }[];
    tiers: {
      label: string;
      models: number;
      repeated: number;
      median_spread_db: number | null;
      levels_db: number[];
    }[];
    widest: { model: string; recordings: number; spread_db: number }[];
  }[];
  spread_histogram: Record<string, { label: string; count: number }[]>;
  scatter: {
    id: string;
    brand: string;
    name: string;
    price: number | null;
    sources: number;
    measurements: number;
    spread_711: number | null;
    spread_5128: number | null;
  }[];
  brands: { brand_key: string; brand: string; iems: number }[];
  sources: {
    id: number;
    username: string;
    name: string;
    rig: string;
    iem_count: number;
    measurements: number;
  }[];
  quality: {
    configured_iems: number;
    selected_iems: number;
    recordings_total: number;
    issues: number;
  };
}

export function buildAnalyticsQS(params: URLSearchParams): string {
  const out = new URLSearchParams();
  const rig = params.get("rig");
  if (rig === "711" || rig === "5128") out.set("rig", rig);
  for (const b of params.getAll("brand")) {
    if (b) out.append("brand", b);
  }
  for (const k of ["min_price", "max_price", "min_sources"]) {
    const v = params.get(k);
    if (v && /^\d+(\.\d+)?$/.test(v)) out.set(k, v);
  }
  const s = out.toString();
  return s ? `?${s}` : "";
}

export function AnalysisPage() {
  const [params, setParams] = useSearchParams();
  const [presets, savePresets] = useLocal<[string, string][]>("lab-presets", []);
  const [presetName, setPresetName] = useState("");
  const [selectedPreset, setSelectedPreset] = useState("");
  const [showPresets, setShowPresets] = useState(false);

  const qs = buildAnalyticsQS(params);
  const rig = params.get("rig") || "";
  const brands = params.getAll("brand").filter(Boolean);
  const minPrice = params.get("min_price") || "";
  const maxPrice = params.get("max_price") || "";
  const minSources = params.get("min_sources") || "";

  const query = useQuery<AnalyticsResponse>({
    queryKey: ["analytics", qs],
    queryFn: ({ signal }) =>
      apiFetch<AnalyticsResponse>(`/api/v1/analytics${qs}`, { signal }),
    staleTime: Infinity,
  });

  const patchParam = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next, { replace: true });
  };

  const addBrand = (key: string) => {
    if (!key || brands.includes(key)) return;
    const next = new URLSearchParams(params);
    next.append("brand", key);
    setParams(next, { replace: true });
  };

  const removeBrand = (key: string) => {
    const next = new URLSearchParams(params);
    const keep = next.getAll("brand").filter((b) => b !== key);
    next.delete("brand");
    for (const b of keep) next.append("brand", b);
    setParams(next, { replace: true });
  };

  const brandOptions = useMemo(
    () =>
      (query.data?.brands || []).map((b) => ({
        value: b.brand_key,
        label: b.brand,
        meta: `${b.iems}`,
      })),
    [query.data?.brands],
  );

  const brandNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of query.data?.brands || []) map.set(b.brand_key, b.brand);
    return map;
  }, [query.data?.brands]);

  const d = query.data;
  const s = d?.summary;

  const topSources = d
    ? [...d.sources].sort((a, b) => b.measurements - a.measurements).slice(0, 8)
    : [];
  const widest = d
    ? d.profiles
        .flatMap((p) => p.widest.map((w) => ({ ...w, rig: p.rig })))
        .sort((a, b) => b.spread_db - a.spread_db)
        .slice(0, 8)
    : [];

  return (
    <section id="view-analysis" className="min-w-0">
      <PageHeader title="Catalog analysis">
        <Button
          flush
          variant={showPresets ? "primary" : "secondary"}
          onClick={() => setShowPresets((v) => !v)}
        >
          Presets
        </Button>
        <Button
          flush
          variant="secondary"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(window.location.href);
              toast("Analysis link copied", "Includes active filters.", "success");
            } catch {
              toast("Copy from address bar", "Clipboard unavailable.", "warning");
            }
          }}
        >
          Copy link
        </Button>
        <Button
          flush
          variant="secondary"
          disabled={!d}
          onClick={() => {
            if (!d) return;
            download(
              `analysis-v${d.snapshot.version}.json`,
              JSON.stringify(d, null, 2),
              "application/json",
            );
          }}
        >
          Export JSON
        </Button>
      </PageHeader>

      <FilterBar desktopCols={7}>
        <FormField label="Rig" htmlFor="an-rig">
          <PxSelect
            id="an-rig"
            value={rig}
            onChange={(v) => patchParam({ rig: v || null })}
            options={[
              { value: "", label: "All rigs" },
              { value: "711", label: "711 coupler" },
              { value: "5128", label: "B&K 5128" },
            ]}
          />
        </FormField>

        <div className="sm:col-span-2 flex flex-col bg-surface min-w-0">
          <PxCombobox
            id="an-brand"
            label="Brand"
            placeholder="All brands - search…"
            clearOnSelect={brands.length > 1}
            value={brands.length === 1 ? brands[0] : ""}
            selectedLabel={
              brands.length === 1 ? brandNameMap.get(brands[0]) || brands[0] : ""
            }
            options={brandOptions}
            onSelect={(key) => {
              if (brands.length <= 1) {
                const next = new URLSearchParams(params);
                next.delete("brand");
                next.append("brand", key);
                setParams(next, { replace: true });
              } else {
                addBrand(key);
              }
            }}
            onClear={() => {
              const next = new URLSearchParams(params);
              next.delete("brand");
              setParams(next, { replace: true });
            }}
            emptyText="No matching brands."
          />
        </div>

        <FormField label="Min price" htmlFor="an-min-price">
          <PxNumberField
            id="an-min-price"
            min={0}
            step={1}
            unit="USD"
            value={minPrice}
            onChange={(v) => patchParam({ min_price: v || null })}
          />
        </FormField>

        <FormField label="Max price" htmlFor="an-max-price">
          <PxNumberField
            id="an-max-price"
            min={0}
            step={1}
            unit="USD"
            value={maxPrice}
            onChange={(v) => patchParam({ max_price: v || null })}
          />
        </FormField>

        <FormField label="Min sources" htmlFor="an-min-sources">
          <PxNumberField
            id="an-min-sources"
            min={0}
            step={1}
            value={minSources}
            onChange={(v) => patchParam({ min_sources: v || null })}
          />
        </FormField>

        <FilterActions>
          <Button
            flush
            variant="secondary"
            onClick={() => setParams(new URLSearchParams(), { replace: true })}
          >
            Reset
          </Button>
        </FilterActions>
      </FilterBar>

      {brands.length > 1 && (
        <div className="flex flex-wrap gap-px bg-edge border-b border-edge">
          {brands.map((k) => (
            <button
              key={k}
              type="button"
              className="inline-flex items-center gap-2 px-3 py-2 bg-surface hover:bg-surface-2 text-[12px] text-fg border-0 cursor-pointer"
              onClick={() => removeBrand(k)}
            >
              <span>{brandNameMap.get(k) || k}</span>
              <span className="text-muted" aria-hidden="true">×</span>
            </button>
          ))}
        </div>
      )}

      {showPresets && (
        <Toolbar>
          <div className="flex items-stretch divide-x divide-edge min-w-0 lg:border-r border-edge">
            <div className="flex-1 lg:flex-none min-w-[200px] flex">
              <PxSelect
                inline
                ariaLabel="Saved filters"
                value={selectedPreset}
                placeholder="Saved filters"
                onChange={(v) => {
                  setSelectedPreset(v);
                  const found = presets.find(([name]) => name === v);
                  if (found) {
                    setParams(new URLSearchParams(found[1].replace(/^\?/, "")), {
                      replace: true,
                    });
                  }
                }}
                options={[
                  { value: "", label: "Saved filters" },
                  ...presets.map(([name]) => ({ value: name, label: name })),
                ]}
              />
            </div>
            {selectedPreset && (
              <Button
                flush
                variant="danger"
                onClick={() => {
                  savePresets(presets.filter(([n]) => n !== selectedPreset));
                  setSelectedPreset("");
                }}
              >
                Remove
              </Button>
            )}
          </div>

          <form
            className="flex items-stretch divide-x divide-edge border-t lg:border-t-0 lg:border-l border-edge min-w-0"
            onSubmit={(e) => {
              e.preventDefault();
              const n = presetName.trim();
              if (!n) return;
              if (presets.some(([k]) => k === n)) {
                toast("Name exists", "Choose a different preset name.", "warning");
                return;
              }
              savePresets([...presets, [n, qs]]);
              setPresetName("");
              setSelectedPreset(n);
              toast("Filter preset saved", n, "success");
            }}
          >
            <input
              className={cn(INPUT_FLUSH, "flex-1 min-w-[180px]")}
              aria-label="Filter preset name"
              placeholder="Name these filters"
              maxLength={45}
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
            />
            <Button type="submit" flush variant="secondary" disabled={!presetName.trim()}>
              Save filters
            </Button>
          </form>
        </Toolbar>
      )}

      {query.isLoading ? (
        <LoadingState label="Computing analytics…" />
      ) : query.error || !d || !s ? (
        <ErrorState
          message={(query.error as Error)?.message || "Unable to compute analytics"}
          onRetry={() => query.refetch()}
        />
      ) : (
        <div id="analysis-results">
          <StatGrid
            items={[
              {
                label: "Matching models",
                value: fmtInt(s.iems),
                color: "var(--px-accent)",
                foot: (
                  <>
                    <b>{fmtInt(s.brands)}</b> brands
                  </>
                ),
              },
              {
                label: "Measured",
                value: fmtInt(s.measured_iems),
                color: "var(--px-success)",
                foot: (
                  <>
                    <b>{pct(s.measured_iems, s.iems)}%</b> coverage
                  </>
                ),
              },
              {
                label: "Median price",
                value: fmtPrice(s.median_price_usd),
                color: "var(--px-warning)",
                foot: (
                  <>
                    avg <b>{fmtPrice(s.avg_price_usd)}</b>
                  </>
                ),
              },
              {
                label: (
                  <>
                    Median tuning gap{" "}
                    <HelpTip topic="glossary" anchor="tuning-distance" label="tuning distance" />
                  </>
                ),
                value: d.similarity.edges ? `${d.similarity.median_distance_db.toFixed(2)} dB` : "-",
                color: "var(--px-accent)",
                foot: (
                  <>
                    <b>{fmtInt(d.similarity.edges)}</b> neighbor pairs
                  </>
                ),
              },
            ]}
          />

          {d.profiles.map((p) => {
            const rigCurve = s.rigs.find((r) => r.rig === p.rig);
            const catalogRef = p.bands.map((b) => b.catalog_db);
            return (
              <Panel
                key={p.rig}
                flush
                title={
                  <>
                    {p.rig} coupler profile{" "}
                    <span className="text-muted font-mono text-[11px]">
                      ({fmtInt(p.models)} models)
                    </span>
                  </>
                }
                actions={
                  <>
                    <PanelLink to={`/analysis/tuning${qs}`}>Tuning signatures →</PanelLink>
                    <PanelLink to={`/analysis/frequency-response${qs}`}>View details →</PanelLink>
                  </>
                }
              >
                <p className="m-0 px-4 py-3 text-[13px] text-muted border-b border-edge">
                  {describeSpread(p.repeated, p.median_spread_db, p.p90_spread_db)}
                </p>
                {rigCurve && rigCurve.curve.length > 0 && (
                  <div className="p-4 border-b border-edge">
                    <Chart
                      compact
                      ariaLabel={`${p.rig} frequency response median and quartiles`}
                      options={frequencyCurveOption(rigCurve.curve)}
                    />
                  </div>
                )}
                <TableWrap ariaLabel={`${p.rig} price tier summary`} className="border-b-0">
                  <table className="w-full border-collapse">
                    <thead>
                      <tr>
                        <th className={TH_CLASS}>Price tier</th>
                        <th className={cn(TH_CLASS, "text-right")}>Models</th>
                        <th className={cn(TH_CLASS, "text-right")}>Median spread</th>
                        <th className={TH_CLASS}>Summary</th>
                      </tr>
                    </thead>
                    <tbody>
                      {p.tiers.map((t) => (
                        <tr key={t.label} className="hover:bg-surface-2/60">
                          <td className={TD_CLASS}>
                            <strong>{t.label}</strong>
                          </td>
                          <td className={cn(TD_CLASS, "text-right tabular-nums whitespace-nowrap")}>
                            {fmtInt(t.models)}
                          </td>
                          <td className={cn(TD_CLASS, "text-right tabular-nums whitespace-nowrap")}>
                            {t.median_spread_db != null ? `${t.median_spread_db.toFixed(2)} dB` : "-"}
                          </td>
                          <td className={cn(TD_CLASS, "text-muted font-mono text-[11px]")}>
                            {describePriceTier(t.label, t.models, t.levels_db, catalogRef)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </TableWrap>
              </Panel>
            );
          })}

          <Grid cols={2}>
            <Panel
              title="Lower-priced alternatives"
              flush
              actions={<PanelLink to={`/analysis/alternatives${qs}`}>View all →</PanelLink>}
            >
              <TableWrap ariaLabel="Lower-priced alternatives" className="border-b-0">
                <table className="w-full border-collapse">
                  <thead>
                    <tr>
                      <th className={TH_CLASS}>Model</th>
                      <th className={TH_CLASS}>Alternative</th>
                      <th className={cn(TH_CLASS, "text-right")}>Price</th>
                      <th className={cn(TH_CLASS, "text-right")}>Gap</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.price_matches.length ? (
                      d.price_matches.map((m, i) => (
                        <tr key={`${m.model}-${m.alternative}-${i}`} className="hover:bg-surface-2/60">
                          <td className={TD_CLASS}>{m.model}</td>
                          <td className={TD_CLASS}>{m.alternative}</td>
                          <td className={cn(TD_CLASS, "text-right tabular-nums whitespace-nowrap")}>
                            {fmtPrice(m.price)} → {fmtPrice(m.alternative_price)}
                          </td>
                          <td className={cn(TD_CLASS, "text-right tabular-nums whitespace-nowrap")}>
                            {m.distance_db.toFixed(2)} dB
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan={4} className={cn(TD_CLASS, "text-muted")}>
                          No qualifying lower-priced matches for current filters.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </TableWrap>
            </Panel>

            <Panel
              title="Top brands"
              flush
              actions={<PanelLink to={`/analysis/brands${qs}`}>View all →</PanelLink>}
            >
              <TableWrap ariaLabel="Top brands" className="border-b-0">
                <table className="w-full border-collapse">
                  <thead>
                    <tr>
                      <th className={TH_CLASS}>Brand</th>
                      <th className={cn(TH_CLASS, "text-right")}>Models</th>
                      <th className={cn(TH_CLASS, "text-right")}>Measured</th>
                      <th className={cn(TH_CLASS, "text-right")}>Avg price</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.top_brands.slice(0, 8).map((b) => (
                      <tr key={b.brand_key} className="hover:bg-surface-2/60">
                        <td className={TD_CLASS}>
                          <strong>{b.brand}</strong>
                        </td>
                        <td className={cn(TD_CLASS, "text-right tabular-nums whitespace-nowrap")}>
                          {fmtInt(b.iem_count)}
                        </td>
                        <td className={cn(TD_CLASS, "text-right tabular-nums whitespace-nowrap")}>
                          {fmtInt(b.measured)}
                        </td>
                        <td className={cn(TD_CLASS, "text-right tabular-nums whitespace-nowrap")}>
                          {fmtPrice(b.avg_price)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            </Panel>
          </Grid>

          <Grid cols={2}>
            <Panel
              title="Top sources"
              flush
              actions={<PanelLink to={`/analysis/sources${qs}`}>View all →</PanelLink>}
            >
              <TableWrap ariaLabel="Top sources" className="border-b-0">
                <table className="w-full border-collapse">
                  <thead>
                    <tr>
                      <th className={TH_CLASS}>Source</th>
                      <th className={TH_CLASS}>Rig</th>
                      <th className={cn(TH_CLASS, "text-right")}>Models</th>
                      <th className={cn(TH_CLASS, "text-right")}>Measurements</th>
                    </tr>
                  </thead>
                  <tbody>
                    {topSources.length ? (
                      topSources.map((src) => (
                        <tr key={src.id} className="hover:bg-surface-2/60">
                          <td className={TD_CLASS}>
                            <strong>{src.name || src.username}</strong>
                          </td>
                          <td className={TD_CLASS}>{src.rig}</td>
                          <td className={cn(TD_CLASS, "text-right tabular-nums whitespace-nowrap")}>
                            {fmtInt(src.iem_count)}
                          </td>
                          <td className={cn(TD_CLASS, "text-right tabular-nums whitespace-nowrap")}>
                            {fmtInt(src.measurements)}
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan={4} className={cn(TD_CLASS, "text-muted")}>
                          No sources match the current filters.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </TableWrap>
            </Panel>

            <Panel
              title="Outliers"
              flush
              actions={<PanelLink to={`/analysis/outliers${qs}`}>View all →</PanelLink>}
            >
              <TableWrap ariaLabel="Outliers" className="border-b-0">
                <table className="w-full border-collapse">
                  <thead>
                    <tr>
                      <th className={TH_CLASS}>Model</th>
                      <th className={TH_CLASS}>Rig</th>
                      <th className={cn(TH_CLASS, "text-right")}>Recordings</th>
                      <th className={cn(TH_CLASS, "text-right")}>Spread</th>
                    </tr>
                  </thead>
                  <tbody>
                    {widest.length ? (
                      widest.map((w) => (
                        <tr key={`${w.rig}-${w.model}`} className="hover:bg-surface-2/60">
                          <td className={TD_CLASS}>{w.model}</td>
                          <td className={TD_CLASS}>{w.rig}</td>
                          <td className={cn(TD_CLASS, "text-right tabular-nums whitespace-nowrap")}>
                            {fmtInt(w.recordings)}
                          </td>
                          <td className={cn(TD_CLASS, "text-right tabular-nums whitespace-nowrap")}>
                            {w.spread_db.toFixed(2)} dB
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan={4} className={cn(TD_CLASS, "text-muted")}>
                          No outliers flagged for the current filters.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </TableWrap>
            </Panel>
          </Grid>

          <Grid cols={2}>
            <Panel
              title="Price distribution"
              actions={
                <>
                  <PanelLink to={`/analysis/price${qs}`}>Price analysis →</PanelLink>
                  <PanelLink to={`/analysis/distributions${qs}`}>Distributions →</PanelLink>
                </>
              }
            >
              <Chart
                compact
                ariaLabel="Filtered price distribution"
                options={histogramOption(s.price_histogram, "#e59a39")}
              />
            </Panel>

            <Panel
              title="Price vs. recording spread"
              actions={<PanelLink to={`/analysis/spread${qs}`}>View all →</PanelLink>}
            >
              <Chart
                compact
                ariaLabel="Price versus recording spread"
                options={scatterOption(
                  d.scatter
                    .filter(
                      (pt) =>
                        pt.price &&
                        pt.price > 0 &&
                        (pt.spread_711 != null || pt.spread_5128 != null),
                    )
                    .map((pt) => ({
                      name: `${pt.brand} ${pt.name}`,
                      value: [pt.price!, pt.spread_711 ?? pt.spread_5128 ?? 0] as [number, number],
                    })),
                  "USD",
                  "Spread dB",
                  (v: number) => `$${v}`,
                  (name: string, val: number[]) =>
                    `${name}\n${fmtPrice(val[0])} · ${val[1].toFixed(2)} dB`,
                )}
              />
            </Panel>
          </Grid>
        </div>
      )}
    </section>
  );
}
