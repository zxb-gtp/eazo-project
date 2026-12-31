import { request } from "./request";
import type { TrackWithLike } from "@/lib/db/queries/tracks";
import type { Track } from "@/lib/db/schema/tracks";
import type { ReportReason } from "@/lib/moderation/moderation";
import type { FeedFilters } from "@/lib/community/filter-tracks";
import { feedQueryString } from "@/lib/community/feed-query";

export interface PublishTrackInput {
  title: string;
  artist?: string;
  bpm: number;
  difficulty: number;
  tags: string[];
  prompt?: string | null;
  sourceType: "generated" | "imported";
  coverSeed: number;
  chartSeed: number;
  templateId: string;
  audioDurationMs?: number;
  generationJobId?: string;
}

export interface FetchTracksPageOptions {
  filters?: Partial<FeedFilters>;
  limit?: number;
  cursor?: string | null;
}

export interface TracksPage {
  tracks: TrackWithLike[];
  /** Total visible tracks matching the filters (may exceed `tracks.length`). */
  total: number;
  /** Keyset cursor for the next page, null when there are no more pages. */
  nextCursor: string | null;
  hasMore: boolean;
}

/** Fetches one server-filtered/sorted feed page plus the total match count and cursor. */
export async function fetchTracksPage(opts: FetchTracksPageOptions = {}): Promise<TracksPage> {
  const qs = feedQueryString(opts.filters ?? {}, opts.limit, opts.cursor);
  const res = await request(`/api/tracks${qs ? `?${qs}` : ""}`, { method: "GET" });
  if (!res.ok) throw new Error("feed_unavailable");
  const body = (await res.json()) as {
    ok: boolean;
    tracks: TrackWithLike[];
    total?: number;
    nextCursor?: string | null;
    hasMore?: boolean;
  };
  return {
    tracks: body.tracks,
    total: typeof body.total === "number" ? body.total : body.tracks.length,
    nextCursor: body.nextCursor ?? null,
    hasMore: body.hasMore ?? false,
  };
}

/** Fetches the newest tracks (kept for callers that only need the list, e.g. remix preload). */
export async function fetchTracks(limit = 50): Promise<TrackWithLike[]> {
  return (await fetchTracksPage({ limit })).tracks;
}

export async function publishTrack(input: PublishTrackInput): Promise<Track> {
  const res = await request("/api/tracks", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? "publish_failed");
  }
  const body = (await res.json()) as { ok: boolean; track: Track };
  return body.track;
}

export async function toggleLike(trackId: string): Promise<{ liked: boolean; likesCount: number }> {
  const res = await request(`/api/tracks/${trackId}/like`, { method: "POST" });
  if (!res.ok) throw new Error("like_failed");
  const body = (await res.json()) as { ok: boolean; liked: boolean; likesCount: number };
  return { liked: body.liked, likesCount: body.likesCount };
}

export async function registerPlay(trackId: string): Promise<void> {
  try {
    await request(`/api/tracks/${trackId}/play`, { method: "POST" });
  } catch {
    // plays are best-effort; never block gameplay on them
  }
}

export async function fetchMyTracks(): Promise<Track[]> {
  const res = await request("/api/me/tracks", { method: "GET" });
  if (!res.ok) throw new Error("tracks_unavailable");
  const body = (await res.json()) as { ok: boolean; tracks: Track[] };
  return body.tracks;
}

export interface ReportTrackInput {
  reason: ReportReason;
  detail?: string;
}

export interface ReportTrackResult {
  /** True when this user had already reported the track earlier. */
  duplicate: boolean;
  reportId?: string;
}

/** Submits a content report for a track. Requires a signed-in user. */
export async function reportTrack(
  trackId: string,
  input: ReportTrackInput
): Promise<ReportTrackResult> {
  const res = await request(`/api/tracks/${trackId}/report`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const body = (await res.json().catch(() => null)) as {
    ok?: boolean;
    error?: string;
    duplicate?: boolean;
    report?: { id?: string };
  } | null;
  if (res.status === 401) throw new Error("sign_in_required");
  if (!res.ok) throw new Error(body?.error ?? "report_failed");
  return { duplicate: Boolean(body?.duplicate), reportId: body?.report?.id };
}
