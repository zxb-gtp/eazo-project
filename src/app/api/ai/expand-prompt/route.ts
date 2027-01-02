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
  prompt: z.string().trim().min(2).max(500),
  makeInstrumental: z.boolean().default(false),
});

/**
 * POST /api/ai/expand-prompt — authenticated, rate-limited prompt inspiration preview.
 * Returns 3 direction tabs (text model `qwen-flash`); never touches HappyShrimp quota.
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
    const out = await getDefaultTextAssistService().expandPrompt({
      prompt: parsed.data.prompt,
      makeInstrumental: parsed.data.makeInstrumental,
      locale: getRequestLocale(request),
    });
    return NextResponse.json(
      { ok: true, tabs: out.tabs, voiceSettingNote: out.voiceSettingNote },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    if (err instanceof TextAiError) {
      return NextResponse.json({ ok: false, error: err.code }, { status: err.httpStatus });
    }
    console.error("[ai/expand-prompt] failed", err);
    return NextResponse.json({ ok: false, error: "text_ai_unavailable" }, { status: 503 });
  }
}
