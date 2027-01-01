/** Cross-route handoff helpers (Remix card payload, initial Plaza sort). */

import type { FeedSort } from "@/lib/tracks/demo-track";
import type { DemoTrack } from "@/lib/tracks/demo-track";

const REMIX_KEY = "mn:remix-track:v1";
const SORT_KEY = "mn:next-feed-sort:v1";

export function writeRemixHandoff(track: DemoTrack): void {
  try {
    window.sessionStorage.setItem(REMIX_KEY, JSON.stringify(track));
  } catch {
    // ignore storage failures
  }
}

/** Reads and consumes the Remix payload if it matches expectedId (or any when omitted). */
export function takeRemixHandoff(expectedId?: string | null): DemoTrack | null {
  try {
    const raw = window.sessionStorage.getItem(REMIX_KEY);
    if (!raw) return null;
    window.sessionStorage.removeItem(REMIX_KEY);
    const parsed = JSON.parse(raw) as Partial<DemoTrack> | null;
    if (!parsed || typeof parsed.id !== "string" || typeof parsed.title !== "string") return null;
    if (expectedId && parsed.id !== expectedId) return null;
    if (typeof parsed.bpm !== "number" || typeof parsed.mode !== "string") return null;
    return {
      ...(parsed as DemoTrack),
      tags: Array.isArray(parsed.tags) ? parsed.tags : [],
      lanes: Number(parsed.lanes) || 4,
      noteStyle: parsed.noteStyle || "mixed",
      durationMs: Number(parsed.durationMs) || 48000,
      artist: typeof parsed.artist === "string" && parsed.artist ? parsed.artist : "夜行客",
      prompt: typeof parsed.prompt === "string" ? parsed.prompt : "",
      hasVocals: Boolean(parsed.hasVocals),
      lyrics: Array.isArray(parsed.lyrics) ? parsed.lyrics : null,
    };
  } catch {
    return null;
  }
}

export function setNextFeedSort(sort: FeedSort): void {
  try {
    window.sessionStorage.setItem(SORT_KEY, sort);
  } catch {
    // ignore
  }
}

export function consumeNextFeedSort(): FeedSort | null {
  try {
    const v = window.sessionStorage.getItem(SORT_KEY);
    if (v) window.sessionStorage.removeItem(SORT_KEY);
    return v === "latest" || v === "hot" ? v : null;
  } catch {
    return null;
  }
}
