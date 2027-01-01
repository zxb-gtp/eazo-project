import type { ChartMode, NoteStyle } from "@/lib/game/chart";
import { hashSeed } from "@/lib/game/rng";

export type GenMode = "ai" | "local" | "import";

export interface PendingTrack {
  title: string;
  bpm: number;
  difficulty: number;
  tags: string[];
  prompt: string | null;
  sourceType: "generated" | "imported";
  coverSeed: number;
  chartSeed: number;
  audioSource: "local_synth" | "ai" | "imported";
  audioDurationMs: number | null;
  generationJobId: string | null;
  hasVocals: boolean;
}

/** Draft kept across Tab switches and /play/preview round-trips. */
export interface StudioDraft {
  prompt: string;
  title: string;
  importName: string | null;
  tplMode: ChartMode;
  tplLanes: number;
  tplStyle: NoteStyle;
  pending: PendingTrack | null;
  genMode?: GenMode;
  makeInstrumental?: boolean;
  activeJobId?: string | null;
}

export const DRAFT_KEY = "eazo:draft";
export const TITLE_MAX = 40;
export const PROMPT_MAX = 500;
export const LOCAL_SONG_DURATION_MS = 48_000;
/** Preview loop duration (ms): how long a note takes to fall top→bottom in the mini chart preview. */
export const PREVIEW_LOOP_MS = 2600;

export function parseBpm(prompt: string, fallbackSeed: number): number {
  const m = prompt.match(/\b(\d{2,3})\s*bpm\b/i);
  if (m) {
    const v = Number(m[1]);
    if (v >= 70 && v <= 200) return v;
  }
  return 82 + (fallbackSeed % 88);
}

/** Suggest a short, human-readable track title from a vibe prompt (strips BPM numbers & Remix prefix labels). */
export function suggestTrackTitle(text: string, fallback = ""): string {
  const clean = text
    .replace(/[（(][^）)]*[）)]/g, " ")
    .replace(/\d+\s*bpm/gi, " ");
  const parts = clean
    .split(/[，,。!！;；\n、：:]/)
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const candidates = parts.filter((p) => !/^remix(\s*再创作)?$/i.test(p));
  const raw = candidates[0] ?? parts[0] ?? "";
  const trimmed = raw.length > 16 ? raw.slice(0, 16).trim() : raw;
  return trimmed || fallback;
}

export function estimateDifficulty(prompt: string): number {
  let d = 6;
  if (/狂飙|高速|hard|fast|intense/i.test(prompt)) d += 3;
  if (/双押|chord|切分/i.test(prompt)) d += 1;
  if (/舒缓|lo-?fi|chill|slow|雨夜|深夜/i.test(prompt)) d -= 2;
  if (/赛博|synth|电子|techno|drum/i.test(prompt)) d += 1;
  return Math.min(12, Math.max(1, d));
}

export function normalizePending(raw: Partial<PendingTrack> & { bpm: number }): PendingTrack {
  const audioSource =
    raw.audioSource === "ai" || raw.audioSource === "imported" || raw.audioSource === "local_synth"
      ? raw.audioSource
      : raw.sourceType === "imported"
        ? "imported"
        : "local_synth";
  return {
    title: typeof raw.title === "string" ? raw.title : "",
    bpm: raw.bpm,
    difficulty: typeof raw.difficulty === "number" ? raw.difficulty : 6,
    tags: Array.isArray(raw.tags) ? raw.tags.filter((tag): tag is string => typeof tag === "string") : [],
    prompt: typeof raw.prompt === "string" ? raw.prompt : null,
    sourceType: raw.sourceType === "imported" ? "imported" : "generated",
    coverSeed: typeof raw.coverSeed === "number" ? raw.coverSeed : 1,
    chartSeed: typeof raw.chartSeed === "number" ? raw.chartSeed : 1,
    audioSource,
    audioDurationMs: typeof raw.audioDurationMs === "number" ? raw.audioDurationMs : null,
    generationJobId: typeof raw.generationJobId === "string" ? raw.generationJobId : null,
    hasVocals: raw.hasVocals === true,
  };
}

export function readDraft(
  storage?: Pick<Storage, "getItem"> | null
): StudioDraft | null {
  try {
    const target =
      storage ?? (typeof window !== "undefined" ? window.sessionStorage : null);
    if (!target) return null;
    const raw = target.getItem(DRAFT_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw) as Partial<StudioDraft>;
    if (typeof d.prompt !== "string" || typeof d.title !== "string") return null;
    const pending = d.pending && typeof d.pending.bpm === "number" ? normalizePending(d.pending) : null;
    return {
      prompt: d.prompt,
      title: d.title || (pending ? pending.title || suggestTrackTitle(d.prompt) : ""),
      importName: typeof d.importName === "string" ? d.importName : null,
      tplMode: d.tplMode === "trackless" || d.tplMode === "ring" ? d.tplMode : "lane",
      tplLanes: d.tplLanes === 6 || d.tplLanes === 8 ? d.tplLanes : 4,
      tplStyle: d.tplStyle === "hold" || d.tplStyle === "mixed" ? d.tplStyle : "dot",
      pending,
      genMode: d.genMode === "local" || d.genMode === "import" ? d.genMode : "ai",
      makeInstrumental: d.makeInstrumental !== false,
      activeJobId:
        typeof d.activeJobId === "string" && d.activeJobId.length > 0 ? d.activeJobId : null,
    };
  } catch {
    return null;
  }
}

export function writeDraft(
  d: StudioDraft,
  storage?: Pick<Storage, "setItem"> | null
): void {
  try {
    const target =
      storage ?? (typeof window !== "undefined" ? window.sessionStorage : null);
    target?.setItem(DRAFT_KEY, JSON.stringify(d));
  } catch {
    /* sessionStorage unavailable (private mode / quota) — degrade gracefully */
  }
}

export function clearDraft(storage?: Pick<Storage, "removeItem"> | null): void {
  try {
    const target =
      storage ?? (typeof window !== "undefined" ? window.sessionStorage : null);
    target?.removeItem(DRAFT_KEY);
  } catch {
    /* ignore */
  }
}

export interface BuildPendingInput {
  text: string;
  audioSource: "ai" | "local_synth";
  remixOf?: { id: string; bpm: number; difficulty: number; chartSeed: number; coverSeed: number } | null;
  generationJobId?: string;
  audioDurationMs?: number;
  hasVocals?: boolean;
}

/** Pure builder for a generated PendingTrack (AI job result or local synth). */
export function buildPendingTrack(input: BuildPendingInput): PendingTrack {
  const { text, audioSource, remixOf, generationJobId, audioDurationMs, hasVocals } = input;
  const seed = (hashSeed(text + (remixOf ? remixOf.id : "")) >>> 0) || 1;
  const baseSeed = remixOf ? remixOf.chartSeed + 7 : seed;
  const baseCover = remixOf ? remixOf.coverSeed + 13 : seed;
  const tags = [audioSource === "ai" ? "AI 生成" : "本地合成"];
  if (/双押|chord/i.test(text)) tags.push("双押");
  if (/高速|hard|fast/i.test(text)) tags.push("高速");
  return {
    title: suggestTrackTitle(text, ""),
    bpm: remixOf ? remixOf.bpm : parseBpm(text, seed),
    difficulty: remixOf ? remixOf.difficulty : estimateDifficulty(text),
    tags,
    prompt: text,
    sourceType: "generated",
    coverSeed: baseCover % 1_000_000,
    chartSeed: baseSeed % 1_000_000,
    audioSource,
    audioDurationMs:
      audioSource === "local_synth" ? LOCAL_SONG_DURATION_MS : (audioDurationMs ?? null),
    generationJobId: generationJobId ?? null,
    hasVocals: audioSource === "ai" ? hasVocals === true : false,
  };
}
