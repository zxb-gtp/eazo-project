import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { applyTrackModeration } from "@/lib/db/queries";
import { requireInternalAdmin } from "@/lib/moderation/internal-auth";
import { isModerationAction, MODERATION_NOTE_MAX_LENGTH } from "@/lib/moderation/moderation";

const uuidSchema = z.string().uuid();
const bodySchema = z.object({
  action: z.string(),
  note: z.string().max(MODERATION_NOTE_MAX_LENGTH).nullish(),
});

/**
 * POST /api/internal/moderation/tracks/[id] — hide (soft delete, 下架) or
 * restore a track. Bearer CRON_SECRET. Hiding marks open reports as actioned
 * and appends a moderation_logs audit row (retention ≥ 60 days).
 */
export async function POST(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const denied = requireInternalAdmin(request);
  if (denied) return denied;

  const { id } = await ctx.params;
  if (!uuidSchema.safeParse(id).success) {
    return NextResponse.json({ ok: false, error: "track_not_found" }, { status: 404 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success || !isModerationAction(parsed.data.action)) {
    return NextResponse.json({ ok: false, error: "invalid_input" }, { status: 400 });
  }

  try {
    const result = await applyTrackModeration({
      trackId: id,
      action: parsed.data.action,
      actorId: "admin",
      note: parsed.data.note ?? null,
    });
    if (!result) {
      return NextResponse.json({ ok: false, error: "track_not_found" }, { status: 404 });
    }
    return NextResponse.json({
      ok: true,
      track: {
        id: result.track.id,
        status: result.track.status,
        hiddenAt: result.track.hiddenAt,
        hiddenReason: result.track.hiddenReason,
      },
      updatedReports: result.updatedReports,
      log: result.log,
    });
  } catch (err) {
    console.error("[moderation] takedown failed", err);
    return NextResponse.json({ ok: false, error: "moderation_failed" }, { status: 500 });
  }
}
