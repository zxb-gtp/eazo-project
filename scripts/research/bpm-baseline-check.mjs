/**
 * Reproducible synthetic-signal baseline for src/lib/game/bpm.ts (detectBpm).
 *
 * Usage (from repository root, Node 22+):
 *   node scripts/research/bpm-baseline-check.mjs
 *
 * Scope & limits:
 * - Pure synthetic signals (no real songs), single-process Node runtime on the
 *   current machine. Results only characterize this algorithm's behavior on
 *   these inputs; they are not production accuracy or mobile WebView latency.
 * - Zero external dependencies and zero network / paid API calls.
 */
import { pathToFileURL } from "node:url";
import path from "node:path";

const bpmModuleUrl = pathToFileURL(path.resolve(process.cwd(), "src/lib/game/bpm.ts")).href;
const { detectBpm } = await import(bpmModuleUrl);

const SAMPLE_RATE = 44100;

function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function synthBuffer(durationSec, hits) {
  const len = Math.floor(SAMPLE_RATE * durationSec);
  const data = new Float32Array(len);
  for (const h of hits) {
    const start = Math.round(h.t * SAMPLE_RATE);
    const durSamples = Math.floor((h.dur || 0.09) * SAMPLE_RATE);
    for (let i = 0; i < durSamples && start + i < len; i++) {
      if (start + i < 0) continue;
      const env = Math.exp(-i / (SAMPLE_RATE * 0.018));
      const tone = Math.sin((2 * Math.PI * (h.freq || 65) * i) / SAMPLE_RATE);
      data[start + i] += (tone * 0.8 + Math.sin(i * 12.9898) * 0.2) * env * (h.amp || 0.9);
    }
  }
  return {
    sampleRate: SAMPLE_RATE,
    length: len,
    numberOfChannels: 2,
    getChannelData: () => data,
  };
}

export function runBpmBaseline() {
  const rows = [];

  for (const bpm of [90, 100, 112, 120, 128, 132, 140, 150, 160]) {
    const beat = 60 / bpm;
    const hits = [];
    for (let t = 0.5; t < 29; t += beat) hits.push({ t });
    const t0 = performance.now();
    const got = detectBpm(synthBuffer(30, hits));
    const elapsedMs = performance.now() - t0;
    rows.push({
      group: "A_exact_4otf",
      target: bpm,
      detected: got,
      errorPct: +(((got - bpm) / bpm) * 100).toFixed(2),
      ratio: +(got / bpm).toFixed(3),
      elapsedMs: +elapsedMs.toFixed(2),
    });
  }

  for (const bpm of [120, 128, 140]) {
    const gots = [];
    for (let seed = 1; seed <= 5; seed++) {
      const rng = makeRng(seed * 97 + bpm);
      const beat = 60 / bpm;
      const hits = [];
      for (let t = 0.5; t < 29; t += beat) hits.push({ t: t + (rng() - 0.5) * 0.03 });
      gots.push(detectBpm(synthBuffer(30, hits)));
    }
    rows.push({
      group: "B_jitter15ms_x5",
      target: bpm,
      detected: gots.join(","),
      exactHits: gots.filter((g) => g === bpm).length + "/5",
    });
  }

  for (const bpm of [112, 128, 140]) {
    const stepDur = 60 / bpm / 4;
    const steps = [0, 3, 6, 8, 10, 11, 14];
    const hits = [];
    for (let barStart = 0.5; barStart + 16 * stepDur < 29; barStart += 16 * stepDur) {
      for (const s of steps) {
        hits.push({ t: barStart + s * stepDur, amp: s % 4 === 0 ? 0.9 : 0.55, dur: s % 4 === 0 ? 0.09 : 0.05 });
      }
    }
    const got = detectBpm(synthBuffer(30, hits));
    rows.push({
      group: "C_syncopated_16ths",
      target: bpm,
      detected: got,
      errorPct: +(((got - bpm) / bpm) * 100).toFixed(2),
      ratio: +(got / bpm).toFixed(3),
    });
  }

  for (const bpm of [128, 140]) {
    const beat = 60 / bpm;
    const hits = [];
    for (let t = 0.5; t < 29; t += beat * 2) hits.push({ t });
    const got = detectBpm(synthBuffer(30, hits));
    rows.push({
      group: "D_halftime_kick_2beats",
      target: bpm,
      detected: got,
      errorPct: +(((got - bpm) / bpm) * 100).toFixed(2),
      ratio: +(got / bpm).toFixed(3),
    });
  }

  const silentSamples = new Float32Array(SAMPLE_RATE * 10);
  const silenceBpm = detectBpm({
    sampleRate: SAMPLE_RATE,
    length: silentSamples.length,
    numberOfChannels: 1,
    getChannelData: () => silentSamples,
  });
  rows.push({ group: "E_silence_no_confidence_flag", target: "N/A", detected: silenceBpm });

  const exact4otf = rows.filter((r) => r.group === "A_exact_4otf");
  const summary = {
    runtime: `${process.version} ${process.platform}-${process.arch}`,
    exact4otfExactHits: `${exact4otf.filter((r) => r.detected === r.target).length}/${exact4otf.length}`,
    exact4otfWithin3Pct: `${exact4otf.filter((r) => Math.abs(r.errorPct) <= 3).length}/${exact4otf.length}`,
    elapsedMsMinMax: [
      Math.min(...exact4otf.map((r) => r.elapsedMs)),
      Math.max(...exact4otf.map((r) => r.elapsedMs)),
    ],
  };
  return { summary, rows };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const { summary, rows } = runBpmBaseline();
  console.log("Summary:", JSON.stringify(summary, null, 2));
  console.table(rows);
}
