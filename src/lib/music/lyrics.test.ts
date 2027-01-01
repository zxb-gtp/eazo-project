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

test("provider lyric sanitizers strip whole-line section markers from real HappyShrimp AI lyrics", () => {
  // Observed real HappyShrimp 2.0 output: lyrics & timed_lyrics include "[Verse]", "[Pre-Chorus]", "[Chorus]" entries.
  const rawLyrics =
    "[Verse]\n雨落在深夜的十字路口\n霓虹把水洼染成温柔\n[Pre-Chorus]\n有些话憋了太久\n[Chorus]\n让雨带走所有";
  assert.equal(
    sanitizeLyrics(rawLyrics),
    "雨落在深夜的十字路口\n霓虹把水洼染成温柔\n有些话憋了太久\n让雨带走所有"
  );
  // Inline tag mention inside a lyric line is real lyric text and must be preserved.
  assert.equal(sanitizeLyrics("把 [Chorus] 写进这首歌"), "把 [Chorus] 写进这首歌");
  assert.equal(sanitizeLyrics("[Verse]\n[Chorus]"), null);

  const timed = sanitizeTimedLyrics([
    { text: "[Verse]", startMs: 18160, endMs: 18240, confidence: 0, estimated: true },
    { text: "雨落在深夜的十字路口", startMs: 18400, endMs: 21200, confidence: 1 },
    { text: "[Pre-Chorus]", startMs: 23500, endMs: 23580 },
    { text: "有些话憋了太久", startMs: 24100, endMs: 26500 },
  ]);
  assert.deepEqual(timed, [
    { text: "雨落在深夜的十字路口", startMs: 18400, endMs: 21200, confidence: 1 },
    { text: "有些话憋了太久", startMs: 24100, endMs: 26500 },
  ]);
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
