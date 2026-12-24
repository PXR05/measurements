import React, { useMemo, useRef, useState } from "react";
import { Chart } from "../../components/Plot";
import { EQFilter, SampleRate, biquadMagnitudeDB } from "../../lib/biquad";

const MIN_HZ = 20;
const MAX_HZ = 20000;
const LOG_MIN = Math.log10(MIN_HZ);
const LOG_MAX = Math.log10(MAX_HZ);

function hzToXFrac(hz: number): number {
  const clamped = Math.min(MAX_HZ, Math.max(MIN_HZ, hz));
  return (Math.log10(clamped) - LOG_MIN) / (LOG_MAX - LOG_MIN);
}

function xFracToHz(frac: number): number {
  const clamped = Math.min(1, Math.max(0, frac));
  return Math.round(Math.pow(10, LOG_MIN + clamped * (LOG_MAX - LOG_MIN)));
}

export interface EqChartProps {
  hz: number[];
  original: number[] | null;
  originalLabel: string;
  target: number[];
  equalized: number[] | null;
  combinedEQ: number[];
  filters: EQFilter[];
  selectedFilterId: string | null;
  sampleRate: SampleRate;
  showOriginal: boolean;
  showTarget: boolean;
  showEqualized: boolean;
  showCombined: boolean;
  showError: boolean;
  bypassAll: boolean;
  onSelectFilter: (id: string) => void;
  onDragStart: () => void;
  onUpdateFilter: (id: string, patch: Partial<EQFilter>) => void;
  onDragEnd: () => void;
}

export function EqChart({
  hz,
  original,
  originalLabel,
  target,
  equalized,
  combinedEQ,
  filters,
  selectedFilterId,
  sampleRate,
  showOriginal,
  showTarget,
  showEqualized,
  showCombined,
  showError,
  bypassAll,
  onSelectFilter,
  onDragStart,
  onUpdateFilter,
  onDragEnd,
}: EqChartProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef<string | null>(null);
  const [hoverInfo, setHoverInfo] = useState<{ freq: number; gain: number } | null>(null);

  const selectedFilter = filters.find((f) => f.id === selectedFilterId) || null;
  const activeEQ = useMemo(() => (bypassAll ? hz.map(() => 0) : combinedEQ), [bypassAll, combinedEQ, hz]);

  const series = useMemo(() => {
    const out: Record<string, any>[] = [];
    if (showTarget) {
      out.push({
        type: "line",
        name: "Target",
        showSymbol: false,
        lineStyle: { width: 1.5, type: "dashed", color: "#9aa8b8" },
        itemStyle: { color: "#9aa8b8" },
        data: target.map((v, i) => [hz[i], +v.toFixed(2)]),
      });
    }
    if (showOriginal && original) {
      out.push({
        type: "line",
        name: originalLabel,
        showSymbol: false,
        lineStyle: { width: 2, color: "#459eda" },
        itemStyle: { color: "#459eda" },
        data: original.map((v, i) => [hz[i], +v.toFixed(2)]),
      });
    }
    if (showEqualized && equalized) {
      out.push({
        type: "line",
        name: bypassAll ? "Equalized (bypassed)" : "Equalized",
        showSymbol: false,
        lineStyle: { width: 2.25, color: "#75ac54" },
        itemStyle: { color: "#75ac54" },
        data: (bypassAll && original ? original : equalized).map((v, i) => [
          hz[i],
          +v.toFixed(2),
        ]),
      });
    }
    if (showCombined) {
      out.push({
        type: "line",
        name: "Combined EQ",
        showSymbol: false,
        lineStyle: { width: 1.75, color: "#e59a39" },
        itemStyle: { color: "#e59a39" },
        data: activeEQ.map((v, i) => [hz[i], +v.toFixed(2)]),
      });
    }
    if (showError && equalized && original) {
      const refCurve = bypassAll ? original : equalized;
      out.push({
        type: "line",
        name: "Target error",
        showSymbol: false,
        lineStyle: { width: 1.25, type: "dotted", color: "#ed7474" },
        itemStyle: { color: "#ed7474" },
        data: refCurve.map((v, i) => [hz[i], +(v - target[i]).toFixed(2)]),
      });
    }
    if (selectedFilter && selectedFilter.enabled && !bypassAll) {
      out.push({
        type: "line",
        name: `Filter ${filters.indexOf(selectedFilter) + 1} (${selectedFilter.type})`,
        showSymbol: false,
        lineStyle: { width: 1.5, color: "#c083de" },
        areaStyle: { color: "rgba(192,131,222,0.14)" },
        itemStyle: { color: "#c083de" },
        data: hz.map((f) => [
          f,
          +biquadMagnitudeDB(f, selectedFilter, sampleRate).toFixed(2),
        ]),
      });
    }
    return out;
  }, [
    hz,
    original,
    originalLabel,
    target,
    equalized,
    activeEQ,
    showOriginal,
    showTarget,
    showEqualized,
    showCombined,
    showError,
    bypassAll,
    selectedFilter,
    filters,
    sampleRate,
  ]);

  const yMin = -18;
  const yMax = 18;
  const padLeft = 58;
  const padRight = 28;
  const padTop = 44;
  const padBottom = 46;

  const clientToFreqGain = (clientX: number, clientY: number) => {
    const el = wrapRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const plotW = Math.max(1, rect.width - padLeft - padRight);
    const plotH = Math.max(1, rect.height - padTop - padBottom);
    const xFrac = (clientX - rect.left - padLeft) / plotW;
    const yFrac = 1 - (clientY - rect.top - padTop) / plotH;
    const freq = xFracToHz(xFrac);
    const gain = Math.round(Math.min(18, Math.max(-18, yMin + yFrac * (yMax - yMin))) * 2) / 2;
    return { freq, gain };
  };

  return (
    <div
      ref={wrapRef}
      className="relative w-full bg-surface border-b border-edge"
      onPointerMove={(e) => {
        const coords = clientToFreqGain(e.clientX, e.clientY);
        if (coords) setHoverInfo(coords);
        if (draggingRef.current && coords) {
          onUpdateFilter(draggingRef.current, { freq: coords.freq, gain: coords.gain });
        }
      }}
      onPointerUp={() => {
        if (draggingRef.current) {
          draggingRef.current = null;
          onDragEnd();
        }
      }}
      onPointerLeave={() => {
        setHoverInfo(null);
      }}
    >
      <Chart
        className="h-[clamp(320px,46vh,520px)] border-b-0"
        ariaLabel="Parametric EQ frequency response graph"
        options={{
          grid: { left: padLeft, right: padRight, top: padTop, bottom: padBottom },
          legend: { type: "scroll", top: 6 },
          xAxis: {
            type: "log",
            min: MIN_HZ,
            max: MAX_HZ,
            axisLabel: {
              formatter: (n: number) => (n >= 1000 ? `${n / 1000} kHz` : `${n} Hz`),
            },
          },
          yAxis: {
            type: "value",
            min: yMin,
            max: yMax,
            axisLabel: { formatter: "{value} dB" },
          },
          series,
        }}
      />

      <div
        className="absolute pointer-events-none"
        style={{
          left: padLeft,
          right: padRight,
          top: padTop,
          bottom: padBottom,
        }}
        aria-label="Filter handles"
      >
        {filters.map((f, idx) => {
          const leftPct = hzToXFrac(f.freq) * 100;
          const topPct = (1 - (Math.min(yMax, Math.max(yMin, f.gain)) - yMin) / (yMax - yMin)) * 100;
          const isSelected = f.id === selectedFilterId;
          return (
            <button
              key={f.id}
              type="button"
              className={`absolute -translate-x-1/2 -translate-y-1/2 w-6 h-6 border-2 font-meta text-[11px] font-bold grid place-items-center cursor-grab pointer-events-auto p-0 touch-none ${
                isSelected
                  ? "border-[#c083de] bg-[#c083de] text-[#08090c] z-10"
                  : "border-fg bg-surface text-fg"
              } ${!f.enabled || bypassAll ? "opacity-40" : ""}`}
              style={{ left: `${leftPct}%`, top: `${topPct}%` }}
              title={`Band ${idx + 1}: ${f.type} ${Math.round(f.freq)} Hz, ${f.gain >= 0 ? "+" : ""}${f.gain.toFixed(1)} dB, Q ${f.q.toFixed(2)} (scroll to adjust Q)`}
              aria-label={`Band ${idx + 1} ${f.type} handle`}
              onPointerDown={(e) => {
                e.stopPropagation();
                onSelectFilter(f.id);
                if (!f.locked) {
                  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                  onDragStart();
                  draggingRef.current = f.id;
                }
              }}
              onWheel={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (f.locked) return;
                const delta = e.deltaY < 0 ? 0.15 : -0.15;
                const nextQ = Math.round(Math.min(12, Math.max(0.2, f.q + delta)) * 100) / 100;
                onUpdateFilter(f.id, { q: nextQ });
              }}
            >
              {idx + 1}
            </button>
          );
        })}
      </div>

      {hoverInfo && (
        <div
          className="absolute right-8 top-2.5 px-2 py-0.5 bg-surface-2 border border-edge pointer-events-none font-mono text-[11px] text-fg"
          aria-hidden="true"
        >
          {hoverInfo.freq >= 1000
            ? `${(hoverInfo.freq / 1000).toFixed(2)} kHz`
            : `${hoverInfo.freq} Hz`}{" "}
          · {hoverInfo.gain >= 0 ? "+" : ""}
          {hoverInfo.gain.toFixed(1)} dB
        </div>
      )}
    </div>
  );
}
