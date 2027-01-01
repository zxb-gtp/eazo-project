/**
 * Lyric helpers matching the reference Demo (v63,587):
 * AI lyric templates for the Create lyrics card, text normalisation, timed-lyric
 * scheduling and lyric source labels. All user-visible copy goes through `t`.
 */

import type { DemoLyricLine } from "./demo-track";

export type Translate = (key: string, opts?: Record<string, unknown>) => string;

export const LYRICS_MAX_LINES = 8;
export const LYRICS_MAX_CHARS = 500;

export const LYRICS_THEME_BANK: ReadonlyArray<{ test: RegExp; lines: readonly string[] }> = [
  { test: /雨|rain|潮湿|赛博|cyber|synth/i, lines: ["霓虹落进雨里 城市还没睡", "我们沿着光走 不问终点", "把心跳调成 午夜的频率", "在最后一盏灯熄灭之前", "再唱一遍 这雨夜的歌"] },
  { test: /午夜|环线|城市|夜行|house|deep/i, lines: ["末班车穿过 午夜的环线", "车窗外的灯 一盏接一盏", "把今天的疲惫 留在站台", "跟着低音 再走远一点", "别急着回家 夜还很长"] },
  { test: /晚风|下班|lo-?fi|放松|city\s*pop|温柔/i, lines: ["下班后的风 吹散了人群", "把音量调小 让世界慢下来", "便利店的灯 还亮在街角", "这一刻什么都不用想", "就让晚风 替我们说晚安"] },
  { test: /太空|星|space|宇宙|银河/i, lines: ["我们漂浮在 星港的背面", "远处的光 像没寄出的信", "把呼吸交给 无声的引力", "穿过云层 再靠近一点", "在银河尽头 等一次回声"] },
  { test: /像素|8-?bit|chiptune|游戏|高能|电玩/i, lines: ["按下开始键 进入这一夜", "像素的光 在屏幕里跳跃", "心跳对齐 八拍的鼓点", "别管分数 只管往前冲", "再来一局 把青春打通关"] },
  { test: /孤独|安静|失恋|难过|emo|深夜/i, lines: ["房间很安静 灯也没有关", "耳机里的歌 循环到第三遍", "有些话没说 就留在昨天", "等天亮以后 再慢慢习惯", "把没说完的 唱给这夜晚"] },
  { test: /海|浪|沙滩|夏日|夏天|sea/i, lines: ["海风把黄昏 吹成了蓝色", "浪花一遍遍 擦掉脚印", "我们在岸边 等到灯亮起", "把夏天装进 随身的耳机", "再听一次 潮汐的回声"] },
];

export const LYRIC_EXTRA_LINES: readonly string[] = [
  "让霓虹替我们 把故事说完",
  "把没说完的话 唱进副歌里",
  "等下一盏路灯 再慢慢转弯",
  "如果夜色够长 就别急着醒来",
  "跟着心跳的拍子 一路向前",
];

export function generateAiLyrics(prompt: string): string[] {
  const p = String(prompt || "");
  const theme = LYRICS_THEME_BANK.find((x) => x.test.test(p));
  if (theme) return theme.lines.slice();
  const brief = p.replace(/[，,。.\n；;!?！？\s]+/g, " ").trim().slice(0, 10) || "午夜霓虹";
  return [
    `把「${brief}」写进今晚的霓虹`,
    "城市的灯 一盏一盏亮起",
    "我们踩着节拍 穿过人群",
    "让这一秒 停在歌里",
    "午夜霓虹 还在继续",
  ];
}

export function splitLyricsInput(raw: string): string[] {
  return String(raw || "")
    .split(/\r?\n/)
    .map((s) => s.replace(/^[\s•·\-*]+/, "").trim())
    .filter(
      (s) =>
        s &&
        !/^\[(主歌|副歌|导歌|桥段|前奏|尾奏|verse|chorus|bridge|pre-chorus|intro|outro)[^\]]*\]$/i.test(s)
    );
}

export function parseLyricsInput(raw: string): string[] {
  return splitLyricsInput(raw).slice(0, LYRICS_MAX_LINES);
}

export function buildTimedLyrics(lines: readonly string[], durationMs: number): DemoLyricLine[] {
  const arr = (lines || [])
    .map((s) => String(s).trim())
    .filter(Boolean)
    .slice(0, LYRICS_MAX_LINES);
  if (!arr.length) return [];
  const start = 1800;
  const maxMs = Math.min(22000, Math.max(8000, Number(durationMs) || 48000));
  const step = Math.min(3900, (maxMs - start) / arr.length);
  return arr.map((text, i) => ({
    startMs: Math.round(start + i * step),
    endMs: Math.round(start + (i + 1) * step - 260),
    text,
  }));
}

export function lyricsRawFromTrack(track: { lyrics?: readonly { text: string }[] | null } | null | undefined): string {
  return track && track.lyrics ? track.lyrics.map((l) => l.text).join("\n") : "";
}

export function lyricSourceLabel(
  t: Translate,
  track: { lyricSource?: string | null; lyricEdited?: boolean } | null | undefined
): string {
  if (!track) return "";
  if (track.lyricSource === "user") return t("lyrics.sourceUser");
  return track.lyricEdited ? t("lyrics.sourceAiEdited") : t("lyrics.sourceAi");
}

/** Count label shown under the lyrics textarea and on the result-card editor. */
export function lyricsCountText(t: Translate, raw: string, parsedCount?: number): string {
  const all = splitLyricsInput(raw);
  const n = parsedCount ?? Math.min(all.length, LYRICS_MAX_LINES);
  if (all.length > LYRICS_MAX_LINES) {
    return t("lyrics.countOver", { n, max: LYRICS_MAX_LINES, len: raw.length });
  }
  return t("lyrics.count", { n, len: raw.length });
}

export function lyricsCountWarn(raw: string): boolean {
  return raw.length >= 450 || splitLyricsInput(raw).length > LYRICS_MAX_LINES;
}

/** "帮我补全": returns added lines (0..2) for existing input, or generated lines when empty. */
export function completeLyricsFrom(prompt: string, raw: string): string[] {
  const existing = parseLyricsInput(raw);
  if (existing.length >= LYRICS_MAX_LINES) return [];
  if (!existing.length) return generateAiLyrics(prompt).slice(0, LYRICS_MAX_LINES);
  const existingSet = new Set(existing);
  const pool = [...generateAiLyrics(prompt), ...LYRIC_EXTRA_LINES].filter((line) => !existingSet.has(line));
  return pool.slice(0, Math.min(2, LYRICS_MAX_LINES - existing.length));
}
