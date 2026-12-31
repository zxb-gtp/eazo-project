import { type NextRequest, NextResponse } from "next/server";
import { listTrackReports } from "@/lib/db/queries";
import { requireInternalAdmin } from "@/lib/moderation/internal-auth";
import { isReportStatus, type ReportStatus } from "@/lib/moderation/moderation";

/**
 * GET /api/internal/moderation/reports?status=open|actioned|dismissed|all&limit=50
 * Internal moderation inbox (后台查看举报). Bearer CRON_SECRET.
 */
export async function GET(request: NextRequest) {
  const denied = requireInternalAdmin(request);
  if (denied) return denied;

  const params = new URL(request.url).searchParams;
  const statusParam = params.get("status") ?? "open";
  if (statusParam !== "all" && !isReportStatus(statusParam)) {
    return NextResponse.json({ ok: false, error: "invalid_status" }, { status: 400 });
  }
  const limitParam = Number(params.get("limit") ?? 50);
  const limit = Number.isFinite(limitParam) ? limitParam : 50;

  try {
    const reports = await listTrackReports({
      status: statusParam as ReportStatus | "all",
      limit,
    });
    return NextResponse.json({ ok: true, reports, count: reports.length });
  } catch (err) {
    console.error("[moderation] list reports failed", err);
    return NextResponse.json({ ok: false, error: "reports_unavailable" }, { status: 500 });
  }
}
