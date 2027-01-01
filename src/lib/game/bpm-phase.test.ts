import test from "node:test";
import assert from "node:assert/strict";
import { analyzeTempo, detectBpm } from "./bpm";

const SR = 44100;

function makeRng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function synthHits(durationSec: number, hits: Array<{ t: number; freq?: number; amp?: number; dur?: number }>) {
  const len = Math.floor(SR * durationSec);
  const data = new Float32Array(len);
  for (const h of hits) {
    const start = Math.round(h.t * SR);
    const durSamples = Math.floor((h.dur || 0.09) * SR);
    for (let i = 0; i < durSamples && start + i < len; i++) {
      if (start + i < 0) continue;
      const env = Math.exp(-i / (SR * 0.018));
      const tone = Math.sin((2 * Math.PI * (h.freq || 65) * i) / SR);
      data[start + i] += (tone * 0.8 + Math.sin(i * 12.9898) * 0.2) * env * (h.amp || 0.9);
    }
  }
  return data;
}

test("exact 4-on-floor BPM 90..160 detected within ±2 BPM with high confidence", () => {
  for (const bpm of [90, 100, 112, 120, 128, 132, 140, 150, 160]) {
    const beat = 60 / bpm;
    const hits = [];
    for (let t = 0.5; t < 29; t += beat) hits.push({ t });
    const data = synthHits(30, hits);
    const got = detectBpm(data, SR);
    const ana = analyzeTempo(data, SR);
    assert.ok(Math.abs(got - bpm) <= 2, `bpm ${bpm}: got ${got} (ana ${ana.bpm}, conf ${ana.confidence.toFixed(2)})`);
    assert.equal(ana.estimated, false, `bpm ${bpm} should not be marked estimated`);
  }
});

test("±15ms onset jitter still recovers 120/128/140 without quantizing to 133/150", () => {
  for (const bpm of [120, 128, 140]) {
    for (let seed = 1; seed <= 5; seed++) {
      const rng = makeRng(seed * 97 + bpm);
      const beat = 60 / bpm;
      const hits = [];
      for (let t = 0.5; t < 29; t += beat) hits.push({ t: t + (rng() - 0.5) * 0.03 });
      const got = detectBpm(synthHits(30, hits), SR);
      assert.ok(Math.abs(got - bpm) <= 2.5, `jitter bpm ${bpm} seed ${seed}: got ${got}`);
    }
  }
});

test("16th-note syncopation and half-time kick do not produce 1.336x / half-time errors", () => {
  for (const bpm of [112, 128, 140]) {
    const stepDur = 60 / bpm / 4;
    const steps = [0, 3, 6, 8, 10, 11, 14];
    const hits: Array<{ t: number; amp: number; dur: number }> = [];
    for (let barStart = 0.5; barStart + 16 * stepDur < 29; barStart += 16 * stepDur) {
      for (const s of steps) {
        hits.push({ t: barStart + s * stepDur, amp: s % 4 === 0 ? 0.9 : 0.55, dur: s % 4 === 0 ? 0.09 : 0.05 });
      }
    }
    const got = detectBpm(synthHits(30, hits), SR);
    assert.ok(Math.abs(got - bpm) <= 3, `syncopated bpm ${bpm}: got ${got}`);
  }
  for (const bpm of [128, 140]) {
    const beat = 60 / bpm;
    const hits = [];
    for (let t = 0.5; t < 29; t += beat * 2) hits.push({ t });
    const got = detectBpm(synthHits(30, hits), SR);
    assert.ok(Math.abs(got - bpm) <= 3, `halftime bpm ${bpm}: got ${got}`);
  }
});

test("non-zero beat phase is recovered accurately and silence is flagged estimated", () => {
  const bpm = 120;
  const beat = 60 / bpm;
  const phase = 0.437; // beats at 0.437, 0.937, ...
  const hits = [];
  for (let k = 0; k * beat + phase < 29; k++) hits.push({ t: phase + k * beat });
  const ana = analyzeTempo(synthHits(30, hits), SR);
  assert.ok(Math.abs(ana.bpm - 120) <= 1, `bpm=${ana.bpm}`);
  const beatInGrid = ((phase - ana.phaseSec) % beat + beat) % beat;
  const phaseErr = Math.min(beatInGrid, beat - beatInGrid);
  assert.ok(phaseErr < 0.03, `phaseSec=${ana.phaseSec}, expected phase near ${phase} (err ${phaseErr.toFixed(3)}s)`);

  const silent = new Float32Array(SR * 10);
  const sAna = analyzeTempo(silent, SR);
  assert.equal(sAna.bpm, 120);
  assert.equal(sAna.estimated, true);
  assert.ok(sAna.confidence < 0.3);
});
