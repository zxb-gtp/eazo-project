import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { createTrackReport, getTrackById } from "@/lib/db/queries";
import { parseReportInput } from "@/lib/moderation/moderation";

const uuidSchema = z.string().uuid();

/**
 * POST /api/tracks/[id]/report — authenticated user reports a visible track.
 * Idempotent per (reporter, track): a repeat submission returns 200 with
 * `duplicate: true` instead of creating another row.
 */
export async function POST(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(request);
  if (!auth.ok) return auth.response;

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

  const parsed = parseReportInput(body);
  if (!parsed.ok) {
    return NextResponse.json({ ok: false, error: parsed.error }, { status: 400 });
  }

  try {
    const track = await getTrackById(id);
    if (!track) {
      return NextResponse.json({ ok: false, error: "track_not_found" }, { status: 404 });
    }
    const { report, duplicate } = await createTrackReport({
      trackId: id,
      reporterId: auth.user.id,
      reason: parsed.value.reason,
      detail: parsed.value.detail,
    });
    return NextResponse.json(
      {
        ok: true,
        duplicate,
        report: {
          id: report.id,
          trackId: report.trackId,
          reason: report.reason,
          status: report.status,
          createdAt: report.createdAt,
        },
      },
      { status: duplicate ? 200 : 201 }
    );
  } catch (err) {
    console.error("[report] failed", err);
    return NextResponse.json({ ok: false, error: "report_failed" }, { status: 500 });
  }
}
