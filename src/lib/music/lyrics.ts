import type { GenerationTimedLyric } from "@/lib/db/schema/generation-jobs";

/** Defensive limits for provider-supplied lyrics; over-limit input is truncated, never fatal. */
export const LYRICS_MAX_CHARS = 8_000;
export const TIMED_LYRIC_LINE_MAX_CHARS = 500;
export const TIMED_LYRICS_MAX_LINES = 200;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readFiniteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

const SECTION_MARKER_LINE_RE =
  /^\[(?:主歌|副歌|导歌|桥段|前奏|尾奏|间奏|尾声|verse|chorus|bridge|pre-chorus|prechorus|post-chorus|intro|outro|hook|break|interlude|refrain)[^\]]*\]$/i;

/** True only when the whole line is a section marker like "[Verse]" / "[副歌]"; inline mentions are kept. */
export function isSectionMarkerLine(text: string): boolean {
  return SECTION_MARKER_LINE_RE.test(text.trim());
}

/**
 * Sanitizes provider lyrics text. Any unexpected shape returns null so a
 * malformed provider payload can never fail an otherwise successful job.
 */
export function sanitizeLyrics(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw
    .replace(/\u0000/g, "")
    .split(/\r?\n/)
    .filter((line) => !isSectionMarkerLine(line))
    .join("\n")
    .trim();
  if (!cleaned) return null;
  return cleaned.length > LYRICS_MAX_CHARS ? cleaned.slice(0, LYRICS_MAX_CHARS).trimEnd() : cleaned;
}

/**
 * Sanitizes provider timed lyric lines into the persisted shape: non-empty
 * text, finite non-negative timestamps, endMs >= startMs, sorted by startMs,
 * capped at TIMED_LYRICS_MAX_LINES. Returns null when nothing usable remains.
 */
export function sanitizeTimedLyrics(raw: unknown): GenerationTimedLyric[] | null {
  if (!Array.isArray(raw)) return null;
  const lines: GenerationTimedLyric[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const text = typeof item.text === "string" ? item.text.replace(/\u0000/g, "").trim() : "";
    if (!text || isSectionMarkerLine(text)) continue;
    const rawStart = readFiniteNumber(item.startMs) ?? readFiniteNumber(item.start_ms);
    const rawEnd = readFiniteNumber(item.endMs) ?? readFiniteNumber(item.end_ms);
    if (rawStart === undefined || rawEnd === undefined) continue;
    if (rawStart < 0 || rawEnd < 0) continue;
    const startMs = Math.round(rawStart);
    const endMs = Math.max(startMs, Math.round(rawEnd));
    const line: GenerationTimedLyric = {
      text: text.length > TIMED_LYRIC_LINE_MAX_CHARS ? text.slice(0, TIMED_LYRIC_LINE_MAX_CHARS) : text,
      startMs,
      endMs,
    };
    const confidence = readFiniteNumber(item.confidence);
    if (confidence !== undefined) line.confidence = confidence;
    if (typeof item.estimated === "boolean") line.estimated = item.estimated;
    lines.push(line);
  }
  if (lines.length === 0) return null;
  lines.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  return lines.slice(0, TIMED_LYRICS_MAX_LINES);
}

/** Minimal shape the lyric ticker needs (GenerationTimedLyric satisfies it). */
export type TimedLyricLike = {
  startMs: number;
  endMs: number;
};

/**
 * Returns the index of the timed line active at `timeMs` (`startMs <= t < endMs`),
 * or -1 before the first line, during instrumental gaps, or after the last line.
 * Assumes lines sorted by startMs as `sanitizeTimedLyrics` guarantees; overlapping
 * lines resolve to the latest-started line.
 */
export function findActiveLyricIndex(lines: readonly TimedLyricLike[], timeMs: number): number {
  if (lines.length === 0 || !Number.isFinite(timeMs) || timeMs < 0) return -1;
  let lo = 0;
  let hi = lines.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].startMs <= timeMs) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (found < 0) return -1;
  const line = lines[found];
  // Zero-length lines are active only at their exact start timestamp.
  const active = line.endMs > line.startMs ? timeMs < line.endMs : timeMs === line.startMs;
  return active ? found : -1;
}
