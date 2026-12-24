import React, { useDeferredValue, useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  Model,
  ModelLink,
  RigToggle,
  Spark,
  Toggle,
  Trace,
  bandNames,
  csv,
  db,
  full,
  matches,
  price,
  useData,
  useLab,
} from "../model";
import { Plot } from "../components/Plot";
import { confidence } from "../lib/metrics";
import { isSnapshotMode } from "../lib/snapshotMode";
import { TUNING_SIGNATURES, classifyTuning, describeModel } from "../lib/tuning";
import { PxSelect } from "../components/px/PxSelect";
import { PxNumberField } from "../components/px/PxNumberField";
import {
  ActionBar,
  ActionCell,
  ActionLink,
  BandStrip,
  Button,
  EmptyState,
  FilterActions,
  FilterBar,
  FormField,
  HelpTip,
  INPUT_FLUSH,
  Note,
  PageHeader,
  Pagination,
  SectionHeader,
  TD_CLASS,
  TH_CLASS,
  TableWrap,
  Toolbar,
  cn,
} from "../components/ui";

export function signature(m: Model, ref: number[]) {
  return classifyTuning(m.bands, ref, "catalog").signature;
}

const PAGE_SIZE = 30;

export function ExplorerPage() {
  const { lib, signatures } = useLab();
  const [params, setParams] = useSearchParams();
  const [showFilters, setShowFilters] = useState(false);

  const q = params.get("q") || "";
  const sort = params.get("sort") || "name";
  const tuning = params.get("tuning") || "";
  const minPrice = params.get("min") || "";
  const maxPrice = params.get("max") || "";
  const spread = params.get("spread") || "";
  const bass = params.get("bass") || "";
  const treble = params.get("treble") || "";
  const page = Math.max(0, Number(params.get("page") || 0) || 0);
  const activeFilterCount = [tuning, minPrice, maxPrice, spread, bass, treble].filter(Boolean).length;

  const query = useDeferredValue(q);

  const updateParam = (patch: Record<string, string>, resetPage = true) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    if (resetPage) next.delete("page");
    setParams(next, { replace: true });
  };

  const resetAll = () => setParams(new URLSearchParams(), { replace: true });

  const result = useMemo(() => {
    const rows = lib.models.filter(
      (m) =>
        matches(m, query) &&
        (!tuning || signatures.get(m.id) === tuning) &&
        (!minPrice || (m.price != null && m.price >= +minPrice)) &&
        (!maxPrice || (m.price != null && m.price <= +maxPrice)) &&
        (!spread || (m.spread != null && m.spread <= +spread)) &&
        (!bass || (m.bands && m.bands[1] >= +bass)) &&
        (!treble || (m.bands && m.bands[5] >= +treble)),
    );
    return rows.sort((a, b) => {
      if (sort === "price") return (a.price ?? Infinity) - (b.price ?? Infinity);
      if (sort === "sources") return b.sources - a.sources;
      if (sort === "spread") return (a.spread ?? Infinity) - (b.spread ?? Infinity);
      return full(a).localeCompare(full(b));
    });
  }, [lib, signatures, query, tuning, minPrice, maxPrice, spread, bass, treble, sort]);

  const totalPages = Math.max(1, Math.ceil(result.length / PAGE_SIZE));
  const clampedPage = Math.min(page, totalPages - 1);
  const pageRows = result.slice(clampedPage * PAGE_SIZE, (clampedPage + 1) * PAGE_SIZE);

  return (
    <section>
      <PageHeader title="Explorer">
        <RigToggle />
      </PageHeader>

      <Toolbar>
        <input
          id="exp-q"
          type="search"
          className={cn(INPUT_FLUSH, "flex-1 bg-transparent")}
          aria-label="Search models"
          placeholder="Search brand or model…"
          value={q}
          onChange={(e) => updateParam({ q: e.target.value })}
        />
        <div className="flex flex-col sm:flex-row items-stretch border-t lg:border-t-0 lg:border-l border-edge flex-none sm:divide-x divide-edge">
          <div className="flex items-stretch divide-x divide-edge flex-1 lg:flex-none min-w-0">
            <span className="inline-flex items-center px-4 min-h-[44px] font-meta text-[12px] text-fg whitespace-nowrap flex-1 lg:flex-none">
              <strong>{result.length.toLocaleString()} models</strong>
            </span>
            <PxSelect
              inline
              ariaLabel="Sort by"
              value={sort}
              onChange={(v) => updateParam({ sort: v })}
              options={[
                { value: "name", label: "Name A–Z" },
                { value: "price", label: "Lowest price" },
                { value: "sources", label: "Most sources" },
                { value: "spread", label: "Lowest spread" },
              ]}
            />
          </div>
          <ActionBar className="border-t sm:border-t-0 border-edge [&>*]:flex-1 sm:[&>*]:flex-none">
            <Button
              flush
              variant={showFilters || activeFilterCount > 0 ? "primary" : "secondary"}
              onClick={() => setShowFilters((v) => !v)}
            >
              Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}
            </Button>
            <Button
              flush
              variant="secondary"
              onClick={() =>
                csv("models", [
                  ["Brand", "Model", "USD", "Rig", "Signature", "Recordings", "Spread dB", ...bandNames],
                  ...result.map((m) => [
                    m.brand, m.name, m.price, lib.rig, signature(m, lib.reference), m.recordings, m.spread,
                    ...(m.bands || Array(6).fill(null)),
                  ]),
                ])
              }
            >
              Export CSV
            </Button>
          </ActionBar>
        </div>
      </Toolbar>

      {showFilters && (
        <FilterBar desktopCols={7}>
          <FormField label="Signature" htmlFor="exp-tuning">
            <PxSelect
              id="exp-tuning"
              value={tuning}
              onChange={(v) => updateParam({ tuning: v })}
              options={[{ value: "", label: "All" }, ...TUNING_SIGNATURES.map((s) => ({ value: s, label: s }))]}
            />
          </FormField>
          <FormField label="Max spread" htmlFor="exp-spread">
            <PxNumberField id="exp-spread" min={0} unit="dB" value={spread} onChange={(v) => updateParam({ spread: v })} />
          </FormField>
          <FormField label="Min price" htmlFor="exp-min">
            <PxNumberField id="exp-min" min={0} unit="USD" value={minPrice} onChange={(v) => updateParam({ min: v })} />
          </FormField>
          <FormField label="Max price" htmlFor="exp-max">
            <PxNumberField id="exp-max" min={0} unit="USD" value={maxPrice} onChange={(v) => updateParam({ max: v })} />
          </FormField>
          <FormField label="Min bass" htmlFor="exp-bass">
            <PxNumberField id="exp-bass" unit="dB" value={bass} onChange={(v) => updateParam({ bass: v })} />
          </FormField>
          <FormField label="Min treble" htmlFor="exp-treble">
            <PxNumberField id="exp-treble" unit="dB" value={treble} onChange={(v) => updateParam({ treble: v })} />
          </FormField>
          <FilterActions>
            <Button flush variant="secondary" onClick={resetAll}>Reset</Button>
          </FilterActions>
        </FilterBar>
      )}

      {!result.length ? (
        <EmptyState
          title="No matching models"
          description={
            minPrice && maxPrice && +minPrice > +maxPrice
              ? "Minimum price exceeds maximum price."
              : "Try loosening your filters."
          }
          action={<Button variant="primary" onClick={resetAll}>Reset filters</Button>}
        />
      ) : (
        <TableWrap ariaLabel="Models catalog">
          <table className="models-list w-full border-separate border-spacing-0">
            <thead>
              <tr>
                <th className={TH_CLASS}>Model</th>
                <th className={TH_CLASS}>Response</th>
                <th className={TH_CLASS}>Signature</th>
                <th className={cn(TH_CLASS, "text-right")}>Price</th>
                <th className={cn(TH_CLASS, "text-right")}>Records</th>
                <th className={cn(TH_CLASS, "text-right")}>Spread</th>
                <th className={TH_CLASS}>Compare</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map((m) => (
                <tr key={m.id} className="hover:bg-surface-2/60">
                  <td className={TD_CLASS}><ModelLink m={m} /></td>
                  <td className={TD_CLASS}><Spark values={m.curve} /></td>
                  <td className={TD_CLASS}>{signatures.get(m.id) ?? "Unmeasured"}</td>
                  <td className={cn(TD_CLASS, "text-right tabular-nums whitespace-nowrap")}>{price(m.price)}</td>
                  <td className={cn(TD_CLASS, "text-right tabular-nums")}>{m.recordings}</td>
                  <td className={cn(TD_CLASS, "text-right tabular-nums whitespace-nowrap")}>{db(m.spread)}</td>
                  <ActionCell minWidth="min-w-[7rem]">
                    {m.curve && <Toggle id={m.id} flush />}
                  </ActionCell>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}

      <Pagination
        sticky
        page={clampedPage}
        pageSize={PAGE_SIZE}
        total={result.length}
        onPage={(p) => {
          updateParam({ page: p > 0 ? String(p) : "" }, false);
          window.scrollTo(0, 0);
        }}
      />
    </section>
  );
}

type Detail = {
  data: {
    sources: { username: string; price: string; measurements: { id: number }[] }[];
    similar: { id: string; distance_db: number; rig_type: string }[];
  };
};

export function ProfilePage() {
  const { id = "" } = useParams();
  const { lib, byID } = useLab();
  const m = byID.get(id);
  const [detail, waiting] = useData<Detail>(id ? `/api/v1/iems/${encodeURIComponent(id)}` : "");
  const [traces, msg] = useData<{ data: Trace[] }>(id ? `/api/v1/iems/${encodeURIComponent(id)}/traces` : "");

  if (!m) {
    return (
      <section>
        <PageHeader title="Model unavailable" backTo="/explorer" backLabel="Back to Explorer" />
        <EmptyState
          title="Model not found on this rig"
          description="Try switching measurement rigs or returning to Explorer."
          action={<ActionLink variant="primary" to="/explorer">Back to Explorer</ActionLink>}
        />
      </section>
    );
  }

  const sig = classifyTuning(m.bands, lib.reference, "catalog");
  const interpretation = describeModel(m.bands, lib.reference, m.recordings, m.spread, "catalog");
  const recordings = traces?.data.filter((t) => t.rig === lib.rig);

  return (
    <section>
      <PageHeader title={full(m)} backTo="/explorer" backLabel="Back to Explorer">
        <RigToggle />
        {m.curve && <Toggle id={id} flush />}
        <ActionLink flush variant="secondary" to={`/eq?model=${encodeURIComponent(id)}`}>
          Open in EQ
        </ActionLink>
        <ActionLink flush variant="secondary" to="/compare">
          View comparison
        </ActionLink>
      </PageHeader>

      <BandStrip
        items={[
          { label: "Price", value: price(m.price) },
          { label: <>Signature <HelpTip topic="methodology" anchor="tuning-classification" label="signature" /></>, value: sig.signature },
          { label: "Recordings", value: m.recordings },
          { label: <>Spread <HelpTip topic="glossary" anchor="measurement-spread" label="spread" /></>, value: db(m.spread) },
          { label: <>Confidence <HelpTip topic="glossary" anchor="measurement-confidence" label="confidence" /></>, value: confidence(m) },
        ]}
      />

      <Note>{interpretation}</Note>

      {m.curve ? (
        <>
          <Plot
            lines={[
              { name: full(m), values: m.curve },
              {
                name: `${lib.rig} catalog median`,
                values: lib.reference.length === 6 ? m.curve.map(() => 0) : lib.reference,
                dashed: true,
                width: 1,
                color: "#8d97a6",
              },
            ].slice(0, lib.reference.length === lib.hz.length ? 2 : 1)}
          />
          <BandStrip items={bandNames.map((b, i) => ({ label: b, value: db(m.bands![i]) }))} />
        </>
      ) : (
        <EmptyState title="No curve on this rig" description={`No usable frequency response is available on ${lib.rig}.`} />
      )}

      <SectionHeader title={`Recordings · ${lib.rig}`} />
      {!recordings ? (
        msg
      ) : !recordings.length ? (
        <Note>No recordings on this rig.</Note>
      ) : (
        <TableWrap ariaLabel="Recordings">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className={TH_CLASS}>Source</th>
                <th className={TH_CLASS}>Variant</th>
                <th className={TH_CLASS}>Channel</th>
                <th className={TH_CLASS}>Listed price</th>
                <th className={TH_CLASS}>File</th>
              </tr>
            </thead>
            <tbody>
              {recordings.map((t) => (
                <tr key={t.id} className="hover:bg-surface-2/60">
                  <td className={TD_CLASS}>{t.source}</td>
                  <td className={TD_CLASS}>{t.label}</td>
                  <td className={TD_CLASS}>{t.channel} {t.sample}</td>
                  <td className={TD_CLASS}>
                    {detail?.data.sources.find((s) => s.measurements.some((x) => x.id === t.id))?.price || "-"}
                  </td>
                  <td className={TD_CLASS}>
                    {isSnapshotMode() ? (
                      <button
                        type="button"
                        className="p-0 border-0 bg-transparent text-accent hover:underline cursor-pointer font-sans text-[13px]"
                        onClick={() =>
                          import("../lib/snapshotApi").then((s) =>
                            s.downloadSnapshotRawTrace(lib.hz, t, full(m)),
                          )
                        }
                      >
                        Original
                      </button>
                    ) : (
                      <a download href={`/api/v1/measurements/${t.id}/raw`}>Original</a>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}

      <SectionHeader title="Similar responses" />
      {!detail ? (
        waiting
      ) : (
        <div className="grid gap-px bg-edge border-b border-edge">
          {detail.data.similar
            .filter((s) => s.rig_type === lib.rig && byID.has(s.id))
            .map((s) => {
              const peer = byID.get(s.id)!;
              return (
                <div className="grid grid-cols-[1fr_auto_auto] items-stretch bg-surface" key={s.id}>
                  <div className="px-4 py-3 flex items-center min-w-0"><ModelLink m={peer} /></div>
                  <span className="px-4 py-3 border-l border-edge flex items-center text-muted font-mono text-[11.5px] whitespace-nowrap">
                    {price(peer.price)} · {db(s.distance_db)}
                  </span>
                  <div className="border-l border-edge flex items-stretch">
                    <Toggle id={s.id} flush />
                  </div>
                </div>
              );
            })}
        </div>
      )}
    </section>
  );
}
