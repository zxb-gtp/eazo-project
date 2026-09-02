import { type NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { createTrack, listTracks } from "@/lib/db/queries";
import { isValidTemplateId, DEFAULT_TEMPLATE_ID } from "@/lib/game/templates";
import { z } from "zod";

const createTrackSchema = z.object({
  title: z.string().trim().min(1).max(60),
  artist: z.string().trim().min(1).max(40).optional(),
  bpm: z.number().int().min(60).max(220),
  difficulty: z.number().int().min(1).max(12),
  tags: z.array(z.string().trim().min(1).max(12)).max(6).default([]),
  prompt: z.string().trim().max(500).nullish(),
  sourceType: z.enum(["generated", "imported"]),
  coverSeed: z.number().int().min(1).max(1_000_000),
  chartSeed: z.number().int().min(1).max(1_000_000),
  templateId: z
    .string()
    .trim()
    .min(1)
    .max(32)
    .refine(isValidTemplateId, "invalid_template")
    .default(DEFAULT_TEMPLATE_ID),
});

/** GET /api/tracks — public community feed (optional auth annotates likes). */
export async function GET(request: NextRequest) {
  const auth = requireAuth(request);
  const viewerId = auth.ok ? auth.user.id : undefined;
  const limitParam = new URL(request.url).searchParams.get("limit");
  const limit = limitParam ? Number(limitParam) : 50;

  try {
    const rows = await listTracks({ viewerId, limit: Number.isFinite(limit) ? limit : 50 });
    return NextResponse.json({ ok: true, tracks: rows });
  } catch (err) {
    console.error("[tracks] list failed", err);
    return NextResponse.json({ ok: false, error: "feed_unavailable" }, { status: 500 });
  }
}

/** POST /api/tracks — publish a new track (auth). */
export async function POST(request: NextRequest) {
  const auth = requireAuth(request);
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  const parsed = createTrackSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: "invalid_input", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const data = parsed.data;
  const track = await createTrack({
    userId: auth.user.id,
    title: data.title,
    artist: data.artist || auth.user.name || "匿名霓虹",
    bpm: data.bpm,
    difficulty: data.difficulty,
    tags: data.tags,
    prompt: data.prompt ?? null,
    sourceType: data.sourceType,
    coverSeed: data.coverSeed,
    chartSeed: data.chartSeed,
    templateId: data.templateId,
  });

  return NextResponse.json({ ok: true, track }, { status: 201 });
}
