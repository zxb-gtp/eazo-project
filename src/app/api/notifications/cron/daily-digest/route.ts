import { type NextRequest, NextResponse } from "next/server";
import { notifications, EazoNotificationPublishError } from "@eazo/sdk/server";
import { listTopLikedTracks } from "@/lib/db/queries/tracks";
import { buildDailyDigestMessage } from "@/lib/notifications/messages";
import type { Track } from "@/lib/db/schema/tracks";

/** Scheduled by `vercel.json#crons`. Authenticated via `CRON_SECRET`. */
export async function GET(request: NextRequest) {
  const expected = process.env.CRON_SECRET;
  if (!expected) {
    return NextResponse.json(
      { error: "CRON_SECRET is not configured" },
      { status: 500 },
    );
  }
  const auth = request.headers.get("authorization");
  if (auth !== `Bearer ${expected}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  // 查库失败独立兜底：不调用 publish，避免发出空白/半成品推送。
  let top: Track[];
  try {
    top = await listTopLikedTracks(3);
  } catch (err) {
    console.error("[notifications/cron] digest query failed", err);
    return NextResponse.json({ ok: false, error: "digest_failed" }, { status: 500 });
  }

  const message = buildDailyDigestMessage(top);

  try {
    const result = await notifications.publish({
      ...message,
      data: { source: "cron-daily-digest", topTrackIds: top.map((t) => t.id) },
    });
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof EazoNotificationPublishError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.code >= 400 && err.code < 600 ? err.code : 500 },
      );
    }
    console.error("[notifications/cron] unexpected error", err);
    return NextResponse.json({ error: "publish failed" }, { status: 500 });
  }
}
