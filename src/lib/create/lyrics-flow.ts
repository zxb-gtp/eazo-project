import { validateConfirmedLyrics } from "@/lib/music/user-lyrics";
import { lyricsRawFromTrack } from "@/lib/tracks/lyrics";
import type { DraftResult, LyricMode, StudioSession } from "./studio-session";

export interface GenerateGateInput {
  mode: "ai" | "local" | "import";
  prompt: string;
  voice: "vocal" | "instrumental";
  lyricMode: LyricMode;
  customLyrics: string;
  withGame: boolean;
  quotaRemaining: number;
  isLoggedIn: boolean;
}

export type GenerateGateFailure = "quota" | "prompt_empty" | "lyrics_empty" | "lyrics_over";

export type GenerateGateResult =
  | {
      ok: true;
      customLyrics?: string;
      lyricSource?: "user" | "ai";
      requireConfirmedLyrics?: boolean;
      lyricCount: number;
    }
  | { ok: false; reason: GenerateGateFailure; focusTarget?: "prompt" | "lyrics" };

/**
 * Client-side preflight before any generation job is created:
 * - Vocal jobs ALWAYS pass the confirmed lyric draft (AI-written or hand-written) via `input.lyrics`
 *   with `lyricSource` and `requireConfirmedLyrics: true`.
 * - Never slices lines or chars: empty / >32 lines / >1000 chars reject up-front.
 */
export function evaluateGenerateGate(input: GenerateGateInput): GenerateGateResult {
  if (input.mode !== "ai") return { ok: true, lyricCount: 0 };
  if (input.isLoggedIn && input.quotaRemaining <= 0) {
    return { ok: false, reason: "quota" };
  }
  if (!input.prompt.trim()) {
    return { ok: false, reason: "prompt_empty", focusTarget: "prompt" };
  }
  if (input.voice === "vocal") {
    const v = validateConfirmedLyrics(input.customLyrics);
    if (!v.ok) {
      if (v.error === "custom_lyrics_empty") {
        return { ok: false, reason: "lyrics_empty", focusTarget: "lyrics" };
      }
      return { ok: false, reason: "lyrics_over", focusTarget: "lyrics" };
    }
    return {
      ok: true,
      customLyrics: v.text,
      lyricSource: input.lyricMode === "user" ? "user" : "ai",
      requireConfirmedLyrics: true,
      lyricCount: v.lines.length,
    };
  }
  return { ok: true, lyricCount: 0 };
}

/** Primary generate button label/subtitle keys and disabled flag. */
export function describeGenerateButton(input: GenerateGateInput): {
  labelKey: string;
  subKey: string;
  subOpts?: Record<string, unknown>;
  disabled: boolean;
} {
  if (input.mode !== "ai") {
    return {
      labelKey: input.mode === "local" ? "create.genLabelLocal" : "create.genLabelImport",
      subKey: input.mode === "local" ? "create.genSubLocal" : "create.genSubImport",
      disabled: false,
    };
  }
  const noQuota = input.isLoggedIn && input.quotaRemaining <= 0;
  const disabled = noQuota;
  const labelKey =
    input.voice === "vocal"
      ? "create.lyricFlow.generateLabel"
      : input.withGame
        ? "create.genLabelAi"
        : "create.lyricFlow.pureGenerateLabel";

  if (noQuota) return { labelKey, subKey: "create.genSubAiEmpty", disabled };
  if (input.voice === "vocal") {
    const v = validateConfirmedLyrics(input.customLyrics);
    if (!v.ok) {
      return {
        labelKey,
        subKey:
          v.error === "custom_lyrics_empty"
            ? "create.lyricFlow.subNeedLyrics"
            : "create.lyricFlow.subOver",
        disabled,
      };
    }
    return {
      labelKey,
      subKey: input.withGame ? "create.lyricFlow.subConfirmGame" : "create.lyricFlow.subConfirmPure",
      subOpts: { n: v.lines.length },
      disabled,
    };
  }
  return { labelKey, subKey: "create.genSubAi", disabled };
}

/** Relight (改词重唱): carry confirmed lyrics back into the create form as a fresh draft; original track stays untouched. */
export function buildRelightSession(session: StudioSession, draft: DraftResult): StudioSession {
  const draftCustom = (draft as { customLyrics?: unknown }).customLyrics;
  let rawLines: string | null = null;
  if (Array.isArray(draft.lyrics) && draft.lyrics.length > 0) {
    rawLines = draft.lyrics
      .map((l) => (l && typeof (l as { text?: unknown }).text === "string" ? (l as { text: string }).text : ""))
      .join("\n");
  } else if (typeof (draft as { lyrics?: unknown }).lyrics === "string" && String((draft as { lyrics?: unknown }).lyrics).trim()) {
    rawLines = String((draft as { lyrics?: unknown }).lyrics);
  } else if (typeof draftCustom === "string" && draftCustom.trim()) {
    rawLines = draftCustom;
  }
  return {
    ...session,
    mode: "ai",
    voice: "vocal",
    withGame: draft.gameEnabled !== false,
    lyricMode: draft.lyricSource === "user" ? "user" : "ai",
    customLyrics: rawLines ?? session.customLyrics ?? "",
    prompt: (draft.prompt || draft.title || "").slice(0, 500),
    remixOf: null,
    draft: null,
    activeJobId: null,
    clientRequestId: null,
  };
}

export function relightLineCount(draft: DraftResult): number {
  return lyricsRawFromTrack(draft).split(/\r?\n/).filter((l) => l.trim()).length;
}

const TEXT_ASSIST_CODES = new Set([
  "custom_lyrics_too_long",
  "custom_lyrics_too_many_lines",
  "custom_lyrics_empty",
  "text_ai_unavailable",
  "text_ai_invalid_output",
  "text_ai_rate_limited",
]);

/** Maps an AI text-assist failure to a `create.genError.*` locale code (never leaks raw upstream text). */
export function textAssistErrorCode(err: unknown): string {
  const code =
    err && typeof err === "object" && "code" in err && typeof (err as { code?: unknown }).code === "string"
      ? ((err as { code: string }).code)
      : err instanceof Error
        ? err.message
        : "";
  return TEXT_ASSIST_CODES.has(code) ? code : "text_ai_unavailable";
}

/** Publishing to the plaza requires a persisted preview/play first (private tracks only). */
export function evaluateDraftPublish(draft: Pick<DraftResult, "published" | "previewed" | "gameEnabled">):
  | { ok: true }
  | { ok: false; actionLabelKey: string } {
  if (draft.published) return { ok: true };
  if (draft.previewed) return { ok: true };
  return {
    ok: false,
    actionLabelKey:
      draft.gameEnabled === false ? "create.lyricFlow.actionListen" : "create.lyricFlow.actionPlay",
  };
}
