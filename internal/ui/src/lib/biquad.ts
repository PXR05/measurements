export type FilterType = "PK" | "LSC" | "HSC";
export type SampleRate = 44100 | 48000 | 96000;

export interface EQFilter {
  id: string;
  enabled: boolean;
  type: FilterType;
  freq: number;
  gain: number;
  q: number;
  locked?: boolean;
}

export interface EQPreset {
  version: 1;
  id: string;
  name: string;
  rig: "711" | "5128";
  sampleRate: SampleRate;
  preamp: number;
  safetyMargin: number;
  filters: EQFilter[];
  modelId?: string;
  updatedAt: string;
}

export interface SavedTarget {
  version: 1;
  id: string;
  name: string;
  rig: "711" | "5128";
  hz: number[];
  values: number[];
  updatedAt: string;
}

export interface AutoEQOptions {
  maxFilters: number;
  minFreq: number;
  maxFreq: number;
  maxBoost: number;
  maxCut: number;
  minQ: number;
  maxQ: number;
  trebleLimitHz: number;
  useShelves: boolean;
  sampleRate: SampleRate;
  lockedFilters: EQFilter[];
  safetyMargin: number;
}

export interface AutoEQResult {
  filters: EQFilter[];
  response: number[];
  combinedEQ: number[];
  rmsBefore: number;
  rmsAfter: number;
  improvementPct: number;
  maxBoost: number;
  recommendedPreamp: number;
  activeCount: number;
}

export function makeFilterId(): string {
  return "f_" + Math.random().toString(36).slice(2, 9);
}

export function biquadMagnitudeDB(
  f: number,
  filter: Pick<EQFilter, "type" | "freq" | "gain" | "q">,
  sampleRate: number = 48000,
): number {
  if (!Number.isFinite(f) || f <= 0 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    return 0;
  }
  const nyquist = sampleRate / 2;
  const fc = Math.min(Math.max(10, filter.freq), nyquist * 0.99);
  const q = Math.min(Math.max(0.1, filter.q), 20);
  const gain = Number.isFinite(filter.gain) ? filter.gain : 0;
  if (Math.abs(gain) < 1e-9) return 0;

  const w = (2 * Math.PI * Math.min(f, nyquist * 0.999)) / sampleRate;
  const w0 = (2 * Math.PI * fc) / sampleRate;
  const cosw0 = Math.cos(w0);
  const sinw0 = Math.sin(w0);
  const A = Math.pow(10, gain / 40);
  const alpha = sinw0 / (2 * q);

  let b0 = 1,
    b1 = 0,
    b2 = 0,
    a0 = 1,
    a1 = 0,
    a2 = 0;

  if (filter.type === "PK") {
    b0 = 1 + alpha * A;
    b1 = -2 * cosw0;
    b2 = 1 - alpha * A;
    a0 = 1 + alpha / A;
    a1 = -2 * cosw0;
    a2 = 1 - alpha / A;
  } else if (filter.type === "LSC") {
    const twoSqrtAAlpha = 2 * Math.sqrt(A) * alpha;
    b0 = A * (A + 1 - (A - 1) * cosw0 + twoSqrtAAlpha);
    b1 = 2 * A * (A - 1 - (A + 1) * cosw0);
    b2 = A * (A + 1 - (A - 1) * cosw0 - twoSqrtAAlpha);
    a0 = A + 1 + (A - 1) * cosw0 + twoSqrtAAlpha;
    a1 = -2 * (A - 1 + (A + 1) * cosw0);
    a2 = A + 1 + (A - 1) * cosw0 - twoSqrtAAlpha;
  } else if (filter.type === "HSC") {
    const twoSqrtAAlpha = 2 * Math.sqrt(A) * alpha;
    b0 = A * (A + 1 + (A - 1) * cosw0 + twoSqrtAAlpha);
    b1 = -2 * A * (A - 1 + (A + 1) * cosw0);
    b2 = A * (A + 1 + (A - 1) * cosw0 - twoSqrtAAlpha);
    a0 = A + 1 - (A - 1) * cosw0 + twoSqrtAAlpha;
    a1 = 2 * (A - 1 - (A + 1) * cosw0);
    a2 = A + 1 - (A - 1) * cosw0 - twoSqrtAAlpha;
  }

  const cosw = Math.cos(w);
  const sinw = Math.sin(w);
  const cos2w = Math.cos(2 * w);
  const sin2w = Math.sin(2 * w);

  const numRe = b0 + b1 * cosw + b2 * cos2w;
  const numIm = -b1 * sinw - b2 * sin2w;
  const denRe = a0 + a1 * cosw + a2 * cos2w;
  const denIm = -a1 * sinw - a2 * sin2w;

  const num = numRe * numRe + numIm * numIm;
  const den = denRe * denRe + denIm * denIm;
  if (den <= 1e-24 || num <= 0) return 0;
  return 10 * Math.log10(num / den);
}

export function peak(
  f: number,
  filter: { freq: number; q: number; gain: number },
  sampleRate = 48000,
): number {
  return biquadMagnitudeDB(f, { type: "PK", ...filter }, sampleRate);
}

export function combinedResponseDB(
  hz: number[],
  filters: EQFilter[],
  sampleRate: number = 48000,
): number[] {
  const active = filters.filter((f) => f.enabled);
  return hz.map((freq) => {
    let sum = 0;
    for (let i = 0; i < active.length; i++) {
      sum += biquadMagnitudeDB(freq, active[i], sampleRate);
    }
    return sum;
  });
}

export function calculatePreamp(
  filters: EQFilter[],
  sampleRate: number = 48000,
  safetyMargin: number = 0,
): { maxBoost: number; recommendedPreamp: number } {
  const active = filters.filter((f) => f.enabled);
  if (!active.length) {
    return { maxBoost: 0, recommendedPreamp: 0 };
  }
  const nyquist = sampleRate / 2;
  const maxFreq = Math.min(20000, nyquist * 0.99);
  const steps = 1200;
  const ratio = maxFreq / 20;
  let maxBoost = 0;
  for (let i = 0; i <= steps; i++) {
    const f = 20 * Math.pow(ratio, i / steps);
    let total = 0;
    for (let j = 0; j < active.length; j++) {
      total += biquadMagnitudeDB(f, active[j], sampleRate);
    }
    if (total > maxBoost) maxBoost = total;
  }
  const margin = Math.max(0, Number.isFinite(safetyMargin) ? safetyMargin : 0);
  const needed = maxBoost + margin;
  const recommendedPreamp = needed <= 0.01 ? 0 : -Math.ceil(needed * 10) / 10;
  return { maxBoost, recommendedPreamp };
}

export function weightedErrorRMS(
  hz: number[],
  values: number[],
  target: number[],
  minFreq: number,
  maxFreq: number,
  trebleLimitHz: number,
): number {
  let wSum = 0;
  let sqSum = 0;
  for (let i = 0; i < hz.length; i++) {
    const f = hz[i];
    if (f < minFreq || f > maxFreq) continue;
    const w = f <= trebleLimitHz ? 1 : 0.25;
    const d = values[i] - target[i];
    wSum += w;
    sqSum += w * d * d;
  }
  return wSum > 0 ? Math.sqrt(sqSum / wSum) : 0;
}

export function interpolateLogCurve(
  srcHz: number[],
  srcDb: number[],
  dstHz: number[],
): number[] {
  if (!srcHz.length || srcHz.length !== srcDb.length) {
    return dstHz.map(() => 0);
  }
  return dstHz.map((f) => {
    if (f <= srcHz[0]) return srcDb[0];
    if (f >= srcHz[srcHz.length - 1]) return srcDb[srcDb.length - 1];
    let lo = 0;
    let hi = srcHz.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (srcHz[mid] <= f) lo = mid;
      else hi = mid;
    }
    const t = Math.log(f / srcHz[lo]) / Math.log(srcHz[hi] / srcHz[lo]);
    return srcDb[lo] * (1 - t) + srcDb[hi] * t;
  });
}

export function normalizeAtBand(
  hz: number[],
  values: number[],
  lowHz = 500,
  highHz = 1000,
): number[] {
  let sum = 0;
  let n = 0;
  for (let i = 0; i < hz.length; i++) {
    if (hz[i] >= lowHz && hz[i] <= highHz && Number.isFinite(values[i])) {
      sum += values[i];
      n++;
    }
  }
  const offset = n > 0 ? sum / n : 0;
  return values.map((v) => v - offset);
}

export function parseTargetText(
  text: string,
  targetHz: number[],
  normalize = true,
): { values?: number[]; points?: number; error?: string } {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const byFreq = new Map<number, number[]>();
  for (const raw of lines) {
    const s = raw.trim();
    if (!s || s.startsWith("#") || s.startsWith("*") || s.startsWith(";") || s.startsWith("//")) {
      continue;
    }
    const parts = s.split(/[\s,;]+/);
    if (parts.length < 2) continue;
    const f = Number(parts[0]);
    const db = Number(parts[1]);
    if (!Number.isFinite(f) || !Number.isFinite(db) || f <= 0 || f > 100000 || Math.abs(db) > 150) {
      continue;
    }
    const bucket = byFreq.get(f);
    if (bucket) bucket.push(db);
    else byFreq.set(f, [db]);
  }
  if (byFreq.size < 2) {
    return { error: "Need at least 2 valid frequency/dB rows (CSV or whitespace-separated TXT)." };
  }
  const sorted = [...byFreq.entries()]
    .map(([f, vals]) => [f, vals.reduce((a, b) => a + b, 0) / vals.length] as const)
    .sort((a, b) => a[0] - b[0]);
  const srcHz = sorted.map((p) => p[0]);
  const srcDb = sorted.map((p) => p[1]);
  let interpolated = interpolateLogCurve(srcHz, srcDb, targetHz);
  if (normalize) interpolated = normalizeAtBand(targetHz, interpolated);
  return { values: interpolated.map((v) => Math.round(v * 100) / 100), points: sorted.length };
}

function buildCandidateFreqs(minFreq: number, maxFreq: number): number[] {
  const out: number[] = [];
  const base = [
    25, 32, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800,
    1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 7500, 9000, 11000,
    14000,
  ];
  for (const f of base) {
    if (f >= minFreq && f <= maxFreq) out.push(f);
  }
  return out;
}

export function fitParametricEQ(
  hz: number[],
  input: number[],
  target: number[],
  opts: Partial<AutoEQOptions> = {},
): AutoEQResult {
  const sampleRate = opts.sampleRate ?? 48000;
  const maxFilters = Math.max(0, Math.min(20, opts.maxFilters ?? 8));
  const minFreq = Math.max(20, opts.minFreq ?? 20);
  const maxFreq = Math.min(sampleRate / 2 * 0.95, Math.max(minFreq + 20, opts.maxFreq ?? 8000));
  const maxBoost = Math.max(0, opts.maxBoost ?? 6);
  const maxCut = Math.max(0, opts.maxCut ?? 9);
  const minQ = Math.max(0.2, opts.minQ ?? 0.5);
  const maxQ = Math.max(minQ, opts.maxQ ?? 5.0);
  const trebleLimitHz = Math.max(1000, opts.trebleLimitHz ?? 8000);
  const safetyMargin = opts.safetyMargin ?? 0;

  const locked = (opts.lockedFilters ?? []).map((f) => ({ ...f, locked: true }));
  const filters: EQFilter[] = [...locked];
  const initialCombined = combinedResponseDB(hz, locked, sampleRate);
  const rmsBefore = weightedErrorRMS(hz, input, target, minFreq, maxFreq, trebleLimitHz);
  let response = input.map((v, i) => v + initialCombined[i]);

  const errorOf = (vals: number[]) =>
    weightedErrorRMS(hz, vals, target, minFreq, maxFreq, trebleLimitHz);

  const qCandidates = [0.7, 1.0, 1.4, 2.0, 2.8, 4.0].filter(
    (q) => q >= minQ && q <= maxQ,
  );
  if (!qCandidates.length) qCandidates.push(Math.min(maxQ, Math.max(minQ, 1.4)));

  const freqCandidates = buildCandidateFreqs(minFreq, maxFreq);
  const remainingSlots = Math.max(0, maxFilters - locked.length);

  for (let step = 0; step < remainingSlots; step++) {
    let bestErr = errorOf(response);
    let choice: EQFilter | undefined;

    const tryCandidate = (type: FilterType, freq: number, q: number) => {
      let dot = 0;
      let norm = 0;
      for (let i = 0; i < hz.length; i++) {
        const f = hz[i];
        if (f < minFreq || f > maxFreq) continue;
        const w = f <= trebleLimitHz ? 1 : 0.25;
        const unit = biquadMagnitudeDB(f, { type, freq, q, gain: 1 }, sampleRate);
        dot += w * unit * (target[i] - response[i]);
        norm += w * unit * unit;
      }
      if (norm <= 1e-6) return;
      const rawGain = dot / norm;
      const clamped = Math.min(maxBoost, Math.max(-maxCut, rawGain));
      const gain = Math.round(clamped * 10) / 10;
      if (Math.abs(gain) < 0.3) return;
      const cand: EQFilter = {
        id: makeFilterId(),
        enabled: true,
        type,
        freq,
        gain,
        q,
      };
      const trial = response.map((v, i) => v + biquadMagnitudeDB(hz[i], cand, sampleRate));
      const err = errorOf(trial);
      if (err < bestErr - 0.005) {
        bestErr = err;
        choice = cand;
      }
    };

    if (opts.useShelves && step < 2) {
      for (const f of [80, 105, 140]) {
        if (f >= minFreq && f <= maxFreq) tryCandidate("LSC", f, Math.min(maxQ, Math.max(minQ, 0.7)));
      }
      for (const f of [4000, 6000, 8000]) {
        if (f >= minFreq && f <= maxFreq) tryCandidate("HSC", f, Math.min(maxQ, Math.max(minQ, 0.7)));
      }
    }

    for (const freq of freqCandidates) {
      if (filters.some((x) => x.enabled && x.type === "PK" && Math.abs(Math.log2(x.freq / freq)) < 0.15)) {
        continue;
      }
      for (const q of qCandidates) {
        tryCandidate("PK", freq, q);
      }
    }

    if (!choice) break;
    filters.push(choice);
    response = response.map((v, i) => v + biquadMagnitudeDB(hz[i], choice!, sampleRate));
  }

  const combinedEQ = combinedResponseDB(hz, filters, sampleRate);
  const rmsAfter = errorOf(response);
  const improvementPct =
    rmsBefore > 1e-6 ? Math.max(0, ((rmsBefore - rmsAfter) / rmsBefore) * 100) : 0;
  const { maxBoost: peakBoost, recommendedPreamp } = calculatePreamp(
    filters,
    sampleRate,
    safetyMargin,
  );

  return {
    filters,
    response,
    combinedEQ,
    rmsBefore,
    rmsAfter,
    improvementPct,
    maxBoost: peakBoost,
    recommendedPreamp,
    activeCount: filters.filter((f) => f.enabled).length,
  };
}

export function exportEqualizerAPO(
  filters: EQFilter[],
  preamp: number,
  comment = "Exported from Measurements",
): string {
  const lines = [
    `# ${comment}`,
    `Preamp: ${preamp.toFixed(1)} dB`,
  ];
  filters.forEach((f, i) => {
    const state = f.enabled ? "ON" : "OFF";
    lines.push(
      `Filter ${i + 1}: ${state} ${f.type} Fc ${Math.round(f.freq)} Hz Gain ${f.gain.toFixed(1)} dB Q ${f.q.toFixed(2)}`,
    );
  });
  return lines.join("\n");
}

export function parseEqualizerAPO(text: string): {
  preamp: number | null;
  filters: EQFilter[];
  error?: string;
} {
  let preamp: number | null = null;
  const filters: EQFilter[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const pre = line.match(/^Preamp:\s*([+-]?\d+(?:\.\d+)?)\s*dB/i);
    if (pre) {
      preamp = Number(pre[1]);
      continue;
    }
    const flt = line.match(
      /^Filter(?:\s+\d+)?:\s*(ON|OFF)\s+(PK|LSC|HSC|LS|HS)\s+Fc\s+(\d+(?:\.\d+)?)\s*Hz\s+Gain\s+([+-]?\d+(?:\.\d+)?)\s*dB(?:\s+Q\s+(\d+(?:\.\d+)?))?/i,
    );
    if (flt) {
      const rawType = flt[2].toUpperCase();
      const type: FilterType =
        rawType === "LS" ? "LSC" : rawType === "HS" ? "HSC" : (rawType as FilterType);
      filters.push({
        id: makeFilterId(),
        enabled: flt[1].toUpperCase() === "ON",
        type,
        freq: Math.round(Number(flt[3])),
        gain: Number(flt[4]),
        q: flt[5] ? Number(flt[5]) : 0.7,
      });
    }
  }
  if (!filters.length && preamp == null) {
    return { preamp: null, filters: [], error: "No Equalizer APO preamp or filter lines found." };
  }
  return { preamp, filters };
}

export function exportGenericEQ(filters: EQFilter[], preamp: number): string {
  const lines = [`Preamp: ${preamp.toFixed(1)} dB`];
  filters.forEach((f, i) => {
    if (!f.enabled) return;
    lines.push(
      `Band ${i + 1}: ${f.type} ${Math.round(f.freq)} Hz, ${f.gain >= 0 ? "+" : ""}${f.gain.toFixed(1)} dB, Q ${f.q.toFixed(2)}`,
    );
  });
  return lines.join("\n");
}

export function serializePreset(preset: EQPreset): string {
  return JSON.stringify(preset, null, 2);
}

export function parsePresetJSON(text: string): { preset?: EQPreset; error?: string } {
  try {
    const raw = JSON.parse(text) as Partial<EQPreset>;
    if (!raw || typeof raw !== "object" || !Array.isArray(raw.filters)) {
      return { error: "Invalid preset JSON: missing filters array." };
    }
    const sampleRate: SampleRate =
      raw.sampleRate === 44100 || raw.sampleRate === 96000 ? raw.sampleRate : 48000;
    const filters: EQFilter[] = raw.filters.map((f) => {
      const type: FilterType = f.type === "LSC" || f.type === "HSC" ? f.type : "PK";
      return {
        id: typeof f.id === "string" && f.id ? f.id : makeFilterId(),
        enabled: f.enabled !== false,
        type,
        freq: Number.isFinite(Number(f.freq)) ? Math.max(20, Math.min(20000, Number(f.freq))) : 1000,
        gain: Number.isFinite(Number(f.gain)) ? Math.max(-24, Math.min(24, Number(f.gain))) : 0,
        q: Number.isFinite(Number(f.q)) ? Math.max(0.1, Math.min(20, Number(f.q))) : 1.0,
        locked: !!f.locked,
      };
    });
    return {
      preset: {
        version: 1,
        id: typeof raw.id === "string" && raw.id ? raw.id : "preset_" + Date.now(),
        name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : "Imported preset",
        rig: raw.rig === "5128" ? "5128" : "711",
        sampleRate,
        preamp: Number.isFinite(Number(raw.preamp)) ? Number(raw.preamp) : 0,
        safetyMargin: Number.isFinite(Number(raw.safetyMargin)) ? Number(raw.safetyMargin) : 0,
        filters,
        modelId: typeof raw.modelId === "string" ? raw.modelId : undefined,
        updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : new Date().toISOString(),
      },
    };
  } catch (e) {
    return { error: "Could not parse preset JSON: " + (e as Error).message };
  }
}

export function loadSavedPresets(): EQPreset[] {
  try {
    const raw = JSON.parse(localStorage.getItem("eq-presets-v1") || "[]");
    if (!Array.isArray(raw)) return [];
    return raw.filter((p) => p && typeof p.id === "string" && Array.isArray(p.filters));
  } catch {
    return [];
  }
}

export function savePresets(presets: EQPreset[]): boolean {
  try {
    localStorage.setItem("eq-presets-v1", JSON.stringify(presets));
    return true;
  } catch {
    return false;
  }
}

export function loadSavedTargets(): SavedTarget[] {
  try {
    const raw = JSON.parse(localStorage.getItem("eq-targets-v1") || "[]");
    if (!Array.isArray(raw)) return [];
    return raw.filter((t) => t && typeof t.id === "string" && Array.isArray(t.values));
  } catch {
    return [];
  }
}

export function saveTargets(targets: SavedTarget[]): boolean {
  try {
    localStorage.setItem("eq-targets-v1", JSON.stringify(targets));
    return true;
  } catch {
    return false;
  }
}
