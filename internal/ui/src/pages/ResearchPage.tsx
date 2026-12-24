import React, { useDeferredValue, useMemo, useState } from "react";
import { fmtInt } from "../lib/api";
import { Chart, formatTooltipText } from "../components/Plot";
import {
  Library,
  Measured,
  ModelLink,
  RigToggle,
  average,
  bandNames,
  colors,
  csv,
  db,
  full,
  price,
  rms,
  useData,
  useLab,
} from "../model";
import { corr, diff, meanVector, project } from "../lib/metrics";
import {
  describeBrand,
  describeCluster,
  describePriceDiversity,
  describeRigCorrelation,
} from "../lib/tuning";
import { PxSelect } from "../components/px/PxSelect";
import {
  Button,
  EmptyState,
  Grid,
  HelpTip,
  INPUT_FLUSH,
  PageHeader,
  Pagination,
  Panel,
  PanelLink,
  SectionHeader,
  SimpleTable,
  StatGrid,
  TD_CLASS,
  TH_CLASS,
  TableWrap,
  Toolbar,
  cn,
} from "../components/ui";

const pct = (v: number) => (v * 100).toFixed(1) + "%";
const pearson = (x: number[], y: number[]) => corr(x, y)?.toFixed(2) ?? "-";

export type ResearchSection =
  | "hub"
  | "clusters"
  | "brand-fingerprints"
  | "price-diversity"
  | "rig-correlation";

export function ResearchPage({ section = "hub" }: { section?: ResearchSection }) {
  const { models, lib } = useLab();
  const [k, setK] = useState(5);
  const [q, setQ] = useState("");
  const [brandPage, setBrandPage] = useState(0);
  const [selected, setSelected] = useState("");
  const BRAND_PAGE_SIZE = 50;

  const showAll = section === "hub";
  const needsMap = showAll || section === "clusters";
  const needsBrands = showAll || section === "brand-fingerprints";
  const needsTiers = showAll || section === "price-diversity";
  const needsOtherRig = showAll || section === "rig-correlation";
  const deferredQ = useDeferredValue(q);

  const [other, waiting] = useData<Library>(
    needsOtherRig ? `/api/v1/library?rig=${lib.rig === "711" ? "5128" : "711"}` : "",
  );

  const map = useMemo(
    () =>
      needsMap && models.length
        ? project(
            models.map((m) => m.bands),
            k,
          )
        : null,
    [needsMap, models, k],
  );

  const brands = useMemo(() => {
    if (!needsBrands && !showAll) return [];
    const groups = new Map<string, Measured[]>();
    for (const m of models) {
      let arr = groups.get(m.brand);
      if (!arr) {
        arr = [];
        groups.set(m.brand, arr);
      }
      arr.push(m);
    }
    return [...groups]
      .sort((a, b) => b[1].length - a[1].length)
      .map(([name, list]) => ({
        name,
        n: list.length,
        bands: diff(meanVector(list.map((m) => m.bands)), lib.reference),
      }));
  }, [needsBrands, showAll, models, lib.reference]);

  const filteredBrands = useMemo(() => {
    const needle = deferredQ.toLowerCase();
    return brands.filter((b) => b.name.toLowerCase().includes(needle));
  }, [brands, deferredQ]);

  const priced = useMemo(
    () =>
      showAll || needsTiers || section === "rig-correlation"
        ? models.filter((m) => m.price != null && m.price > 0)
        : [],
    [showAll, needsTiers, section, models],
  );

  const tiers = useMemo(() => {
    if (!needsTiers || !priced.length) return [];
    const bounds = [0, 50, 150, 500, 1000];
    const buckets: Measured[][] = [[], [], [], [], []];
    for (let i = 0; i < priced.length; i++) {
      const m = priced[i];
      const p = m.price!;
      let idx = 4;
      if (p < 50) idx = 0;
      else if (p < 150) idx = 1;
      else if (p < 500) idx = 2;
      else if (p < 1000) idx = 3;
      buckets[idx].push(m);
    }

    const lowerBands: number[] = [];
    const out: { label: string; count: number; div: number; medianGap: number | null }[] = [];
    for (let t = 0; t < bounds.length; t++) {
      const list = buckets[t];
      if (!list.length) continue;
      const min = bounds[t];
      const upper = bounds[t + 1] ?? Infinity;
      let c0 = 0;
      let c1 = 0;
      let c2 = 0;
      let c3 = 0;
      let c4 = 0;
      let c5 = 0;
      for (let i = 0; i < list.length; i++) {
        const b = list[i].bands;
        c0 += b[0];
        c1 += b[1];
        c2 += b[2];
        c3 += b[3];
        c4 += b[4];
        c5 += b[5];
      }
      const inv = 1 / list.length;
      c0 *= inv;
      c1 *= inv;
      c2 *= inv;
      c3 *= inv;
      c4 *= inv;
      c5 *= inv;

      let divSum = 0;
      for (let i = 0; i < list.length; i++) {
        const b = list[i].bands;
        const d0 = b[0] - c0;
        const d1 = b[1] - c1;
        const d2 = b[2] - c2;
        const d3 = b[3] - c3;
        const d4 = b[4] - c4;
        const d5 = b[5] - c5;
        divSum += Math.sqrt((d0 * d0 + d1 * d1 + d2 * d2 + d3 * d3 + d4 * d4 + d5 * d5) / 6);
      }
      const div = divSum * inv;

      let medianGap: number | null = null;
      const lowerLen = lowerBands.length;
      if (lowerLen > 0) {
        const gaps = new Float64Array(list.length);
        for (let i = 0; i < list.length; i++) {
          const b = list[i].bands;
          const b0 = b[0];
          const b1 = b[1];
          const b2 = b[2];
          const b3 = b[3];
          const b4 = b[4];
          const b5 = b[5];
          let bestSq = Infinity;
          for (let j = 0; j < lowerLen; j += 6) {
            const d0 = b0 - lowerBands[j];
            const d1 = b1 - lowerBands[j + 1];
            const d2 = b2 - lowerBands[j + 2];
            const d3 = b3 - lowerBands[j + 3];
            const d4 = b4 - lowerBands[j + 4];
            const d5 = b5 - lowerBands[j + 5];
            const sq = d0 * d0 + d1 * d1 + d2 * d2 + d3 * d3 + d4 * d4 + d5 * d5;
            if (sq < bestSq) bestSq = sq;
          }
          gaps[i] = Math.sqrt(bestSq / 6);
        }
        gaps.sort();
        const midLo = Math.floor((gaps.length - 1) / 2);
        const midHi = Math.floor(gaps.length / 2);
        medianGap = (gaps[midLo] + gaps[midHi]) * 0.5;
      }

      for (let i = 0; i < list.length; i++) {
        const b = list[i].bands;
        lowerBands.push(b[0], b[1], b[2], b[3], b[4], b[5]);
      }

      const label =
        price(min) + " – " + (upper === Infinity ? "up" : price(upper) + " excl.");
      out.push({ label, count: list.length, div, medianGap });
    }
    return out;
  }, [needsTiers, priced]);

  const { paired, shared, rigCorrs } = useMemo(() => {
    if (!needsOtherRig || !other) {
      return {
        paired: new Map<string, number[]>(),
        shared: [] as Measured[],
        rigCorrs: bandNames.map(() => null as number | null),
      };
    }
    const p = new Map<string, number[]>();
    for (const m of other.models) {
      if (m.bands) p.set(m.id, m.bands);
    }
    const sh = models.filter((m) => p.has(m.id));
    const rc = bandNames.map((_, i) =>
      corr(
        sh.map((m) => m.bands[i]),
        sh.map((m) => p.get(m.id)![i]),
      ),
    );
    return { paired: p, shared: sh, rigCorrs: rc };
  }, [needsOtherRig, other, models]);

  const meanRigR = useMemo(() => {
    const valid = rigCorrs.filter((v): v is number => v != null);
    return valid.length ? average(valid).toFixed(2) : null;
  }, [rigCorrs]);

  const clusterSummaries = useMemo(() => {
    if (!map) return [];
    const total = Math.max(1, models.length);
    return map.centers.map((c, i) => {
      let count = 0;
      let nearest: Measured | undefined;
      let bestDist = Infinity;
      for (let j = 0; j < models.length; j++) {
        if (map.ids[j] !== i) continue;
        count++;
        const d = rms(diff(models[j].bands, c));
        if (d < bestDist) {
          bestDist = d;
          nearest = models[j];
        }
      }
      const deltas = diff(c, lib.reference);
      return {
        index: i,
        count,
        share: (count / total) * 100,
        nearest,
        deltas,
        color: colors[i % colors.length],
      };
    });
  }, [map, models, lib.reference]);

  const scatterOption = useMemo(() => {
    if (!map) return null;
    const grouped: [number, number, string, string][][] = map.centers.map(() => []);
    for (let j = 0; j < models.length; j++) {
      const cid = map.ids[j];
      const pt = map.points[j];
      grouped[cid].push([pt[0], pt[1], models[j].id, full(models[j])]);
    }
    return {
      legend: { top: 4, type: "scroll" },
      dataZoom: [
        { type: "inside", zoomOnMouseWheel: "ctrl" },
        { type: "slider", height: 18, bottom: 6 },
      ],
      tooltip: {
        trigger: "item",
        formatter: (p: { value?: [number, number, string, string] }) =>
          formatTooltipText(p.value?.[3] ?? ""),
      },
      xAxis: { name: "PC1", nameLocation: "middle", nameGap: 26 },
      yAxis: { name: "PC2" },
      series: grouped.map((data, i) => ({
        type: "scatter",
        large: true,
        largeThreshold: 500,
        progressive: 2000,
        progressiveThreshold: 1000,
        symbolSize: 5,
        emphasis: { disabled: true },
        name: `Group ${i + 1}`,
        itemStyle: { color: colors[i % colors.length], opacity: 0.72 },
        data,
      })),
    };
  }, [map, models]);

  if (needsMap && !map) {
    return (
      <section className="min-w-0">
        <PageHeader title="Tuning map" />
        <EmptyState title="No measured curves available on this rig" />
      </section>
    );
  }

  const chosen = selected ? models.find((m) => m.id === selected) : undefined;
  const maxTierDiv = Math.max(0.01, ...tiers.map((t) => t.div));
  const clampedBrandPage = Math.min(
    brandPage,
    Math.max(0, Math.ceil(filteredBrands.length / BRAND_PAGE_SIZE) - 1),
  );

  const titles: Record<ResearchSection, string> = {
    hub: "Tuning map",
    clusters: "Tuning clusters",
    "brand-fingerprints": "Brand fingerprints",
    "price-diversity": "Price and tuning diversity",
    "rig-correlation": "Rig correlation",
  };

  return (
    <section className="min-w-0">
      <PageHeader
        title={titles[section]}
        backTo={section !== "hub" ? "/research" : undefined}
        backLabel="Back to Tuning map"
      >
        <RigToggle />
      </PageHeader>

      {showAll && map && (
        <StatGrid
          items={[
            {
              label: "Measured curves",
              value: fmtInt(models.length),
              foot: (
                <>
                  <b>{lib.rig}</b> coupler
                </>
              ),
            },
            {
              label: "PCA variance",
              value: pct(map.axes[0].share + map.axes[1].share),
              color: "var(--px-accent)",
              foot: (
                <>
                  PC1 <b>{pct(map.axes[0].share)}</b> · PC2 <b>{pct(map.axes[1].share)}</b>
                </>
              ),
            },
            {
              label: "Brands indexed",
              value: fmtInt(brands.length),
              foot: (
                <>
                  <b>{fmtInt(priced.length)}</b> priced
                </>
              ),
            },
            {
              label: "Cross-rig overlap",
              value: other ? fmtInt(shared.length) : "…",
              color: "var(--px-success)",
              foot: (
                <>
                  mean r <b>{meanRigR ?? "-"}</b>
                </>
              ),
            },
          ]}
        />
      )}

      {needsMap && map && scatterOption && (
        <>
          <Toolbar>
            <div className="flex items-stretch divide-x divide-edge min-w-0 lg:border-r border-edge">
              <PxSelect
                inline
                className="flex-1 lg:flex-none"
                ariaLabel="Cluster count"
                value={String(k)}
                onChange={(v) => setK(Number(v))}
                options={[2, 3, 4, 5, 6].map((n) => ({
                  value: String(n),
                  label: `${n} groups`,
                }))}
              />
              <Button
                flush
                variant="secondary"
                onClick={() =>
                  csv("tuning-map", [
                    ["Model", "PC1", "PC2", "Group", ...bandNames],
                    ...models.map((m, i) => [
                      full(m),
                      ...map.points[i],
                      map.ids[i] + 1,
                      ...m.bands,
                    ]),
                  ])
                }
              >
                Export CSV
              </Button>
              {chosen && (
                <div className="inline-flex items-center px-3 text-[13px] truncate max-w-[260px]">
                  <ModelLink m={chosen} />
                </div>
              )}
            </div>
            <div className="flex items-stretch border-t lg:border-t-0 lg:border-l border-edge divide-x divide-edge">
              <span className="inline-flex items-center gap-1.5 px-4 min-h-[44px] font-mono text-[11px] text-muted whitespace-nowrap flex-1 lg:flex-none">
                {pct(map.axes[0].share + map.axes[1].share)} variance
                <HelpTip topic="glossary" anchor="pca" label="PCA" />
              </span>
              {showAll && (
                <PanelLink to="/research/clusters">Clusters detail →</PanelLink>
              )}
            </div>
          </Toolbar>

          <div className="p-4 bg-surface border-b border-edge">
            <Chart onPoint={setSelected} options={scatterOption} />
          </div>
        </>
      )}

      {showAll && (
        <>
          <Panel
            title="Tuning families"
            flush
            actions={<PanelLink to="/research/clusters">Clusters detail →</PanelLink>}
          >
            <div className="grid gap-px bg-edge grid-cols-1 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(200px,1fr))]">
              {clusterSummaries.map((cs) => (
                <div key={cs.index} className="bg-surface p-3.5 flex flex-col gap-2 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 font-meta text-[11.5px] text-fg">
                      <span
                        className="w-2.5 h-2.5 flex-none"
                        style={{ background: cs.color }}
                        aria-hidden="true"
                      />
                      Group {cs.index + 1}
                    </span>
                    <span className="font-mono text-[11px] text-muted tabular-nums">
                      {fmtInt(cs.count)} ({cs.share.toFixed(0)}%)
                    </span>
                  </div>
                  <div className="h-2 w-full bg-surface-2 overflow-hidden">
                    <div
                      className="h-full"
                      style={{
                        width: `${Math.max(cs.count > 0 ? 2 : 0, cs.share)}%`,
                        background: cs.color,
                      }}
                    />
                  </div>
                  <p className="m-0 text-[11.5px] font-mono text-muted leading-snug">
                    {describeCluster(cs.index + 1, cs.count, cs.deltas)}
                  </p>
                  {cs.nearest && (
                    <div className="mt-auto pt-1 text-[12.5px] truncate">
                      <ModelLink m={cs.nearest} />
                    </div>
                  )}
                </div>
              ))}
            </div>
          </Panel>

          <Grid cols={2}>
            <Panel
              title="Price and tuning diversity"
              actions={<PanelLink to="/research/price-diversity">View details →</PanelLink>}
            >
              <div className="space-y-3.5 py-1">
                {tiers.map((t) => {
                  const widthPct = Math.max(2, (t.div / maxTierDiv) * 100);
                  return (
                    <div key={t.label} className="space-y-1">
                      <div className="flex items-baseline justify-between gap-2 text-[12.5px]">
                        <span className="text-fg font-medium">{t.label}</span>
                        <span className="font-mono text-[11px] text-muted tabular-nums">
                          {fmtInt(t.count)} · {db(t.div)}
                          {t.medianGap != null ? ` · gap ${db(t.medianGap)}` : ""}
                        </span>
                      </div>
                      <div className="h-2.5 w-full bg-surface-2 overflow-hidden">
                        <div className="h-full bg-accent" style={{ width: `${widthPct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </Panel>

            <Panel
              title={
                <>
                  Rig correlation ({lib.rig} vs {lib.rig === "711" ? "5128" : "711"}){" "}
                  <HelpTip topic="glossary" anchor="rig-correlation" label="rig correlation" />
                </>
              }
              actions={<PanelLink to="/research/rig-correlation">View details →</PanelLink>}
            >
              {other ? (
                <div className="space-y-3 py-1">
                  {bandNames.map((name, i) => {
                    const r = rigCorrs[i];
                    const absR = r != null ? Math.min(1, Math.max(0, Math.abs(r))) : 0;
                    const tone =
                      r == null
                        ? "bg-muted/40"
                        : r >= 0.7
                          ? "bg-success"
                          : r >= 0.4
                            ? "bg-accent"
                            : "bg-warning";
                    const gap = shared.length
                      ? db(average(shared.map((m) => m.bands[i] - paired.get(m.id)![i])))
                      : "-";
                    return (
                      <div key={name} className="space-y-1">
                        <div className="flex items-baseline justify-between gap-2 text-[12.5px]">
                          <span className="text-fg">{name}</span>
                          <span className="font-mono text-[11px] text-muted tabular-nums">
                            r {r?.toFixed(2) ?? "-"} · {gap}
                          </span>
                        </div>
                        <div className="h-2 w-full bg-surface-2 overflow-hidden">
                          <div className={cn("h-full", tone)} style={{ width: `${absR * 100}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                waiting
              )}
            </Panel>
          </Grid>

          <Panel
            title={
              <>
                Brand fingerprints{" "}
                <HelpTip topic="glossary" anchor="brand-fingerprint" label="brand fingerprint" />
              </>
            }
            flush
            actions={<PanelLink to="/research/brand-fingerprints">View all →</PanelLink>}
          >
            <TableWrap ariaLabel="Brand fingerprints preview" className="border-b-0">
              <table className="w-full border-collapse">
                <thead>
                  <tr>
                    <th className={TH_CLASS}>Brand</th>
                    <th className={cn(TH_CLASS, "text-right")}>Models</th>
                    <th className={TH_CLASS}>Profile</th>
                    {bandNames.map((bn) => (
                      <th key={bn} className={cn(TH_CLASS, "text-right")}>
                        {bn}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {brands.slice(0, 8).map((b) => (
                    <tr key={b.name} className="hover:bg-surface-2/60">
                      <td className={TD_CLASS}>
                        <strong>{b.name}</strong>
                      </td>
                      <td className={cn(TD_CLASS, "text-right tabular-nums whitespace-nowrap")}>
                        {fmtInt(b.n)}
                      </td>
                      <td className={cn(TD_CLASS, "text-muted font-mono text-[11px]")}>
                        {describeBrand(b.name, b.n, b.bands)}
                      </td>
                      {b.bands.map((x, i) => (
                        <td
                          key={i}
                          className={cn(
                            TD_CLASS,
                            "text-right tabular-nums whitespace-nowrap",
                            Math.abs(x) >= 1.5 && "text-warning font-medium",
                          )}
                        >
                          {x > 0 ? `+${x.toFixed(2)}` : x.toFixed(2)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          </Panel>
        </>
      )}

      {section === "clusters" && (
        <>
          <SectionHeader title="Tuning families" />
          <SimpleTable
            headers={["Group", "Models", "Representative", "Summary", ...bandNames]}
            rows={clusterSummaries.map((cs) => [
              <span style={{ color: cs.color }}>Group {cs.index + 1}</span>,
              cs.count,
              cs.nearest ? <ModelLink m={cs.nearest} /> : "-",
              <span className="text-muted font-mono text-[11px]">
                {describeCluster(cs.index + 1, cs.count, cs.deltas)}
              </span>,
              ...cs.deltas.map((x) => x.toFixed(1)),
            ])}
          />
        </>
      )}

      {section === "brand-fingerprints" && (
        <>
          <Toolbar>
            <input
              type="search"
              className={cn(INPUT_FLUSH, "flex-1")}
              placeholder="Find a brand…"
              aria-label="Find a brand"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setBrandPage(0);
              }}
            />
            <span className="inline-flex items-center px-4 text-muted font-mono text-[11px] whitespace-nowrap border-t lg:border-t-0 lg:border-l border-edge min-h-11">
              {filteredBrands.length} matching brands
            </span>
          </Toolbar>
          <SimpleTable
            headers={["Brand", "Models", "Interpretation", ...bandNames]}
            rows={filteredBrands
              .slice(clampedBrandPage * BRAND_PAGE_SIZE, (clampedBrandPage + 1) * BRAND_PAGE_SIZE)
              .map((b) => [
                <strong>{b.name}</strong>,
                b.n,
                <span className="text-muted font-mono text-[11px]">
                  {describeBrand(b.name, b.n, b.bands)}
                </span>,
                ...b.bands.map((x) => x.toFixed(2)),
              ])}
          />
          <Pagination
            sticky
            page={clampedBrandPage}
            pageSize={BRAND_PAGE_SIZE}
            total={filteredBrands.length}
            onPage={(p) => {
              setBrandPage(p);
              window.scrollTo(0, 0);
            }}
          />
        </>
      )}

      {section === "price-diversity" && (
        <SimpleTable
          headers={["Price tier", "Models", "Diversity", "Nearest lower tier", "Interpretation"]}
          rows={tiers.map((t) => [
            <strong>{t.label}</strong>,
            t.count,
            db(t.div),
            t.medianGap != null ? db(t.medianGap) : "-",
            <span className="text-muted font-mono text-[11px]">
              {describePriceDiversity(t.label, t.count, t.div, t.medianGap)}
            </span>,
          ])}
        />
      )}

      {section === "rig-correlation" && (
        <>
          {other ? (
            <>
              <p className="m-0 px-4 py-3 text-[13px] text-muted bg-surface border-b border-edge">
                {describeRigCorrelation(shared.length, rigCorrs, bandNames)}
              </p>
              <SimpleTable
                headers={["Band", "Log price r", "Across rigs r", "Mean gap"]}
                rows={bandNames.map((name, i) => [
                  name,
                  pearson(
                    priced.map((m) => Math.log(m.price!)),
                    priced.map((m) => m.bands[i]),
                  ),
                  rigCorrs[i]?.toFixed(2) ?? "-",
                  shared.length
                    ? db(average(shared.map((m) => m.bands[i] - paired.get(m.id)![i])))
                    : "-",
                ])}
              />
            </>
          ) : (
            waiting
          )}
        </>
      )}
    </section>
  );
}
