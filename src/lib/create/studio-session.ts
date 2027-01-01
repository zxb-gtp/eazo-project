/**
 * Session-scoped Studio draft state (survives navigating to /play/preview and back,
 * or switching bottom tabs without losing an unpublished result card).
 */

import type { ChartTemplateState, DemoTrack, RemixSource } from "@/lib/tracks/demo-track";

export type StudioMode = "ai" | "local" | "import";
export type StudioVoice = "instrumental" | "vocal";

export type LyricMode = "ai" | "user";

export type DraftResult = DemoTrack & {
  published: boolean;
  publishedTrackId?: string | null;
  generationJobId?: string | null;
  previewed?: boolean;
};

export interface StudioSession {
  mode: StudioMode;
  voice: StudioVoice;
  lyricMode?: LyricMode;
  customLyrics?: string;
  prompt: string;
  template: ChartTemplateState;
  importMeta: { name: string; bpm: number; durationMs?: number; phaseSec?: number } | null;
  remixOf: RemixSource | null;
  draft: DraftResult | null;
  activeJobId: string | null;
  clientRequestId: string | null;
}

export const STUDIO_SESSION_KEY = "mn:studio-session:v1";

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const DEFAULT_TEMPLATE: ChartTemplateState = {
  mode: "lane",
  lanes: 4,
  noteStyle: "mixed",
  difficulty: 6,
};

export function createDefaultSession(): StudioSession {
  return {
    mode: "ai",
    voice: "instrumental",
    prompt: "",
    template: { ...DEFAULT_TEMPLATE },
    importMeta: null,
    remixOf: null,
    draft: null,
    activeJobId: null,
    clientRequestId: null,
  };
}

function sanitizeTemplate(raw: unknown): ChartTemplateState {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const mode = r.mode === "trackless" || r.mode === "ring" ? r.mode : "lane";
  const lanes = r.lanes === 6 || r.lanes === 8 ? r.lanes : 4;
  const noteStyle = r.noteStyle === "dot" || r.noteStyle === "hold" ? r.noteStyle : "mixed";
  const diff = Number(r.difficulty);
  const difficulty = Number.isFinite(diff) ? Math.min(12, Math.max(1, Math.round(diff))) : 6;
  return { mode, lanes, noteStyle, difficulty };
}

function sanitizeDraft(raw: unknown): DraftResult | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.title !== "string" || !Number.isFinite(Number(r.bpm))) return null;
  const mode = r.mode === "trackless" || r.mode === "ring" ? r.mode : "lane";
  const audioSource = r.audioSource === "ai" || r.audioSource === "imported" ? r.audioSource : "local_synth";
  const noteStyle = r.noteStyle === "dot" || r.noteStyle === "hold" ? r.noteStyle : "mixed";
  return {
    id: typeof r.id === "string" ? r.id : `draft-${Date.now()}`,
    title: r.title.slice(0, 40),
    artist: typeof r.artist === "string" && r.artist ? r.artist : "夜行客",
    bpm: Number(r.bpm),
    difficulty: Number(r.difficulty) || 6,
    mode,
    lanes: Number(r.lanes) || (mode === "lane" ? 4 : mode === "trackless" ? 8 : 12),
    noteStyle,
    tags: Array.isArray(r.tags) ? r.tags.filter((t): t is string => typeof t === "string").slice(0, 6) : [],
    audioSource,
    durationMs: Number(r.durationMs) || 48000,
    likes: Number(r.likes) || 0,
    plays: Number(r.plays) || 0,
    coverSeed: Number(r.coverSeed) || 0,
    chartSeed: Number(r.chartSeed) || 1,
    createdAt: Number(r.createdAt) || Date.now(),
    status: r.status === "hidden" ? "hidden" : "visible",
    prompt: typeof r.prompt === "string" ? r.prompt : "",
    hasVocals: Boolean(r.hasVocals),
    lyrics: Array.isArray(r.lyrics)
      ? (r.lyrics as DemoTrack["lyrics"])
      : null,
    published: Boolean(r.published),
    publishedTrackId: typeof r.publishedTrackId === "string" ? r.publishedTrackId : null,
    generationJobId: typeof r.generationJobId === "string" ? r.generationJobId : null,
    ...(r.lyricSource === "user" || r.lyricSource === "ai" ? { lyricSource: r.lyricSource } : {}),
    ...(r.lyricEdited !== undefined ? { lyricEdited: Boolean(r.lyricEdited) } : {}),
    ...(r.previewed !== undefined ? { previewed: Boolean(r.previewed) } : {}),
  };
}

export function sanitizeSession(raw: unknown): StudioSession | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (r.prompt !== undefined && typeof r.prompt !== "string") return null;
  const base = createDefaultSession();
  const mode: StudioMode = r.mode === "local" || r.mode === "import" ? r.mode : "ai";
  const remixRaw = r.remixOf && typeof r.remixOf === "object" ? (r.remixOf as Record<string, unknown>) : null;
  const importRaw = r.importMeta && typeof r.importMeta === "object" ? (r.importMeta as Record<string, unknown>) : null;
  return {
    mode,
    voice: r.voice === "vocal" ? "vocal" : "instrumental",
    ...(r.lyricMode === "ai" || r.lyricMode === "user" ? { lyricMode: r.lyricMode } : {}),
    ...(typeof r.customLyrics === "string" ? { customLyrics: r.customLyrics.slice(0, 500) } : {}),
    prompt: typeof r.prompt === "string" ? r.prompt.slice(0, 500) : base.prompt,
    template: sanitizeTemplate(r.template),
    importMeta:
      importRaw && typeof importRaw.name === "string"
        ? {
            name: importRaw.name,
            bpm: Number(importRaw.bpm) || 120,
            durationMs: Number(importRaw.durationMs) || undefined,
            ...(Number.isFinite(Number(importRaw.phaseSec)) ? { phaseSec: Number(importRaw.phaseSec) } : {}),
          }
        : null,
    remixOf:
      remixRaw && typeof remixRaw.title === "string"
        ? {
            id: String(remixRaw.id ?? ""),
            title: remixRaw.title,
            bpm: Number(remixRaw.bpm) || 120,
            chartSeed: Number(remixRaw.chartSeed) || 1,
            coverSeed: Number(remixRaw.coverSeed) || 0,
          }
        : null,
    draft: sanitizeDraft(r.draft),
    activeJobId: typeof r.activeJobId === "string" && r.activeJobId ? r.activeJobId : null,
    clientRequestId: typeof r.clientRequestId === "string" && r.clientRequestId ? r.clientRequestId : null,
  };
}

function defaultStorage(): StorageLike | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function readStudioSession(storage?: StorageLike | null): StudioSession | null {
  const s = storage === undefined ? defaultStorage() : storage;
  if (!s) return null;
  try {
    const raw = s.getItem(STUDIO_SESSION_KEY);
    if (!raw) return null;
    return sanitizeSession(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function writeStudioSession(session: StudioSession, storage?: StorageLike | null): void {
  const s = storage === undefined ? defaultStorage() : storage;
  if (!s) return;
  try {
    s.setItem(STUDIO_SESSION_KEY, JSON.stringify(session));
  } catch {
    // session storage full or denied — ignore
  }
}

export function clearStudioSession(storage?: StorageLike | null): void {
  const s = storage === undefined ? defaultStorage() : storage;
  if (!s) return;
  try {
    s.removeItem(STUDIO_SESSION_KEY);
  } catch {
    // ignore
  }
}
