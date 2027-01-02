import { request } from "./request";

export class TextAssistApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, status: number) {
    super(code);
    this.name = "TextAssistApiError";
    this.code = code;
    this.status = status;
  }
}

export interface PromptDirectionTabView {
  label: string;
  recommended: boolean;
  bpm: number;
  badges: string[];
  text: string;
  tags: string[];
}

export interface ExpandPromptResponse {
  tabs: PromptDirectionTabView[];
  voiceSettingNote: string;
}

export interface LyricsAssistResponse {
  lyrics: string;
  lines: string[];
  addedLines?: string[];
}

/** POST /api/ai/expand-prompt — 3 direction preview tabs from Bailian `qwen-flash` (never replaces prompt directly). */
export async function expandPromptIdea(input: {
  prompt: string;
  makeInstrumental: boolean;
}): Promise<ExpandPromptResponse> {
  const res = await request("/api/ai/expand-prompt", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: input.prompt, makeInstrumental: input.makeInstrumental }),
  });
  const body = (await res.json().catch(() => null)) as
    | ({ ok?: boolean; tabs?: PromptDirectionTabView[]; voiceSettingNote?: string; error?: string } & Record<string, unknown>)
    | null;
  if (!res.ok || !body?.ok || !Array.isArray(body.tabs)) {
    throw new TextAssistApiError(body?.error ?? "text_ai_unavailable", res.status);
  }
  return { tabs: body.tabs, voiceSettingNote: body.voiceSettingNote ?? "" };
}

/** POST /api/ai/lyrics — AI lyric draft (`write`) or append-only 1–2 line continuation (`complete`). */
export async function assistLyricsDraft(input: {
  action: "write" | "complete";
  prompt: string;
  existingLyrics?: string;
  variant?: number;
}): Promise<LyricsAssistResponse> {
  const res = await request("/api/ai/lyrics", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      action: input.action,
      prompt: input.prompt,
      ...(input.existingLyrics !== undefined ? { existingLyrics: input.existingLyrics } : {}),
      ...(input.variant !== undefined ? { variant: input.variant } : {}),
    }),
  });
  const body = (await res.json().catch(() => null)) as
    | { ok?: boolean; lyrics?: string; lines?: string[]; addedLines?: string[]; error?: string }
    | null;
  if (!res.ok || !body?.ok || typeof body.lyrics !== "string" || !Array.isArray(body.lines)) {
    throw new TextAssistApiError(body?.error ?? "text_ai_unavailable", res.status);
  }
  return {
    lyrics: body.lyrics,
    lines: body.lines,
    ...(Array.isArray(body.addedLines) ? { addedLines: body.addedLines } : {}),
  };
}
