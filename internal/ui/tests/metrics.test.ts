import { test } from "vitest";
import assert from "node:assert/strict";
import { corr, project, distance } from "../src/lib/metrics";
import {
  classifyTuning,
  describeBrand,
  describePriceTier,
  describeSpread,
} from "../src/lib/tuning";
import {
  biquadMagnitudeDB,
  calculatePreamp,
  combinedResponseDB,
  exportEqualizerAPO,
  fitParametricEQ,
  interpolateLogCurve,
  normalizeAtBand,
  parseEqualizerAPO,
  parsePresetJSON,
  parseTargetText,
  peak,
  serializePreset,
} from "../src/lib/biquad";

test("comparison ignores level and excludes frequencies above 10 kHz", () => {
  assert.equal(distance([1, 2, 3], [4, 5, 99], [100, 500, 12000]), 0);
  assert.equal(corr([2, 2], [1, 3]), null);
});

test("PCA and clustering on two separated pairs and a constant sample", () => {
  const map = project(
    [
      [-5, 0],
      [-5, 1],
      [5, 0],
      [5, 1],
    ],
    2,
  );
  assert.ok(map.axes[0].share > 0.98);
  assert.equal(map.ids[0], map.ids[1]);
  assert.notEqual(map.ids[0], map.ids[2]);
  const flat = project(
    [
      [1, 1],
      [1, 1],
    ],
    3,
  );
  assert.deepEqual(flat.points, [
    [0, 0],
    [0, 0],
  ]);
});

test("tuning signature classification covers core categories and edge cases", () => {
  const zero = [0, 0, 0, 0, 0, 0];
  assert.equal(classifyTuning(null, zero).signature, "Unmeasured");
  assert.equal(classifyTuning([0.2, -0.3, 0.1, 0, -0.2, 0.4], zero).signature, "Neutral");
  assert.equal(classifyTuning([3.0, 2.0, 0, -0.5, 2.0, 2.5], zero).signature, "V-shaped");
  assert.equal(classifyTuning([2.5, 0.5, -0.5, -0.5, 0.2, 2.2], zero).signature, "U-shaped");
  assert.equal(classifyTuning([4.0, 3.0, 0.5, 0, 0, 0], zero).signature, "Bass-heavy");
  assert.equal(classifyTuning([0.5, 1.8, 0.8, 0, -0.2, -0.5], zero).signature, "Warm");
  assert.equal(classifyTuning([0, 0, 0, 0.2, 2.5, 2.2], zero).signature, "Bright");
  assert.equal(classifyTuning([-2.5, -2.0, 0, 0, 0, 0], zero).signature, "Lean");
  assert.equal(classifyTuning([0, 0, 0, 0, -2.2, -2.5], zero).signature, "Dark");
  assert.equal(classifyTuning([0, 0, 2.0, 2.0, 0, 0], zero).signature, "Mid-forward");
  assert.equal(classifyTuning([0, 0, 0, 0, 0, 0], zero, "target").basis, "target");
});

test("interpretations suppress claims when sample size is too small", () => {
  const zero = [0, 0, 0, 0, 0, 0];
  assert.match(describePriceTier("$0–50", 2, zero, zero), /too small/i);
  assert.match(describeBrand("TinyCo", 1, zero), /insufficient/i);
  assert.match(describeSpread(2, 1.0, 2.0), /insufficient/i);
});

test("biquad peaking, low-shelf, and high-shelf responses across sample rates", () => {
  for (const sr of [44100, 48000, 96000] as const) {
    const pk = peak(1000, { freq: 1000, q: 1.4, gain: 4 }, sr);
    assert.ok(Math.abs(pk - 4) < 0.05, `sr=${sr} pk=${pk}`);

    assert.equal(biquadMagnitudeDB(1000, { type: "PK", freq: 1000, q: 1.4, gain: 0 }, sr), 0);

    const lsLow = biquadMagnitudeDB(25, { type: "LSC", freq: 105, q: 0.7, gain: 6 }, sr);
    const lsHigh = biquadMagnitudeDB(10000, { type: "LSC", freq: 105, q: 0.7, gain: 6 }, sr);
    assert.ok(lsLow > 5.0 && Math.abs(lsHigh) < 0.2, `sr=${sr} ls=${lsLow}/${lsHigh}`);

    const hsLow = biquadMagnitudeDB(40, { type: "HSC", freq: 6000, q: 0.7, gain: -5 }, sr);
    const hsHigh = biquadMagnitudeDB(18000, { type: "HSC", freq: 6000, q: 0.7, gain: -5 }, sr);
    assert.ok(Math.abs(hsLow) < 0.2 && hsHigh < -4.0, `sr=${sr} hs=${hsLow}/${hsHigh}`);
  }

  assert.ok(Number.isFinite(biquadMagnitudeDB(22000, { type: "PK", freq: 23000, q: 15, gain: 6 }, 48000)));
  assert.equal(biquadMagnitudeDB(NaN, { type: "PK", freq: 1000, q: 1, gain: 3 }, 48000), 0);
});

test("combined EQ, preamp headroom, bypass, and auto-EQ fitting", () => {
  const hz = [50, 100, 250, 500, 900, 1800, 4000, 8000];
  const flat = hz.map(() => 0);
  const target = hz.map((f) => peak(f, { freq: 900, q: 1.4, gain: 4 }));

  const res = fitParametricEQ(hz, flat, target, {
    maxFilters: 2,
    minFreq: 20,
    maxFreq: 8000,
    maxBoost: 6,
    maxCut: 6,
    sampleRate: 48000,
  });
  assert.ok(res.filters.length >= 1);
  assert.ok(res.rmsAfter < res.rmsBefore);
  assert.ok(res.recommendedPreamp <= -3.5);

  const bypassed = combinedResponseDB(hz, [{ id: "1", enabled: false, type: "PK", freq: 1000, q: 1, gain: 6 }], 48000);
  assert.ok(bypassed.every((v) => v === 0));
  assert.equal(calculatePreamp([{ id: "1", enabled: false, type: "PK", freq: 1000, q: 1, gain: 6 }]).recommendedPreamp, 0);

  const lockedFilter = { id: "lock1", enabled: true, type: "LSC" as const, freq: 80, q: 0.7, gain: 2, locked: true };
  const lockedRes = fitParametricEQ(hz, flat, flat, { maxFilters: 3, lockedFilters: [lockedFilter] });
  assert.equal(lockedRes.filters[0].id, "lock1");

  assert.equal(fitParametricEQ(hz, flat, flat, { maxFilters: 5 }).filters.length, 0);
});

test("target CSV/TXT parsing, interpolation, normalization, preset JSON & APO export", () => {
  const hz = [50, 500, 1000, 4000];
  const interp = interpolateLogCurve([20, 20000], [0, 10], hz);
  assert.ok(interp[0] > 0 && interp[3] < 10 && interp[1] < interp[2]);

  const norm = normalizeAtBand(hz, [10, 5, 7, 2], 500, 1000);
  assert.ok(Math.abs(norm[1] + norm[2]) < 1e-9);

  const parsed = parseTargetText("# comment\n1000, 62\n100 60\n1000 64\n500;61\n", hz, true);
  assert.ok(!parsed.error && parsed.values?.length === hz.length);
  assert.equal(parsed.points, 3);

  const bad = parseTargetText("not a curve\nNaN NaN\n", hz, true);
  assert.ok(bad.error);

  const filters = [{ id: "a", enabled: true, type: "PK" as const, freq: 1000, gain: -2.5, q: 1.4 }];
  const apo = exportEqualizerAPO(filters, -1.0, "Test");
  assert.match(apo, /Preamp: -1\.0 dB/);
  assert.match(apo, /Filter 1: ON PK Fc 1000 Hz Gain -2\.5 dB Q 1\.40/);

  const parsedApo = parseEqualizerAPO(apo);
  assert.ok(!parsedApo.error);
  assert.equal(parsedApo.preamp, -1.0);
  assert.equal(parsedApo.filters.length, 1);
  assert.equal(parsedApo.filters[0].type, "PK");
  assert.equal(parsedApo.filters[0].freq, 1000);
  assert.equal(parsedApo.filters[0].gain, -2.5);
  assert.equal(parsedApo.filters[0].q, 1.4);
  assert.ok(parseEqualizerAPO("not an apo file").error);

  const json = serializePreset({
    version: 1,
    id: "p1",
    name: "Unit test",
    rig: "711",
    sampleRate: 48000,
    preamp: -1,
    safetyMargin: 0,
    filters,
    updatedAt: "2026-01-01T00:00:00Z",
  });
  const roundtrip = parsePresetJSON(json);
  assert.ok(!roundtrip.error && roundtrip.preset?.filters.length === 1);
  assert.ok(parsePresetJSON("{invalid").error);
});
