import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { executeGenerationCancel } from "@/lib/music/cancel-http";

const cancelGenerationBodySchema = z
  .object({
    jobId: z.string().uuid().optional(),
    clientRequestId: z.string().trim().min(8).max(128).optional(),
  })
  .refine((v) => Boolean(v.jobId || v.clientRequestId), {
    message: "jobId or clientRequestId is required",
  });

/**
 * POST /api/generations/cancel — cancel by jobId and/or clientRequestId.
 * `clientRequestId` works before `POST /api/generations` has returned the job id
 * (including pre-cancel tombstones for not-yet-committed reservations).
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
  const parsed = cancelGenerationBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: "invalid_input", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const result = await executeGenerationCancel(auth.user.id, parsed.data);
  return NextResponse.json(result.body, { status: result.status });
}
