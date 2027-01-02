/**
 * Shared genre / mood matchers — exact port of the reference Demo
 * (`cleanMatchText`, `GENRE_MATCHERS`, `MOOD_MATCHERS`, lines 1733–1773).
 * Pure module: safe to import from client components, server routes and DB queries.
 */

export const GENRE_FILTER_VALUES = [
  "rock",
  "guofeng",
  "electronic",
  "pop",
  "hiphop",
  "rnb",
  "folk",
  "jazz",
  "lofi",
  "light",
] as const;
export type GenreFilterKey = (typeof GENRE_FILTER_VALUES)[number];
export type GenreFilter = "all" | GenreFilterKey;

export const MOOD_FILTER_VALUES = [
  "hotblood",
  "heal",
  "emo",
  "rain",
  "retro",
  "romance",
] as const;
export type MoodFilterKey = (typeof MOOD_FILTER_VALUES)[number];
export type MoodFilter = "all" | MoodFilterKey;

export const VOCAL_FILTER_VALUES = ["vocal", "instrumental"] as const;
export type VocalFilterKey = (typeof VOCAL_FILTER_VALUES)[number];
export type VocalFilter = "all" | VocalFilterKey;

export const PLAY_FILTER_VALUES = ["playable", "pure"] as const;
export type PlayFilterKey = (typeof PLAY_FILTER_VALUES)[number];
export type PlayFilter = "all" | PlayFilterKey;

interface Matcher<T extends string> {
  value: T;
  re: RegExp;
}

const GENRE_MATCHERS: readonly Matcher<GenreFilterKey>[] = [
  { value: "rock", re: /摇滚|朋克|硬摇|英伦|britpop|grunge|punk|rock/i },
  { value: "guofeng", re: /国风|古风|古筝|竹笛|琵琶|中国风|汉服|长安|山水|戏腔|京剧|民乐/i },
  { value: "hiphop", re: /说唱|嘻哈|hip[-\s]?hop|rap\b|trap\b|boombap|饶舌|flow\b/i },
  { value: "rnb", re: /r&b|rnb|节奏布鲁斯|灵魂乐|soul\b/i },
  { value: "folk", re: /民谣|folk|木吉他指弹|指弹吉他/i },
  { value: "jazz", re: /爵士|jazz|蓝调|萨克斯|swing\b/i },
  { value: "lofi", re: /lo[-\s]?fi|低保真/i },
  { value: "light", re: /轻音乐|纯钢琴|钢琴独奏|古典|classical|器乐纯享/i },
  { value: "pop", re: /流行|pop\b|city\s*pop|dream\s*pop|kpop|k-pop|jpop|j-pop|抒情|情歌/i },
  {
    value: "electronic",
    re: /电子|电音|synth|赛博|deep\s*house|house\b|edm\b|techno|chiptune|8-?bit|像素|dubstep|vaporwave|future\s*bass/i,
  },
];

const MOOD_MATCHERS: readonly Matcher<MoodFilterKey>[] = [
  { value: "hotblood", re: /热血|燃|高能|高速|炸|亢奋|战斗|运动|冲劲|不认输|嘶吼/i },
  { value: "heal", re: /治愈|放松|轻松|舒缓|温柔|助眠|晚风|松弛|柔和|chill|慢下来|晚安/i },
  { value: "emo", re: /emo|深夜|孤独|失恋|伤感|难过|遗憾|忧郁|失眠|分别|孤独感/i },
  { value: "rain", re: /雨|rain|潮湿/i },
  { value: "retro", re: /复古|怀旧|磁带|80年代|港风|vaporwave|蒸汽波|黑胶/i },
  { value: "romance", re: /浪漫|恋爱|甜|心动|告白|约会|暧昧|情人/i },
];

export function cleanMatchText(s: string): string {
  return String(s || "").replace(/赛博朋克|cyberpunk/gi, "赛博");
}

function matchValues<T extends string>(
  text: string,
  matchers: readonly Matcher<T>[]
): T[] {
  const t = cleanMatchText(text).toLowerCase();
  return matchers.filter((m) => m.re.test(t)).map((m) => m.value);
}

export interface TrackGenreMoodInput {
  tags?: readonly string[] | null;
  prompt?: string | null;
  title?: string | null;
}

function sourceText(input: TrackGenreMoodInput): string {
  return [...(input.tags ?? []), input.prompt || "", input.title || ""].join(" ");
}

export function getTrackGenres(input: TrackGenreMoodInput): GenreFilterKey[] {
  return matchValues(sourceText(input), GENRE_MATCHERS);
}

export function getTrackMoods(input: TrackGenreMoodInput): MoodFilterKey[] {
  return matchValues(sourceText(input), MOOD_MATCHERS);
}

export function matchGenresFromText(text: string): GenreFilterKey[] {
  return matchValues(text, GENRE_MATCHERS);
}

export function matchMoodsFromText(text: string): MoodFilterKey[] {
  return matchValues(text, MOOD_MATCHERS);
}

const DEMO_GENRE_LABELS: Record<GenreFilterKey, string> = {
  rock: "摇滚",
  guofeng: "国风",
  hiphop: "说唱",
  rnb: "R&B",
  folk: "民谣",
  jazz: "爵士",
  lofi: "Lo-fi",
  light: "轻音乐",
  pop: "流行",
  electronic: "电子",
};

const DEMO_MOOD_LABELS: Record<MoodFilterKey, string> = {
  hotblood: "热血",
  heal: "治愈",
  emo: "深夜 emo",
  rain: "雨夜",
  retro: "复古",
  romance: "浪漫",
};

/** Reference Demo `deriveTags` (up to 4 tags: standard genre/mood labels + legacy Synthwave/Lo-fi/Chiptune). */
export function deriveDemoTags(prompt: string, audioSource: "ai" | "local_synth" | "imported"): string[] {
  const p = String(prompt || "").toLowerCase();
  const gVals = matchValues(prompt, GENRE_MATCHERS);
  const mVals = matchValues(prompt, MOOD_MATCHERS);
  const merged: string[] = [
    ...gVals.slice(0, 2).map((v) => DEMO_GENRE_LABELS[v]),
    ...mVals.slice(0, 1).map((v) => DEMO_MOOD_LABELS[v]),
  ];
  const extra: string[] = [];
  if (/赛博|霓虹|cyber|synth/.test(p)) extra.push("Synthwave");
  if (/lo-?fi|复古/.test(p)) extra.push("Lo-fi");
  if (/像素|8-?bit|chiptune/.test(p)) extra.push("Chiptune");
  merged.push(...extra);
  if (audioSource === "imported") merged.unshift("外部导入");
  if (!merged.length) {
    merged.push(audioSource === "ai" ? "AI 创作" : audioSource === "local_synth" ? "本地合成" : "外部导入");
  }
  return [...new Set(merged)].slice(0, 4);
}
