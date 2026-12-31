import { request } from "./request";
import type { TrackWithLike } from "@/lib/db/queries/tracks";
import type { Track } from "@/lib/db/schema/tracks";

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

export async function fetchTracks(limit = 50): Promise<TrackWithLike[]> {
  const res = await request(`/api/tracks?limit=${limit}`, { method: "GET" });
  if (!res.ok) throw new Error("feed_unavailable");
  const body = (await res.json()) as { ok: boolean; tracks: TrackWithLike[] };
  return body.tracks;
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
