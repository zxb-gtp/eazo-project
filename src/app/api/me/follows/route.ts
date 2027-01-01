import { type NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { listFollowedAuthorIds } from "@/lib/db/queries";

/** GET /api/me/follows — author `userId`s followed by the authenticated user. */
export async function GET(request: NextRequest) {
  const auth = requireAuth(request);
  if (!auth.ok) return auth.response;

  try {
    const authorIds = await listFollowedAuthorIds(auth.user.id);
    return NextResponse.json(
      { ok: true, authorIds },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("[me/follows] failed", err);
    return NextResponse.json({ ok: false, error: "follows_unavailable" }, { status: 500 });
  }
}
