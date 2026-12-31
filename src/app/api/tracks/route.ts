import { type NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import {
  createTrack,
  findTrackByGenerationJobId,
  getGenerationJobById,
  queryTracks,
  stripTrackSecrets,
} from "@/lib/db/queries";
import { parseFeedQuery } from "@/lib/community/feed-query";
import { isValidTemplateId, DEFAULT_TEMPLATE_ID } from "@/lib/game/templates";
import type { GenerationTimedLyric } from "@/lib/db/schema/generation-jobs";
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
  audioDurationMs: z.number().int().min(10_000).max(600_000).optional(),
  generationJobId: z.string().uuid().optional(),
});

function withTruthfulSourceTag(tags: string[], source: "ai" | "local_synth" | "imported"): string[] {
  const cleaned = tags.filter(
    (tag) => tag !== "AI 生成" && tag !== "本地合成" && tag !== "AI 生成（本地）"
  );
  if (source === "ai") return ["AI 生成", ...cleaned].slice(0, 6);
  if (source === "local_synth") return ["本地合成", ...cleaned].slice(0, 6);
  return cleaned;
}

/**
 * GET /api/tracks — public community feed (optional auth annotates likes).
 * Supports server-side filtering & sorting over all visible tracks:
 *   ?sort=latest|hot&mode=all|lane|trackless|ring&difficulty=all|low|mid|high
 *   &bpm=all|low|mid|high&q=<keyword>&limit=50
 * Returns `{ ok, tracks, total, limit }` where `total` counts all matches.
 */
export async function GET(request: NextRequest) {
  const auth = requireAuth(request);
  const viewerId = auth.ok ? auth.user.id : undefined;

  const parsed = parseFeedQuery(new URL(request.url).searchParams);
  if (!parsed.ok) {
    return NextResponse.json({ ok: false, error: parsed.error }, { status: 400 });
  }
  const { limit, cursor, ...filters } = parsed.query;

  try {
    const page = await queryTracks({ viewerId, limit, cursor, ...filters });
    return NextResponse.json({
      ok: true,
      tracks: page.tracks.map(stripTrackSecrets),
      total: page.total,
      limit,
      nextCursor: page.nextCursor,
      hasMore: page.hasMore,
    });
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
  let audioFields: {
    audioStorageKey: string | null;
    audioSource: "local_synth" | "ai" | "imported";
    audioDurationMs: number;
    audioFormat: string;
    audioSizeBytes: number | null;
    aiProvider: string | null;
    aiModel: string | null;
    generationJobId: string | null;
    hasVocals: boolean;
    lyrics: string | null;
    timedLyrics: GenerationTimedLyric[] | null;
  };
  let prompt = data.prompt ?? null;

  if (data.generationJobId) {
    if (data.sourceType !== "generated") {
      return NextResponse.json({ ok: false, error: "invalid_source_type" }, { status: 400 });
    }
    const job = await getGenerationJobById(data.generationJobId);
    if (!job || job.userId !== auth.user.id) {
      return NextResponse.json({ ok: false, error: "generation_not_found" }, { status: 404 });
    }
    if (job.status !== "succeeded" || !job.audioStorageKey) {
      return NextResponse.json({ ok: false, error: "generation_not_ready" }, { status: 409 });
    }
    const duplicate = await findTrackByGenerationJobId(job.id);
    if (duplicate) {
      return NextResponse.json(
        { ok: false, error: "generation_already_published", trackId: duplicate.id },
        { status: 409 }
      );
    }
    prompt = job.prompt;
    audioFields = {
      audioStorageKey: job.audioStorageKey,
      audioSource: "ai",
      audioDurationMs: job.actualDurationMs ?? data.audioDurationMs ?? 48_000,
      audioFormat: job.audioFormat ?? "mp3",
      audioSizeBytes: job.audioSizeBytes ?? null,
      aiProvider: job.provider,
      aiModel: job.model,
      generationJobId: job.id,
      hasVocals: !job.makeInstrumental,
      lyrics: job.lyrics ?? null,
      timedLyrics: job.timedLyrics ?? null,
    };
  } else if (data.sourceType === "imported") {
    audioFields = {
      audioStorageKey: null,
      audioSource: "imported",
      audioDurationMs: data.audioDurationMs ?? 48_000,
      audioFormat: "mp3",
      audioSizeBytes: null,
      aiProvider: null,
      aiModel: null,
      generationJobId: null,
      hasVocals: false,
      lyrics: null,
      timedLyrics: null,
    };
  } else {
    audioFields = {
      audioStorageKey: null,
      audioSource: "local_synth",
      audioDurationMs: data.audioDurationMs ?? 48_000,
      audioFormat: "mp3",
      audioSizeBytes: null,
      aiProvider: null,
      aiModel: null,
      generationJobId: null,
      hasVocals: false,
      lyrics: null,
      timedLyrics: null,
    };
  }

  try {
    const track = await createTrack({
      userId: auth.user.id,
      title: data.title,
      artist: data.artist || auth.user.name || "匿名霓虹",
      bpm: data.bpm,
      difficulty: data.difficulty,
      tags: withTruthfulSourceTag(data.tags, audioFields.audioSource),
      prompt,
      sourceType: data.sourceType,
      coverSeed: data.coverSeed,
      chartSeed: data.chartSeed,
      templateId: data.templateId,
      ...audioFields,
    });
    return NextResponse.json({ ok: true, track: stripTrackSecrets(track) }, { status: 201 });
  } catch (err) {
    const pgCode =
      typeof err === "object" && err !== null && "code" in err
        ? String((err as { code?: unknown }).code)
        : "";
    if (pgCode === "23505" && data.generationJobId) {
      return NextResponse.json(
        { ok: false, error: "generation_already_published" },
        { status: 409 }
      );
    }
    console.error("[tracks] create failed", err);
    return NextResponse.json({ ok: false, error: "publish_failed" }, { status: 500 });
  }
}
