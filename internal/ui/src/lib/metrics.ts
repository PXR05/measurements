import { average, type Model } from "../model";

export function confidence(m: Model) {
  if (!m.curve) return "Unavailable";
  if (m.recordings < 2) return "Single recording";
  if (m.spread != null && m.spread > 3) return "High variation";
  if (m.sources >= 3 && m.spread != null && m.spread <= 1.5) return "Strong";
  return m.sources > 1 ? "Multiple sources" : "One source";
}

export const meanVector = (rows: number[][]) =>
  rows[0].map((_, j) => average(rows.map((r) => r[j])));

export const diff = (a: number[], b: number[]) => a.map((x, i) => x - b[i]);

export const dot = (a: number[], b: number[]) =>
  a.reduce((s, v, i) => s + v * b[i], 0);

export function corr(a: number[], b: number[]) {
  const averageA = average(a);
  const averageB = average(b);
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] - averageA;
    const y = b[i] - averageB;
    num += x * y;
    da += x * x;
    db += y * y;
  }
  const denom = Math.sqrt(da * db);
  return denom ? num / denom : null;
}

export function distance(a: number[], b: number[], hz: number[]) {
  let w = 0;
  let s = 0;
  let sq = 0;
  for (let i = 0; i < a.length && hz[i] <= 10000; i++) {
    const weight = hz[i] <= 6000 ? 1 : 0.4;
    const v = a[i] - b[i];
    w += weight;
    s += weight * v;
    sq += weight * v * v;
  }
  return Math.sqrt(Math.max(0, sq / w - (s / w) ** 2));
}

export function project(rows: number[][], count: number) {
  const n = rows.length;
  const d = rows[0].length;
  const data = new Float64Array(n * d);
  const mean = new Float64Array(d);
  for (let i = 0; i < n; i++) {
    const row = rows[i];
    const base = i * d;
    for (let j = 0; j < d; j++) {
      const val = row[j];
      data[base + j] = val;
      mean[j] += val;
    }
  }
  for (let j = 0; j < d; j++) mean[j] /= n;

  const centered = new Float64Array(n * d);
  for (let i = 0; i < n; i++) {
    const base = i * d;
    for (let j = 0; j < d; j++) centered[base + j] = data[base + j] - mean[j];
  }

  const cov = new Float64Array(d * d);
  for (let k = 0; k < n; k++) {
    const base = k * d;
    for (let i = 0; i < d; i++) {
      const xi = centered[base + i];
      const rowOff = i * d;
      for (let j = i; j < d; j++) {
        cov[rowOff + j] += xi * centered[base + j];
      }
    }
  }
  let total = 0;
  for (let i = 0; i < d; i++) {
    for (let j = i; j < d; j++) {
      const val = cov[i * d + j] / n;
      cov[i * d + j] = val;
      cov[j * d + i] = val;
    }
    total += cov[i * d + i];
  }

  const axes: { v: number[]; share: number }[] = [];
  for (let a = 0; a < 2; a++) {
    let bestDiag = 0;
    for (let j = 1; j < d; j++) {
      if (cov[j * d + j] > cov[bestDiag * d + bestDiag]) bestDiag = j;
    }
    const v = new Float64Array(d);
    const next = new Float64Array(d);
    v[bestDiag] = 1;
    for (let iter = 0; iter < 80; iter++) {
      let normSq = 0;
      for (let i = 0; i < d; i++) {
        let sum = 0;
        const rowOff = i * d;
        for (let j = 0; j < d; j++) sum += cov[rowOff + j] * v[j];
        next[i] = sum;
        normSq += sum * sum;
      }
      const norm = Math.sqrt(normSq);
      if (norm < 1e-10) {
        v.fill(0);
      } else {
        const inv = 1 / norm;
        for (let i = 0; i < d; i++) v[i] = next[i] * inv;
      }
    }
    let eigen = 0;
    for (let i = 0; i < d; i++) {
      let sum = 0;
      const rowOff = i * d;
      for (let j = 0; j < d; j++) sum += cov[rowOff + j] * v[j];
      eigen += v[i] * sum;
    }
    if (eigen < 0) eigen = 0;
    for (let i = 0; i < d; i++) {
      const ev = eigen * v[i];
      const rowOff = i * d;
      for (let j = 0; j < d; j++) cov[rowOff + j] -= ev * v[j];
    }
    axes.push({ v: Array.from(v), share: total ? eigen / total : 0 });
  }

  const v0 = axes[0].v;
  const v1 = axes[1].v;
  const points: number[][] = new Array(n);
  for (let i = 0; i < n; i++) {
    const base = i * d;
    let p0 = 0;
    let p1 = 0;
    for (let j = 0; j < d; j++) {
      const x = centered[base + j];
      p0 += x * v0[j];
      p1 += x * v1[j];
    }
    points[i] = [p0, p1];
  }

  const kMax = Math.min(count, n);
  const centersFlat = new Float64Array(kMax * d);
  for (let j = 0; j < d; j++) centersFlat[j] = data[j];
  let kCount = 1;
  const minDist = new Float64Array(n).fill(Infinity);
  for (let i = 0; i < n; i++) {
    const base = i * d;
    let ds = 0;
    for (let j = 0; j < d; j++) {
      const delta = data[base + j] - centersFlat[j];
      ds += delta * delta;
    }
    minDist[i] = ds;
  }
  while (kCount < kMax) {
    let best = 0;
    let bestIdx = 0;
    for (let i = 0; i < n; i++) {
      if (minDist[i] > best) {
        best = minDist[i];
        bestIdx = i;
      }
    }
    if (!best) break;
    const cOff = kCount * d;
    const sOff = bestIdx * d;
    for (let j = 0; j < d; j++) centersFlat[cOff + j] = data[sOff + j];
    kCount++;
    for (let i = 0; i < n; i++) {
      const base = i * d;
      let ds = 0;
      for (let j = 0; j < d; j++) {
        const delta = data[base + j] - centersFlat[cOff + j];
        ds += delta * delta;
      }
      if (ds < minDist[i]) minDist[i] = ds;
    }
  }

  const ids = new Array<number>(n).fill(-1);
  const sums = new Float64Array(kCount * d);
  const counts = new Int32Array(kCount);
  for (let iter = 0; iter < 45; iter++) {
    let changed = false;
    sums.fill(0);
    counts.fill(0);
    for (let i = 0; i < n; i++) {
      const base = i * d;
      let bestC = 0;
      let bestDist = Infinity;
      for (let c = 0; c < kCount; c++) {
        const cOff = c * d;
        let ds = 0;
        for (let j = 0; j < d; j++) {
          const delta = data[base + j] - centersFlat[cOff + j];
          ds += delta * delta;
        }
        if (ds < bestDist) {
          bestDist = ds;
          bestC = c;
        }
      }
      if (ids[i] !== bestC) {
        ids[i] = bestC;
        changed = true;
      }
      counts[bestC]++;
      const sOff = bestC * d;
      for (let j = 0; j < d; j++) sums[sOff + j] += data[base + j];
    }
    for (let c = 0; c < kCount; c++) {
      const cnt = counts[c];
      if (!cnt) continue;
      const inv = 1 / cnt;
      const off = c * d;
      for (let j = 0; j < d; j++) centersFlat[off + j] = sums[off + j] * inv;
    }
    if (!changed) break;
  }

  const centers: number[][] = new Array(kCount);
  for (let c = 0; c < kCount; c++) {
    const off = c * d;
    centers[c] = Array.from(centersFlat.subarray(off, off + d));
  }

  return { points, axes, ids, centers };
}
