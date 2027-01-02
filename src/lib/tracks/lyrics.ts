/**
 * Lyric helpers matching the reference Demo (v63,587):
 * AI lyric templates for the Create lyrics card, text normalisation, timed-lyric
 * scheduling and lyric source labels. All user-visible copy goes through `t`.
 */

import type { DemoLyricLine } from "./demo-track";

export type Translate = (key: string, opts?: Record<string, unknown>) => string;

export const LYRICS_MAX_LINES = 32;
export const LYRICS_MAX_CHARS = 1000;

export const LYRICS_THEME_BANK: ReadonlyArray<{ test: RegExp; lines: readonly string[] }> = [
  {
    test: /抒情摇滚|钢琴摇滚|摇滚慢歌|摇滚.*遗憾/i,
    lines: [
      "雨停在旧站台的路灯下",
      "你留下的伞还靠在门边",
      "木吉他弹到第三遍 弦也哑了一点",
      "有些话咽下去 比说出来更疼",
      "我把回忆调小了音量",
      "却关不掉副歌里的你的名字",
      "当最后一声和弦散开的时候",
      "天亮了 我们也终于学会放手",
    ],
  },
  {
    test: /摇滚|朋克|硬摇|英伦|punk|rock/i,
    lines: [
      "把黑夜踩碎在脚下",
      "让引擎烧穿这末班晚霞",
      "多少冷眼的目光 都甩出车窗之外",
      "心跳比鼓点更响 谁也不肯退让",
      "迎着逆光往前闯 哪怕满身是伤",
      "把那句不甘心 喊到天边都发亮",
      "今天不做沉默的大多数",
      "天一亮 我们就是自己的光",
    ],
  },
  {
    test: /国风|古风|古筝|笛|柳|春|汉服|江南|墨|山水|长安|诗词|燕子|明月/i,
    lines: [
      "春风十里拂过柳梢头",
      "燕归梁上呢喃旧温柔",
      "一纸丹青 画不尽江南烟雨稠",
      "你在桥边 回眸一笑解千愁",
      "青山绿水绕 人间好时节",
      "不如把盏 共赏这一轮明月",
      "春风十里 吹开满城花千树",
      "与你并肩 走过这万里山河处",
      "风过疏竹 疏影落满青石板",
      "一曲清笛 吹散了浮生悲欢",
      "春风十里 人间最是相逢暖",
      "愿把此情 长留在这山水间",
    ],
  },
  {
    test: /雨|rain|潮湿|赛博|cyber|synth/i,
    lines: [
      "霓虹落进雨里 城市还没睡",
      "我们沿着光走 不问终点",
      "把心跳调成 午夜的频率",
      "雨点敲在玻璃 像旧日的回音",
      "在最后一盏灯熄灭之前",
      "再唱一遍 这雨夜的歌",
      "让潮湿的风 吹散没说的再见",
      "等天快亮时 把影子收进衣角",
    ],
  },
  {
    test: /午夜|环线|城市|夜行|house|deep/i,
    lines: [
      "末班车穿过 午夜的环线",
      "车窗外的灯 一盏接一盏",
      "把今天的疲惫 留在站台",
      "广播里的声音 温柔地循环",
      "跟着低音 再走远一点",
      "别急着回家 夜还很长",
      "我们在高架桥下 数着星光",
      "让霓虹照亮 下一站的晴朗",
    ],
  },
  {
    test: /晚风|下班|lo-?fi|放松|city\s*pop|温柔/i,
    lines: [
      "下班后的风 吹散了人群",
      "把音量调小 让世界慢下来",
      "便利店的灯 还亮在街角",
      "热咖啡暖手 日子慢慢来",
      "这一刻什么都不用想",
      "就让晚风 替我们说晚安",
      "路灯拉长 两个人的影子",
      "今晚的梦 一定很轻很轻",
    ],
  },
  {
    test: /太空|星|space|宇宙|银河/i,
    lines: [
      "我们漂浮在 星港的背面",
      "远处的光 像没寄出的信",
      "把呼吸交给 无声的引力",
      "舱窗外的星群 缓缓旋转",
      "穿过云层 再靠近一点",
      "在银河尽头 等一次回声",
      "失重的夜里 抱着你的频率",
      "就算信号断了 也能找到你",
    ],
  },
  {
    test: /像素|8-?bit|chiptune|游戏|高能|电玩/i,
    lines: [
      "按下开始键 进入这一夜",
      "像素的光 在屏幕里跳跃",
      "心跳对齐 八拍的鼓点",
      "金币落下的声音 清脆响亮",
      "别管分数 只管往前冲",
      "再来一局 把青春打通关",
      "隐藏关卡 藏着另一个宇宙",
      "打通关后 天空放起烟火",
    ],
  },
  {
    test: /孤独|安静|失恋|难过|emo|深夜/i,
    lines: [
      "房间很安静 灯也没有关",
      "耳机里的歌 循环到第三遍",
      "有些话没说 就留在昨天",
      "窗外的雨 替我叹了口气",
      "等天亮以后 再慢慢习惯",
      "把没说完的 唱给这夜晚",
      "枕头接住 所有失眠的重量",
      "明天醒来 又会有一点光",
    ],
  },
  {
    test: /海|浪|沙滩|夏日|夏天|sea/i,
    lines: [
      "海风把黄昏 吹成了蓝色",
      "浪花一遍遍 擦掉脚印",
      "我们在岸边 等到灯亮起",
      "贝壳里藏着 远方的声音",
      "把夏天装进 随身的耳机",
      "再听一次 潮汐的回声",
      "落日沉进 橘子色的海平线",
      "我们的笑声 比晚风更轻",
    ],
  },
];

export const AI_ALT_TURNAROUNDS: ReadonlyArray<readonly [string, string]> = [
  ["把今晚的故事 唱到天亮以后", "这城市的光 会记得我们来过"],
  ["每一次呼吸 都和节拍相拥", "直到最后一束灯 也变成彩虹"],
  ["不问明天去哪 只爱此刻自由", "让回声陪着旋律 飘向更远的宇宙"],
  ["在喧嚣散场后 依然握紧双手", "这首歌就是我们的 小小星球"],
];

export const LYRIC_EXTRA_LINES: readonly string[] = [
  "让霓虹替我们 把故事说完",
  "把没说完的话 唱进副歌里",
  "等下一盏路灯 再慢慢转弯",
  "如果夜色够长 就别急着醒来",
  "跟着心跳的拍子 一路向前",
  "把所有的遗憾 都交给晚风",
];

export function generateAiLyrics(prompt: string, variant = 0): string[] {
  const p = String(prompt || "");
  const theme = LYRICS_THEME_BANK.find((x) => x.test.test(p));
  const v = Number(variant) || 0;
  const arr = theme
    ? theme.lines.slice()
    : (() => {
        const brief = p.replace(/[，,。.\n；;!?！？\s]+/g, " ").trim().slice(0, 10) || "午夜霓虹";
        return [
          `把「${brief}」写进今晚的风里`,
          "城市的灯 一盏一盏亮起",
          "我们踩着节拍 穿过人群",
          "把旧故事折成一只纸飞机",
          `如果今夜还能再爱一回「${brief.slice(0, 4)}」`,
          "就让心跳 停在最高的音",
          "让这一秒 停在歌里",
          "午夜霓虹 还在继续",
        ];
      })();
  if (v > 0 && arr.length >= 6) {
    const alt = AI_ALT_TURNAROUNDS[v % AI_ALT_TURNAROUNDS.length];
    arr[arr.length - 2] = alt[0];
    arr[arr.length - 1] = alt[1];
  }
  return arr;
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

/** Returns ALL lyric lines (never slices): callers validate the 32-line / 1000-char budget explicitly. */
export function parseLyricsInput(raw: string): string[] {
  return splitLyricsInput(raw);
}

export function buildTimedLyrics(lines: readonly string[], durationMs: number): DemoLyricLine[] {
  const arr = (lines || [])
    .map((s) => String(s).trim())
    .filter(Boolean);
  if (!arr.length) return [];
  const start = 1800;
  const total = Math.min(62000, Math.max(16000, Number(durationMs) || 48000));
  const span = Math.max(arr.length * 700, total * 0.84 - start);
  const step = Math.min(3200, span / arr.length);
  return arr.map((text, i) => ({
    startMs: Math.round(start + i * step),
    endMs: Math.round(start + (i + 1) * step - Math.min(260, step * 0.15)),
    text,
  }));
}

export function lyricsRawFromTrack(track: { lyrics?: readonly { text: string }[] | null } | null | undefined): string {
  return track && track.lyrics ? track.lyrics.map((l) => l.text).join("\n") : "";
}

export function lyricSourceLabel(
  t: Translate,
  track: { lyricSource?: string | null; lyricEdited?: boolean; lyricConfirmed?: boolean } | null | undefined
): string {
  if (!track) return "";
  if (track.lyricConfirmed) {
    return track.lyricSource === "user" ? t("lyrics.sourceUserConfirmed") : t("lyrics.sourceAiConfirmed");
  }
  if (track.lyricSource === "user") return t("lyrics.sourceUser");
  return track.lyricEdited ? t("lyrics.sourceAiEdited") : t("lyrics.sourceAi");
}

/** Count label shown under the lyrics textarea (32 lines / 1000 chars budget). */
export function lyricsCountText(t: Translate, raw: string, parsedCount?: number): string {
  const all = splitLyricsInput(raw);
  const n = parsedCount ?? all.length;
  if (all.length > LYRICS_MAX_LINES || raw.length > LYRICS_MAX_CHARS) {
    return t("lyrics.countOver", { n, max: LYRICS_MAX_LINES, len: raw.length });
  }
  return t("lyrics.count", { n, len: raw.length });
}

export function lyricsCountWarn(raw: string): boolean {
  return raw.length > LYRICS_MAX_CHARS || splitLyricsInput(raw).length > LYRICS_MAX_LINES;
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
