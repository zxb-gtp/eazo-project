/**
 * Demo-only in-memory store for tracks created during the local preview session.
 * Mirrors the reference single-page Demo: generated tracks are saved to "我的"
 * immediately (private), can be previewed/published, survive client-side route
 * navigation, and reset on a hard page reload.
 */
"use client";

import type { DemoTrack } from "@/lib/tracks/demo-track";
import { templateIdFor } from "@/lib/game/templates";

export const CUSTOM_TRACK_PREFIX = "t-custom-";

let customTracks: DemoTrack[] = [];
let overrides: Record<string, Partial<DemoTrack>> = {};
const listeners = new Set<() => void>();

function emit() {
  for (const fn of listeners) fn();
}

export function applyDemoOverride(track: DemoTrack): DemoTrack {
  const ov = overrides[track.id];
  return ov ? { ...track, ...ov } : track;
}

/** Patch a demo-session track: generated tracks live in the store; sample tracks keep a UI override. */
export function patchDemoTrack(id: string, patch: Partial<DemoTrack>): DemoTrack | null {
  if (customTracks.some((t) => t.id === id)) return patchCustomTrack(id, patch);
  const base = overrides[id] || {};
  overrides = { ...overrides, [id]: { ...base, ...patch } };
  emit();
  return null;
}

export function resetDemoSessionStore(): void {
  customTracks = [];
  overrides = {};
  emit();
}

export function isCustomTrackId(id: string | null | undefined): boolean {
  if (!id) return false;
  return id.startsWith(CUSTOM_TRACK_PREFIX) || customTracks.some((t) => t.id === id);
}

export function listCustomTracks(): DemoTrack[] {
  return customTracks.map((t) => ({ ...t }));
}

export function getCustomTrack(id: string): DemoTrack | null {
  const hit = customTracks.find((t) => t.id === id);
  return hit ? { ...hit } : null;
}

export function upsertCustomTrack(track: DemoTrack): void {
  const idx = customTracks.findIndex((t) => t.id === track.id);
  const next = { ...track };
  if (idx >= 0) {
    customTracks = customTracks.map((t, i) => (i === idx ? next : t));
  } else {
    customTracks = [next, ...customTracks];
  }
  emit();
}

export function patchCustomTrack(id: string, patch: Partial<DemoTrack>): DemoTrack | null {
  let updated: DemoTrack | null = null;
  customTracks = customTracks.map((t) => {
    if (t.id !== id) return t;
    updated = { ...t, ...patch };
    return updated;
  });
  if (updated) emit();
  return updated;
}

export function subscribeCustomTracks(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Build the `/play/preview?...` URL used by the in-memory Rhythm Game handoff. */
export function buildPlayPreviewUrl(track: DemoTrack): string {
  const sp = new URLSearchParams({
    title: track.title.slice(0, 40),
    artist: track.artist,
    bpm: String(track.bpm),
    difficulty: String(track.difficulty),
    coverSeed: String(track.coverSeed),
    chartSeed: String(track.chartSeed),
    sourceType: track.audioSource === "imported" ? "imported" : "generated",
    audioSource: track.audioSource,
    durationMs: String(track.durationMs),
    tpl: templateIdFor(track.mode, track.mode === "lane" ? track.lanes : 0, track.noteStyle),
  });
  if (track.hasVocals) {
    sp.set("hasVocals", "1");
    if (track.lyrics?.length) sp.set("lyrics", track.lyrics.map((l) => l.text).join("\n"));
    if (track.lyricSource === "user" || track.lyricSource === "ai") sp.set("lyricSource", track.lyricSource);
    if (track.lyricEdited) sp.set("lyricEdited", "1");
  }
  if (track.audioSource === "imported") {
    sp.set("phaseSec", String(track.phaseSec ?? 0));
  }
  return `/play/preview?${sp.toString()}`;
}
