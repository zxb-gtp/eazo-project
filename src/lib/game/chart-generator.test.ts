import test from "node:test";
import assert from "node:assert/strict";
import { generateSyncedChart } from "./chart-generator";

test("generateSyncedChart places notes on real song beat grid (windowStart + time aligns to phase) and is deterministic", () => {
  const bpm = 128;
  const beat = 60 / bpm;
  const eighth = beat / 2;
  const phaseSec = 0.437;
  const windowStartSec = 3.7; // NOT a beat grid point: tests phase offset math
  const durationSec = 24;
  const input = {
    bpm,
    phaseSec,
    windowStartSec,
    durationSec,
    mode: "lane" as const,
    lanes: 4,
    difficulty: 7,
    noteStyle: "mixed" as const,
    chartSeed: 555,
  };
  const a = generateSyncedChart(input);
  const b = generateSyncedChart(input);
  assert.ok(a.notes.length >= 30, `expected reasonable note count, got ${a.notes.length}`);
  assert.deepEqual(a, b, "same input must generate identical chart");

  for (const n of a.notes) {
    assert.ok(n.time >= 0.8 && n.time <= durationSec - 0.8, `note time in bounds: ${n.time}`);
    const songTime = windowStartSec + n.time;
    const gridIdx = Math.round((songTime - phaseSec) / eighth);
    const gridTime = phaseSec + gridIdx * eighth;
    assert.ok(Math.abs(songTime - gridTime) < 0.005, `note at song t=${songTime} off beat grid (grid=${gridTime})`);
    assert.ok(n.lane >= 0 && n.lane < 4);
    assert.ok(!n.hold || n.holdEnd > n.time);
  }
  for (let i = 1; i < a.notes.length; i++) {
    assert.ok(a.notes[i].time >= a.notes[i - 1].time, "sorted ascending");
  }
});

test("short songs clamp window duration so chart ends with the audio", () => {
  const res = generateSyncedChart({
    bpm: 120,
    phaseSec: 0,
    windowStartSec: 0,
    durationSec: 10,
    mode: "ring",
    lanes: 12,
    difficulty: 5,
    noteStyle: "dot",
    chartSeed: 9,
  });
  assert.ok(res.notes.length > 5);
  assert.ok(res.notes.every((n) => n.time < 9.5));
  assert.ok(res.notes.every((n) => n.lane >= 0 && n.lane < 12));
});
