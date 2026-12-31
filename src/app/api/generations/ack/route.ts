import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { getGenerationReadService } from "@/lib/music/generation-runtime";
import { GenerationServiceError } from "@/lib/music/generation-service";

const acknowledgeSchema = z.object({
  jobIds: z.array(z.string().uuid()).min(1).max(50),
});

/**
 * POST /api/generations/ack — marks completed results as acknowledged for the
 * authenticated owner so they stop appearing in GET /api/generations/pending.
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
  const parsed = acknowledgeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: "invalid_input", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  try {
    const service = getGenerationReadService();
    const { acknowledged } = await service.acknowledgeResults(
      auth.user.id,
      parsed.data.jobIds
    );
    return NextResponse.json({ ok: true, acknowledged });
  } catch (error) {
    if (error instanceof GenerationServiceError) {
      return NextResponse.json(
        { ok: false, error: error.code, message: error.message },
        { status: error.httpStatus }
      );
    }
    console.error("[generations/ack] failed", error);
    return NextResponse.json(
      { ok: false, error: "generation_unavailable" },
      { status: 500 }
    );
  }
}
