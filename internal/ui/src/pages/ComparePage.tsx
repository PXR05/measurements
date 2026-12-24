import React, { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { apiFetch } from "../lib/api";
import {
  Measured,
  Model,
  Pill,
  RigToggle,
  Trace,
  average,
  csv,
  full,
  price,
  useApp,
  useData,
  useLab,
} from "../model";
import { Line, Plot } from "../components/Plot";
import { PxCombobox } from "../components/px/PxCombobox";
import { PxSelect } from "../components/px/PxSelect";
import {
  ActionBar,
  ActionLink,
  Button,
  EmptyState,
  FilterBar,
  FormField,
  HelpTip,
  Note,
  PageHeader,
  Panel,
  SectionHeader,
  SwitchCell,
  Toolbar,
} from "../components/ui";

function Recordings({
  m,
  selected,
  toggle,
}: {
  m: Model;
  selected: Map<number, Trace>;
  toggle: (t: Trace) => void;
}) {
  const { lib } = useLab();
  const [data, loading] = useData<{ data: Trace[] }>(
    `/api/v1/iems/${encodeURIComponent(m.id)}/traces`,
  );
  const rigTraces = data?.data.filter((t) => t.rig === lib.rig && t.curve) || [];
  return (
    <Panel title={full(m)}>
      {!data ? (
        loading
      ) : !rigTraces.length ? (
        <p className="m-0 text-muted font-mono text-[12px]">No individual traces on {lib.rig}.</p>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-x-4 gap-y-2">
          {rigTraces.map((t) => (
            <label className="inline-flex items-center gap-2 cursor-pointer text-fg text-[13px]" key={t.id}>
              <input
                type="checkbox"
                checked={selected.has(t.id)}
                onChange={() => toggle(t)}
              />
              <span>
                {t.source} · {t.label} · {t.channel}
                {t.sample}
              </span>
            </label>
          ))}
        </div>
      )}
    </Panel>
  );
}

export function ComparePage() {
  const { setRig } = useApp();
  const { compare, setCompare, byID, lib, models: allModels, target } = useLab();
  const [params, setParams] = useSearchParams();
  const [norm, setNorm] = useState(params.get("norm") || "band");
  const [smooth, setSmooth] = useState(Number(params.get("smooth") || 0) || 0);
  const [diff, setDiff] = useState(params.get("diff") === "1");
  const [overlay, setOverlay] = useState(
    params.get("target") === "1" || Boolean(params.get("target")?.includes(",")),
  );
  const [msg, setMsg] = useState("");
  const [selected, setSelected] = useState<Map<number, Trace>>(new Map());

  const pickerOptions = useMemo(
    () =>
      allModels
        .filter((m) => !compare.includes(m.id))
        .map((m) => ({ value: m.id, label: full(m), meta: price(m.price) })),
    [allModels, compare],
  );

  useEffect(() => {
    const urlRig = params.get("rig");
    if (urlRig === "711" || urlRig === "5128") setRig(urlRig);
    const idsParam = params.get("ids");
    if (idsParam) {
      const cleaned = [
        ...new Set(
          idsParam
            .split(",")
            .filter((x) => /^[a-zA-Z0-9_.\-%]+$/.test(x))
            .map((x) => decodeURIComponent(x)),
        ),
      ].slice(0, 6);
      if (cleaned.length) setCompare(cleaned);
    }
    const tracesParam = params.get("traces");
    if (tracesParam && idsParam) {
      const traceIds = tracesParam
        .split(",")
        .map(Number)
        .filter((n) => Number.isFinite(n) && n > 0);
      const modelIds = idsParam.split(",").filter(Boolean).slice(0, 6);
      if (traceIds.length && modelIds.length) {
        let active = true;
        Promise.all(
          modelIds.map((id) =>
            apiFetch<{ data: Trace[] }>(`/api/v1/iems/${encodeURIComponent(id)}/traces`),
          ),
        )
          .then((rows) => {
            if (!active) return;
            const next = new Map<number, Trace>();
            for (const r of rows) {
              for (const t of (r.data || []) as Trace[]) {
                if (t.curve && t.rig === (urlRig || lib.rig) && traceIds.includes(t.id)) {
                  next.set(t.id, t);
                }
              }
            }
            setSelected(next);
          })
          .catch(() => setMsg("Could not restore individual recordings."));
        return () => {
          active = false;
        };
      }
    }
  }, []);

  const models = compare
    .map((id) => byID.get(id))
    .filter((m): m is Measured => !!m?.curve);

  const sharedValues = params.get("target")?.split(",").map(Number);
  const activeTarget =
    sharedValues?.length === lib.hz.length &&
    sharedValues.every((x) => Number.isFinite(x) && Math.abs(x) <= 60)
      ? sharedValues
      : target;

  const series: Line[] = models.map((m) => ({ name: full(m), values: m.curve }));
  for (const t of selected.values()) {
    series.push({
      name: `${t.source} ${t.label} ${t.channel}${t.sample} #${t.id}`,
      values: t.curve!,
      width: 1.25,
    });
  }
  if (overlay) {
    series.push({ name: "Target", values: activeTarget, dashed: true, width: 1.5, color: "#9aa8b8" });
  }

  function process(v: number[]) {
    const smoothed = smooth
      ? v.map((_, i) =>
          average(
            v.filter((__, j) => Math.abs(Math.log2(lib.hz[j] / lib.hz[i])) <= 0.5 / smooth),
          ),
        )
      : v;
    const offset =
      norm === "band"
        ? average(smoothed.filter((_, i) => lib.hz[i] >= 500 && lib.hz[i] <= 1000))
        : smoothed[
            lib.hz.reduce(
              (best, x, i) => (Math.abs(x - +norm) < Math.abs(lib.hz[best] - +norm) ? i : best),
              0,
            )
          ];
    return smoothed.map((n) => n - offset);
  }

  const base = models.length ? process(models[0].curve) : [];
  const lines = series.map((l) => ({
    ...l,
    values: process(l.values).map((n, i) => (diff && base.length ? n - base[i] : n)),
  }));

  async function share() {
    const next = new URLSearchParams({
      rig: lib.rig,
      ids: compare.join(","),
      norm,
      smooth: String(smooth),
      diff: diff ? "1" : "0",
    });
    if (overlay) next.set("target", activeTarget.map((v) => v.toFixed(2)).join(","));
    if (selected.size) next.set("traces", [...selected.keys()].join(","));
    setParams(next, { replace: true });
    const href = `${window.location.origin}/compare?${next.toString()}`;
    try {
      await navigator.clipboard.writeText(href);
      setMsg("Comparison link copied.");
    } catch {
      setMsg(href);
    }
  }

  return (
    <section>
      <PageHeader title="Compare">
        <RigToggle />
      </PageHeader>

      <Toolbar>
        {compare.length < 6 ? (
          <div className="flex-1 min-w-0">
            <PxCombobox
              ariaLabel="Add a model to compare"
              placeholder="Add a model to compare (up to 6)…"
              options={pickerOptions}
              onSelect={(id) => setCompare([...compare, id])}
            />
          </div>
        ) : (
          <span className="inline-flex items-center px-4 min-h-11 text-muted font-mono text-[12px]">
            Maximum 6 models selected
          </span>
        )}
        <ActionBar className="border-t lg:border-t-0 lg:border-l border-edge [&>*]:flex-1 lg:[&>*]:flex-none">
          <Button flush variant="secondary" disabled={!models.length} onClick={share}>
            Copy link
          </Button>
          <Button
            flush
            variant="secondary"
            disabled={!models.length}
            onClick={() =>
              csv("comparison", [
                ["Hz", ...lines.map((l) => l.name)],
                ...lib.hz.map((hz, i) => [hz, ...lines.map((l) => +l.values[i].toFixed(3))]),
              ])
            }
          >
            Export CSV
          </Button>
          {compare.length > 0 && (
            <Button
              flush
              variant="ghost"
              onClick={() => {
                setSelected(new Map());
                setCompare([]);
              }}
            >
              Clear all
            </Button>
          )}
        </ActionBar>
      </Toolbar>

      {msg && <Note role="status">{msg}</Note>}

      <Pill
        ids={compare}
        remove={(id) => {
          setSelected(new Map());
          setCompare(compare.filter((x) => x !== id));
        }}
      />

      {!compare.length && (
        <EmptyState
          title="No models selected"
          description="Search above or add models from Explorer."
          action={<ActionLink variant="primary" to="/explorer">Open Explorer</ActionLink>}
        />
      )}

      {models.length !== compare.length && compare.length > 0 && (
        <Note>Some selected models have no measurement on {lib.rig}.</Note>
      )}

      {models.length > 0 && (
        <>
          <FilterBar desktopCols={5}>
            <FormField
              label={<>Normalize at <HelpTip topic="glossary" anchor="normalization" label="normalization" /></>}
              htmlFor="cmp-norm"
            >
              <PxSelect
                id="cmp-norm"
                value={norm}
                onChange={setNorm}
                options={[
                  { value: "band", label: "500–1000 Hz" },
                  { value: "100", label: "100 Hz" },
                  { value: "500", label: "500 Hz" },
                  { value: "1000", label: "1000 Hz" },
                  { value: "2000", label: "2000 Hz" },
                ]}
              />
            </FormField>

            <FormField
              label={<>Smoothing <HelpTip topic="glossary" anchor="smoothing" label="smoothing" /></>}
              htmlFor="cmp-smooth"
            >
              <PxSelect
                id="cmp-smooth"
                value={String(smooth)}
                onChange={(v) => setSmooth(Number(v))}
                options={[
                  { value: "0", label: "Off" },
                  { value: "6", label: "1/6 octave" },
                  { value: "3", label: "1/3 octave" },
                  { value: "1", label: "1 octave" },
                ]}
              />
            </FormField>

            <SwitchCell
              label="Show target curve"
              checked={overlay}
              onChange={setOverlay}
            />

            <SwitchCell
              span={2}
              label={`Difference from ${full(models[0])}`}
              checked={diff}
              onChange={setDiff}
            />
          </FilterBar>

          <Plot lines={lines} />

          <SectionHeader title="Individual recordings" />
          {models.map((m) => (
            <Recordings
              key={m.id}
              m={m}
              selected={selected}
              toggle={(t) => {
                const next = new Map(selected);
                if (next.has(t.id)) next.delete(t.id);
                else next.set(t.id, t);
                setSelected(next);
              }}
            />
          ))}
        </>
      )}
    </section>
  );
}
