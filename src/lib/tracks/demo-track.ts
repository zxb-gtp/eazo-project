/**
 * DemoTrack — shared view model across Plaza, Create, Me and Rhythm Stage.
 * Keeps the reference Demo's filtering, badges, titles and tags, while lyrics
 * and durations come from real generation/playback data (never fabricated).
 */

import type { Track } from "@/lib/db/schema/tracks";
import { templateById } from "@/lib/game/templates";
import { bpmBucket, clamp, diffBucket, hashStr } from "@/lib/ui/demo-format";
import { getTrackGenres, getTrackMoods } from "@/lib/tracks/genre-mood";
import type { GenreFilter, MoodFilter, PlayFilter, VocalFilter } from "@/lib/tracks/genre-mood";

export type DemoAudioSource = "ai" | "local_synth" | "imported";
export type DemoChartMode = "lane" | "trackless" | "ring";
export type DemoNoteStyle = "dot" | "hold" | "mixed";

export interface DemoLyricLine {
  startMs: number;
  endMs: number;
  text: string;
}

export interface DemoTrack {
  id: string;
  title: string;
  artist: string;
  bpm: number;
  difficulty: number;
  mode: DemoChartMode;
  lanes: number;
  noteStyle: DemoNoteStyle;
  tags: string[];
  audioSource: DemoAudioSource;
  durationMs: number;
  /**
   * Like base excluding the current viewer's own like, so `likes + (liked ? 1 : 0)`
   * equals the persisted `likesCount` (the reference demo formula everywhere).
   */
  likes: number;
  plays: number;
  liked?: boolean;
  reported?: boolean;
  coverSeed: number;
  chartSeed: number;
  mark?: string;
  createdAt: number;
  status: "visible" | "private" | "hidden";
  prompt: string;
  hasVocals: boolean;
  lyrics: DemoLyricLine[] | null;
  audioUrl?: string | null;
  coverUrl?: string | null;
  userId?: string | null;
  followingAuthor?: boolean;
  lyricSource?: string | null;
  lyricEdited?: boolean;
  lyricConfirmed?: boolean;
  gameEnabled?: boolean;
  previewed?: boolean;
  genres?: string[];
  moods?: string[];
  phaseSec?: number | null;
}

export interface ChartTemplateState {
  mode: DemoChartMode;
  lanes: number;
  noteStyle: DemoNoteStyle;
  difficulty: number;
}

export type FeedSort = "hot" | "latest";
export type FilterBucket = "all" | "low" | "mid" | "high";
export interface FeedFilterState {
  mode: "all" | DemoChartMode;
  difficulty: FilterBucket;
  bpm: FilterBucket;
  genre?: GenreFilter;
  vocals?: VocalFilter;
  mood?: MoodFilter;
  play?: PlayFilter;
}

export const DEFAULT_FILTERS: FeedFilterState = {
  mode: "all",
  difficulty: "all",
  bpm: "all",
  genre: "all",
  vocals: "all",
  mood: "all",
  play: "all",
};

export function effectiveLanes(tpl: Pick<ChartTemplateState, "mode" | "lanes">): number {
  return tpl.mode === "lane" ? tpl.lanes : tpl.mode === "trackless" ? 8 : 12;
}

export function sourceMetaKind(audioSource: DemoAudioSource): "ai" | "local" | "imported" {
  if (audioSource === "ai") return "ai";
  if (audioSource === "local_synth") return "local";
  return "imported";
}

/** Fixed 3.9s cadence (kept for pure-helper callers that build demo schedules). */
export function makeLyrics(texts: readonly string[]): DemoLyricLine[] {
  return texts.map((text, i) => ({
    startMs: 1800 + i * 3900,
    endMs: 1800 + (i + 1) * 3900 - 300,
    text,
  }));
}

export function customLyricTexts(prompt: string): string[] {
  const brief = String(prompt || "").replace(/[，,。\n\s]/g, " ").trim().slice(0, 10) || "午夜霓虹";
  return [
    `把「${brief}」写进今晚的霓虹`,
    "城市的灯 一盏一盏亮起",
    "我们踩着节拍 穿过人群",
    "让这一秒 停在歌里",
    "午夜霓虹 还在继续",
  ];
}

/** Legacy demo lyric generator kept for non-product preview callers; real paths never use it. */
export function customLyrics(prompt: string): DemoLyricLine[] {
  return makeLyrics(customLyricTexts(prompt));
}

/**
 * Distribute real lyric text lines across the actual song duration (intro/outro margins,
 * weighted by character count) WITHOUT compressing timestamps into a demo window.
 */
export function linesToFullSongLyrics(texts: readonly string[], durationMs: number): DemoLyricLine[] {
  const clean = texts.map((s) => s.trim()).filter(Boolean);
  const dur = Math.max(5_000, durationMs);
  if (!clean.length) return [];
  const leadMs = Math.min(2_000, dur * 0.05);
  const tailMs = Math.min(3_500, dur * 0.07);
  const usableStart = leadMs;
  const usableEnd = Math.max(usableStart + 1_000, dur - tailMs);
  const weights = clean.map((line) => Math.max(2, line.length));
  const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
  let cursor = usableStart;
  return clean.map((text, i) => {
    const span = ((usableEnd - usableStart) * weights[i]) / totalWeight;
    const startMs = Math.round(cursor);
    const endMs = Math.round(cursor + Math.max(600, span * 0.92));
    cursor += span;
    return { text, startMs, endMs };
  });
}

export function timedLyricsToDemoLines(
  timed: readonly { startMs: number; endMs: number; text: string }[],
  durationMs: number
): DemoLyricLine[] {
  return timed.map((l) => ({
    text: l.text,
    startMs: Math.max(0, Math.round(l.startMs)),
    endMs: Math.min(Math.round(durationMs), Math.max(Math.round(l.startMs), Math.round(l.endMs))),
  }));
}

export function toTimestamp(value: Date | string | null | undefined): number {
  if (!value) return Date.now();
  const ms = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(ms) ? ms : Date.now();
}

/** Strips the viewer's own like from a persisted total so `base + (liked ? 1 : 0)` never double-counts. */
export function baseLikesFromTotal(likesCount: number, liked: boolean): number {
  const total = Number.isFinite(likesCount) ? Math.round(likesCount) : 0;
  return Math.max(0, total - (liked ? 1 : 0));
}

/**
 * Idempotent like update for a `DemoTrack` (safe to apply locally, via setState updater,
 * and via `mn:track-like` broadcast without loops or double-counting):
 * - Base `likes` stays unchanged on a local toggle; `liked` flag flips.
 * - When the authoritative `likesCount` from the API is supplied, re-derives base from it.
 */
export function applyLikeToDemoTrack(
  item: DemoTrack,
  liked: boolean,
  likesCount?: number
): DemoTrack {
  const nextLiked = Boolean(liked);
  const nextLikes =
    typeof likesCount === "number" && Number.isFinite(likesCount)
      ? baseLikesFromTotal(likesCount, nextLiked)
      : item.likes;
  if (item.liked === nextLiked && item.likes === nextLikes) return item;
  return { ...item, liked: nextLiked, likes: nextLikes };
}

/** Converts a persisted Track row into the view model (real lyrics/timings, no fabricated text). */
export function trackToDemoTrack(
  t: Track & {
    mark?: string | null;
    audioUrl?: string | null;
    coverUrl?: string | null;
    followingAuthor?: boolean;
    liked?: boolean;
    reported?: boolean;
  }
): DemoTrack {
  const tpl = templateById(t.templateId);
  const mode: DemoChartMode = tpl.mode;
  const audioSource: DemoAudioSource =
    t.audioSource === "ai" ? "ai" : t.audioSource === "local_synth" ? "local_synth" : t.audioSource === "imported" ? "imported" : "local_synth";
  const hasVocals = Boolean(t.hasVocals) && audioSource === "ai";
  const durationMs = t.audioDurationMs && t.audioDurationMs > 0 ? t.audioDurationMs : 48000;
  const viewerLiked = Boolean(t.liked);
  let lyrics: DemoLyricLine[] | null = null;
  if (hasVocals) {
    if (t.timedLyrics && t.timedLyrics.length > 0) {
      lyrics = timedLyricsToDemoLines(t.timedLyrics, durationMs);
    } else {
      const lines = (t.lyrics || "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      lyrics = lines.length ? linesToFullSongLyrics(lines, durationMs) : null;
    }
  }
  return {
    id: t.id,
    title: t.title,
    artist: t.artist || "夜行客",
    bpm: t.bpm,
    difficulty: t.difficulty,
    mode,
    lanes: effectiveLanes({ mode, lanes: tpl.lanes }),
    noteStyle: (tpl.noteStyle as DemoNoteStyle) || "mixed",
    tags: Array.isArray(t.tags) ? t.tags : [],
    audioSource,
    durationMs,
    likes: baseLikesFromTotal(t.likesCount ?? 0, viewerLiked),
    plays: t.playsCount ?? 0,
    liked: viewerLiked,
    reported: Boolean(t.reported),
    coverSeed: t.coverSeed ?? 0,
    chartSeed: t.chartSeed ?? 1,
    ...(t.mark ? { mark: t.mark } : {}),
    createdAt: toTimestamp(t.createdAt as Date | string),
    status: t.status === "hidden" ? "hidden" : t.status === "private" ? "private" : "visible",
    gameEnabled: t.gameEnabled !== false,
    previewed: Boolean(t.previewedAt),
    lyricConfirmed: Boolean(t.lyricConfirmed),
    ...(Array.isArray(t.genres) ? { genres: t.genres } : {}),
    ...(Array.isArray(t.moods) ? { moods: t.moods } : {}),
    prompt: t.prompt || "",
    hasVocals,
    lyrics,
    audioUrl: t.audioUrl ?? null,
    ...(t.coverUrl ? { coverUrl: t.coverUrl } : {}),
    userId: t.userId,
    followingAuthor: Boolean(t.followingAuthor),
    lyricSource: t.lyricSource ?? null,
    lyricEdited: Boolean(t.lyricEdited),
  };
}

/** Client mirror of the server feed filter (only visible tracks; pure ignores mode/difficulty). */
export function filterDemoTracks(
  tracks: readonly DemoTrack[],
  filters: FeedFilterState,
  query: string,
  sort: FeedSort
): DemoTrack[] {
  const genre = filters.genre ?? "all";
  const vocals = filters.vocals ?? "all";
  const mood = filters.mood ?? "all";
  const play = filters.play ?? "all";
  let list = tracks.filter((t) => t.status === "visible");
  if (genre !== "all") list = list.filter((t) => (t.genres ?? getTrackGenres(t)).includes(genre));
  if (mood !== "all") list = list.filter((t) => (t.moods ?? getTrackMoods(t)).includes(mood));
  if (vocals !== "all") list = list.filter((t) => (vocals === "vocal" ? t.hasVocals : !t.hasVocals));
  if (play !== "all") {
    list = list.filter((t) => (play === "playable" ? t.gameEnabled !== false : t.gameEnabled === false));
  }
  if (play !== "pure") {
    if (filters.mode !== "all") list = list.filter((t) => t.mode === filters.mode);
    if (filters.difficulty !== "all") list = list.filter((t) => diffBucket(t.difficulty) === filters.difficulty);
  }
  if (filters.bpm !== "all") list = list.filter((t) => bpmBucket(t.bpm) === filters.bpm);
  const q = String(query || "").trim().toLowerCase();
  if (q) list = list.filter((t) => [t.title, t.artist, t.prompt || "", ...(t.tags || [])].join(" ").toLowerCase().includes(q));
  return [...list].sort((a, b) =>
    sort === "hot" ? b.likes - a.likes || b.createdAt - a.createdAt : b.createdAt - a.createdAt
  );
}

export interface TitleLabels {
  importFallback: string;
  localFallback: string;
  defaultFallback: string;
  remixTag: string;
}

export const ZH_TITLE_LABELS: TitleLabels = {
  importFallback: "我的导入音频",
  localFallback: "午夜漫游",
  defaultFallback: "未命名霓虹",
  remixTag: "Remix",
};

export function deriveTitle(
  prompt: string,
  mode: "ai" | "local" | "import",
  fileName?: string | null,
  labels: TitleLabels = ZH_TITLE_LABELS
): string {
  if (mode === "import" && fileName) {
    return fileName.replace(/\.[^.]+$/, "").slice(0, 24) || labels.importFallback;
  }
  const text = String(prompt || "").trim();
  if (text) {
    let first = text.split(/[，,。.\n；;!?！？]/)[0].trim();
    first = first.replace(/^(生成|来一首|做一首|一首)/, "").trim();
    if (first.length > 14) first = first.slice(0, 14);
    if (first) return first;
  }
  return mode === "local" ? labels.localFallback : labels.defaultFallback;
}

export function deriveTags(
  prompt: string,
  audioSource: DemoAudioSource,
  fallbackLabels: { ai: string; local: string; imported: string; importTag: string }
): string[] {
  const p = String(prompt || "").toLowerCase();
  const tags: string[] = [];
  if (/赛博|霓虹|cyber|synth/.test(p)) tags.push("Synthwave");
  if (/人声|vocal|唱/.test(p)) tags.push("Vocal");
  if (/lo-?fi|复古|放松|晚风|city/.test(p)) tags.push("Lo-fi");
  if (/像素|8-?bit|chiptune|游戏/.test(p)) tags.push("Chiptune");
  if (/太空|星|space/.test(p)) tags.push("Space");
  if (audioSource === "imported") tags.unshift(fallbackLabels.importTag);
  if (!tags.length) {
    tags.push(
      audioSource === "ai"
        ? fallbackLabels.ai
        : audioSource === "local_synth"
          ? fallbackLabels.local
          : fallbackLabels.importTag
    );
  }
  return [...new Set(tags)].slice(0, 3);
}

export interface RemixSource {
  id: string;
  title: string;
  bpm: number;
  chartSeed: number;
  coverSeed: number;
}

export interface BuildDraftInput {
  mode: "ai" | "local" | "import";
  prompt: string;
  tpl: ChartTemplateState;
  voice: "instrumental" | "vocal";
  artist: string;
  fileName?: string | null;
  fileBpm?: number | null;
  fileDurationMs?: number | null;
  filePhaseSec?: number | null;
  remixOf?: RemixSource | null;
  aiDurationMs?: number | null;
  aiLyrics?: string | null;
  aiTimedLyrics?: readonly { text: string; startMs: number; endMs: number }[] | null;
  generationJobId?: string | null;
  gameEnabled?: boolean;
  labels?: TitleLabels;
  tagLabels?: { ai: string; local: string; imported: string; importTag: string };
  now?: number;
  uid?: string;
}

/** Draft builder: uses real BPM/duration/lyrics supplied by generation or import analysis. */
export function buildDemoDraftTrack(input: BuildDraftInput): DemoTrack & { published: false; phaseSec?: number | null } {
  const prompt = input.prompt || "";
  const remix = input.remixOf || null;
  const audioSource: DemoAudioSource =
    input.mode === "ai" ? "ai" : input.mode === "local" ? "local_synth" : "imported";
  const now = input.now ?? Date.now();
  const hash = hashStr(prompt + "|" + input.mode + "|" + now + "|" + input.tpl.mode + "|" + input.tpl.difficulty);
  let bpm = 112;
  const m = prompt.match(/(\d{2,3})\s*(?:bpm|拍)/i);
  if (audioSource === "imported" && input.fileBpm) bpm = input.fileBpm;
  else if (m) bpm = Number(m[1]);
  else bpm = 120;
  if (remix && remix.bpm) bpm = remix.bpm;
  bpm = clamp(Math.round(bpm), 60, 180);
  const durationMs =
    audioSource === "ai"
      ? input.aiDurationMs && input.aiDurationMs > 0
        ? input.aiDurationMs
        : 50000
      : audioSource === "imported" && input.fileDurationMs && input.fileDurationMs >= 1000
        ? Math.round(input.fileDurationMs)
        : 48000;
  const coverSeed = remix ? (((remix.coverSeed || 0) + 13) % 6 + 6) % 6 : hash % 6;
  const chartSeed = remix ? (remix.chartSeed || 1) + 7 : 100 + (hash % 900);
  const hasVocals = input.mode === "ai" && input.voice === "vocal";
  const titleRaw = remix && remix.title
    ? `${remix.title} · Remix`
    : deriveTitle(prompt, input.mode, input.fileName, input.labels ?? ZH_TITLE_LABELS);
  const tagLabels = input.tagLabels ?? {
    ai: "AI 创作",
    local: "本地合成",
    imported: "外部导入",
    importTag: "外部导入",
  };
  let lyrics: DemoLyricLine[] | null = null;
  if (hasVocals) {
    if (input.aiTimedLyrics && input.aiTimedLyrics.length) {
      lyrics = timedLyricsToDemoLines(input.aiTimedLyrics, durationMs);
    } else if (input.aiLyrics && input.aiLyrics.trim()) {
      const lines = input.aiLyrics.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      lyrics = lines.length ? linesToFullSongLyrics(lines, durationMs) : null;
    }
  }
  return {
    id: input.uid || `draft-${now}-${hash % 1000}`,
    title: titleRaw.slice(0, 40),
    artist: input.artist,
    bpm,
    difficulty: input.tpl.difficulty || 6,
    mode: input.tpl.mode,
    lanes: effectiveLanes(input.tpl),
    noteStyle: input.tpl.noteStyle,
    tags: deriveTags(prompt, audioSource, tagLabels),
    audioSource,
    durationMs,
    likes: 0,
    plays: 0,
    coverSeed,
    chartSeed,
    createdAt: now,
    status: "visible",
    prompt,
    hasVocals,
    lyrics,
    gameEnabled: input.gameEnabled !== false,
    published: false,
    ...(typeof input.filePhaseSec === "number" && Number.isFinite(input.filePhaseSec)
      ? { phaseSec: input.filePhaseSec }
      : {}),
  };
}
