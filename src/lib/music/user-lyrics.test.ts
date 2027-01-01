import assert from "node:assert/strict";
import test from "node:test";
import {
  CUSTOM_LYRICS_MAX_INPUT_CHARS,
  USER_LYRICS_MAX_LINES,
  buildUserLyricsInput,
  buildUserTimedLyrics,
  parseUserLyricsLines,
  resolveCustomLyricResult,
} from "./user-lyrics";

test("splitUserLyricsLines strips bullets and section tags, caps 8 lines", () => {
  const raw = [
    "• 第一句词",
    "- 第二句词",
    "• 霓虹下的我们",
    "[副歌]",
    "第四句别停下",
    "第五句往前走",
    "第六句看见光",
    "第七句再靠近",
    "第八句到天亮",
    "第九句被截掉",
    "• 在 副 歌 ] 之后 [Verse 1] 也去掉",
  ].join("\n");
  assert.deepEqual(parseUserLyricsLines(raw), [
    "第一句词",
    "第二句词",
    "霓虹下的我们",
    "第四句别停下",
    "第五句往前走",
    "第六句看见光",
    "第七句再靠近",
    "第八句到天亮",
  ]);
  assert.equal(parseUserLyricsLines("   ").length, 0);
  assert.equal(parseUserLyricsLines("[副歌]\n[Verse 1]\n• - ").length, 0);
  assert.equal(CUSTOM_LYRICS_MAX_INPUT_CHARS, 500);
  assert.equal(USER_LYRICS_MAX_LINES, 8);
});

test("buildUserLyricsInput produces clean lyric lines for native input.lyrics (no prompt concatenation)", () => {
  const input = buildUserLyricsInput("• 霓虹落在街角\n[副歌]\n- 我们一起唱\n多余标签 [Chorus] 保留原文");
  assert.equal(input, "霓虹落在街角\n我们一起唱\n多余标签 [Chorus] 保留原文");
});

test("buildUserTimedLyrics distributes across the real song duration instead of hard 22s ceiling", () => {
  const lines = ["一句", "二句", "三句", "四句", "五句", "六句", "七句", "八句"];
  const t = buildUserTimedLyrics(lines, 50_000);
  assert.equal(t.length, 8);
  assert.equal(t[0].startMs, 2000);
  // Last line should reach well past 22s into the real outro region (~46s), not stop at 22s.
  assert.ok(t[7].endMs > 40_000 && t[7].endMs <= 50_000, `last endMs=${t[7].endMs}`);
  for (let i = 1; i < t.length; i++) {
    assert.ok(t[i].startMs >= t[i - 1].endMs, `line ${i} must not overlap previous`);
  }
  const short = buildUserTimedLyrics(["只有一行"], 10_000);
  assert.equal(short.length, 1);
  assert.ok(short[0].endMs <= 10_000 && short[0].startMs >= 0);
});

test("resolveCustomLyricResult prefers provider timings when line count matches and estimated for mismatched count", () => {
  const providerTimed = [
    { text: "p1", startMs: 1800, endMs: 3200 },
    { text: "p2", startMs: 3500, endMs: 4900 },
  ];
  const res = resolveCustomLyricResult({
    customLyrics: "用户1\n用户2",
    providerLyrics: "模型改写后的文本\n不应该保留",
    providerTimedLyrics: providerTimed,
    durationMs: 50_000,
  });
  assert.equal(res.lyricSource, "user");
  assert.equal(res.lyrics, "用户1\n用户2");
  assert.deepEqual(res.timedLyrics, [
    { text: "用户1", startMs: 1800, endMs: 3200 },
    { text: "用户2", startMs: 3500, endMs: 4900 },
  ]);

  // Mismatch but provider has real timings across song -> bounded by provider range, flagged estimated.
  const providerWide = [
    { text: "p1", startMs: 1800, endMs: 3200 },
    { text: "p2", startMs: 20_000, endMs: 42_000 },
  ];
  const resFallback = resolveCustomLyricResult({
    customLyrics: "用户1\n用户2\n用户3",
    providerLyrics: "",
    providerTimedLyrics: providerWide,
    durationMs: 50_000,
  });
  assert.equal(resFallback.lyricSource, "user");
  assert.equal(resFallback.lyrics, "用户1\n用户2\n用户3");
  assert.equal(resFallback.timedLyrics?.length, 3);
  assert.ok((resFallback.timedLyrics?.[0].startMs ?? 0) >= 1800);
  assert.ok((resFallback.timedLyrics?.[1].endMs ?? 0) <= 42_000);
  assert.ok((resFallback.timedLyrics?.[1].endMs ?? 0) > 20_000, "uses real provider span, not 22s clamp");
  assert.equal(resFallback.timedLyrics?.[0].estimated, true);

  // No provider timings at all -> duration-based fallback.
  const resNoTime = resolveCustomLyricResult({
    customLyrics: "甲\n乙",
    providerLyrics: null,
    providerTimedLyrics: [],
    durationMs: 48_000,
  });
  assert.equal(resNoTime.timedLyrics?.length, 2);
  assert.ok((resNoTime.timedLyrics?.[1].endMs ?? 0) > 30_000);
});
