import test from "node:test";
import assert from "node:assert/strict";
import {
  LYRICS_MAX_CHARS,
  TIMED_LYRICS_MAX_LINES,
  findActiveLyricIndex,
  sanitizeLyrics,
  sanitizeTimedLyrics,
} from "./lyrics";

test("sanitizeLyrics trims, strips NULs, caps length, and rejects non-strings", () => {
  assert.equal(sanitizeLyrics("  第一行\n第二行  "), "第一行\n第二行");
  assert.equal(sanitizeLyrics("   "), null);
  assert.equal(sanitizeLyrics(null), null);
  assert.equal(sanitizeLyrics(42), null);
  assert.equal(sanitizeLyrics("a\u0000b"), "ab");
  const long = "字".repeat(LYRICS_MAX_CHARS + 50);
  assert.equal(sanitizeLyrics(long)?.length, LYRICS_MAX_CHARS);
});

test("sanitizeTimedLyrics filters invalid lines, normalizes ranges, sorts, and caps", () => {
  assert.equal(sanitizeTimedLyrics("nope"), null);
  assert.equal(sanitizeTimedLyrics([]), null);
  assert.equal(sanitizeTimedLyrics([{ text: " ", startMs: 0, endMs: 1 }]), null);
  assert.equal(sanitizeTimedLyrics([{ text: "x", startMs: -1, endMs: 5 }]), null);
  assert.equal(sanitizeTimedLyrics([{ text: "x", startMs: 0 }]), null);

  const result = sanitizeTimedLyrics([
    { text: " 二 ", start_ms: 2000, end_ms: 1500, estimated: true },
    { text: "一", startMs: 100, endMs: 900, confidence: 0.5, extra: "ignored" },
    { text: "", startMs: 0, endMs: 10 },
  ]);
  assert.deepEqual(result, [
    { text: "一", startMs: 100, endMs: 900, confidence: 0.5 },
    { text: "二", startMs: 2000, endMs: 2000, estimated: true },
  ]);

  const many = Array.from({ length: TIMED_LYRICS_MAX_LINES + 20 }, (_, i) => ({
    text: `line ${i}`,
    startMs: i * 1000,
    endMs: i * 1000 + 500,
  }));
  const capped = sanitizeTimedLyrics(many);
  assert.equal(capped?.length, TIMED_LYRICS_MAX_LINES);
  assert.equal(capped?.[0].text, "line 0");
});

test("findActiveLyricIndex maps song time to the active line and returns -1 in gaps", () => {
  const lines = [
    { startMs: 1000, endMs: 2000 },
    { startMs: 2500, endMs: 4000 },
    { startMs: 4000, endMs: 5000 },
  ];
  assert.equal(findActiveLyricIndex([], 1000), -1);
  assert.equal(findActiveLyricIndex(lines, -5), -1);
  assert.equal(findActiveLyricIndex(lines, Number.NaN), -1);
  assert.equal(findActiveLyricIndex(lines, 0), -1);
  assert.equal(findActiveLyricIndex(lines, 999), -1);
  assert.equal(findActiveLyricIndex(lines, 1000), 0);
  assert.equal(findActiveLyricIndex(lines, 1999), 0);
  // instrumental gap between line 0 and line 1
  assert.equal(findActiveLyricIndex(lines, 2000), -1);
  assert.equal(findActiveLyricIndex(lines, 2499), -1);
  assert.equal(findActiveLyricIndex(lines, 2500), 1);
  // boundary hands over to the next line at exactly 4000ms
  assert.equal(findActiveLyricIndex(lines, 4000), 2);
  assert.equal(findActiveLyricIndex(lines, 4999), 2);
  assert.equal(findActiveLyricIndex(lines, 5000), -1);
});

test("findActiveLyricIndex handles zero-length lines and a single line", () => {
  const point = [{ startMs: 500, endMs: 500 }];
  assert.equal(findActiveLyricIndex(point, 499), -1);
  assert.equal(findActiveLyricIndex(point, 500), 0);
  assert.equal(findActiveLyricIndex(point, 501), -1);
  const single = [{ startMs: 0, endMs: 60000 }];
  assert.equal(findActiveLyricIndex(single, 0), 0);
  assert.equal(findActiveLyricIndex(single, 59999), 0);
  assert.equal(findActiveLyricIndex(single, 60000), -1);
});
