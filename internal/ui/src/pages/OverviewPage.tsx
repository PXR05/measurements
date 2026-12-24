import React from "react";
import { useQuery } from "@tanstack/react-query";
import { apiFetch, fmtInt, fmtNum, fmtPrice, pct } from "../lib/api";
import { RigToggle, useApp } from "../model";
import { Chart, frequencyCurveOption, histogramOption } from "../components/Plot";
import {
  ActionLink,
  ErrorState,
  Grid,
  KvGrid,
  LoadingState,
  PageHeader,
  Panel,
  PanelLink,
  StatGrid,
  TD_CLASS,
  TH_CLASS,
  TableWrap,
  cn,
} from "../components/ui";

interface DashboardResponse {
  snapshot: { version: number; generated_at: string };
  summary: {
    iems: number;
    brands: number;
    measured_iems: number;
    sources: number;
    recordings: number;
    consensus_711: number;
    consensus_5128: number;
    consensus_total: number;
    priced_iems: number;
    avg_price_usd: number | null;
    median_price_usd: number | null;
    price_histogram: { label: string; count: number }[];
    top_brands: {
      brand: string;
      iem_count: number;
      measured: number;
      sources: number;
      avg_price: number | null;
    }[];
    rigs?: {
      rig: string;
      iem_count: number;
      repeated: number;
      measurement_count: number;
      avg_spread_db: number;
      avg_sources: number;
      curve: { frequency_hz: number; mean_db: number; p25_db: number; p75_db: number }[];
    }[];
  };
  sources: {
    username: string;
    name: string;
    rig: string;
    iem_count: number;
    measurements: number;
  }[];
  recent_runs: {
    id: number;
    started_at: string;
    status: string;
    issues: number;
  }[];
  issues: number;
  quality: {
    recordings: number;
    normalized: number;
    normalized_pct: number;
    total_points: number;
    avg_points: number;
  };
}

export function OverviewPage() {
  const { rig } = useApp();
  const query = useQuery<DashboardResponse>({
    queryKey: ["dashboard"],
    queryFn: ({ signal }) => apiFetch<DashboardResponse>("/api/v1/dashboard", { signal }),
    staleTime: Infinity,
  });

  if (query.isLoading) {
    return (
      <section id="view-overview">
        <PageHeader title="Catalog overview" />
        <LoadingState label="Loading catalog summary…" />
      </section>
    );
  }
  if (query.error || !query.data) {
    return (
      <section id="view-overview">
        <PageHeader title="Catalog overview" />
        <ErrorState
          message={(query.error as Error)?.message || "Unable to load catalog"}
          onRetry={() => query.refetch()}
        />
      </section>
    );
  }

  const d = query.data;
  const s = d.summary;
  const q = d.quality;
  const activeRig = s.rigs?.find((r) => r.rig === rig) ?? s.rigs?.[0];

  return (
    <section id="view-overview">
      <PageHeader title="Catalog overview">
        <span className="inline-flex items-center justify-center px-4 min-h-11 font-mono text-[11.5px] text-muted whitespace-nowrap">
          Snapshot v{d.snapshot.version}
        </span>
        <ActionLink flush variant="secondary" to="/explorer">
          Explorer
        </ActionLink>
        <ActionLink flush variant="primary" to="/analysis">
          Analysis →
        </ActionLink>
      </PageHeader>

      <StatGrid
        items={[
          {
            label: "Catalog models",
            value: fmtInt(s.iems),
            color: "var(--px-accent)",
            foot: <><b>{fmtInt(s.brands)}</b> brands indexed</>,
          },
          {
            label: "Measured models",
            value: fmtInt(s.measured_iems),
            color: "var(--px-success)",
            foot: <><b>{pct(s.measured_iems, s.iems)}%</b> of catalog</>,
          },
          {
            label: "Sources",
            value: fmtInt(s.sources),
            color: "var(--px-success)",
            foot: <><b>{fmtInt(q.recordings)}</b> recordings</>,
          },
          {
            label: "Average price",
            value: fmtPrice(s.avg_price_usd),
            color: "var(--px-warning)",
            foot: <>median <b>{fmtPrice(s.median_price_usd)}</b></>,
          },
        ]}
      />

      <Grid cols={2}>
        <Panel
          title="Price distribution"
          actions={<PanelLink to="/analysis/price">View all →</PanelLink>}
        >
          <Chart
            className="h-[260px] border-b-0"
            ariaLabel="Catalog price distribution"
            options={histogramOption(s.price_histogram, "#e59a39")}
          />
        </Panel>

        <Panel
          title="Recording coverage"
          flush
          actions={<PanelLink to="/quality">Data quality →</PanelLink>}
        >
          <KvGrid
            items={[
              { k: "711 models", v: fmtInt(s.consensus_711) },
              { k: "5128 models", v: fmtInt(s.consensus_5128) },
              { k: "Data points", v: fmtInt(q.total_points) },
              { k: "Avg. points", v: fmtInt(q.avg_points) },
              { k: "Recordings", v: fmtInt(q.recordings) },
              { k: "Normalized", v: fmtInt(q.normalized) },
            ]}
          />
          <div className="px-4 py-3.5">
            <div className="flex justify-between gap-2 font-meta text-[11px] text-muted mb-1.5">
              <span>Normalization coverage</span>
              <span>{fmtNum(q.normalized_pct, 1)}%</span>
            </div>
            <progress
              className="px-progress w-full"
              value={Math.min(100, Math.max(0, q.normalized_pct || 0))}
              max={100}
            />
          </div>
        </Panel>
      </Grid>

      <Grid cols={2}>
        <Panel
          title="Top sources"
          flush
          actions={<PanelLink to="/analysis/sources">View all →</PanelLink>}
        >
          <TableWrap className="border-b-0">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className={TH_CLASS}>Source</th>
                  <th className={TH_CLASS}>Rig</th>
                  <th className={cn(TH_CLASS, "text-right")}>Models</th>
                  <th className={cn(TH_CLASS, "text-right")}>Meas.</th>
                </tr>
              </thead>
              <tbody>
                {d.sources.slice(0, 6).map((src) => (
                  <tr key={`${src.username}-${src.rig}`} className="hover:bg-surface-2/60">
                    <td className={TD_CLASS}><strong>{src.username || src.name}</strong></td>
                    <td className={TD_CLASS}>{src.rig}</td>
                    <td className={cn(TD_CLASS, "text-right tabular-nums")}>{fmtInt(src.iem_count)}</td>
                    <td className={cn(TD_CLASS, "text-right tabular-nums")}>{fmtInt(src.measurements)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </Panel>

        <Panel
          title="Largest brands"
          flush
          actions={<PanelLink to="/analysis/brands">View all →</PanelLink>}
        >
          <TableWrap className="border-b-0">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className={TH_CLASS}>#</th>
                  <th className={TH_CLASS}>Brand</th>
                  <th className={cn(TH_CLASS, "text-right")}>Models</th>
                  <th className={cn(TH_CLASS, "text-right")}>Measured</th>
                  <th className={cn(TH_CLASS, "text-right")}>Sources</th>
                  <th className={cn(TH_CLASS, "text-right")}>Avg price</th>
                </tr>
              </thead>
              <tbody>
                {s.top_brands.slice(0, 6).map((b, i) => (
                  <tr key={b.brand} className="hover:bg-surface-2/60">
                    <td className={cn(TD_CLASS, "text-muted tabular-nums")}>{i + 1}</td>
                    <td className={TD_CLASS}><strong>{b.brand}</strong></td>
                    <td className={cn(TD_CLASS, "text-right tabular-nums")}>{fmtInt(b.iem_count)}</td>
                    <td className={cn(TD_CLASS, "text-right tabular-nums")}>{fmtInt(b.measured)}</td>
                    <td className={cn(TD_CLASS, "text-right tabular-nums")}>{fmtInt(b.sources)}</td>
                    <td className={cn(TD_CLASS, "text-right tabular-nums")}>{fmtPrice(b.avg_price)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </Panel>
      </Grid>

      {activeRig && (
        <Panel
          title="Catalog response envelope"
          flush
          actions={
            <>
              <RigToggle />
              <PanelLink to="/analysis/frequency-response">View analysis →</PanelLink>
            </>
          }
        >
          <KvGrid
            items={[
              { k: `${activeRig.rig} models`, v: fmtInt(activeRig.iem_count) },
              { k: "Repeated", v: fmtInt(activeRig.repeated) },
              { k: "Avg. spread", v: `${fmtNum(activeRig.avg_spread_db, 2)} dB` },
              { k: "Avg. sources", v: fmtNum(activeRig.avg_sources, 1) },
            ]}
          />
          <div className="p-4 border-t border-edge">
            <Chart
              className="h-[260px] border-b-0"
              ariaLabel={`Catalog frequency response envelope for ${activeRig.rig}`}
              options={frequencyCurveOption(activeRig.curve, `${activeRig.rig} mean`)}
            />
          </div>
        </Panel>
      )}
    </section>
  );
}
