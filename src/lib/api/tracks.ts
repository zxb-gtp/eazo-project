import { request } from "./request";
import type { TrackWithLike } from "@/lib/db/queries/tracks";
import type { Track } from "@/lib/db/schema/tracks";
import type { ReportReason } from "@/lib/moderation/moderation";
import type { FeedFilters } from "@/lib/community/filter-tracks";
import { feedQueryString } from "@/lib/community/feed-query";
import type {
  FollowAuthorResult,
  TrackCommentItem,
  TrackCommentListPage,
} from "@/lib/tracks/social";

export type { FollowAuthorResult, TrackCommentItem, TrackCommentListPage };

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
  /**
   * Legacy optional lyric override. Product flow keeps generated lyrics read-only
   * (换词走「改词重唱」新任务); server never slices lines.
   */
  lyrics?: string | null;
  lyricEdited?: boolean;
  previewConfirmed?: boolean;
  /** New tracks default to `'private'` ("未公开"). */
  visibility?: "private" | "visible";
  gameEnabled?: boolean;
}

export interface FetchTracksPageOptions {
  filters?: Partial<FeedFilters>;
  limit?: number;
  cursor?: string | null;
}

export type TrackWithPlayback = TrackWithLike & {
  audioUrl?: string | null;
  coverUrl?: string | null;
  followingAuthor?: boolean;
  reported?: boolean;
  previewed?: boolean;
};

export interface TracksPage {
  tracks: TrackWithPlayback[];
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
    tracks: TrackWithPlayback[];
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

/** Fetches the newest tracks (kept for callers that only need the list). */
export async function fetchTracks(limit = 50): Promise<TrackWithPlayback[]> {
  return (await fetchTracksPage({ limit })).tracks;
}

/**
 * Fetches one track by exact id (`GET /api/tracks/[id]`). Works for any visible
 * track regardless of feed page depth and for the owner's own hidden tracks;
 * returns `null` when the track does not exist or is not visible to the viewer.
 */
export async function fetchTrackById(id: string): Promise<TrackWithPlayback | null> {
  const res = await request(`/api/tracks/${encodeURIComponent(id)}`, { method: "GET" });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error("track_unavailable");
  const body = (await res.json()) as { ok: boolean; track: TrackWithPlayback };
  return body.track;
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

/**
 * Saves a generation job's track to "我的" as a private track (idempotent per job).
 * Safe to call on job completion AND again on page recovery — never duplicates.
 */
export async function savePrivateGeneratedTrack(input: {
  jobId: string;
  title: string;
  bpm: number;
  difficulty: number;
  tags: string[];
  prompt?: string | null;
  coverSeed: number;
  chartSeed: number;
  templateId: string;
  audioDurationMs?: number;
  gameEnabled: boolean;
}): Promise<Track> {
  return publishTrack({
    title: input.title,
    bpm: input.bpm,
    difficulty: input.difficulty,
    tags: input.tags,
    prompt: input.prompt ?? null,
    sourceType: "generated",
    coverSeed: input.coverSeed,
    chartSeed: input.chartSeed,
    templateId: input.templateId,
    generationJobId: input.jobId,
    audioDurationMs: input.audioDurationMs,
    gameEnabled: input.gameEnabled,
    visibility: "private",
  });
}

/** Owner-only title/visibility update. Rejects with Error(code) (`preview_required`, `track_moderated`, etc.). */
export async function updateTrack(
  trackId: string,
  patch: { title?: string; visibility?: "private" | "visible" }
): Promise<TrackWithPlayback> {
  const res = await request(`/api/tracks/${encodeURIComponent(trackId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  const body = (await res.json().catch(() => null)) as
    | { ok?: boolean; track?: TrackWithPlayback; error?: string }
    | null;
  if (!res.ok || !body?.track) {
    throw new Error(body?.error ?? "track_update_failed");
  }
  return { ...body.track, previewed: body.track.previewed ?? Boolean(body.track.previewedAt) };
}

/**
 * Marks a track as previewed by its owner (persists `previewed_at`, idempotent).
 * Call when listening/audition playback actually starts or entering gameplay from
 * result card / player.
 */
export async function markTrackPreviewed(
  trackId: string
): Promise<{ previewed: boolean; previewedAt: string | null }> {
  const res = await request(`/api/tracks/${encodeURIComponent(trackId)}/preview`, {
    method: "POST",
  });
  const body = (await res.json().catch(() => null)) as
    | { ok?: boolean; previewed?: boolean; previewedAt?: string | null; error?: string }
    | null;
  if (!res.ok || !body?.ok) {
    throw new Error(body?.error ?? "preview_failed");
  }
  return { previewed: true, previewedAt: body.previewedAt ?? null };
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

export interface FetchTrackCommentsOptions {
  limit?: number;
  offset?: number;
}

/** Lists real persisted comments on a visible track (public; `mine` set when signed in). */
export async function fetchTrackComments(
  trackId: string,
  opts: FetchTrackCommentsOptions = {}
): Promise<TrackCommentListPage> {
  const qs = new URLSearchParams();
  if (opts.limit !== undefined) qs.set("limit", String(opts.limit));
  if (opts.offset !== undefined) qs.set("offset", String(opts.offset));
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  const res = await request(
    `/api/tracks/${encodeURIComponent(trackId)}/comments${suffix}`,
    { method: "GET" }
  );
  const body = (await res.json().catch(() => null)) as {
    error?: string;
    comments?: TrackCommentItem[];
    total?: number;
    limit?: number;
    offset?: number;
    hasMore?: boolean;
  } | null;
  if (!res.ok || !body?.comments) {
    throw new Error(body?.error ?? "comments_unavailable");
  }
  const items = body.comments;
  return {
    items,
    total: body.total ?? items.length,
    limit: body.limit ?? items.length,
    offset: body.offset ?? opts.offset ?? 0,
    hasMore: Boolean(body.hasMore),
  };
}

/**
 * Posts a comment to a visible track. Throws `Error(code)` with codes:
 * `sign_in_required`, `invalid_comment`, `comment_too_long`,
 * `comment_rate_limited`, `track_not_found`.
 */
export async function createTrackComment(
  trackId: string,
  text: string
): Promise<TrackCommentItem> {
  const res = await request(`/api/tracks/${encodeURIComponent(trackId)}/comments`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content: text }),
  });
  const body = (await res.json().catch(() => null)) as {
    error?: string;
    comment?: TrackCommentItem;
  } | null;
  if (res.status === 401) throw new Error("sign_in_required");
  if (!res.ok || !body?.comment) throw new Error(body?.error ?? "comment_failed");
  return body.comment;
}

/**
 * Sets or toggles follow on a track's author (`follow` omitted = atomic toggle).
 * Throws `Error(code)` with `sign_in_required`, `cannot_follow_self`, `track_not_found`.
 */
export async function setTrackFollow(
  trackId: string,
  follow?: boolean
): Promise<FollowAuthorResult> {
  const res = await request(`/api/tracks/${encodeURIComponent(trackId)}/follow`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(follow === undefined ? {} : { follow }),
  });
  const body = (await res.json().catch(() => null)) as
    | (Partial<FollowAuthorResult> & { error?: string })
    | null;
  if (res.status === 401) throw new Error("sign_in_required");
  if (!res.ok || typeof body?.followed !== "boolean") {
    throw new Error(body?.error ?? "follow_failed");
  }
  return {
    followed: body.followed,
    authorId: body.authorId ?? "",
    trackArtist: body.trackArtist ?? "",
    changed: Boolean(body.changed),
  };
}

/** Convenience wrapper for toggling author follow from a track id. */
export function toggleTrackFollow(trackId: string): Promise<FollowAuthorResult> {
  return setTrackFollow(trackId);
}

/** Returns author `userId`s followed by the signed-in viewer (for hydrating follow UI). */
export async function fetchMyFollows(): Promise<string[]> {
  const res = await request("/api/me/follows", { method: "GET" });
  if (res.status === 401) throw new Error("sign_in_required");
  if (!res.ok) throw new Error("follows_unavailable");
  const body = (await res.json()) as { ok: boolean; authorIds?: string[] };
  return body.authorIds ?? [];
}

export interface MyTracksWithStats {
  tracks: TrackWithPlayback[];
  stats: { tracks: number; likes: number; plays: number };
}

/** Fetches the user's tracks plus unbounded aggregate stats (not capped at 100 rows). */
export async function fetchMyTracksWithStats(): Promise<MyTracksWithStats> {
  const res = await request("/api/me/tracks", { method: "GET" });
  if (res.status === 401) throw new Error("sign_in_required");
  if (!res.ok) throw new Error("tracks_unavailable");
  const body = (await res.json()) as {
    ok: boolean;
    tracks: TrackWithPlayback[];
    stats?: { tracks: number; likes: number; plays: number };
  };
  const tracks = body.tracks ?? [];
  return {
    tracks,
    stats: body.stats ?? {
      tracks: tracks.length,
      likes: tracks.reduce((sum, t) => sum + (t.likesCount ?? 0), 0),
      plays: tracks.reduce((sum, t) => sum + (t.playsCount ?? 0), 0),
    },
  };
}
