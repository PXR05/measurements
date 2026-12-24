import { csv, download } from "./api";
import type { Library, Trace } from "../model";

interface RigSummary {
  rig: string;
  iem_count: number;
  repeated: number;
  measurement_count: number;
  avg_spread_db: number;
  avg_sources: number;
  curve: { frequency_hz: number; mean_db: number; p25_db: number; p75_db: number }[];
}

interface SnapshotRigEntry {
  sources: number;
  recordings: number;
  spread: number | null;
  bands: number[];
}

interface SnapshotModel {
  id: string;
  brand_key: string;
  brand: string;
  name: string;
  price: number | null;
  source_counts: Record<string, number>;
  measurements: number;
  rigs: Record<string, SnapshotRigEntry>;
}

interface SnapshotSource {
  id: number;
  username: string;
  name: string;
  rig: string;
}

interface AnalyticsShard {
  version: number;
  generated_at: string;
  hz: number[];
  reference: Record<string, number[]>;
  sources: SnapshotSource[];
  default_rig_curves: RigSummary[];
  stats: {
    total_points: number;
    issues: number;
    recordings: number;
    normalized: number;
  };
  models: SnapshotModel[];
}

interface FeaturedShard {
  version: number;
  hz: number[];
  reference: Record<string, number[]>;
  rigs: Record<string, Library["models"]>;
}

interface ModelBucketEntry {
  sources: { username: string; price: string; measurements: { id: number }[] }[];
  traces: Trace[];
}

type EdgeTuple = [number, number, number, number];

const jsonCache = new Map<string, Promise<unknown>>();
const bandLimits = [20, 60, 250, 500, 2000, 4000, 8000];
const tierBounds = [50, 150, 500, 1000];
const tierLabels = ["<$50", "$50–149", "$150–499", "$500–999", "$1,000+"];

function fetchJson<T>(url: string): Promise<T> {
  const cached = jsonCache.get(url);
  if (cached) return cached as Promise<T>;
  const promise = fetch(url, { credentials: "same-origin" }).then(async (res) => {
    if (!res.ok) {
      throw new Error(`Failed to load ${url} (${res.status})`);
    }
    return (await res.json()) as T;
  });
  jsonCache.set(url, promise);
  return promise;
}

function modelBucket(id: string): string {
  const bytes = new TextEncoder().encode(id);
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return (hash & 63).toString(16).padStart(2, "0");
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function modelName(m: SnapshotModel): string {
  return `${m.brand} ${m.name}`.trim();
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const pos = p * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (pos - lo) * (sorted[hi] - sorted[lo]);
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  return percentile(s, 0.5);
}

function makeHistogram(values: number[], edges: number[], labels: string[]) {
  const counts = labels.map(() => 0);
  for (const v of values) {
    for (let i = 0; i < labels.length; i++) {
      if (v >= edges[i] && (i === labels.length - 1 || v < edges[i + 1])) {
        counts[i]++;
        break;
      }
    }
  }
  return labels.map((label, i) => ({ label, count: counts[i] }));
}

function parseFilter(params: URLSearchParams) {
  const rigParam = params.get("rig") || "";
  const rig = rigParam === "711" || rigParam === "5128" ? rigParam : "";
  const brands = new Set(params.getAll("brand").filter(Boolean));
  const minPriceRaw = params.get("min_price");
  const maxPriceRaw = params.get("max_price");
  const minPrice = minPriceRaw && /^\d+(\.\d+)?$/.test(minPriceRaw) ? Number(minPriceRaw) : null;
  const maxPrice = maxPriceRaw && /^\d+(\.\d+)?$/.test(maxPriceRaw) ? Number(maxPriceRaw) : null;
  const minSourcesRaw = params.get("min_sources");
  const minSources = minSourcesRaw && /^\d+$/.test(minSourcesRaw) ? Number(minSourcesRaw) : 0;
  return { rig, brands, minPrice, maxPrice, minSources };
}

function isUnfiltered(f: ReturnType<typeof parseFilter>): boolean {
  return !f.rig && f.brands.size === 0 && f.minPrice == null && f.maxPrice == null && f.minSources === 0;
}

function acceptsFilter(m: SnapshotModel, f: ReturnType<typeof parseFilter>): boolean {
  if (f.rig && !m.rigs[f.rig]) return false;
  if (f.brands.size > 0 && !f.brands.has(m.brand_key)) return false;
  if (f.minPrice != null && (m.price == null || m.price < f.minPrice)) return false;
  if (f.maxPrice != null && (m.price == null || m.price > f.maxPrice)) return false;
  if (f.minSources > 0 && Object.keys(m.source_counts).length < f.minSources) return false;
  return true;
}

async function computeFilteredRigSummaries(
  data: AnalyticsShard,
  items: SnapshotModel[],
  filterRig: string,
): Promise<RigSummary[]> {
  const rigs = filterRig ? [filterRig] : ["711", "5128"];
  const libs = await Promise.all(rigs.map((r) => fetchJson<Library>(`/snapshot/library-${r}.json`)));
  const out: RigSummary[] = [];
  for (let ri = 0; ri < rigs.length; ri++) {
    const rig = rigs[ri];
    const lib = libs[ri];
    const curveByID = new Map<string, number[]>();
    for (const m of lib.models) {
      if (m.curve) curveByID.set(m.id, m.curve);
    }
    const curves: number[][] = [];
    let measTotal = 0;
    let srcTotal = 0;
    let repeated = 0;
    let spreadSum = 0;
    for (const m of items) {
      const r = m.rigs[rig];
      const c = curveByID.get(m.id);
      if (!r || !c) continue;
      curves.push(c);
      measTotal += r.recordings;
      srcTotal += r.sources;
      if (r.recordings >= 2 && r.spread != null) {
        repeated++;
        spreadSum += r.spread;
      }
    }
    if (!curves.length) continue;
    const curve = data.hz.map((hz, i) => {
      const vals = curves.map((c) => c[i]).sort((a, b) => a - b);
      const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
      return {
        frequency_hz: hz,
        mean_db: round2(mean),
        p25_db: round2(percentile(vals, 0.25)),
        p75_db: round2(percentile(vals, 0.75)),
      };
    });
    out.push({
      rig,
      iem_count: curves.length,
      repeated,
      measurement_count: measTotal,
      avg_spread_db: repeated ? round2(spreadSum / repeated) : 0,
      avg_sources: round2(srcTotal / curves.length),
      curve,
    });
  }
  return out;
}

function buildSummaryBase(items: SnapshotModel[], rigs: RigSummary[]) {
  const brandMap = new Map<
    string,
    {
      brand: string;
      brand_key: string;
      iem_count: number;
      measured: number;
      sourcesSet: Set<string>;
      measurements: number;
      priceSum: number;
      priceN: number;
    }
  >();
  const sourceSet = new Set<string>();
  const prices: number[] = [];
  let measured = 0;
  let cons711 = 0;
  let cons5128 = 0;
  let consTotal = 0;
  let recTotal = 0;

  for (const m of items) {
    if (m.measurements > 0) measured++;
    recTotal += m.measurements;
    let b = brandMap.get(m.brand_key);
    if (!b) {
      b = {
        brand: m.brand,
        brand_key: m.brand_key,
        iem_count: 0,
        measured: 0,
        sourcesSet: new Set(),
        measurements: 0,
        priceSum: 0,
        priceN: 0,
      };
      brandMap.set(m.brand_key, b);
    }
    b.iem_count++;
    b.measurements += m.measurements;
    if (m.measurements > 0) b.measured++;
    for (const sid of Object.keys(m.source_counts)) {
      sourceSet.add(sid);
      b.sourcesSet.add(sid);
    }
    if (m.price != null) {
      prices.push(m.price);
      b.priceSum += m.price;
      b.priceN++;
    }
    if (m.rigs["711"]) cons711++;
    if (m.rigs["5128"]) cons5128++;
    if (Object.keys(m.rigs).length > 0) consTotal++;
  }

  const brandStats = [...brandMap.values()]
    .map((b) => ({
      brand: b.brand,
      brand_key: b.brand_key,
      iem_count: b.iem_count,
      measured: b.measured,
      sources: b.sourcesSet.size,
      measurements: b.measurements,
      avg_price: b.priceN > 0 ? round2(b.priceSum / b.priceN) : null,
    }))
    .sort((a, b) => {
      if (b.iem_count !== a.iem_count) return b.iem_count - a.iem_count;
      if (b.measured !== a.measured) return b.measured - a.measured;
      return a.brand.localeCompare(b.brand);
    });

  let avgPrice: number | null = null;
  let medianPrice: number | null = null;
  if (prices.length > 0) {
    avgPrice = round2(prices.reduce((a, b) => a + b, 0) / prices.length);
    const sorted = [...prices].sort((a, b) => a - b);
    medianPrice = round2(percentile(sorted, 0.5));
  }

  return {
    iems: items.length,
    brands: brandMap.size,
    measured_iems: measured,
    sources: sourceSet.size,
    recordings: recTotal,
    consensus_711: cons711,
    consensus_5128: cons5128,
    consensus_total: consTotal,
    priced_iems: prices.length,
    avg_price_usd: avgPrice,
    median_price_usd: medianPrice,
    price_histogram: makeHistogram(
      prices,
      [0, 50, 100, 200, 300, 500, 1000, 2000, 5000, 1e9],
      ["<$50", "$50-100", "$100-200", "$200-300", "$300-500", "$500-1k", "$1k-2k", "$2k-5k", "$5k+"],
    ),
    top_brands: brandStats.slice(0, 15),
    rigs,
  };
}

function buildSourceStats(data: AnalyticsShard, items: SnapshotModel[]) {
  const counts = new Map<number, { iem_count: number; measurements: number }>();
  for (const m of items) {
    for (const [sidStr, n] of Object.entries(m.source_counts)) {
      const sid = Number(sidStr);
      const cur = counts.get(sid) || { iem_count: 0, measurements: 0 };
      cur.iem_count++;
      cur.measurements += n;
      counts.set(sid, cur);
    }
  }
  return data.sources
    .filter((s) => counts.has(s.id))
    .map((s) => {
      const st = counts.get(s.id)!;
      return {
        id: s.id,
        username: s.username,
        name: s.name,
        rig: s.rig,
        iem_count: st.iem_count,
        measurements: st.measurements,
      };
    })
    .sort((a, b) => {
      if (b.measurements !== a.measurements) return b.measurements - a.measurements;
      return a.username.localeCompare(b.username);
    });
}

function buildRigProfiles(data: AnalyticsShard, items: SnapshotModel[], filterRig: string) {
  const profiles = [];
  for (const rig of ["711", "5128"]) {
    if (filterRig && filterRig !== rig) continue;
    const selected: SnapshotRigEntry[] = [];
    const spreads: number[] = [];
    const widest: { model: string; recordings: number; spread_db: number }[] = [];
    const tiers: SnapshotRigEntry[][] = [[], [], [], [], []];
    for (const m of items) {
      const r = m.rigs[rig];
      if (!r) continue;
      selected.push(r);
      if (r.recordings >= 2 && r.spread != null) {
        spreads.push(r.spread);
        widest.push({ model: modelName(m), recordings: r.recordings, spread_db: r.spread });
      }
      if (m.price != null) {
        let idx = tierBounds.findIndex((b) => m.price! < b);
        if (idx === -1) idx = 4;
        tiers[idx].push(r);
      }
    }
    if (!selected.length) continue;
    spreads.sort((a, b) => a - b);
    widest.sort((a, b) => b.spread_db - a.spread_db);
    const ref = data.reference[rig] || [0, 0, 0, 0, 0, 0];
    const bands = ref.map((cat, b) => {
      const vals = selected.map((s) => s.bands[b]).sort((a, b) => a - b);
      return {
        low_hz: bandLimits[b],
        high_hz: bandLimits[b + 1],
        median_db: round2(percentile(vals, 0.5)),
        catalog_db: cat,
        p25_db: round2(percentile(vals, 0.25)),
        p75_db: round2(percentile(vals, 0.75)),
      };
    });
    const tierRows = tiers
      .map((entries, i) => {
        if (!entries.length) return null;
        const ts = entries
          .filter((e) => e.recordings >= 2 && e.spread != null)
          .map((e) => e.spread!)
          .sort((a, b) => a - b);
        return {
          label: tierLabels[i],
          models: entries.length,
          repeated: ts.length,
          median_spread_db: ts.length ? round2(percentile(ts, 0.5)) : null,
          levels_db: [0, 1, 2, 3, 4, 5].map((b) =>
            round2(median(entries.map((e) => e.bands[b]))),
          ),
        };
      })
      .filter(Boolean);
    profiles.push({
      rig,
      models: selected.length,
      repeated: spreads.length,
      median_spread_db: spreads.length ? round2(percentile(spreads, 0.5)) : null,
      p90_spread_db: spreads.length ? round2(percentile(spreads, 0.9)) : null,
      bands,
      tiers: tierRows,
      widest: widest.slice(0, 5),
    });
  }
  return profiles;
}

async function buildAnalytics(params: URLSearchParams) {
  const [data, edges] = await Promise.all([
    fetchJson<AnalyticsShard>("/snapshot/analytics.json"),
    fetchJson<EdgeTuple[]>("/snapshot/edges.json"),
  ]);
  const f = parseFilter(params);
  const includedFlags = new Uint8Array(data.models.length);
  const items: SnapshotModel[] = [];
  const sourcesList: number[] = [];
  const spreads711: number[] = [];
  const spreads5128: number[] = [];

  for (let i = 0; i < data.models.length; i++) {
    const m = data.models[i];
    if (!acceptsFilter(m, f)) continue;
    includedFlags[i] = 1;
    items.push(m);
    sourcesList.push(Object.keys(m.source_counts).length);
    if (m.rigs["711"] && m.rigs["711"].recordings > 1 && m.rigs["711"].spread != null && (!f.rig || f.rig === "711")) {
      spreads711.push(m.rigs["711"].spread);
    }
    if (m.rigs["5128"] && m.rigs["5128"].recordings > 1 && m.rigs["5128"].spread != null && (!f.rig || f.rig === "5128")) {
      spreads5128.push(m.rigs["5128"].spread);
    }
  }

  const rigCurves = isUnfiltered(f)
    ? data.default_rig_curves
    : await computeFilteredRigSummaries(data, items, f.rig);

  const summary = {
    ...buildSummaryBase(items, rigCurves),
    source_histogram: makeHistogram(sourcesList, [1, 2, 3, 5, 1000], ["1", "2", "3-4", "5+"]),
  };

  const distances: number[] = [];
  let distSum = 0;
  const priceMatches: {
    rig: string;
    model: string;
    alternative: string;
    price: number;
    alternative_price: number;
    distance_db: number;
  }[] = [];
  const rigCodeFilter = f.rig === "711" ? 0 : f.rig === "5128" ? 1 : -1;

  for (let i = 0; i < edges.length; i++) {
    const [fromIdx, toIdx, rigFlag, dist] = edges[i];
    if (!includedFlags[fromIdx] || !includedFlags[toIdx]) continue;
    if (rigCodeFilter !== -1 && rigFlag !== rigCodeFilter) continue;
    distances.push(dist);
    distSum += dist;
    if (priceMatches.length < 10) {
      const from = data.models[fromIdx];
      const to = data.models[toIdx];
      if (from.price != null && to.price != null && to.price <= from.price * 0.75) {
        priceMatches.push({
          rig: rigFlag === 1 ? "5128" : "711",
          model: modelName(from),
          alternative: modelName(to),
          price: round2(from.price),
          alternative_price: round2(to.price),
          distance_db: dist,
        });
      }
    }
  }

  const sortedDist = [...distances].sort((a, b) => a - b);
  const priced = items.filter((m) => {
    if (m.price == null) return false;
    return Object.entries(m.rigs).some(
      ([rig, r]) => r.recordings >= 2 && (!f.rig || f.rig === rig),
    );
  });
  const sampleN = Math.min(priced.length, 600);
  const scatter = [];
  for (let i = 0; i < sampleN; i++) {
    const m = priced[Math.floor((i * priced.length) / sampleN)];
    scatter.push({
      id: m.id,
      brand: m.brand,
      name: m.name,
      price: m.price,
      sources: Object.keys(m.source_counts).length,
      measurements: m.measurements,
      spread_711:
        m.rigs["711"] && m.rigs["711"].recordings > 1 && (!f.rig || f.rig === "711")
          ? m.rigs["711"].spread
          : null,
      spread_5128:
        m.rigs["5128"] && m.rigs["5128"].recordings > 1 && (!f.rig || f.rig === "5128")
          ? m.rigs["5128"].spread
          : null,
    });
  }

  const brandOptsMap = new Map<string, { brand_key: string; brand: string; iems: number }>();
  for (const m of data.models) {
    const existing = brandOptsMap.get(m.brand_key);
    if (existing) existing.iems++;
    else brandOptsMap.set(m.brand_key, { brand_key: m.brand_key, brand: m.brand, iems: 1 });
  }
  const brands = [...brandOptsMap.values()].sort((a, b) =>
    b.iems !== a.iems ? b.iems - a.iems : a.brand.localeCompare(b.brand),
  );

  return {
    generated_at: data.generated_at,
    snapshot: { version: data.version },
    filters: {
      rig: f.rig,
      brands: [...f.brands],
      min_price: f.minPrice,
      max_price: f.maxPrice,
      min_sources: f.minSources,
    },
    summary,
    similarity: {
      edges: distances.length,
      avg_distance_db: distances.length ? round2(distSum / distances.length) : 0,
      median_distance_db: distances.length ? round2(percentile(sortedDist, 0.5)) : 0,
      histogram: makeHistogram(
        distances,
        [0, 0.5, 1, 1.5, 2, 3, 4, 6, 1e9],
        ["<0.5", "0.5-1", "1-1.5", "1.5-2", "2-3", "3-4", "4-6", "6+"],
      ),
    },
    price_matches: priceMatches,
    profiles: buildRigProfiles(data, items, f.rig),
    spread_histogram: {
      "711": makeHistogram(spreads711, [0, 0.5, 1, 2, 3, 5, 10, 100], ["<0.5", "0.5-1", "1-2", "2-3", "3-5", "5-10", "10+"]),
      "5128": makeHistogram(spreads5128, [0, 0.5, 1, 2, 3, 5, 10, 100], ["<0.5", "0.5-1", "1-2", "2-3", "3-5", "5-10", "10+"]),
    },
    scatter,
    brands,
    sources: buildSourceStats(data, items),
    quality: {
      configured_iems: data.models.length,
      selected_iems: items.length,
      recordings_total: items.reduce((s, m) => s + m.measurements, 0),
      issues: data.stats.issues,
    },
  };
}

function cmpVal(a: number | string | null | undefined, b: number | string | null | undefined): number {
  if (typeof a === "string" || typeof b === "string") {
    return String(a ?? "").localeCompare(String(b ?? ""));
  }
  return Number(a ?? 0) - Number(b ?? 0);
}

async function computeDetailRows(endpoint: string, params: URLSearchParams) {
  const data = await fetchJson<AnalyticsShard>("/snapshot/analytics.json");
  const f = parseFilter(params);
  const q = (params.get("q") || "").toLowerCase().trim();
  const order = params.get("order") === "asc" ? 1 : -1;
  const sortKey = (params.get("sort") || "").toLowerCase();
  const includedFlags = new Uint8Array(data.models.length);
  const items: SnapshotModel[] = [];
  for (let i = 0; i < data.models.length; i++) {
    const m = data.models[i];
    if (!acceptsFilter(m, f)) continue;
    includedFlags[i] = 1;
    items.push(m);
  }

  if (endpoint === "brands") {
    const map = new Map<
      string,
      {
        brand_key: string;
        brand: string;
        iem_count: number;
        measured: number;
        sourcesSet: Set<string>;
        measurements: number;
        priceSum: number;
        priceN: number;
        bandSums: number[];
        bandN: number;
      }
    >();
    for (const m of items) {
      let b = map.get(m.brand_key);
      if (!b) {
        b = {
          brand_key: m.brand_key,
          brand: m.brand,
          iem_count: 0,
          measured: 0,
          sourcesSet: new Set(),
          measurements: 0,
          priceSum: 0,
          priceN: 0,
          bandSums: [0, 0, 0, 0, 0, 0],
          bandN: 0,
        };
        map.set(m.brand_key, b);
      }
      b.iem_count++;
      b.measurements += m.measurements;
      if (m.measurements > 0) b.measured++;
      for (const sid of Object.keys(m.source_counts)) b.sourcesSet.add(sid);
      if (m.price != null) {
        b.priceSum += m.price;
        b.priceN++;
      }
      const rig = f.rig || (m.rigs["711"] ? "711" : m.rigs["5128"] ? "5128" : "");
      if (rig && m.rigs[rig]) {
        const ref = data.reference[rig] || [0, 0, 0, 0, 0, 0];
        for (let i = 0; i < 6; i++) b.bandSums[i] += m.rigs[rig].bands[i] - ref[i];
        b.bandN++;
      }
    }
    const rows = [...map.values()]
      .map((b) => ({
        brand_key: b.brand_key,
        brand: b.brand,
        iem_count: b.iem_count,
        measured: b.measured,
        sources: b.sourcesSet.size,
        measurements: b.measurements,
        avg_price: b.priceN > 0 ? round2(b.priceSum / b.priceN) : null,
        bands: b.bandN > 0 ? b.bandSums.map((s) => round2(s / b.bandN)) : null,
      }))
      .filter((r) => !q || r.brand.toLowerCase().includes(q));
    const key = sortKey || "iem_count";
    rows.sort((a, b) => cmpVal((a as Record<string, any>)[key], (b as Record<string, any>)[key]) * order);
    return {
      version: data.version,
      rows,
      headers: ["Brand", "Models", "Measured", "Sources", "Recordings", "Avg Price USD"],
      csvRows: rows.map((r) => [r.brand, r.iem_count, r.measured, r.sources, r.measurements, r.avg_price ?? ""]),
    };
  }

  if (endpoint === "sources") {
    const rows = buildSourceStats(data, items).filter(
      (r) =>
        !q ||
        r.username.toLowerCase().includes(q) ||
        r.name.toLowerCase().includes(q) ||
        r.rig.toLowerCase().includes(q),
    );
    const key = sortKey || "measurements";
    rows.sort((a, b) => cmpVal((a as Record<string, any>)[key], (b as Record<string, any>)[key]) * order);
    return {
      version: data.version,
      rows,
      headers: ["Source", "Name", "Rig", "Models", "Measurements"],
      csvRows: rows.map((r) => [r.username, r.name, r.rig, r.iem_count, r.measurements]),
    };
  }

  if (endpoint === "alternatives") {
    const edges = await fetchJson<EdgeTuple[]>("/snapshot/edges.json");
    const rigCodeFilter = f.rig === "711" ? 0 : f.rig === "5128" ? 1 : -1;
    const rows = [];
    for (let i = 0; i < edges.length; i++) {
      const [fromIdx, toIdx, rigFlag, dist] = edges[i];
      if (!includedFlags[fromIdx] || !includedFlags[toIdx]) continue;
      if (rigCodeFilter !== -1 && rigFlag !== rigCodeFilter) continue;
      const from = data.models[fromIdx];
      const to = data.models[toIdx];
      if (from.price == null || to.price == null || to.price > from.price * 0.75) continue;
      const mn = modelName(from);
      const an = modelName(to);
      if (q && !mn.toLowerCase().includes(q) && !an.toLowerCase().includes(q)) continue;
      rows.push({
        rig: rigFlag === 1 ? "5128" : "711",
        model_id: from.id,
        model: mn,
        price: from.price,
        alternative_id: to.id,
        alternative: an,
        alternative_price: to.price,
        savings: round2(from.price - to.price),
        distance_db: dist,
      });
    }
    const key = sortKey || "distance_db";
    rows.sort((a, b) => cmpVal((a as Record<string, any>)[key], (b as Record<string, any>)[key]) * order);
    return {
      version: data.version,
      rows,
      headers: ["Rig", "Model", "Price", "Alternative", "Alt Price", "Savings", "Distance dB"],
      csvRows: rows.map((r) => [r.rig, r.model, r.price, r.alternative, r.alternative_price, r.savings, r.distance_db]),
    };
  }

  if (endpoint === "spread") {
    const rows = [];
    for (const m of items) {
      for (const rig of ["711", "5128"]) {
        if (f.rig && f.rig !== rig) continue;
        const r = m.rigs[rig];
        if (!r || r.recordings < 2 || r.spread == null) continue;
        if (q && !modelName(m).toLowerCase().includes(q)) continue;
        rows.push({
          id: m.id,
          brand: m.brand,
          name: m.name,
          rig,
          price: m.price,
          sources: r.sources,
          recordings: r.recordings,
          spread_db: r.spread,
        });
      }
    }
    const key = sortKey || "spread_db";
    rows.sort((a, b) => cmpVal((a as Record<string, any>)[key], (b as Record<string, any>)[key]) * order);
    return {
      version: data.version,
      rows,
      headers: ["Brand", "Model", "Rig", "Price", "Sources", "Recordings", "Spread dB"],
      csvRows: rows.map((r) => [r.brand, r.name, r.rig, r.price ?? "", r.sources, r.recordings, r.spread_db]),
    };
  }

  const rows = [];
  for (const m of items) {
    for (const rig of ["711", "5128"]) {
      if (f.rig && f.rig !== rig) continue;
      const r = m.rigs[rig];
      if (!r) continue;
      if (q && !modelName(m).toLowerCase().includes(q)) continue;
      const ref = data.reference[rig] || [0, 0, 0, 0, 0, 0];
      const deltas = r.bands.map((v, i) => round2(v - ref[i]));
      const dist = round2(
        Math.sqrt(deltas.reduce((s, d) => s + d * d, 0) / deltas.length),
      );
      rows.push({
        id: m.id,
        brand: m.brand,
        name: m.name,
        rig,
        distance_db: dist,
        recordings: r.recordings,
        deltas,
      });
    }
  }
  const key = sortKey || "distance_db";
  rows.sort((a, b) => cmpVal((a as Record<string, any>)[key], (b as Record<string, any>)[key]) * order);
  return {
    version: data.version,
    rows,
    headers: ["Brand", "Model", "Rig", "RMS Distance dB", "Recordings"],
    csvRows: rows.map((r) => [r.brand, r.name, r.rig, r.distance_db, r.recordings]),
  };
}

async function buildDetail(endpoint: string, params: URLSearchParams) {
  const { version, rows } = await computeDetailRows(endpoint, params);
  const limit = Math.min(500, Math.max(1, Number(params.get("limit") || 50) || 50));
  const offset = Math.max(0, Number(params.get("offset") || 0) || 0);
  const all = params.get("all") === "1";
  const pageRows = all ? rows : rows.slice(offset, offset + limit);
  return {
    snapshot: { version },
    total: rows.length,
    limit,
    offset,
    data: pageRows,
  };
}

async function buildFeaturedLibrary(rig: string): Promise<Library> {
  const r = rig === "5128" ? "5128" : "711";
  const feat = await fetchJson<FeaturedShard>("/snapshot/featured.json");
  return {
    version: feat.version,
    rig: r,
    hz: feat.hz,
    reference: feat.reference[r] || [0, 0, 0, 0, 0, 0],
    models: feat.rigs[r] || [],
  };
}

async function buildIemDetail(id: string) {
  const bucket = modelBucket(id);
  const [bucketData, edges, analytics] = await Promise.all([
    fetchJson<Record<string, ModelBucketEntry>>(`/snapshot/models/${bucket}.json`),
    fetchJson<EdgeTuple[]>("/snapshot/edges.json"),
    fetchJson<AnalyticsShard>("/snapshot/analytics.json"),
  ]);
  const entry = bucketData[id];
  const targetIdx = analytics.models.findIndex((m) => m.id === id);
  const similar: { id: string; distance_db: number; rig_type: string }[] = [];
  if (targetIdx !== -1) {
    for (let i = 0; i < edges.length && similar.length < 20; i++) {
      const [fromIdx, toIdx, rigFlag, dist] = edges[i];
      if (fromIdx === targetIdx) {
        similar.push({
          id: analytics.models[toIdx].id,
          distance_db: dist,
          rig_type: rigFlag === 1 ? "5128" : "711",
        });
      }
    }
  }
  return {
    data: {
      sources: entry?.sources || [],
      similar,
    },
  };
}

async function buildIemTraces(id: string) {
  const bucket = modelBucket(id);
  const bucketData = await fetchJson<Record<string, ModelBucketEntry>>(`/snapshot/models/${bucket}.json`);
  return {
    data: bucketData[id]?.traces || [],
  };
}

export async function exportSnapshotDetail(
  endpoint: string,
  params: URLSearchParams,
  format: "csv" | "json",
) {
  const { version, rows, headers, csvRows } = await computeDetailRows(endpoint, params);
  if (format === "csv") {
    csv(`${endpoint}-snapshot`, [headers, ...csvRows]);
    return;
  }
  download(
    `${endpoint}-snapshot.json`,
    JSON.stringify({ snapshot: { version }, total: rows.length, data: rows }, null, 2),
    "application/json",
  );
}

export function downloadSnapshotRawTrace(hz: number[], trace: Trace, modelLabel: string) {
  const lines = [
    `* ${modelLabel} — ${trace.source} ${trace.label} (${trace.channel}${trace.sample}) [${trace.rig}]`,
    "* Normalized frequency response exported from static snapshot",
    "Freq(Hz)\tSPL(dB)",
    ...hz.map((f, i) => `${f.toFixed(2)}\t${(trace.curve?.[i] ?? 0).toFixed(2)}`),
  ];
  const safeName = `${modelLabel}-${trace.source}-${trace.channel}${trace.sample}`
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  download(`${safeName}.txt`, lines.join("\n"), "text/plain");
}

export async function snapshotFetch<T = unknown>(
  rawPath: string,
  _opts: { method?: string } = {},
): Promise<T> {
  const url = new URL(rawPath, "http://snapshot.local");
  const pathname = url.pathname;
  const params = url.searchParams;

  if (pathname === "/admin/api/me") {
    return { enabled: false, authenticated: false } as T;
  }
  if (pathname === "/api/v1/dashboard") {
    return (await fetchJson("/snapshot/dashboard.json")) as T;
  }
  if (pathname === "/api/v1/featured") {
    return (await buildFeaturedLibrary(params.get("rig") || "711")) as T;
  }
  if (pathname === "/api/v1/library") {
    const r = params.get("rig") === "5128" ? "5128" : "711";
    return (await fetchJson(`/snapshot/library-${r}.json`)) as T;
  }
  if (pathname === "/api/v1/quality") {
    const r = params.get("rig") === "5128" ? "5128" : "711";
    return (await fetchJson(`/snapshot/quality-${r}.json`)) as T;
  }
  if (pathname === "/api/v1/analytics") {
    return (await buildAnalytics(params)) as T;
  }
  const detailMatch = pathname.match(/^\/api\/v1\/analytics\/(brands|sources|alternatives|spread|outliers)$/);
  if (detailMatch) {
    return (await buildDetail(detailMatch[1], params)) as T;
  }
  const tracesMatch = pathname.match(/^\/api\/v1\/iems\/([^/]+)\/traces$/);
  if (tracesMatch) {
    return (await buildIemTraces(decodeURIComponent(tracesMatch[1]))) as T;
  }
  const iemMatch = pathname.match(/^\/api\/v1\/iems\/([^/]+)$/);
  if (iemMatch) {
    return (await buildIemDetail(decodeURIComponent(iemMatch[1]))) as T;
  }
  throw new Error(`Snapshot endpoint not available: ${pathname}`);
}
