import test from "node:test";
import assert from "node:assert/strict";
import {
  LYRIC_EXTRA_LINES,
  LYRICS_MAX_LINES,
  LYRICS_THEME_BANK,
  buildTimedLyrics,
  completeLyricsFrom,
  generateAiLyrics,
  lyricSourceLabel,
  lyricsCountText,
  lyricsCountWarn,
  lyricsRawFromTrack,
  parseLyricsInput,
  splitLyricsInput,
} from "./lyrics";

const dict: Record<string, string> = {
  "lyrics.sourceUser": "自定义歌词",
  "lyrics.sourceAiEdited": "AI 写词 · 已修改",
  "lyrics.sourceAi": "AI 写词",
  "lyrics.sourceUserConfirmed": "自己写 · 已确认",
  "lyrics.sourceAiConfirmed": "AI 写词 · 已确认",
  "lyrics.count": "{{n}} 行 · {{len}} / 1000",
  "lyrics.countOver": "{{n}} 行（最多 {{max}} 行）· {{len}} / 1000",
};
function t(key: string, opts?: Record<string, unknown>): string {
  let out = dict[key] ?? key;
  for (const [k, v] of Object.entries(opts ?? {})) out = out.replaceAll(`{{${k}}}`, String(v));
  return out;
}

test("generateAiLyrics matches a theme bank entry by keyword", () => {
  const rain = LYRICS_THEME_BANK.find((x) => x.test.test("雨夜霓虹"));
  assert.ok(rain);
  assert.deepEqual(generateAiLyrics("雨夜霓虹"), [...rain.lines]);
  // returns a copy — mutating the result must not corrupt the bank
  const got = generateAiLyrics("午夜环线");
  got[0] = "changed";
  assert.equal(LYRICS_THEME_BANK.find((x) => x.test.test("午夜环线"))?.lines[0] === "changed", false);
});

test("generateAiLyrics falls back to a prompt-derived five-line template", () => {
  const lines = generateAiLyrics("  周末，去海边看日出！ ");
  // "海" hits the sea theme bank first; pick a prompt outside every theme instead
  assert.equal(lines.length, 5);
  const plain = generateAiLyrics("暖色灯光，咖啡香");
  assert.equal(plain.length, 5);
  assert.equal(plain[0], "把「暖色灯光 咖啡香」写进今晚的霓虹");
  const empty = generateAiLyrics("   ");
  assert.equal(empty[0], "把「午夜霓虹」写进今晚的霓虹");
});

test("splitLyricsInput strips bullets and section headers but keeps content", () => {
  const raw = ["[主歌 A]", "• 第一句", "-  第二句 ", "[Chorus]", "第三句", "[Verse 2]", "   ", "*第四句"].join("\n");
  assert.deepEqual(splitLyricsInput(raw), ["第一句", "第二句", "第三句", "第四句"]);
});

test("parseLyricsInput never truncates lines (14 and 40 lines stay intact, limits 32/1000)", () => {
  assert.equal(LYRICS_MAX_LINES, 32);
  const raw14 = Array.from({ length: 14 }, (_, i) => `line ${i + 1}`).join("\n");
  assert.equal(parseLyricsInput(raw14).length, 14);
  assert.equal(parseLyricsInput(raw14)[13], "line 14");
  const raw40 = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`).join("\n");
  assert.equal(parseLyricsInput(raw40).length, 40); // caller validates & rejects, never slices
  assert.equal(buildTimedLyrics(Array.from({ length: 20 }, (_, i) => `l${i}`), 48000).length, 20);
});

test("buildTimedLyrics lays lines evenly from 1.8s within the 22s window", () => {
  const timed = buildTimedLyrics(["a", "b", "c", "d", "e"], 48000);
  assert.equal(timed.length, 5);
  assert.deepEqual(timed[0], { startMs: 1800, endMs: 5440, text: "a" });
  assert.deepEqual(timed[4], { startMs: 17400, endMs: 21040, text: "e" });
  // short duration shrinks the window; step = (8000 - 1800) / 2 = 3100
  const short = buildTimedLyrics(["x", "y"], 3000);
  assert.deepEqual(short[1], { startMs: 4900, endMs: 7740, text: "y" });
  assert.deepEqual(buildTimedLyrics([], 48000), []);
});

test("lyricSourceLabel / lyricsRawFromTrack follow the reference wording", () => {
  assert.equal(lyricSourceLabel(t, { lyricSource: "user", lyricEdited: true }), "自定义歌词");
  assert.equal(lyricSourceLabel(t, { lyricSource: "ai", lyricEdited: true }), "AI 写词 · 已修改");
  assert.equal(lyricSourceLabel(t, { lyricSource: "ai", lyricEdited: false }), "AI 写词");
  assert.equal(lyricSourceLabel(t, { lyricSource: "user", lyricConfirmed: true }), "自己写 · 已确认");
  assert.equal(lyricSourceLabel(t, { lyricSource: "ai", lyricConfirmed: true }), "AI 写词 · 已确认");
  assert.equal(lyricSourceLabel(t, null), "");
  assert.equal(lyricsRawFromTrack({ lyrics: [{ text: "一" }, { text: "二" }] }), "一\n二");
  assert.equal(lyricsRawFromTrack(null), "");
});

test("lyricsCountText and lyricsCountWarn flag overflow beyond 32 lines / 1000 chars only", () => {
  assert.equal(lyricsCountText(t, "一\n二"), "2 行 · 3 / 1000");
  const nine = Array.from({ length: 9 }, (_, i) => `第${i + 1}句`).join("\n");
  assert.equal(lyricsCountText(t, nine), "9 行 · 35 / 1000");
  assert.equal(lyricsCountWarn(nine), false); // 9 lines is legal now
  const over = Array.from({ length: 33 }, (_, i) => `第${i + 1}句`).join("\n");
  assert.ok(lyricsCountText(t, over).includes("最多 32 行"));
  assert.equal(lyricsCountWarn(over), true);
  assert.equal(lyricsCountWarn("短歌词"), false);
  assert.equal(lyricsCountWarn("长".repeat(1001)), true);
  assert.equal(lyricsCountWarn("长".repeat(1000)), false);
});

test("completeLyricsFrom adds up to two new lines and stops when full at 32 lines", () => {
  const empty = completeLyricsFrom("雨夜", "");
  assert.equal(empty.length, 5);
  const first = completeLyricsFrom("雨夜", "我自己写的第一句");
  assert.equal(first.length, 2);
  assert.ok(!first.includes("我自己写的第一句"));
  const nearFull = completeLyricsFrom("雨夜", Array.from({ length: 31 }, (_, i) => `l${i}`).join("\n"));
  assert.equal(nearFull.length, 1);
  const full = completeLyricsFrom("雨夜", Array.from({ length: 32 }, (_, i) => `l${i}`).join("\n"));
  assert.deepEqual(full, []);
  assert.ok(LYRIC_EXTRA_LINES.length > 0);
  assert.equal(completeLyricsFrom("雨夜", "").length, Math.min(LYRICS_MAX_LINES, 5));
});
