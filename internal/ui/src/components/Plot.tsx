import React, { useEffect, useRef, useState } from "react";
import * as echarts from "echarts/core";
import { LineChart, ScatterChart, BarChart } from "echarts/charts";
import {
  TooltipComponent,
  GridComponent,
  LegendComponent,
  DataZoomComponent,
  MarkLineComponent,
} from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import { colors, useLab } from "../model";

echarts.use([
  LineChart,
  ScatterChart,
  BarChart,
  TooltipComponent,
  GridComponent,
  LegendComponent,
  DataZoomComponent,
  MarkLineComponent,
  CanvasRenderer,
]);

export function formatTooltipText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/\n/g, "<br/>");
}

export function Chart({
  options,
  onPoint,
  className,
  compact,
  ariaLabel,
}: {
  options: echarts.EChartsCoreOption;
  onPoint?: (id: string) => void;
  className?: string;
  compact?: boolean;
  ariaLabel?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);
  const onPointRef = useRef(onPoint);
  onPointRef.current = onPoint;
  const [mode, setMode] = useState(document.documentElement.dataset.pxMode);

  useEffect(() => {
    const el = ref.current!;
    const chart = echarts.init(el);
    chartRef.current = chart;
    const observer = new ResizeObserver(() => chart.resize());
    observer.observe(el);
    const changes = new MutationObserver(() =>
      setMode(document.documentElement.dataset.pxMode),
    );
    changes.observe(document.documentElement, {
      attributeFilter: ["data-px-mode"],
    });
    chart.on("click", (e) => {
      if (onPointRef.current && Array.isArray(e.value) && e.value.length >= 3) {
        onPointRef.current(String(e.value[2]));
      }
    });
    return () => {
      changes.disconnect();
      observer.disconnect();
      chart.dispose();
    };
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el || !chartRef.current) return;
    const style = getComputedStyle(el);
    const label = mode === "light" ? "#3f5563" : "#7c828d";
    const gridColor = mode === "light" ? "#d3dde5" : "#1b1e24";
    const tooltipBg =
      style.getPropertyValue("--px-surface-2").trim() ||
      (mode === "light" ? "#f4f7fa" : "#121418");
    const tooltipBorder =
      style.getPropertyValue("--px-border").trim() ||
      (mode === "light" ? "#d3dde5" : "#1e2127");
    const tooltipFg =
      style.getPropertyValue("--px-fg").trim() ||
      (mode === "light" ? "#111827" : "#e2e5ea");
    const opts = options as Record<string, any>;
    const axis = (key: string) =>
      opts[key]
        ? {
            ...opts[key],
            axisLabel: { color: label, ...(opts[key].axisLabel || {}) },
            axisLine: { lineStyle: { color: gridColor }, ...(opts[key].axisLine || {}) },
            splitLine: {
              lineStyle: { color: gridColor },
              ...(opts[key].splitLine || {}),
            },
          }
        : undefined;
    const legend = opts.legend
      ? {
          ...opts.legend,
          textStyle: { color: label, ...(opts.legend.textStyle || {}) },
        }
      : undefined;
    const tooltip = {
      trigger: "axis",
      confine: true,
      backgroundColor: tooltipBg,
      borderColor: tooltipBorder,
      borderWidth: 1,
      padding: [6, 10],
      extraCssText:
        mode === "light"
          ? "border-radius:0;box-shadow:0 6px 16px rgba(15,23,42,0.12);"
          : "border-radius:0;box-shadow:0 8px 20px rgba(0,0,0,0.48);",
      ...(opts.tooltip || {}),
      renderMode: "html",
      textStyle: {
        color: tooltipFg,
        fontFamily: "Space Grotesk",
        fontSize: 12,
        ...(opts.tooltip?.textStyle || {}),
      },
    };

    chartRef.current.setOption(
      {
        animation: false,
        textStyle: { color: style.color, fontFamily: "Space Grotesk" },
        color: colors,
        grid: { left: 58, right: 28, top: 44, bottom: 58 },
        ...opts,
        tooltip,
        ...(legend ? { legend } : {}),
        xAxis: axis("xAxis"),
        yAxis: axis("yAxis"),
      },
      { replaceMerge: ["series"], lazyUpdate: true },
    );
  }, [options, mode]);

  return (
    <div
      ref={ref}
      className={
        className
          ? `w-full bg-surface ${className}`
          : compact
            ? "w-full h-[240px] bg-surface"
            : "w-full h-[clamp(310px,42vh,490px)] bg-surface border-b border-edge"
      }
      role="img"
      aria-label={ariaLabel || (onPoint ? "Tuning map" : "Measurement chart")}
    />
  );
}

export function histogramOption(
  buckets: { label: string; count: number }[],
  color: string,
  name = "Models",
  rotate = 28,
): echarts.EChartsCoreOption {
  return {
    grid: { left: 48, right: 16, top: 18, bottom: rotate ? 44 : 32 },
    xAxis: {
      type: "category",
      data: buckets.map((b) => b.label),
      axisLabel: { rotate, fontSize: 10 },
    },
    yAxis: { type: "value" },
    series: [{ type: "bar", name, data: buckets.map((b) => b.count), itemStyle: { color } }],
  };
}

export function frequencyCurveOption(
  points: { frequency_hz: number; mean_db: number; p25_db: number; p75_db: number }[],
  meanLabel = "Mean",
  p75Label = "75th percentile",
  p25Label = "25th percentile",
): echarts.EChartsCoreOption {
  return {
    legend: { top: 4 },
    xAxis: {
      type: "log",
      min: 20,
      max: 20000,
      axisLabel: {
        formatter: (n: number) => (n >= 1000 ? `${n / 1000} kHz` : `${n} Hz`),
      },
    },
    yAxis: {
      type: "value",
      axisLabel: { formatter: "{value} dB" },
    },
    series: [
      {
        type: "line",
        name: p75Label,
        showSymbol: false,
        lineStyle: { width: 1, type: "dashed", color: "#8d97a6" },
        data: points.map((pt) => [pt.frequency_hz, pt.p75_db]),
      },
      {
        type: "line",
        name: meanLabel,
        showSymbol: false,
        lineStyle: { width: 2, color: "#459eda" },
        data: points.map((pt) => [pt.frequency_hz, pt.mean_db]),
      },
      {
        type: "line",
        name: p25Label,
        showSymbol: false,
        lineStyle: { width: 1, type: "dashed", color: "#8d97a6" },
        data: points.map((pt) => [pt.frequency_hz, pt.p25_db]),
      },
    ],
  };
}

export function scatterOption(
  points: { name: string; value: [number, number] }[],
  xName: string,
  yName: string,
  xFormat?: (v: number) => string,
  pointFormat?: (name: string, value: number[]) => string,
): echarts.EChartsCoreOption {
  return {
    tooltip: {
      trigger: "item",
      formatter: (p: { name: string; value: number[] }) =>
        formatTooltipText(
          pointFormat
            ? pointFormat(p.name, p.value)
            : `${p.name}\n${p.value[0]} · ${p.value[1]}`,
        ),
    },
    xAxis: {
      type: "log",
      name: xName,
      ...(xFormat ? { axisLabel: { formatter: xFormat } } : {}),
    },
    yAxis: { type: "value", name: yName },
    series: [
      {
        type: "scatter",
        symbolSize: 6,
        itemStyle: { color: "#459eda", opacity: 0.72 },
        data: points,
      },
    ],
  };
}

export type Line = {
  name: string;
  values: number[];
  dashed?: boolean;
  width?: number;
  color?: string;
};

export function Plot({
  lines,
  ariaLabel = "Frequency response in decibels",
}: {
  lines: Line[];
  ariaLabel?: string;
}) {
  const { lib } = useLab();
  return (
    <Chart
      ariaLabel={ariaLabel}
      options={{
        legend: {
          type: "scroll",
          top: 6,
        },
        dataZoom: [
          { type: "inside", zoomOnMouseWheel: "ctrl" },
          { type: "slider", height: 18, bottom: 6 },
        ],
        xAxis: {
          type: "log",
          min: 20,
          max: 20000,
          axisLabel: {
            formatter: (n: number) =>
              n >= 1000 ? `${n / 1000} kHz` : `${n} Hz`,
          },
        },
        yAxis: {
          type: "value",
          min: ({ min }: { min: number }) => Math.min(-6, Math.floor(min - 1)),
          max: ({ max }: { max: number }) => Math.max(6, Math.ceil(max + 1)),
          axisLabel: { formatter: "{value} dB" },
        },
        series: lines.map((l, i) => ({
          type: "line",
          name: l.name,
          showSymbol: false,
          lineStyle: {
            width: l.width ?? (i < 6 ? 2 : 1.25),
            type: l.dashed ? "dashed" : "solid",
            ...(l.color ? { color: l.color } : {}),
          },
          itemStyle: l.color ? { color: l.color } : undefined,
          data: l.values.map((v, idx) => [lib.hz[idx], +v.toFixed(2)]),
        })),
      }}
    />
  );
}
