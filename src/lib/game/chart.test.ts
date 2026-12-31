import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SONG_MS, generateChart } from "./chart";
import { chartForTemplate, templateById, DEFAULT_TEMPLATE_ID } from "./templates";

test("default chart stays 48s-compatible", () => {
  const chart = generateChart(128, 6, 12345, "lane", 4, "mixed");
  assert.ok(chart.durationMs <= DEFAULT_SONG_MS);
  assert.ok(chart.notes.every((note) => note.timeMs < DEFAULT_SONG_MS));
  const implicit = generateChart(128, 6, 12345, "lane", 4, "mixed", 48_000);
  assert.deepEqual(chart, implicit);
});

test("variable audio duration extends the chart window deterministically", () => {
  const short = generateChart(120, 6, 2468, "lane", 4, "mixed", 45_000);
  const long = generateChart(120, 6, 2468, "lane", 4, "mixed", 60_000);
  assert.ok(short.durationMs <= 45_000);
  assert.ok(long.durationMs <= 60_000);
  assert.ok(long.durationMs > 55_000, `expected long chart to use 60s window, got ${long.durationMs}`);
  assert.ok(long.notes.some((note) => note.timeMs > 48_000));
  assert.deepEqual(long, generateChart(120, 6, 2468, "lane", 4, "mixed", 60_000));
});

test("chartForTemplate uses the track's audioDurationMs when present", () => {
  const tpl = templateById(DEFAULT_TEMPLATE_ID);
  const base = { bpm: 120, difficulty: 6, chartSeed: 2468 };
  const withDuration = chartForTemplate({ ...base, audioDurationMs: 60_000 }, tpl);
  const withoutDuration = chartForTemplate({ ...base, audioDurationMs: null }, tpl);
  assert.ok(withDuration.notes.some((note) => note.timeMs > 48_000));
  assert.ok(withoutDuration.durationMs <= 48_000);
});
