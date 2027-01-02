import { after, type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import {
  getGenerationService,
  runThrottledGenerationSweep,
} from "@/lib/music/generation-runtime";
import { GenerationServiceError } from "@/lib/music/generation-service";
const createGenerationSchema = z.object({
  prompt: z.string().trim().min(1).max(500),
  makeInstrumental: z.boolean().default(true),
  // Budget enforcement (32 lines / 1000 chars) lives in GenerationService so callers
  // receive specific `custom_lyrics_*` codes rather than a generic zod error.
  customLyrics: z.string().max(20_000).optional(),
  lyricSource: z.enum(["user", "ai"]).optional(),
  requireConfirmedLyrics: z.boolean().optional(),
  clientRequestId: z.string().trim().min(8).max(128).optional(),
});

/** POST /api/generations — create an async HappyShrimp music generation job. */
export async function POST(request: NextRequest) {
  const auth = requireAuth(request);
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  const parsed = createGenerationSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: "invalid_input", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  try {
    const service = getGenerationService();
    const { job, reused } = await service.createJob({
      userId: auth.user.id,
      prompt: parsed.data.prompt,
      makeInstrumental: parsed.data.makeInstrumental,
      customLyrics: parsed.data.customLyrics,
      lyricSource: parsed.data.lyricSource,
      requireConfirmedLyrics: parsed.data.requireConfirmedLyrics,
      clientRequestId: parsed.data.clientRequestId,
    });
    // Fallback for hosts without sub-daily cron: advance active jobs off the
    // request path, throttled per server instance.
    after(() => runThrottledGenerationSweep());
    return NextResponse.json(
      { ok: true, job: service.toPublicJob(job), reused },
      { status: 201 }
    );
  } catch (error) {
    if (error instanceof GenerationServiceError) {
      return NextResponse.json(
        { ok: false, error: error.code, message: error.message },
        { status: error.httpStatus }
      );
    }
    console.error("[generations] create failed", error);
    return NextResponse.json(
      { ok: false, error: "generation_failed", message: "Could not create generation job" },
      { status: 500 }
    );
  }
}
