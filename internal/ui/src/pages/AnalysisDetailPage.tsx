import React, { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { apiFetch, fmtInt, fmtPrice } from "../lib/api";
import { isSnapshotMode } from "../lib/snapshotMode";
import { classifyTuning, TUNING_SIGNATURES } from "../lib/tuning";
import { Chart, frequencyCurveOption, histogramOption } from "../components/Plot";
import {
  ActionLink,
  DataColumn,
  DataTable,
  ErrorState,
  Grid,
  HelpTip,
  INPUT_FLUSH,
  LoadingState,
  PageHeader,
  Pagination,
  Panel,
  TD_CLASS,
  TH_CLASS,
  TableWrap,
  Toolbar,
  buttonClass,
  cn,
} from "../components/ui";
import { bandNames, link, useLab } from "../model";
import { AnalyticsResponse, buildAnalyticsQS } from "./AnalysisPage";

export type AnalysisDetailKind =
  | "brands"
  | "sources"
  | "alternatives"
  | "spread"
  | "outliers"
  | "frequency-response"
  | "tuning"
  | "price"
  | "distributions";

interface PagedResponse<T> {
  snapshot: { version: number };
  total: number;
  limit: number;
  offset: number;
  data: T[];
}

function ServerDetailTable<T>({
  endpoint,
  title,
  subtitle,
  defaultSort,
  defaultOrder = "desc",
  helpAnchor,
  columns,
  rowKey,
}: {
  endpoint: string;
  title: string;
  subtitle: string;
  defaultSort: string;
  defaultOrder?: "asc" | "desc";
  helpAnchor?: string;
  columns: DataColumn<T>[];
  rowKey: (row: T, idx: number) => string | number;
}) {
  const [params] = useSearchParams();
  const baseQS = buildAnalyticsQS(params);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState(defaultSort);
  const [order, setOrder] = useState<"asc" | "desc">(defaultOrder);
  const [page, setPage] = useState(0);
  const pageSize = 40;

  const queryParams = new URLSearchParams(baseQS.replace(/^\?/, ""));
  if (q.trim()) queryParams.set("q", q.trim());
  queryParams.set("sort", sort);
  queryParams.set("order", order);
  queryParams.set("limit", String(pageSize));
  queryParams.set("offset", String(page * pageSize));

  const exportParams = new URLSearchParams(baseQS.replace(/^\?/, ""));
  if (q.trim()) exportParams.set("q", q.trim());
  exportParams.set("sort", sort);
  exportParams.set("order", order);

  const query = useQuery<PagedResponse<T>>({
    queryKey: ["analytics-detail", endpoint, queryParams.toString()],
    queryFn: ({ signal }) =>
      apiFetch<PagedResponse<T>>(`/api/v1/analytics/${endpoint}?${queryParams.toString()}`, {
        signal,
      }),
    staleTime: Infinity,
  });

  const handleSort = (key: string) => {
    if (sort === key) setOrder((o) => (o === "asc" ? "desc" : "asc"));
    else {
      setSort(key);
      setOrder(defaultOrder);
    }
    setPage(0);
  };

  return (
    <section className="min-w-0">
      <PageHeader
        title={title}
        backTo={`/analysis${baseQS}`}
        backLabel="Back to Analysis"
      >
        {isSnapshotMode() ? (
          <>
            <button
              type="button"
              className={buttonClass({ variant: "secondary", flush: true })}
              onClick={() => {
                void import("../lib/snapshotApi").then((m) =>
                  m.exportSnapshotDetail(endpoint, exportParams, "csv"),
                );
              }}
            >
              Export CSV
            </button>
            <button
              type="button"
              className={buttonClass({ variant: "secondary", flush: true })}
              onClick={() => {
                void import("../lib/snapshotApi").then((m) =>
                  m.exportSnapshotDetail(endpoint, exportParams, "json"),
                );
              }}
            >
              Export JSON
            </button>
          </>
        ) : (
          <>
            <a
              className={buttonClass({ variant: "secondary", flush: true })}
              href={`/api/v1/analytics/${endpoint}?${exportParams.toString()}&format=csv`}
              download
            >
              Export CSV
            </a>
            <a
              className={buttonClass({ variant: "secondary", flush: true })}
              href={`/api/v1/analytics/${endpoint}?${exportParams.toString()}&all=1`}
              target="_blank"
              rel="noreferrer"
            >
              Export JSON
            </a>
          </>
        )}
      </PageHeader>

      <Toolbar>
        <input
          type="search"
          className={cn(INPUT_FLUSH, "flex-1")}
          aria-label={`Search ${title}`}
          placeholder="Filter results…"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setPage(0);
          }}
        />
        {query.data && (
          <span className="inline-flex items-center px-4 text-muted font-mono text-[11px] whitespace-nowrap border-t lg:border-t-0 lg:border-l border-edge min-h-11">
            {fmtInt(query.data.total)} records · Snapshot v{query.data.snapshot.version}
          </span>
        )}
      </Toolbar>

      {query.isLoading ? (
        <LoadingState label={`Loading ${title.toLowerCase()}…`} />
      ) : query.error || !query.data ? (
        <ErrorState
          message={(query.error as Error)?.message || "Request failed"}
          onRetry={() => query.refetch()}
        />
      ) : (
        <>
          <DataTable
            columns={columns}
            rows={query.data.data}
            rowKey={rowKey}
            sort={sort}
            order={order}
            onSort={handleSort}
          />
          <Pagination
            sticky
            page={page}
            pageSize={pageSize}
            total={query.data.total}
            onPage={(p) => {
              setPage(p);
              window.scrollTo(0, 0);
            }}
          />
        </>
      )}
    </section>
  );
}

export function AnalysisDetailPage({ kind }: { kind: AnalysisDetailKind }) {
  const [params] = useSearchParams();
  const baseQS = buildAnalyticsQS(params);

  if (kind === "brands") {
    return (
      <ServerDetailTable
        endpoint="brands"
        title="Brand analysis"
        subtitle="Catalog coverage, average pricing, and mean band offsets relative to catalog medians."
        helpAnchor="brand-fingerprint"
        defaultSort="iem_count"
        rowKey={(r: any) => r.brand_key}
        columns={[
          { key: "brand", label: "Brand", sortable: true, render: (r: any) => <strong>{r.brand}</strong> },
          { key: "iem_count", label: "Models", align: "right", sortable: true, render: (r: any) => fmtInt(r.iem_count) },
          { key: "measured", label: "Measured", align: "right", sortable: true, render: (r: any) => fmtInt(r.measured) },
          { key: "sources", label: "Sources", align: "right", sortable: true, render: (r: any) => fmtInt(r.sources) },
          { key: "measurements", label: "Recordings", align: "right", sortable: true, render: (r: any) => fmtInt(r.measurements) },
          { key: "avg_price", label: "Avg price", align: "right", sortable: true, render: (r: any) => fmtPrice(r.avg_price) },
          ...bandNames.map((bn, i) => ({
            key: `b${i}`,
            label: bn,
            align: "right" as const,
            render: (r: any) => (r.bands ? r.bands[i].toFixed(2) : "-"),
          })),
        ]}
      />
    );
  }

  if (kind === "sources") {
    return (
      <ServerDetailTable
        endpoint="sources"
        title="Source analysis"
        subtitle="Contributing measurement sources, rigs, and indexed recording counts."
        helpAnchor="source-agreement"
        defaultSort="measurements"
        rowKey={(r: any) => `${r.id}-${r.username}`}
        columns={[
          { key: "username", label: "Source", sortable: true, render: (r: any) => <strong>{r.username}</strong> },
          { key: "name", label: "Display name", render: (r: any) => r.name || "-" },
          { key: "rig", label: "Rig", sortable: true, render: (r: any) => r.rig },
          { key: "iem_count", label: "Models", align: "right", sortable: true, render: (r: any) => fmtInt(r.iem_count) },
          { key: "measurements", label: "Measurements", align: "right", sortable: true, render: (r: any) => fmtInt(r.measurements) },
        ]}
      />
    );
  }

  if (kind === "alternatives") {
    return (
      <ServerDetailTable
        endpoint="alternatives"
        title="Lower-priced alternatives"
        subtitle="Nearest measured models priced at least 25% below the reference model."
        helpAnchor="tuning-distance"
        defaultSort="distance_db"
        defaultOrder="asc"
        rowKey={(r: any, i) => `${r.model_id}-${r.alternative_id}-${i}`}
        columns={[
          { key: "rig", label: "Rig", render: (r: any) => r.rig },
          {
            key: "model",
            label: "Model",
            sortable: true,
            render: (r: any) => <Link to={link(r.model_id)}>{r.model}</Link>,
          },
          { key: "price", label: "Price", align: "right", sortable: true, render: (r: any) => fmtPrice(r.price) },
          {
            key: "alternative",
            label: "Alternative",
            render: (r: any) => <Link to={link(r.alternative_id)}>{r.alternative}</Link>,
          },
          { key: "alternative_price", label: "Alt price", align: "right", sortable: true, render: (r: any) => fmtPrice(r.alternative_price) },
          { key: "savings", label: "Savings", align: "right", sortable: true, render: (r: any) => fmtPrice(r.savings) },
          { key: "distance_db", label: "Distance", align: "right", sortable: true, render: (r: any) => `${r.distance_db.toFixed(2)} dB` },
        ]}
      />
    );
  }

  if (kind === "spread") {
    return (
      <ServerDetailTable
        endpoint="spread"
        title="Measurement spread"
        subtitle="Repeatedly measured models ranked by variation across recordings."
        helpAnchor="measurement-spread"
        defaultSort="spread_db"
        rowKey={(r: any) => `${r.id}-${r.rig}`}
        columns={[
          {
            key: "name",
            label: "Model",
            sortable: true,
            render: (r: any) => (
              <Link to={link(r.id)}>
                {r.brand} {r.name}
              </Link>
            ),
          },
          { key: "rig", label: "Rig", render: (r: any) => r.rig },
          { key: "price", label: "Price", align: "right", sortable: true, render: (r: any) => fmtPrice(r.price) },
          { key: "sources", label: "Sources", align: "right", sortable: true, render: (r: any) => r.sources },
          { key: "recordings", label: "Recordings", align: "right", sortable: true, render: (r: any) => r.recordings },
          { key: "spread_db", label: "Spread", align: "right", sortable: true, render: (r: any) => `${r.spread_db.toFixed(2)} dB` },
        ]}
      />
    );
  }

  if (kind === "outliers") {
    return (
      <ServerDetailTable
        endpoint="outliers"
        title="Outliers"
        subtitle="Models ranked by six-band RMS distance from their rig’s catalog median."
        helpAnchor="outlier"
        defaultSort="distance_db"
        rowKey={(r: any) => `${r.id}-${r.rig}`}
        columns={[
          {
            key: "name",
            label: "Model",
            sortable: true,
            render: (r: any) => (
              <Link to={link(r.id)}>
                {r.brand} {r.name}
              </Link>
            ),
          },
          { key: "rig", label: "Rig", render: (r: any) => r.rig },
          { key: "distance_db", label: "RMS distance", align: "right", sortable: true, render: (r: any) => `${r.distance_db.toFixed(2)} dB` },
          { key: "recordings", label: "Rec.", align: "right", sortable: true, render: (r: any) => r.recordings },
          ...bandNames.map((bn, i) => ({
            key: `d${i}`,
            label: `${bn} Δ`,
            align: "right" as const,
            render: (r: any) => r.deltas[i].toFixed(1),
          })),
        ]}
      />
    );
  }

  if (kind === "tuning") {
    return <TuningSignaturesDetail />;
  }

  return <AnalyticsSummaryDrilldown kind={kind} baseQS={baseQS} />;
}

function TuningSignaturesDetail() {
  const { lib } = useLab();
  const [params] = useSearchParams();
  const baseQS = buildAnalyticsQS(params);
  const counts = new Map<string, number>();
  for (const s of TUNING_SIGNATURES) counts.set(s, 0);
  for (const m of lib.models) {
    const sig = classifyTuning(m.bands, lib.reference, "catalog").signature;
    counts.set(sig, (counts.get(sig) || 0) + 1);
  }
  const rows = TUNING_SIGNATURES.map((sig) => ({
    sig,
    count: counts.get(sig) || 0,
  }));

  return (
    <section className="min-w-0">
      <PageHeader
        title="Tuning signatures"
        backTo={`/analysis${baseQS}`}
        backLabel="Back to Analysis"
      >
        <ActionLink flush variant="secondary" to="/help/methodology#tuning-classification">
          Methodology
        </ActionLink>
      </PageHeader>

      <div className="p-4 bg-surface border-b border-edge">
        <Chart
          compact
          ariaLabel="Tuning signature distribution"
          options={histogramOption(
            rows.map((r) => ({ label: r.sig, count: r.count })),
            "#459eda",
          )}
        />
      </div>

      <TableWrap ariaLabel="Tuning signatures">
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th className={TH_CLASS}>Signature</th>
              <th className={cn(TH_CLASS, "text-right")}>Models</th>
              <th className={TH_CLASS}>Browse</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.sig} className="hover:bg-surface-2/60">
                <td className={TD_CLASS}>
                  <strong>{r.sig}</strong>
                </td>
                <td className={cn(TD_CLASS, "text-right tabular-nums whitespace-nowrap")}>
                  {fmtInt(r.count)}
                </td>
                <td className={TD_CLASS}>
                  <Link to={`/explorer?tuning=${encodeURIComponent(r.sig)}`}>
                    Filter in Explorer →
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
    </section>
  );
}

function AnalyticsSummaryDrilldown({
  kind,
  baseQS,
}: {
  kind: "frequency-response" | "price" | "distributions";
  baseQS: string;
}) {
  const query = useQuery<AnalyticsResponse>({
    queryKey: ["analytics", baseQS],
    queryFn: ({ signal }) =>
      apiFetch<AnalyticsResponse>(`/api/v1/analytics${baseQS}`, { signal }),
    staleTime: Infinity,
  });

  const titles: Record<typeof kind, string> = {
    "frequency-response": "Frequency response profiles",
    price: "Price analysis",
    distributions: "Distributions",
  };
  const subtitles: Record<typeof kind, string> = {
    "frequency-response": "Median and quartile frequency responses for each measurement rig.",
    price: "Price distribution and median six-band levels by price tier.",
    distributions: "Distributions of source counts, tuning similarity, and recording spread.",
  };

  if (query.isLoading) return <LoadingState />;
  if (query.error || !query.data) {
    return (
      <ErrorState
        message={(query.error as Error)?.message || "Failed"}
        onRetry={() => query.refetch()}
      />
    );
  }
  const d = query.data;
  const s = d.summary;

  return (
    <section className="min-w-0">
      <PageHeader
        title={titles[kind]}
        backTo={`/analysis${baseQS}`}
        backLabel="Back to Analysis"
      />

      {kind === "frequency-response" &&
        s.rigs.map((r) => (
          <Panel
            key={r.rig}
            title={`${r.rig} coupler (${fmtInt(r.iem_count)} models, ${fmtInt(r.measurement_count)} measurements)`}
          >
            <Chart
              ariaLabel={`${r.rig} frequency response`}
              options={frequencyCurveOption(r.curve, "Mean", "P75", "P25")}
            />
          </Panel>
        ))}

      {kind === "price" && (
        <>
          <div className="p-4 bg-surface border-b border-edge">
            <Chart
              ariaLabel="Price histogram"
              options={histogramOption(s.price_histogram, "#e59a39", "Models", 0)}
            />
          </div>
          {d.profiles.map((p) => (
            <Panel
              key={p.rig}
              title={`${p.rig} median band levels by price tier (dB)`}
              flush
            >
              <TableWrap ariaLabel={`${p.rig} median band levels`} className="border-b-0">
                <table className="w-full border-collapse">
                  <thead>
                    <tr>
                      <th className={TH_CLASS}>Tier</th>
                      <th className={cn(TH_CLASS, "text-right")}>Models</th>
                      <th className={cn(TH_CLASS, "text-right")}>Spread</th>
                      {bandNames.map((bn) => (
                        <th key={bn} className={cn(TH_CLASS, "text-right")}>
                          {bn}
                        </th>
                      ))}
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
                        {t.levels_db.map((v, i) => (
                          <td key={i} className={cn(TD_CLASS, "text-right tabular-nums whitespace-nowrap")}>
                            {v.toFixed(2)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            </Panel>
          ))}
        </>
      )}

      {kind === "distributions" && (
        <Grid cols={2}>
          <Panel title="Sources per model">
            <Chart
              compact
              options={histogramOption(s.source_histogram, "#75ac54", "Models", 0)}
            />
          </Panel>
          <Panel title="Similarity distance (dB)">
            <Chart
              compact
              options={histogramOption(d.similarity.histogram, "#c083de", "Pairs", 0)}
            />
          </Panel>
          {Object.entries(d.spread_histogram).map(([rig, hist]) => (
            <Panel key={rig} title={`${rig} recording spread (dB)`}>
              <Chart
                compact
                options={histogramOption(hist, "#459eda", "Models", 0)}
              />
            </Panel>
          ))}
        </Grid>
      )}
    </section>
  );
}
