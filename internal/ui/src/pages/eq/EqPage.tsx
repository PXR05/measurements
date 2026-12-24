import React, { useMemo, useReducer, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { RigToggle, download, full, price, useLab } from "../../model";
import {
  EQFilter,
  SampleRate,
  calculatePreamp,
  combinedResponseDB,
  exportEqualizerAPO,
  fitParametricEQ,
  makeFilterId,
  parseEqualizerAPO,
  parseTargetText,
  weightedErrorRMS,
} from "../../lib/biquad";
import { toast } from "../../lib/api";
import { PxSelect } from "../../components/px/PxSelect";
import { PxCombobox } from "../../components/px/PxCombobox";
import { PxNumberField } from "../../components/px/PxNumberField";
import { PxSwitch } from "../../components/px/PxSwitch";
import {
  ActionBar,
  Alert,
  BandStrip,
  Button,
  FilterActions,
  FilterBar,
  FormField,
  FormGrid,
  HelpTip,
  Note,
  PageHeader,
  SectionHeader,
  Toolbar,
} from "../../components/ui";
import { EqChart } from "./EqChart";
import { EqFilterTable } from "./EqFilterTable";

function defaultFilters(): EQFilter[] {
  return [
    { id: makeFilterId(), enabled: true, type: "LSC", freq: 105, gain: 0, q: 0.7 },
    { id: makeFilterId(), enabled: true, type: "PK", freq: 250, gain: 0, q: 1.0 },
    { id: makeFilterId(), enabled: true, type: "PK", freq: 1000, gain: 0, q: 1.4 },
    { id: makeFilterId(), enabled: true, type: "PK", freq: 3000, gain: 0, q: 1.4 },
    { id: makeFilterId(), enabled: true, type: "HSC", freq: 6000, gain: 0, q: 0.7 },
  ];
}

interface FilterState {
  filters: EQFilter[];
  history: EQFilter[][];
  future: EQFilter[][];
}

type FilterAction =
  | { type: "commit"; next: EQFilter[] }
  | { type: "replace"; next: EQFilter[] }
  | { type: "push"; snapshot: EQFilter[] }
  | { type: "undo" }
  | { type: "redo" };

function filterReducer(state: FilterState, action: FilterAction): FilterState {
  switch (action.type) {
    case "commit":
      return { filters: action.next, history: [...state.history.slice(-39), state.filters], future: [] };
    case "replace":
      return { ...state, filters: action.next };
    case "push":
      return { ...state, history: [...state.history.slice(-39), action.snapshot], future: [] };
    case "undo":
      if (!state.history.length) return state;
      return { filters: state.history[state.history.length - 1], history: state.history.slice(0, -1), future: [state.filters, ...state.future] };
    case "redo":
      if (!state.future.length) return state;
      return { filters: state.future[0], history: [...state.history, state.filters], future: state.future.slice(1) };
  }
}

export function EqPage() {
  const { lib, models, target, setTarget, byID } = useLab();
  const [params, setParams] = useSearchParams();
  const [modelId, setModelId] = useState(params.get("model") || "");
  const [sampleRate, setSampleRate] = useState<SampleRate>(48000);
  const [filterState, dispatch] = useReducer(filterReducer, undefined, () => ({
    filters: defaultFilters(),
    history: [],
    future: [],
  }));
  const { filters, history, future } = filterState;
  const dragSnapshotRef = useRef<EQFilter[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [bypassAll, setBypassAll] = useState(false);
  const [showFitSettings, setShowFitSettings] = useState(false);

  const [manualPreamp, setManualPreamp] = useState("");
  const [maxFilters, setMaxFilters] = useState("8");
  const [minFreq, setMinFreq] = useState("20");
  const [maxFreq, setMaxFreq] = useState("8000");
  const [maxBoost, setMaxBoost] = useState("6");
  const [fitting, setFitting] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");

  const targetInputRef = useRef<HTMLInputElement>(null);
  const apoInputRef = useRef<HTMLInputElement>(null);

  const modelOptions = useMemo(
    () => models.map((m) => ({ value: m.id, label: full(m), meta: price(m.price) })),
    [models],
  );

  const model = byID.get(modelId);
  const original = model?.curve ?? null;
  const originalLabel = model ? full(model) : "Model";

  const combinedEQ = useMemo(() => combinedResponseDB(lib.hz, filters, sampleRate), [lib.hz, filters, sampleRate]);
  const equalized = useMemo(() => (original ? original.map((v, i) => v + combinedEQ[i]) : null), [original, combinedEQ]);

  const { maxBoost: peakBoost, recommendedPreamp } = useMemo(
    () => calculatePreamp(bypassAll ? [] : filters, sampleRate, 0),
    [filters, bypassAll, sampleRate],
  );
  const hasManualPreamp = manualPreamp.trim() !== "" && Number.isFinite(Number(manualPreamp));
  const effectivePreamp = hasManualPreamp ? Number(manualPreamp) : recommendedPreamp;
  const headroomWarning = peakBoost + effectivePreamp > 0.05;

  const minF = Number(minFreq) || 20;
  const maxF = Number(maxFreq) || 8000;
  const rmsBefore = useMemo(() => (original ? weightedErrorRMS(lib.hz, original, target, minF, maxF, maxF) : null), [lib.hz, original, target, minF, maxF]);
  const rmsAfter = useMemo(() => (equalized ? weightedErrorRMS(lib.hz, equalized, target, minF, maxF, maxF) : null), [lib.hz, equalized, target, minF, maxF]);

  const updateImmediate = (id: string, patch: Partial<EQFilter>) =>
    dispatch({ type: "replace", next: filters.map((f) => (f.id === id ? { ...f, ...patch } : f)) });
  const updateCommitted = (id: string, patch: Partial<EQFilter>) =>
    dispatch({ type: "commit", next: filters.map((f) => (f.id === id ? { ...f, ...patch } : f)) });

  const runAutoEQ = () => {
    if (!original) {
      toast("Select a model first", "", "warning");
      return;
    }
    setFitting(true);
    setStatusMsg("Fitting Equalizer APO filters…");
    setTimeout(() => {
      const res = fitParametricEQ(lib.hz, original, target, {
        maxFilters: Number(maxFilters) || 8,
        minFreq: minF,
        maxFreq: maxF,
        maxBoost: Number(maxBoost) || 6,
        maxCut: 9,
        useShelves: true,
        sampleRate,
        lockedFilters: [],
        safetyMargin: 0,
      });
      dispatch({ type: "commit", next: res.filters });
      setManualPreamp("");
      setBypassAll(false);
      setFitting(false);
      setStatusMsg(
        `Fitted ${res.activeCount} bands · RMS ${res.rmsBefore.toFixed(2)} → ${res.rmsAfter.toFixed(2)} dB (${res.improvementPct.toFixed(1)}% improvement).`,
      );
    }, 10);
  };

  const handleImportTarget = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const parsed = parseTargetText(text, lib.hz, true);
    e.target.value = "";
    if (parsed.error || !parsed.values) {
      toast("Invalid target file", parsed.error || "Parse error", "danger");
      return;
    }
    setTarget(parsed.values);
    toast("Target imported", `${parsed.points} points loaded from ${file.name}.`, "success");
  };

  const handleImportAPO = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    const parsed = parseEqualizerAPO(text);
    e.target.value = "";
    if (parsed.error) {
      toast("Invalid APO config", parsed.error, "danger");
      return;
    }
    if (parsed.filters.length) dispatch({ type: "commit", next: parsed.filters });
    if (parsed.preamp != null) setManualPreamp(String(parsed.preamp));
    setBypassAll(false);
    toast("APO config loaded", `${parsed.filters.length} filter bands imported.`, "success");
  };

  const apoText = useMemo(
    () => exportEqualizerAPO(filters, effectivePreamp, `${originalLabel} (${sampleRate} Hz)`),
    [filters, effectivePreamp, originalLabel, sampleRate],
  );

  const handleCopyAPO = async () => {
    try {
      await navigator.clipboard.writeText(apoText);
      toast("APO config copied", "Ready to paste into Equalizer APO.", "success");
    } catch {
      toast("Copy unavailable", "Use Export Equalizer APO (.txt) instead.", "warning");
    }
  };

  return (
    <section>
      <PageHeader title="Parametric EQ">
        <RigToggle />
      </PageHeader>

      <FilterBar desktopCols={4}>
        <div className="sm:col-span-2 bg-surface min-w-0">
          <PxCombobox
            id="eq-model"
            label="Model"
            placeholder="Search brand or model…"
            clearOnSelect={false}
            value={modelId}
            selectedLabel={model ? full(model) : ""}
            options={modelOptions}
            onSelect={(id) => {
              setModelId(id);
              const next = new URLSearchParams(params);
              next.set("model", id);
              setParams(next, { replace: true });
            }}
            onClear={() => {
              setModelId("");
              const next = new URLSearchParams(params);
              next.delete("model");
              setParams(next, { replace: true });
            }}
          />
        </div>

        <FormField label="Target" htmlFor="eq-target-pick">
          <PxSelect
            id="eq-target-pick"
            value=""
            placeholder="Choose target…"
            onChange={(v) => {
              if (v === "flat") setTarget(lib.hz.map(() => 0));
              else if (v === "model" && original) setTarget([...original]);
            }}
            options={[
              { value: "flat", label: "Flat (0 dB)" },
              ...(original ? [{ value: "model", label: "Match active model" }] : []),
            ]}
          />
        </FormField>

        <FilterActions>
          <Button flush variant="secondary" onClick={() => targetInputRef.current?.click()}>
            Import target
          </Button>
        </FilterActions>
      </FilterBar>

      <input ref={targetInputRef} type="file" accept=".csv,.txt" hidden onChange={handleImportTarget} />
      <input ref={apoInputRef} type="file" accept=".txt" hidden onChange={handleImportAPO} />

      <EqChart
        hz={lib.hz}
        original={original}
        originalLabel={originalLabel}
        target={target}
        equalized={equalized}
        combinedEQ={combinedEQ}
        filters={filters}
        selectedFilterId={selectedId}
        sampleRate={sampleRate}
        showOriginal
        showTarget
        showEqualized
        showCombined
        showError={false}
        bypassAll={bypassAll}
        onSelectFilter={setSelectedId}
        onDragStart={() => { dragSnapshotRef.current = filters; }}
        onUpdateFilter={updateImmediate}
        onDragEnd={() => {
          if (dragSnapshotRef.current) {
            dispatch({ type: "push", snapshot: dragSnapshotRef.current });
            dragSnapshotRef.current = null;
          }
        }}
      />

      <Toolbar>
        <ActionBar className="lg:border-r border-edge [&>*]:flex-1 lg:[&>*]:flex-none">
          <Button flush variant="primary" disabled={!original || fitting} onClick={runAutoEQ}>
            {fitting ? "Fitting…" : "Auto-EQ"}
          </Button>
          <PxSwitch
            fill
            label={bypassAll ? "Bypassed" : "Active"}
            checked={!bypassAll}
            onChange={(on) => setBypassAll(!on)}
          />
          <Button flush variant="secondary" disabled={!history.length} onClick={() => dispatch({ type: "undo" })}>
            Undo
          </Button>
          <Button flush variant="secondary" disabled={!future.length} onClick={() => dispatch({ type: "redo" })}>
            Redo
          </Button>
        </ActionBar>
        <ActionBar className="border-t lg:border-t-0 lg:border-l border-edge [&>*]:flex-1 lg:[&>*]:flex-none">
          <Button
            flush
            variant={showFitSettings ? "primary" : "secondary"}
            aria-pressed={showFitSettings}
            onClick={() => setShowFitSettings((v) => !v)}
          >
            Fit settings
          </Button>
        </ActionBar>
      </Toolbar>

      {showFitSettings && (
        <FormGrid cols={6}>
          <FormField label="Sample rate" htmlFor="eq-sr">
            <PxSelect
              id="eq-sr"
              value={String(sampleRate)}
              onChange={(v) => setSampleRate(Number(v) as SampleRate)}
              options={[
                { value: "44100", label: "44.1 kHz" },
                { value: "48000", label: "48 kHz" },
                { value: "96000", label: "96 kHz" },
              ]}
            />
          </FormField>
          <FormField label="Max bands" htmlFor="auto-n">
            <PxNumberField id="auto-n" min={1} max={16} step={1} value={maxFilters} onChange={setMaxFilters} />
          </FormField>
          <FormField label="Min Hz" htmlFor="auto-minf">
            <PxNumberField id="auto-minf" min={20} max={10000} step={10} unit="Hz" value={minFreq} onChange={setMinFreq} />
          </FormField>
          <FormField label="Max Hz" htmlFor="auto-maxf">
            <PxNumberField id="auto-maxf" min={200} max={20000} step={100} unit="Hz" value={maxFreq} onChange={setMaxFreq} />
          </FormField>
          <FormField label="Max boost" htmlFor="auto-boost">
            <PxNumberField id="auto-boost" min={0} max={18} step={0.5} unit="dB" value={maxBoost} onChange={setMaxBoost} />
          </FormField>
          <FormField label="Preamp override" htmlFor="eq-preamp">
            <PxNumberField
              id="eq-preamp"
              min={-24}
              max={6}
              step={0.1}
              unit="dB"
              placeholder={recommendedPreamp.toFixed(1)}
              value={manualPreamp}
              onChange={setManualPreamp}
            />
          </FormField>
        </FormGrid>
      )}

      <BandStrip
        items={[
          {
            label: <>RMS error <HelpTip topic="glossary" anchor="rms-error" label="RMS error" /></>,
            value: rmsBefore != null && rmsAfter != null ? `${rmsBefore.toFixed(2)} → ${rmsAfter.toFixed(2)} dB` : "-",
          },
          {
            label: <>Preamp <HelpTip topic="glossary" anchor="preamp" label="preamp" /></>,
            value: `${effectivePreamp.toFixed(1)} dB${peakBoost > 0 ? ` (peak +${peakBoost.toFixed(1)})` : ""}`,
          },
          {
            label: "Active bands",
            value: bypassAll ? 0 : filters.filter((f) => f.enabled).length,
          },
        ]}
      />

      {headroomWarning && (
        <Alert tone="warning">
          Peak boost ({peakBoost.toFixed(1)} dB) exceeds preamp headroom ({effectivePreamp.toFixed(1)} dB). Lower preamp to avoid clipping.
        </Alert>
      )}

      {statusMsg && <Note role="status">{statusMsg}</Note>}

      <SectionHeader
        title={<>Parametric filters <HelpTip topic="glossary" anchor="parametric-eq" label="parametric EQ" /></>}
        actions={
          <>
            <Button
              flush
              variant="secondary"
              onClick={() =>
                dispatch({
                  type: "commit",
                  next: [...filters, { id: makeFilterId(), enabled: true, type: "PK", freq: 1000, gain: 0, q: 1.4 }],
                })
              }
            >
              + Add band
            </Button>
            <Button
              flush
              variant="ghost"
              onClick={() => {
                setManualPreamp("");
                dispatch({ type: "commit", next: defaultFilters() });
              }}
            >
              Reset
            </Button>
          </>
        }
      />

      <EqFilterTable
        filters={filters}
        selectedId={selectedId}
        sampleRate={sampleRate}
        onSelect={setSelectedId}
        onUpdateImmediate={updateImmediate}
        onUpdateCommitted={updateCommitted}
        onDelete={(id) => dispatch({ type: "commit", next: filters.filter((x) => x.id !== id) })}
      />

      <Toolbar className="sticky bottom-0 z-20 border-t border-edge bg-surface">
        <ActionBar className="lg:border-r border-edge [&>*]:flex-1 lg:[&>*]:flex-none">
          <Button flush variant="secondary" onClick={handleCopyAPO}>
            Copy APO config
          </Button>
          <Button flush variant="secondary" onClick={() => apoInputRef.current?.click()}>
            Import APO (.txt)
          </Button>
        </ActionBar>
        <ActionBar className="border-t lg:border-t-0 lg:border-l border-edge [&>*]:flex-1 lg:[&>*]:flex-none">
          <Button flush variant="primary" onClick={() => download("equalizer.txt", apoText)}>
            Export Equalizer APO (.txt)
          </Button>
        </ActionBar>
      </Toolbar>
    </section>
  );
}
