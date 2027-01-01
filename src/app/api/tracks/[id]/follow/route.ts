import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import { FollowError, setTrackAuthorFollow } from "@/lib/db/queries";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const bodySchema = z.object({
  follow: z.boolean().optional(),
});

/**
 * POST /api/tracks/[id]/follow — follows/unfollows the track's author.
 * Body `{ follow: boolean }` sets explicitly; `{}` toggles atomically.
 * Self-follow returns 400 `cannot_follow_self`; hidden/missing tracks 404.
 */
export async function POST(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(request);
  if (!auth.ok) return auth.response;

  const { id } = await ctx.params;
  if (!UUID_RE.test(id)) {
    return NextResponse.json({ ok: false, error: "track_not_found" }, { status: 404 });
  }

  let rawBody: unknown = {};
  const text = await request.text();
  if (text.trim()) {
    try {
      rawBody = JSON.parse(text);
    } catch {
      return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
    }
  }
  const parsed = bodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "invalid_input" }, { status: 400 });
  }

  try {
    const result = await setTrackAuthorFollow({
      trackId: id,
      viewerId: auth.user.id,
      follow: parsed.data.follow,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    if (err instanceof FollowError) {
      return NextResponse.json({ ok: false, error: err.code, message: err.message }, { status: err.httpStatus });
    }
    console.error("[tracks/follow] failed", err);
    return NextResponse.json({ ok: false, error: "follow_failed" }, { status: 500 });
  }
}
