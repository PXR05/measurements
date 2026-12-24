export type TuningSignature =
  | "Neutral"
  | "Balanced"
  | "Warm"
  | "Bright"
  | "Bass-heavy"
  | "Mid-forward"
  | "V-shaped"
  | "U-shaped"
  | "Dark"
  | "Lean"
  | "Mixed"
  | "Unmeasured";

export const TUNING_SIGNATURES: TuningSignature[] = [
  "Neutral",
  "Balanced",
  "Warm",
  "Bright",
  "Bass-heavy",
  "Mid-forward",
  "V-shaped",
  "U-shaped",
  "Dark",
  "Lean",
  "Mixed",
  "Unmeasured",
];

const SHORT_BANDS = ["Sub-bass", "Bass", "Low mids", "Mids", "Upper mids", "Treble"];

function signedDB(v: number): string {
  const s = v >= 0 ? "+" : "−";
  return `${s}${Math.abs(v).toFixed(1)} dB`;
}

function topDeltas(delta: number[], limit = 2, minAbs = 0.8): string {
  const items = delta
    .map((v, i) => ({ name: SHORT_BANDS[i], v }))
    .filter((x) => Math.abs(x.v) >= minAbs)
    .sort((a, b) => Math.abs(b.v) - Math.abs(a.v))
    .slice(0, limit);
  if (!items.length) return "";
  return items.map((x) => `${x.name} ${signedDB(x.v)}`).join(", ");
}

export function bandDeltas(
  bands: number[] | null | undefined,
  reference: number[] | null | undefined,
): number[] | null {
  if (!bands || !reference || bands.length < 6 || reference.length < 6) {
    return null;
  }
  const out: number[] = [];
  for (let i = 0; i < 6; i++) {
    const a = bands[i];
    const b = reference[i];
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
    out.push(a - b);
  }
  return out;
}

export interface ClassificationResult {
  signature: TuningSignature;
  deltas: number[] | null;
  basis: "catalog" | "target";
  note: string;
}

export function classifyTuning(
  bands: number[] | null | undefined,
  reference: number[] | null | undefined,
  basis: "catalog" | "target" = "catalog",
): ClassificationResult {
  const delta = bandDeltas(bands, reference);
  if (!delta) {
    return {
      signature: "Unmeasured",
      deltas: null,
      basis,
      note: "No normalized response on this rig.",
    };
  }

  const [sub, midBass, lowMid, mid, upperMid, treble] = delta;
  const bass = (sub + midBass) / 2;
  const top = (upperMid + treble) / 2;
  const midRegion = (lowMid + mid) / 2;
  const maxAbs = Math.max(...delta.map((x) => Math.abs(x)));
  const relLabel = basis === "target" ? "target" : "rig median";

  let signature: TuningSignature = "Mixed";
  if (maxAbs <= 1.0) {
    signature = "Neutral";
  } else if (sub > 1.5 && treble > 1.5 && upperMid <= 1.0 && midBass <= 1.5) {
    signature = "U-shaped";
  } else if (bass > 1.5 && top > 1.5) {
    signature = "V-shaped";
  } else if (bass > 2.5 && top <= 1.5) {
    signature = "Bass-heavy";
  } else if (midRegion > 1.5 && bass <= 1.0 && treble <= 1.0) {
    signature = "Mid-forward";
  } else if ((midBass > 1.2 || (bass > 1.2 && lowMid > 0.6)) && treble <= 0.5) {
    signature = "Warm";
  } else if (top > 1.5 && bass <= 1.0) {
    signature = "Bright";
  } else if (bass < -1.5 && top >= -1.0) {
    signature = "Lean";
  } else if (top < -1.5 && bass >= -1.0) {
    signature = "Dark";
  } else if (maxAbs <= 1.75) {
    signature = "Balanced";
  }

  const highlights = topDeltas(delta, 2, 0.8);
  const note =
    signature === "Neutral"
      ? `All bands within ±1.0 dB of ${relLabel}.`
      : highlights
        ? `${highlights} vs. ${relLabel}.`
        : `Moderate variation vs. ${relLabel}.`;

  return { signature, deltas: delta, basis, note };
}

export function describeModel(
  bands: number[] | null | undefined,
  reference: number[] | null | undefined,
  recordings: number,
  spread: number | null,
  basis: "catalog" | "target" = "catalog",
): string {
  const c = classifyTuning(bands, reference, basis);
  if (c.signature === "Unmeasured") return c.note;
  const flags: string[] = [];
  if (recordings < 2) flags.push("single recording");
  else if (spread != null && spread > 2.5) flags.push(`spread ${spread.toFixed(1)} dB`);
  return flags.length ? `${c.signature}: ${c.note} (${flags.join(", ")})` : `${c.signature}: ${c.note}`;
}

export function describePriceTier(
  label: string,
  count: number,
  levels: number[],
  reference: number[],
): string {
  if (count < 5) {
    return `Sample too small (n = ${count}).`;
  }
  const c = classifyTuning(levels, reference, "catalog");
  return `${c.signature} - ${c.note}`;
}

export function describeBrand(
  brand: string,
  count: number,
  deltas: number[],
): string {
  if (count < 3) {
    return `Insufficient sample (n = ${count}).`;
  }
  const c = classifyTuning(deltas, [0, 0, 0, 0, 0, 0], "catalog");
  return `${c.signature} (n = ${count}): ${c.note}`;
}

export function describeCluster(
  groupNumber: number,
  count: number,
  centerDeltas: number[],
): string {
  if (count < 5) {
    return `Small cluster (n = ${count}).`;
  }
  const highlights = topDeltas(centerDeltas, 3, 1.0);
  if (!highlights) {
    return `Near rig median (n = ${count}).`;
  }
  return `${highlights}.`;
}

export function describeSpread(
  repeated: number,
  medianSpread: number | null,
  p90Spread: number | null,
): string {
  if (repeated < 5 || medianSpread == null) {
    return `Insufficient repeated recordings (n = ${repeated}).`;
  }
  const p90 = p90Spread != null ? `, 90th pct ${p90Spread.toFixed(2)} dB` : "";
  return `Median spread ${medianSpread.toFixed(2)} dB${p90} across ${repeated} repeatedly measured models.`;
}

export function describePriceDiversity(
  tierLabel: string,
  count: number,
  diversity: number,
  lowerTierGap: number | null,
): string {
  if (count < 5) {
    return `Sample too small (n = ${count}).`;
  }
  if (lowerTierGap == null) {
    return `Spread around tier center: ${diversity.toFixed(2)} dB.`;
  }
  return `Median gap to nearest cheaper tier: ${lowerTierGap.toFixed(2)} dB.`;
}

export function describeRigCorrelation(
  sharedCount: number,
  correlations: (number | null)[],
  bandNames: string[],
): string {
  if (sharedCount < 5) {
    return `Sample too small (n = ${sharedCount}).`;
  }
  const valid = correlations
    .map((r, i) => ({ r, band: bandNames[i] }))
    .filter((x): x is { r: number; band: string } => x.r != null);
  if (!valid.length) return `Not enough variation across ${sharedCount} shared models.`;
  const lowest = valid.reduce((a, b) => (a.r < b.r ? a : b));
  const highest = valid.reduce((a, b) => (a.r > b.r ? a : b));
  return `${sharedCount} shared models · strongest in ${highest.band} (r = ${highest.r.toFixed(2)}), weakest in ${lowest.band} (r = ${lowest.r.toFixed(2)}).`;
}
