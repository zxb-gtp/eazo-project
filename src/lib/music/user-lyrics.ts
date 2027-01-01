import { HAPPYSHRIMP_PROMPT_MAX_CHARS } from "./happyshrimp";
import { isSectionMarkerLine } from "./lyrics";

export const CUSTOM_LYRICS_MAX_INPUT_CHARS = 500;
export const USER_LYRICS_MAX_LINES = 8;
/** @deprecated Kept for backward compatibility only; custom lyrics now go to native input.lyrics. */
export const CUSTOM_LYRICS_PROMPT_DIRECTIVE = "请严格按以下歌词演唱：";

const SECTION_TAG_RE =
  /^\[(主歌|副歌|导歌|桥段|前奏|尾奏|verse|chorus|bridge|pre-chorus|intro|outro)[^\]]*\]$/i;

export function splitUserLyricsLines(raw: string): string[] {
  return String(raw ?? "")
    .replace(/\u0000/g, "")
    .split(/\r?\n/)
    .map((line) => line.replace(/^[\s•·\-*]+/, "").trim())
    .filter((line) => line.length > 0 && !SECTION_TAG_RE.test(line));
}

export function parseUserLyricsLines(customLyrics: string): string[] {
  return splitUserLyricsLines(customLyrics).slice(0, USER_LYRICS_MAX_LINES);
}

/**
 * Clean lyric text for HappyShrimp native `input.lyrics` (official API does NOT rewrite input.lyrics).
 * Kept separate from style prompt so prompt budget and lyrics budget never compete.
 */
export function buildUserLyricsInput(customLyrics: string): string {
  return parseUserLyricsLines(customLyrics).join("\n");
}

/**
 * @deprecated Legacy concatenation helper, no longer used by GenerationService.
 * Kept exported so any external imports do not break at build time.
 */
export function buildCustomLyricsPrompt(prompt: string, customLyricsText: string): string {
  const style = prompt.trim().slice(0, HAPPYSHRIMP_PROMPT_MAX_CHARS);
  const combined = `${style}\n${CUSTOM_LYRICS_PROMPT_DIRECTIVE}\n${customLyricsText.trim()}`;
  return combined.length <= HAPPYSHRIMP_PROMPT_MAX_CHARS
    ? combined
    : combined.slice(0, HAPPYSHRIMP_PROMPT_MAX_CHARS);
}

export interface TimedLyricLine {
  text: string;
  startMs: number;
  endMs: number;
  estimated?: boolean;
}

/**
 * Deterministic line timing across the song's real usable span (default ~2s intro to ~3.5s outro margin
 * to stay clear of the trailing AIGC watermark voice). Weighted by character count so denser lines get more time.
 */
export function buildUserTimedLyrics(
  linesInput: string[],
  durationMs: number,
  span?: { startMs: number; endMs: number }
): TimedLyricLine[] {
  const lines = linesInput.map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return [];
  const totalDur = Math.max(1200, Math.round(durationMs || 50_000));
  let startMs: number;
  let endMs: number;
  if (span && Number.isFinite(span.startMs) && Number.isFinite(span.endMs) && span.endMs > span.startMs) {
    startMs = Math.max(0, Math.round(span.startMs));
    endMs = Math.max(startMs + 200 * lines.length, Math.round(span.endMs));
  } else {
    const introMs = Math.min(2000, Math.round(totalDur * 0.05));
    const outroMs = Math.min(3500, Math.round(totalDur * 0.07));
    startMs = introMs;
    endMs = Math.max(startMs + 200 * lines.length, totalDur - outroMs);
  }

  const weights = lines.map((l) => Math.max(2, Array.from(l).length));
  const weightSum = weights.reduce((a, b) => a + b, 0);
  const totalSpan = endMs - startMs;
  const gapMs = Math.min(220, totalSpan * 0.015 / lines.length);
  const usableSpan = Math.max(lines.length * 120, totalSpan - gapMs * (lines.length - 1));

  const out: TimedLyricLine[] = [];
  let cursor = startMs;
  lines.forEach((text, i) => {
    const seg = i === lines.length - 1 ? endMs - cursor : (usableSpan * weights[i]) / weightSum;
    const lineEnd = Math.min(endMs, cursor + Math.max(100, seg));
    out.push({
      text,
      startMs: Math.round(cursor),
      endMs: Math.round(Math.max(cursor + 80, lineEnd)),
    });
    cursor = Math.min(endMs, lineEnd + gapMs);
  });
  return out;
}

export function resolveCustomLyricResult(input: {
  customLyrics: string;
  providerLyrics?: string | null;
  providerTimedLyrics?: TimedLyricLine[] | null;
  durationMs?: number;
}): {
  lyrics: string;
  timedLyrics: TimedLyricLine[];
  lyricSource: "user";
} {
  const lines = parseUserLyricsLines(input.customLyrics);
  const canonical = lines.join("\n");
  const validProviderTimed = (input.providerTimedLyrics ?? []).filter(
    (l) =>
      l &&
      typeof l.text === "string" &&
      !isSectionMarkerLine(l.text) &&
      typeof l.startMs === "number" &&
      typeof l.endMs === "number" &&
      Number.isFinite(l.startMs) &&
      Number.isFinite(l.endMs) &&
      l.endMs > l.startMs
  );

  if (validProviderTimed.length > 0 && validProviderTimed.length === lines.length) {
    // Provider aligned 1:1 with user line count -> use real provider timestamps verbatim.
    return {
      lyrics: canonical,
      lyricSource: "user",
      timedLyrics: validProviderTimed.map((t, i) => ({
        text: lines[i],
        startMs: Math.round(t.startMs),
        endMs: Math.round(t.endMs),
      })),
    };
  }

  if (validProviderTimed.length > 0) {
    // Line count differs (upstream rephrased/split lines): distribute user lines over provider's real
    // first-to-last vocal span, and flag `estimated` honestly rather than inventing exact word sync.
    const spanStart = Math.min(...validProviderTimed.map((t) => t.startMs));
    const spanEnd = Math.max(...validProviderTimed.map((t) => t.endMs));
    return {
      lyrics: canonical,
      lyricSource: "user",
      timedLyrics: buildUserTimedLyrics(lines, input.durationMs ?? spanEnd, {
        startMs: spanStart,
        endMs: spanEnd,
      }).map((l) => ({ ...l, estimated: true })),
    };
  }

  return {
    lyrics: canonical,
    lyricSource: "user",
    timedLyrics: buildUserTimedLyrics(lines, input.durationMs ?? 50_000),
  };
}
