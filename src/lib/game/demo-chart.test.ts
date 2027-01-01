import assert from "node:assert/strict";
import test from "node:test";
import {
  buildDemoChart,
  buildKeyMap,
  computeLayout,
  getAccuracy,
  rankForAccuracy,
  trackKeyCodes,
  DEMO_DURATION,
} from "./demo-chart";

test("buildDemoChart produces deterministic in-window notes within lane bounds", () => {
  const track = { mode: "lane" as const, lanes: 6, bpm: 128, difficulty: 8, noteStyle: "mixed" as const, chartSeed: 11 };
  const a = buildDemoChart(track);
  const b = buildDemoChart(track);
  assert.deepEqual(a, b);
  assert.ok(a.length >= 16);
  for (const n of a) {
    assert.ok(n.time >= 2.8 && n.time < DEMO_DURATION - 1.5);
    assert.ok(n.lane >= 0 && n.lane < 6);
  }
});

test("dot noteStyle never creates hold notes while hold style does", () => {
  const dot = buildDemoChart({ mode: "lane", lanes: 4, bpm: 120, difficulty: 6, noteStyle: "dot", chartSeed: 5 });
  assert.ok(dot.every((n) => !n.hold));
  const hold = buildDemoChart({ mode: "lane", lanes: 4, bpm: 120, difficulty: 6, noteStyle: "hold", chartSeed: 5 });
  assert.ok(hold.some((n) => n.hold && n.holdEnd > n.time));
});

test("buildKeyMap and trackKeyCodes match lane, trackless and ring key sets", () => {
  assert.deepEqual(trackKeyCodes({ mode: "lane", lanes: 4 }).map((c) => buildKeyMap({ mode: "lane", lanes: 4 })[c]), [0, 1, 2, 3]);
  assert.equal(Object.keys(buildKeyMap({ mode: "trackless", lanes: 8 })).length, 8);
  assert.equal(trackKeyCodes({ mode: "trackless", lanes: 8 })[0], "KeyA");
  assert.equal(Object.keys(buildKeyMap({ mode: "ring", lanes: 12 })).length, 12);
  assert.equal(trackKeyCodes({ mode: "ring", lanes: 12 })[0], "KeyQ");
});

test("computeLayout centers lanes and builds radial rings for trackless and ring", () => {
  const lane = computeLayout(388, 600, { mode: "lane", lanes: 4, bpm: 120, difficulty: 6, noteStyle: "dot", chartSeed: 1 });
  assert.equal(lane.type, "lane");
  if (lane.type === "lane") {
    assert.ok(Math.abs(lane.left + lane.totalW / 2 - 194) < 0.01);
    assert.equal(lane.hitY, 504);
  }
  const ring = computeLayout(388, 600, { mode: "ring", lanes: 12, bpm: 120, difficulty: 6, noteStyle: "dot", chartSeed: 1 });
  assert.equal(ring.type, "radial");
  if (ring.type === "radial") {
    assert.equal(ring.count, 12);
    assert.ok(ring.hitR < ring.outerR);
  }
});

test("getAccuracy and rankForAccuracy match S–D thresholds", () => {
  assert.equal(getAccuracy({ score: 0, combo: 0, maxCombo: 0, perfect: 0, great: 0, good: 0, miss: 0 }), 100);
  assert.equal(rankForAccuracy(95), "S");
  assert.equal(rankForAccuracy(88), "A");
  assert.equal(rankForAccuracy(78), "B");
  assert.equal(rankForAccuracy(65), "C");
  assert.equal(rankForAccuracy(64.9), "D");
});
