import { z } from "zod";
import {
  createTrack,
  findTrackByGenerationJobId,
  getGenerationJobById,
  getTrackById,
  recordTrackPreview,
  stripTrackSecrets,
  updateMyTrack,
} from "@/lib/db/queries";
import type { Track } from "@/lib/db/schema/tracks";
import type { GenerationTimedLyric } from "@/lib/db/schema/generation-jobs";
import {
  createTrackSchema,
  normalizePublishSeed,
  resolvePublishLyrics,
  withTruthfulSourceTag,
} from "@/lib/tracks/publish-input";
import { evaluateTrackUpdate, type UpdateTrackInput } from "@/lib/tracks/update-track";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type CreateTrackServiceInput = z.infer<typeof createTrackSchema>;

export interface TrackServiceResponse {
  status: number;
  body: Record<string, unknown>;
}

function trackPayload(track: Track): Record<string, unknown> {
  return { ...stripTrackSecrets(track), previewed: Boolean(track.previewedAt) };
}

function errorResponse(status: number, error: string): TrackServiceResponse {
  return { status, body: { ok: false, error } };
}

async function tryPromoteExistingTrackToVisible(
  existing: Track,
  userId: string
): Promise<TrackServiceResponse> {
  if (existing.status === "visible") {
    return {
      status: 200,
      body: { ok: true, track: trackPayload(existing), reused: true },
    };
  }
  const decision = evaluateTrackUpdate(existing, userId, { visibility: "visible" });
  if (!decision.ok) return errorResponse(decision.status, decision.error);
  const updated = await updateMyTrack(userId, existing.id, { status: "visible" });
  if (!updated) return errorResponse(409, "preview_required");
  return { status: 200, body: { ok: true, track: trackPayload(updated), reused: true } };
}

/**
 * Creates a track for the authenticated owner.
 * - Privacy-by-default: new tracks are stored as `private` ("未公开 · 已存到我的").
 * - Same `generationJobId` owned by the same user is idempotent: returns the existing
 *   track with HTTP 200 `{ reused: true }` instead of 409 `generation_already_published`
 *   (concurrent unique-index races are also resolved to the existing row).
 * - Public (`visible`) entries MUST have a persisted `previewed_at`: new rows cannot
 *   have one yet, so direct `visibility: 'visible'` POSTs are rejected with 409
 *   `preview_required`; owners preview first and then call PATCH `{ visibility: 'visible' }`.
 */
export async function createTrackService(
  userId: string,
  userName: string | null | undefined,
  data: CreateTrackServiceInput
): Promise<TrackServiceResponse> {
  const gameEnabled = data.gameEnabled ?? true;

  if (data.generationJobId) {
    if (data.sourceType !== "generated") {
      return errorResponse(400, "invalid_source_type");
    }
    const job = await getGenerationJobById(data.generationJobId);
    if (!job || job.userId !== userId) {
      return errorResponse(404, "generation_not_found");
    }
    if (job.status !== "succeeded" || !job.audioStorageKey) {
      return errorResponse(409, "generation_not_ready");
    }

    const existing = await findTrackByGenerationJobId(job.id);
    if (existing) {
      if (data.visibility === "visible") {
        return tryPromoteExistingTrackToVisible(existing, userId);
      }
      return {
        status: 200,
        body: { ok: true, track: trackPayload(existing), reused: true },
      };
    }

    if (data.visibility === "visible") {
      return errorResponse(409, "preview_required");
    }

    const audioFields: {
      audioStorageKey: string | null;
      audioSource: "ai";
      audioDurationMs: number;
      audioFormat: string;
      audioSizeBytes: number | null;
      aiProvider: string | null;
      aiModel: string | null;
      generationJobId: string | null;
      hasVocals: boolean;
      lyrics: string | null;
      timedLyrics: GenerationTimedLyric[] | null;
    } = {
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
    const baseLyricSource = job.lyricSource ?? (job.customLyrics ? "user" : "ai");
    const lyricResolution = resolvePublishLyrics({
      hasVocals: audioFields.hasVocals,
      baseLyrics: audioFields.lyrics,
      baseTimedLyrics: audioFields.timedLyrics,
      baseLyricSource,
      overrideLyrics: data.lyrics,
      lyricEdited: data.lyricEdited,
      durationMs: audioFields.audioDurationMs,
    });
    if (!lyricResolution.ok) return errorResponse(400, lyricResolution.error);

    try {
      const track = await createTrack({
        userId,
        title: data.title,
        artist: data.artist || userName || "匿名霓虹",
        bpm: data.bpm,
        difficulty: data.difficulty,
        tags: withTruthfulSourceTag(data.tags, audioFields.audioSource),
        prompt: job.prompt,
        sourceType: data.sourceType,
        coverSeed: normalizePublishSeed(data.coverSeed),
        chartSeed: normalizePublishSeed(data.chartSeed),
        templateId: data.templateId,
        ...audioFields,
        ...lyricResolution.value,
        status: "private",
        gameEnabled,
        lyricConfirmed: Boolean(
          audioFields.hasVocals && job.customLyrics && !lyricResolution.value.lyricEdited
        ),
      });
      return {
        status: 201,
        body: { ok: true, track: trackPayload(track), reused: false },
      };
    } catch (err) {
      const pgCode =
        typeof err === "object" && err !== null && "code" in err
          ? String((err as { code?: unknown }).code)
          : "";
      if (pgCode === "23505" && data.generationJobId) {
        const concurrent = await findTrackByGenerationJobId(data.generationJobId);
        if (concurrent) {
          return {
            status: 200,
            body: { ok: true, track: trackPayload(concurrent), reused: true },
          };
        }
      }
      console.error("[tracks] create failed", err);
      return errorResponse(500, "publish_failed");
    }
  }

  if (data.visibility === "visible") {
    return errorResponse(409, "preview_required");
  }

  let audioFields: {
    audioStorageKey: string | null;
    audioSource: "local_synth";
    audioDurationMs: number;
    audioFormat: string;
    audioSizeBytes: number | null;
    aiProvider: null;
    aiModel: null;
    generationJobId: null;
    hasVocals: false;
    lyrics: null;
    timedLyrics: null;
  };
  if (data.sourceType === "imported") {
    // Imported audio is never uploaded/persisted; stores local-synth arrangement at same BPM.
    const arrangementMs = Math.round(
      Math.min(60, Math.max(30, (data.audioDurationMs || 48_000) / 1000)) * 1000
    );
    audioFields = {
      audioStorageKey: null,
      audioSource: "local_synth",
      audioDurationMs: arrangementMs,
      audioFormat: "wav",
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
  const rawTags =
    data.sourceType === "imported"
      ? Array.from(
          new Set([
            "本地改编",
            ...data.tags.filter((tag) => tag !== "外部导入" && tag !== "导入"),
          ])
        ).slice(0, 6)
      : data.tags;

  try {
    const track = await createTrack({
      userId,
      title: data.title,
      artist: data.artist || userName || "匿名霓虹",
      bpm: data.bpm,
      difficulty: data.difficulty,
      tags: withTruthfulSourceTag(rawTags, audioFields.audioSource),
      prompt: data.prompt ?? null,
      sourceType: data.sourceType,
      coverSeed: normalizePublishSeed(data.coverSeed),
      chartSeed: normalizePublishSeed(data.chartSeed),
      templateId: data.templateId,
      ...audioFields,
      status: "private",
      gameEnabled,
      lyricConfirmed: false,
    });
    return { status: 201, body: { ok: true, track: trackPayload(track), reused: false } };
  } catch (err) {
    console.error("[tracks] create local failed", err);
    return errorResponse(500, "publish_failed");
  }
}

/** Owner-only PATCH `{ title?, visibility? }`. Non-owners always receive 404. */
export async function updateTrackService(
  userId: string,
  trackId: string,
  input: UpdateTrackInput
): Promise<TrackServiceResponse> {
  if (!UUID_RE.test(trackId)) return errorResponse(404, "track_not_found");
  const track = await getTrackById(trackId, { includeHidden: true });
  if (!track) return errorResponse(404, "track_not_found");

  const decision = evaluateTrackUpdate(track, userId, input);
  if (!decision.ok) return errorResponse(decision.status, decision.error);

  const updated = await updateMyTrack(userId, trackId, {
    ...(input.title !== undefined ? { title: input.title } : {}),
    ...(input.visibility !== undefined ? { status: input.visibility } : {}),
  });
  if (!updated) {
    // Lost a race with moderation takedown or concurrent update: re-evaluate current row.
    const fresh = await getTrackById(trackId, { includeHidden: true });
    if (!fresh) return errorResponse(404, "track_not_found");
    const recheck = evaluateTrackUpdate(fresh, userId, input);
    if (!recheck.ok) return errorResponse(recheck.status, recheck.error);
    return errorResponse(409, "track_update_conflict");
  }
  return { status: 200, body: { ok: true, track: trackPayload(updated) } };
}

/** Idempotent owner-only preview marker (`POST /api/tracks/[id]/preview`). */
export async function previewTrackService(
  userId: string,
  trackId: string
): Promise<TrackServiceResponse> {
  if (!UUID_RE.test(trackId)) return errorResponse(404, "track_not_found");
  const marked = await recordTrackPreview(userId, trackId);
  if (!marked) return errorResponse(404, "track_not_found");
  return {
    status: 200,
    body: { ok: true, previewed: true, previewedAt: marked.previewedAt },
  };
}
