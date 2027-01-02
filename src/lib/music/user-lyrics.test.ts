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

test("splitUserLyricsLines strips bullets and section tags without silently truncating lines", () => {
  const fourteenRaw = Array.from(
    { length: 16 },
    (_, i) => (i === 3 ? "[副歌]" : i === 8 ? "• 第八句看见光" : `第${i + 1}句保留下来`)
  ).join("\n");
  const parsed = parseUserLyricsLines(fourteenRaw);
  assert.equal(parsed.length, 15);
  assert.equal(parsed[3], "第5句保留下来");
  assert.equal(parsed[parsed.length - 1], "第16句保留下来");

  const thirtyTwoRaw = Array.from({ length: 32 }, (_, i) => `第${i + 1}行歌词`).join("\n");
  assert.equal(parseUserLyricsLines(thirtyTwoRaw).length, 32);

  assert.equal(parseUserLyricsLines("   ").length, 0);
  assert.equal(parseUserLyricsLines("[副歌]\n[Verse 1]\n• - ").length, 0);
  assert.equal(CUSTOM_LYRICS_MAX_INPUT_CHARS, 1000);
  assert.equal(USER_LYRICS_MAX_LINES, 32);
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

test("resolveCustomLyricResult ignores section-marker timed entries so real per-line timings match user lines", () => {
  // Real HappyShrimp 2.0 shape: 6 user lines matched verbatim, but provider timed_lyrics has 9 items (3 section tags).
  const providerTimed = [
    { text: "[Verse]", startMs: 4180, endMs: 4240 },
    { text: "霓虹落进雨里 城市还没睡", startMs: 4320, endMs: 10400 },
    { text: "我们沿着光走 不问终点", startMs: 10800, endMs: 15400 },
    { text: "把心跳调成 午夜的频率", startMs: 15760, endMs: 19700 },
    { text: "在最后一盏灯熄灭之前", startMs: 20000, endMs: 26400 },
    { text: "[Chorus]", startMs: 26500, endMs: 26580 },
    { text: "如果夜色也有归期", startMs: 26880, endMs: 34100 },
    { text: "请把我留在有你的这一季", startMs: 34480, endMs: 41200 },
  ];
  const customLyrics = [
    "霓虹落进雨里 城市还没睡",
    "我们沿着光走 不问终点",
    "把心跳调成 午夜的频率",
    "在最后一盏灯熄灭之前",
    "如果夜色也有归期",
    "请把我留在有你的这一季",
  ].join("\n");
  const res = resolveCustomLyricResult({
    customLyrics,
    providerLyrics: customLyrics,
    providerTimedLyrics: providerTimed,
    durationMs: 55_301,
  });
  assert.equal(res.lyrics, customLyrics);
  assert.equal(res.timedLyrics.length, 6);
  // Must use exact provider per-line timings (4th line at 20000ms, not stretched ~23600ms).
  assert.deepEqual(
    res.timedLyrics.map((t) => [t.startMs, t.endMs]),
    [
      [4320, 10400],
      [10800, 15400],
      [15760, 19700],
      [20000, 26400],
      [26880, 34100],
      [34480, 41200],
    ]
  );
});
