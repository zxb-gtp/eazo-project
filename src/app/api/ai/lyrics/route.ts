import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { getRequestLocale } from "@/lib/i18n/server-locale";
import {
  TextAiError,
  getDefaultTextAssistService,
  textAssistRateLimiter,
} from "@/lib/ai/text-assist";

const bodySchema = z.object({
  action: z.enum(["write", "complete"]),
  prompt: z.string().trim().max(500).default(""),
  existingLyrics: z.string().max(20_000).optional(),
  variant: z.union([z.string().max(80), z.number().int()]).optional(),
});

/**
 * POST /api/ai/lyrics — authenticated AI lyric draft / continuation helper.
 * - `write`: produces a fresh draft (lines stripped of section tags, ≤32 lines / ≤1000 chars).
 * - `complete`: appends only 1–2 novel lines to user's existing text without rewriting it;
 *   rejects over-limit input with 400 BEFORE any model call. Never slices lyrics.
 * - Rate-limited per user; consumes zero HappyShrimp music generation quota.
 */
export async function POST(request: NextRequest) {
  const auth = requireAuth(request);
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "invalid_input" }, { status: 400 });
  }

  const limit = textAssistRateLimiter.consume(auth.user.id);
  if (!limit.ok) {
    return NextResponse.json(
      { ok: false, error: "text_ai_rate_limited" },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSec) } }
    );
  }

  try {
    const out = await getDefaultTextAssistService().lyrics({
      action: parsed.data.action,
      prompt: parsed.data.prompt,
      existingLyrics: parsed.data.existingLyrics,
      variant: parsed.data.variant,
      locale: getRequestLocale(request),
    });
    return NextResponse.json(
      {
        ok: true,
        lyrics: out.lyrics,
        lines: out.lines,
        ...(out.addedLines ? { addedLines: out.addedLines } : {}),
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    if (err instanceof TextAiError) {
      return NextResponse.json({ ok: false, error: err.code }, { status: err.httpStatus });
    }
    console.error("[ai/lyrics] failed", err);
    return NextResponse.json({ ok: false, error: "text_ai_unavailable" }, { status: 503 });
  }
}
