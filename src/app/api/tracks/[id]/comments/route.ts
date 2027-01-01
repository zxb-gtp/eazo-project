import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAuth } from "@/lib/auth";
import {
  TrackCommentError,
  createTrackComment,
  listTrackComments,
} from "@/lib/db/queries";
import { getRequestLocale } from "@/lib/i18n/server-locale";
import { COMMENT_DEFAULT_LIMIT, COMMENT_MAX_LIMIT } from "@/lib/tracks/social";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const listQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(COMMENT_MAX_LIMIT).default(COMMENT_DEFAULT_LIMIT),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
});

const postBodySchema = z.object({
  content: z.string().max(2_000).optional(),
  text: z.string().max(2_000).optional(),
});

/**
 * GET /api/tracks/[id]/comments — public newest-first comments for a visible
 * track; optional auth annotates `mine`. Hidden/non-UUID/nonexistent tracks 404.
 */
export async function GET(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!UUID_RE.test(id)) {
    return NextResponse.json({ ok: false, error: "track_not_found" }, { status: 404 });
  }
  const auth = requireAuth(request);
  const viewerId = auth.ok ? auth.user.id : undefined;

  const params = new URL(request.url).searchParams;
  const parsed = listQuerySchema.safeParse({
    ...(params.has("limit") ? { limit: params.get("limit") } : {}),
    ...(params.has("offset") ? { offset: params.get("offset") } : {}),
  });
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "invalid_input" }, { status: 400 });
  }

  try {
    const page = await listTrackComments(id, {
      viewerId,
      limit: parsed.data.limit,
      offset: parsed.data.offset,
      locale: getRequestLocale(request),
    });
    if (!page) {
      return NextResponse.json({ ok: false, error: "track_not_found" }, { status: 404 });
    }
    return NextResponse.json(
      { ok: true, comments: page.items, total: page.total, limit: page.limit, offset: page.offset, hasMore: page.hasMore },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    console.error("[tracks/comments] list failed", err);
    return NextResponse.json({ ok: false, error: "comments_unavailable" }, { status: 500 });
  }
}

/** POST /api/tracks/[id]/comments — authenticated user posts a 1..200 char comment. */
export async function POST(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(request);
  if (!auth.ok) return auth.response;

  const { id } = await ctx.params;
  if (!UUID_RE.test(id)) {
    return NextResponse.json({ ok: false, error: "track_not_found" }, { status: 404 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  const parsed = postBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: "invalid_comment" }, { status: 400 });
  }

  try {
    const comment = await createTrackComment({
      trackId: id,
      userId: auth.user.id,
      content: parsed.data.content ?? parsed.data.text,
      locale: getRequestLocale(request),
    });
    return NextResponse.json({ ok: true, comment }, { status: 201 });
  } catch (err) {
    if (err instanceof TrackCommentError) {
      return NextResponse.json({ ok: false, error: err.code, message: err.message }, { status: err.httpStatus });
    }
    console.error("[tracks/comments] create failed", err);
    return NextResponse.json({ ok: false, error: "comment_failed" }, { status: 500 });
  }
}
