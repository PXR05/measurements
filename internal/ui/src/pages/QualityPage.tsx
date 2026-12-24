import React, { useDeferredValue, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { fmtInt, pct } from "../lib/api";
import { Chart, histogramOption } from "../components/Plot";
import { ModelLink, RigToggle, bandNames, csv, db, link, useData, useLab } from "../model";
import { confidence } from "../lib/metrics";
import {
  Button,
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

type Report = {
  pairs: {
    id: string;
    variant: string;
    source: string;
    sample: string;
    rms: number;
  }[];
  bias: { source: string; models: number; bands: number[] }[];
  total: number;
  warnings: number;
  failed: number;
};

export type QualitySection =
  | "hub"
  | "channel-imbalance"
  | "source-agreement"
  | "measurement-confidence";

const PAGE_SIZE = 50;

const TIER_META: { label: string; bar: string }[] = [
  { label: "Strong", bar: "bg-success" },
  { label: "Multiple sources", bar: "bg-accent" },
  { label: "One source", bar: "bg-muted/60" },
  { label: "Single recording", bar: "bg-muted/40" },
  { label: "High variation", bar: "bg-danger" },
];

export function QualityPage({ section = "hub" }: { section?: QualitySection }) {
  const { lib, models } = useLab();
  const [data, wait] = useData<Report>(`/api/v1/quality?rig=${lib.rig}`);
  const [filter, setFilter] = useState("");
  const [pairsPage, setPairsPage] = useState(0);
  const [reviewPage, setReviewPage] = useState(0);
  const deferredFilter = useDeferredValue(filter);

  const repeated = useMemo(
    () =>
      models.filter((m) => m.spread != null).sort((a, b) => b.spread! - a.spread!),
    [models],
  );
  const highVar = useMemo(() => repeated.filter((m) => m.spread! > 3), [repeated]);

  const pairs = useMemo(() => {
    const needle = deferredFilter.toLowerCase();
    return (data?.pairs || []).filter((p) =>
      `${p.variant} ${p.source}`.toLowerCase().includes(needle),
    );
  }, [data, deferredFilter]);

  const pairBuckets = useMemo(() => {
    const labels = ["<0.5 dB", "0.5–1 dB", "1–2 dB", "2–3 dB", "3–5 dB", "5+ dB"];
    const counts = [0, 0, 0, 0, 0, 0];
    for (const p of data?.pairs || []) {
      if (p.rms < 0.5) counts[0]++;
      else if (p.rms < 1) counts[1]++;
      else if (p.rms < 2) counts[2]++;
      else if (p.rms < 3) counts[3]++;
      else if (p.rms < 5) counts[4]++;
      else counts[5]++;
    }
    return labels.map((label, i) => ({ label, count: counts[i] }));
  }, [data]);

  const confidenceCounts = useMemo(() => {
    const counts = new Map(TIER_META.map((t) => [t.label, 0]));
    for (const m of models) {
      const c = confidence(m);
      if (counts.has(c)) counts.set(c, counts.get(c)! + 1);
    }
    return TIER_META.map((t) => ({ ...t, count: counts.get(t.label) || 0 }));
  }, [models]);

  const topSources = useMemo(
    () => [...(data?.bias || [])].sort((a, b) => b.models - a.models).slice(0, 8),
    [data],
  );

  const showAll = section === "hub";
  const titles: Record<QualitySection, string> = {
    hub: "Data quality",
    "channel-imbalance": "Channel imbalance",
    "source-agreement": "Source agreement",
    "measurement-confidence": "Measurement confidence",
  };

  if (!data) {
    return (
      <section className="min-w-0">
        <PageHeader
          title={titles[section]}
          backTo={section !== "hub" ? "/quality" : undefined}
          backLabel="Back to Data quality"
        >
          <RigToggle />
        </PageHeader>
        {wait}
      </section>
    );
  }

  const over2 = data.pairs.filter((p) => p.rms > 2).length;
  const strongCount = confidenceCounts.find((t) => t.label === "Strong")?.count || 0;
  const totalModels = Math.max(1, models.length);

  const clampedPairsPage = Math.min(pairsPage, Math.max(0, Math.ceil(pairs.length / PAGE_SIZE) - 1));
  const clampedReviewPage = Math.min(reviewPage, Math.max(0, Math.ceil(highVar.length / PAGE_SIZE) - 1));

  return (
    <section className="min-w-0">
      <PageHeader
        title={titles[section]}
        backTo={section !== "hub" ? "/quality" : undefined}
        backLabel="Back to Data quality"
      >
        <RigToggle />
      </PageHeader>

      {showAll && (
        <>
          <StatGrid
            items={[
              {
                label: "Recordings",
                value: fmtInt(data.total),
                foot: (
                  <>
                    <b>{fmtInt(data.pairs.length)}</b> L/R pairs
                  </>
                ),
              },
              {
                label: "L/R mismatch >2 dB",
                value: fmtInt(over2),
                color: "var(--px-warning)",
                foot: (
                  <>
                    <b>{pct(over2, data.pairs.length)}%</b> of pairs
                  </>
                ),
              },
              {
                label: "High variation (>3 dB)",
                value: fmtInt(highVar.length),
                color: "var(--px-accent)",
                foot: (
                  <>
                    <b>{fmtInt(strongCount)}</b> strong-evidence
                  </>
                ),
              },
              {
                label: "Parse issues",
                value: fmtInt(data.warnings + data.failed),
                color: "var(--px-danger)",
                foot: (
                  <>
                    <b>{fmtInt(data.warnings)}</b> warnings · <b>{fmtInt(data.failed)}</b> no curve
                  </>
                ),
              },
            ]}
          />

          <Grid cols={2}>
            <Panel
              title={
                <>
                  Channel imbalance distribution{" "}
                  <HelpTip topic="glossary" anchor="channel-imbalance" label="channel imbalance" />
                </>
              }
              actions={<PanelLink to="/quality/channel-imbalance">View all →</PanelLink>}
            >
              <Chart
                compact
                ariaLabel="Channel imbalance RMS distribution"
                options={histogramOption(pairBuckets, "#e59a39", "Pairs")}
              />
            </Panel>

            <Panel
              title={
                <>
                  Measurement confidence{" "}
                  <HelpTip
                    topic="glossary"
                    anchor="measurement-confidence"
                    label="measurement confidence"
                  />
                </>
              }
              actions={<PanelLink to="/quality/measurement-confidence">View details →</PanelLink>}
            >
              <div className="space-y-3.5 py-2">
                {confidenceCounts.map((t) => {
                  const share = (t.count / totalModels) * 100;
                  return (
                    <div key={t.label} className="space-y-1">
                      <div className="flex items-baseline justify-between gap-2 text-[12.5px]">
                        <span className="text-fg">{t.label}</span>
                        <span className="font-mono text-[11px] text-muted tabular-nums">
                          {fmtInt(t.count)} · {share.toFixed(1)}%
                        </span>
                      </div>
                      <div className="h-2.5 w-full bg-surface-2 overflow-hidden">
                        <div
                          className={cn("h-full transition-[width] duration-300", t.bar)}
                          style={{ width: `${Math.max(t.count > 0 ? 1 : 0, share)}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </Panel>
          </Grid>

          <Grid cols={2}>
            <Panel
              title="Largest L/R mismatches"
              flush
              actions={<PanelLink to="/quality/channel-imbalance">View all →</PanelLink>}
            >
              <SimpleTable
                headers={["Variant", "Source", "RMS"]}
                rows={data.pairs.slice(0, 6).map((p) => [
                  <Link to={link(p.id)}>{p.variant}</Link>,
                  p.source,
                  db(p.rms),
                ])}
              />
            </Panel>

            <Panel
              title="Widest recording spread"
              flush
              actions={<PanelLink to="/quality/measurement-confidence">View details →</PanelLink>}
            >
              <SimpleTable
                headers={["Model", "Rec.", "Spread"]}
                rows={highVar.slice(0, 6).map((m) => [
                  <ModelLink m={m} />,
                  m.recordings,
                  db(m.spread),
                ])}
              />
            </Panel>
          </Grid>

          <Panel
            title={
              <>
                Source agreement{" "}
                <HelpTip topic="glossary" anchor="source-agreement" label="source agreement" />
              </>
            }
            flush
            actions={<PanelLink to="/quality/source-agreement">View all →</PanelLink>}
          >
            <TableWrap ariaLabel="Source agreement preview" className="border-b-0">
              <table className="w-full border-collapse">
                <thead>
                  <tr>
                    <th className={TH_CLASS}>Source</th>
                    <th className={cn(TH_CLASS, "text-right")}>Shared</th>
                    <th className={cn(TH_CLASS, "text-right")}>Mean RMS</th>
                    {bandNames.map((bn) => (
                      <th key={bn} className={cn(TH_CLASS, "text-right")}>
                        {bn}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {topSources.map((b) => {
                    const meanRms = Math.sqrt(
                      b.bands.reduce((acc, n) => acc + n * n, 0) / Math.max(1, b.bands.length),
                    );
                    return (
                      <tr key={b.source} className="hover:bg-surface-2/60">
                        <td className={TD_CLASS}>
                          <strong>{b.source}</strong>
                        </td>
                        <td className={cn(TD_CLASS, "text-right tabular-nums whitespace-nowrap")}>
                          {fmtInt(b.models)}
                        </td>
                        <td className={cn(TD_CLASS, "text-right tabular-nums whitespace-nowrap")}>
                          {meanRms.toFixed(2)} dB
                        </td>
                        {b.bands.map((n, i) => (
                          <td
                            key={i}
                            className={cn(
                              TD_CLASS,
                              "text-right tabular-nums whitespace-nowrap",
                              Math.abs(n) >= 1.5 && "text-warning font-medium",
                            )}
                          >
                            {n > 0 ? `+${n.toFixed(2)}` : n.toFixed(2)}
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </TableWrap>
          </Panel>
        </>
      )}

      {section === "channel-imbalance" && (
        <>
          <Toolbar>
            <input
              className={cn(INPUT_FLUSH, "flex-1")}
              type="search"
              aria-label="Find a recording"
              placeholder="Variant or source…"
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
                setPairsPage(0);
              }}
            />
            <div className="flex items-stretch border-t lg:border-t-0 lg:border-l border-edge [&>*]:flex-1 lg:[&>*]:flex-none">
              <Button
                flush
                variant="secondary"
                onClick={() =>
                  csv("channel-pairs", [
                    ["Source", "Variant", "Sample", "RMS"],
                    ...pairs.map((p) => [p.source, p.variant, p.sample, p.rms]),
                  ])
                }
              >
                Export {pairs.length} pairs
              </Button>
            </div>
          </Toolbar>
          <SimpleTable
            headers={["Variant", "Source", "Sample", "RMS"]}
            rows={pairs
              .slice(clampedPairsPage * PAGE_SIZE, (clampedPairsPage + 1) * PAGE_SIZE)
              .map((p) => [
                <Link to={link(p.id)}>{p.variant}</Link>,
                p.source,
                p.sample || "-",
                db(p.rms),
              ])}
          />
          <Pagination
            sticky
            page={clampedPairsPage}
            pageSize={PAGE_SIZE}
            total={pairs.length}
            onPage={(p) => {
              setPairsPage(p);
              window.scrollTo(0, 0);
            }}
          />
        </>
      )}

      {section === "measurement-confidence" && (
        <>
          <SimpleTable
            headers={["Evidence tier", "Models"]}
            rows={confidenceCounts.map((t) => [t.label, t.count])}
          />
          <SectionHeader title="Review queue" />
          <SimpleTable
            headers={["Model", "Recordings", "Spread"]}
            rows={highVar
              .slice(clampedReviewPage * PAGE_SIZE, (clampedReviewPage + 1) * PAGE_SIZE)
              .map((m) => [<ModelLink m={m} />, m.recordings, db(m.spread)])}
          />
          <Pagination
            sticky
            page={clampedReviewPage}
            pageSize={PAGE_SIZE}
            total={highVar.length}
            onPage={(p) => {
              setReviewPage(p);
              window.scrollTo(0, 0);
            }}
          />
        </>
      )}

      {section === "source-agreement" && (
        <SimpleTable
          headers={["Source", "Shared models", ...bandNames]}
          rows={data.bias.map((b) => [
            <strong>{b.source}</strong>,
            b.models,
            ...b.bands.map((n) => n.toFixed(2)),
          ])}
        />
      )}
    </section>
  );
}
