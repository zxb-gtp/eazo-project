/**
 * Same-process interleaved ABBA microbenchmark + strict bit-exact oracle + mutant sensitivity self-check
 * for pure CPU functions (renderDeterministicSynth, analyzeTempo).
 *
 * Usage:
 *  node --import tsx scripts/perf/bench-fn-ab.mts --kind synth --cand-file scripts/perf/candidates/synth-invariants/src/lib/game/synth-render.ts --rounds 24 --label synth-base-vs-cand
 *  node --import tsx scripts/perf/bench-fn-ab.mts --kind bpm --cand-file scripts/perf/candidates/bpm-typed-arrays/src/lib/game/bpm.ts --rounds 30 --label bpm-ta-vs-cand
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { RESULTS_DIR } from "./lib-perf.mjs";
import { bootstrapMedianImprovement } from "./compare-http.mjs";

function arg(n, d?: string) {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? process.argv[i + 1] : d;
}

const kind = arg("kind", "synth");
const candFile = arg("cand-file")!;
const baseFile = arg("base-file");
const rounds = Number(arg("rounds", 24));
const label = arg("label", `${kind}-fn-ab`);
const candAbs = pathToFileURL(path.resolve(process.cwd(), candFile)).href;
const candMod = await import(candAbs);

function mulberry32(a: number) {
  return function () {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function summarize(a: number[]) {
  const s = [...a].sort((x, y) => x - y);
  const r2 = (x: number) => Math.round(x * 100) / 100;
  const med = s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
  return { n: s.length, median: r2(med), p95: r2(s[Math.floor(s.length * 0.95)]), mean: r2(s.reduce((x, y) => x + y, 0) / s.length) };
}

const out: any = { label, kind, candFile, rounds, capturedAt: new Date().toISOString(), cases: {}, allOraclePass: true };

if (kind === "synth") {
  const synthBase = await import(baseFile ? pathToFileURL(path.resolve(process.cwd(), baseFile)).href : "../../src/lib/game/synth-render.ts");
  const synthBaseMod = synthBase;
  const baseFn = synthBaseMod.renderDeterministicSynth;
  const candFn = candMod.renderDeterministicSynth;
  const baseWav = synthBaseMod.encodeWav16Bit;
  const candWav = candMod.encodeWav16Bit || synthBase.encodeWav16Bit;

  const oracleOk = (b: any, c: any) => {
    if (b.sampleRate !== c.sampleRate || b.left.length !== c.left.length || b.right.length !== c.right.length) return false;
    const bl = Buffer.from(b.left.buffer, b.left.byteOffset, b.left.byteLength);
    const cl = Buffer.from(c.left.buffer, c.left.byteOffset, c.left.byteLength);
    const br = Buffer.from(b.right.buffer, b.right.byteOffset, b.right.byteLength);
    const cr = Buffer.from(c.right.buffer, c.right.byteOffset, c.right.byteLength);
    if (Buffer.compare(bl, cl) !== 0 || Buffer.compare(br, cr) !== 0) return false;
    return Buffer.compare(Buffer.from(baseWav(b.left, b.right, b.sampleRate)), Buffer.from(candWav(c.left, c.right, c.sampleRate))) === 0;
  };

  // Mutant self-check: 1 sample modified by tiny epsilon MUST fail bit-exact oracle
  {
    const p = { bpm: 120, seed: 7, durationSec: 1, sampleRate: 22050 };
    const good = candFn(p);
    const m = { sampleRate: good.sampleRate, left: new Float32Array(good.left), right: new Float32Array(good.right) };
    m.left[1234] += 0.0001;
    assert.equal(oracleOk(baseFn(p), good), true, "identical synth params must be bit-equal");
    assert.equal(oracleOk(baseFn(p), m), false, "single-sample mutant MUST fail oracle");
  }

  const matrix = [
    { bpm: 96, seed: 12345, durationSec: 36, sampleRate: 22050 }, // overlay-like duration (36s)
    { bpm: 120, seed: 42, durationSec: 48, sampleRate: 22050 }, // default 48s preview
    { bpm: 128, seed: 987654, durationSec: 48, sampleRate: 22050, templateId: "ring-12" }, // rhythm ring
    { bpm: 110, seed: 555, durationSec: 30, sampleRate: 22050, templateId: "trackless-8" }, // rhythm trackless
    { bpm: 140, seed: 0, durationSec: 10, sampleRate: 44100, templateId: "ring-12" }, // 44.1k & seed 0 edge
    { bpm: 50, seed: 4294967295, durationSec: 0.25, sampleRate: 8000 }, // min bpm / min duration / min sr
  ];

  for (let ci = 0; ci < matrix.length; ci++) {
    const p = matrix[ci];
    // Semantic pre-gate on full size output before timing
    const b0 = baseFn(p);
    const c0 = candFn(p);
    const eq = oracleOk(b0, c0);
    if (!eq) out.allOraclePass = false;
    assert.equal(eq, true, `Bit-exact oracle FAILED for case ${JSON.stringify(p)}`);

    // Warmup 6 alternating
    for (let i = 0; i < 6; i++) { baseFn(p); candFn(p); }
    const bMs: number[] = [];
    const cMs: number[] = [];
    for (let r = 0; r < rounds; r++) {
      // ABBA block
      let t = performance.now(); baseFn(p); bMs.push(performance.now() - t);
      t = performance.now(); candFn(p); cMs.push(performance.now() - t);
      t = performance.now(); candFn(p); cMs.push(performance.now() - t);
      t = performance.now(); baseFn(p); bMs.push(performance.now() - t);
    }
    const ciRes = bootstrapMedianImprovement(bMs, cMs);
    const sb = summarize(bMs), sc = summarize(cMs);
    out.cases[`case${ci}`] = { params: p, base: sb, cand: sc, improvementPct: Math.round(((sb.median - sc.median) / sb.median) * 1000) / 10, improvement95CIms: [ciRes.lower95, ciRes.upper95], oracleBitExact: true };
    console.log(`synth case${ci} ${JSON.stringify(p)} baseP50=${sb.median}ms candP50=${sc.median}ms diff=${out.cases[`case${ci}`].improvementPct}% CI=[${ciRes.lower95}, ${ciRes.upper95}] bitExact=OK`);
  }
} else if (kind === "bpm") {
  const bpmBase = await import(baseFile ? pathToFileURL(path.resolve(process.cwd(), baseFile)).href : "../../src/lib/game/bpm.ts");
  const baseFn = bpmBase.analyzeTempo;
  const candFn = candMod.analyzeTempo;
  const oracleOk = (b: any, c: any) => JSON.stringify(b) === JSON.stringify(c);

  // Build diverse Float32Array signals (rhythms at different BPM, noise, silence, short, multi-channel)
  const makeRhythm = (bpm: number, sr: number, sec: number, noiseAmt: number, seed: number) => {
    const n = Math.floor(sr * sec);
    const x = new Float32Array(n);
    const rnd = mulberry32(seed);
    const period = sr * (60 / bpm);
    for (let i = 0; i < n; i++) {
      const ph = (i % period) / sr;
      const env = Math.exp(-ph / 0.04);
      x[i] = Math.sin(2 * Math.PI * 80 * ph) * env * 0.8 + (rnd() * 2 - 1) * noiseAmt * Math.exp(-((i % (period / 2)) / sr) / 0.015);
    }
    return { x, sr };
  };
  const signals = [
    makeRhythm(96, 44100, 48, 0.05, 1),
    makeRhythm(120, 44100, 48, 0.1, 2),
    makeRhythm(128, 22050, 48, 0.2, 3),
    makeRhythm(140, 48000, 30, 0.15, 4),
    makeRhythm(76, 44100, 20, 0.4, 5),
    { x: new Float32Array(44100 * 3), sr: 44100 }, // silence -> estimated
    { x: new Float32Array(44100).fill(0.1), sr: 44100 }, // too short -> estimated
  ];

  // Oracle positives + mutant (bpm + 0.1)
  {
    const s = signals[0];
    const b0 = baseFn(s.x, s.sr);
    const c0 = candFn(s.x, s.sr);
    assert.equal(oracleOk(b0, c0), true, "bpm identical output required on signal 0");
    assert.equal(oracleOk(b0, { ...b0, bpm: b0.bpm + 0.1 }), false, "mutant bpm + 0.1 must fail");
  }

  for (let ci = 0; ci < signals.length; ci++) {
    const { x, sr } = signals[ci];
    const b0 = baseFn(x, sr), c0 = candFn(x, sr);
    assert.equal(oracleOk(b0, c0), true, `bpm oracle mismatch on signal ${ci}: ${JSON.stringify(b0)} vs ${JSON.stringify(c0)}`);
    for (let i = 0; i < 4; i++) { baseFn(x, sr); candFn(x, sr); }
    const bMs: number[] = [], cMs: number[] = [];
    for (let r = 0; r < rounds; r++) {
      let t = performance.now(); baseFn(x, sr); bMs.push(performance.now() - t);
      t = performance.now(); candFn(x, sr); cMs.push(performance.now() - t);
      t = performance.now(); candFn(x, sr); cMs.push(performance.now() - t);
      t = performance.now(); baseFn(x, sr); bMs.push(performance.now() - t);
    }
    const ciRes = bootstrapMedianImprovement(bMs, cMs);
    const sb = summarize(bMs), sc = summarize(cMs);
    out.cases[`sig${ci}`] = { sr, seconds: Math.round(x.length / sr), output: b0, base: sb, cand: sc, improvementPct: Math.round(((sb.median - sc.median) / sb.median) * 1000) / 10, improvement95CIms: [ciRes.lower95, ciRes.upper95], oracleExact: true };
    console.log(`bpm sig${ci} (${sb.median} -> ${sc.median} ms) diff=${out.cases[`sig${ci}`].improvementPct}% CI=[${ciRes.lower95}, ${ciRes.upper95}] bpm=${b0.bpm} exact=OK`);
  }
} else {
  throw new Error(`unknown kind ${kind}`);
}

const outPath = path.join(RESULTS_DIR, `fnab-${label}.json`);
fs.writeFileSync(outPath, JSON.stringify(out, null, 2));
console.log(`Saved ${outPath}`);
