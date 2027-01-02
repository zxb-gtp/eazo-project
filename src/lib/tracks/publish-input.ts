import { z } from "zod";
import { DEFAULT_TEMPLATE_ID, isValidTemplateId } from "@/lib/game/templates";
import { buildUserTimedLyrics, parseUserLyricsLines } from "@/lib/music/user-lyrics";
import type { GenerationTimedLyric } from "@/lib/db/schema/generation-jobs";
import { TRACK_TITLE_MAX_CHARS } from "./update-track";

const UINT32_MAX = 4_294_967_295;
const PG_INT4_MAX = 2_147_483_647;

export const createTrackSchema = z.object({
  title: z.string().trim().min(1).max(TRACK_TITLE_MAX_CHARS),
  artist: z.string().trim().min(1).max(40).optional(),
  bpm: z.number().int().min(60).max(220),
  difficulty: z.number().int().min(1).max(12),
  tags: z.array(z.string().trim().min(1).max(32)).max(6).default([]),
  prompt: z.string().trim().max(500).nullish(),
  sourceType: z.enum(["generated", "imported"]),
  coverSeed: z.number().int().min(0).max(UINT32_MAX),
  chartSeed: z.number().int().min(0).max(UINT32_MAX),
  templateId: z
    .string()
    .trim()
    .min(1)
    .max(32)
    .refine(isValidTemplateId, "invalid_template")
    .default(DEFAULT_TEMPLATE_ID),
  audioDurationMs: z.number().int().min(1_000).max(600_000).optional(),
  generationJobId: z.string().uuid().optional(),
  /**
   * Optional lyric override for legacy callers. Product flow keeps generated
   * lyrics read-only and never sends overrides; lines are never sliced.
   */
  lyrics: z.string().max(4_000).nullable().optional(),
  lyricEdited: z.boolean().optional(),
  /** Legacy flag kept parse-compatible; public visibility requires persisted previewed_at. */
  previewConfirmed: z.boolean().optional(),
  visibility: z.enum(["private", "visible"]).default("private"),
  gameEnabled: z.boolean().default(true),
});

export type PublishLyricSource = "user" | "ai";

export type ResolvePublishLyricsResult =
  | {
      ok: true;
      value: {
        hasVocals: boolean;
        lyrics: string | null;
        timedLyrics: GenerationTimedLyric[] | null;
        lyricSource: PublishLyricSource | null;
        lyricEdited: boolean;
      };
    }
  | { ok: false; error: "lyrics_required" };

/**
 * Resolves the persisted lyrics metadata for `POST /api/tracks`:
 * - non-vocal tracks stay purely instrumental (`lyrics`/`lyricSource` null);
 * - omitted `overrideLyrics` preserves the generation job's lyrics and timings;
 * - an explicit override re-parses lines (HTML bullet/tag rules, never sliced),
 *   requires non-empty lines on vocal tracks, and refreshes `timedLyrics` text
 *   (keeping original timing slots when line count matches, else rebuilding
 *   deterministic timings) so clients that prefer `timedLyrics` never display
 *   stale pre-edit text.
 */
export function resolvePublishLyrics(input: {
  hasVocals: boolean;
  baseLyrics: string | null;
  baseTimedLyrics: GenerationTimedLyric[] | null;
  baseLyricSource?: string | null;
  overrideLyrics?: string | null;
  lyricEdited?: boolean;
  durationMs: number;
}): ResolvePublishLyricsResult {
  if (!input.hasVocals) {
    return {
      ok: true,
      value: {
        hasVocals: false,
        lyrics: null,
        timedLyrics: null,
        lyricSource: null,
        lyricEdited: false,
      },
    };
  }

  const lyricSource: PublishLyricSource = input.baseLyricSource === "user" ? "user" : "ai";
  if (input.overrideLyrics === undefined) {
    return {
      ok: true,
      value: {
        hasVocals: true,
        lyrics: input.baseLyrics ?? null,
        timedLyrics: input.baseTimedLyrics ?? null,
        lyricSource,
        lyricEdited: input.lyricEdited ?? false,
      },
    };
  }

  const lines = parseUserLyricsLines(input.overrideLyrics ?? "");
  if (lines.length === 0) return { ok: false, error: "lyrics_required" };
  const canonical = lines.join("\n");
  const baseCanonical = parseUserLyricsLines(input.baseLyrics ?? "").join("\n");
  const baseTimed = Array.isArray(input.baseTimedLyrics) ? input.baseTimedLyrics : null;
  const timedLyrics: GenerationTimedLyric[] =
    baseTimed && baseTimed.length === lines.length
      ? lines.map((text, i) => ({ ...baseTimed[i], text }))
      : buildUserTimedLyrics(lines, input.durationMs);
  return {
    ok: true,
    value: {
      hasVocals: true,
      lyrics: canonical,
      timedLyrics,
      lyricSource,
      lyricEdited: input.lyricEdited ?? canonical !== baseCanonical,
    },
  };
}

/**
 * Maps an accepted client seed deterministically into PostgreSQL int4 range
 * `[0, 2_147_483_647)`. Values already in that range (e.g. 1..1_000_000) pass
 * through unchanged; full `hashSeed >>> 0` uint32 seeds never overflow int4.
 */
export function normalizePublishSeed(seed: number): number {
  return Math.trunc(seed) % PG_INT4_MAX;
}

export function withTruthfulSourceTag(
  tags: string[],
  source: "ai" | "local_synth" | "imported"
): string[] {
  const cleaned = tags.filter(
    (tag) => tag !== "AI 生成" && tag !== "本地合成" && tag !== "AI 生成（本地）"
  );
  if (source === "ai") return ["AI 生成", ...cleaned].slice(0, 6);
  if (source === "local_synth") return ["本地合成", ...cleaned].slice(0, 6);
  return cleaned;
}
