import type { AudioStorage } from "./audio-storage";
import { SignedUrlCache } from "./signed-url-cache";

/** Shared signed-URL cache for track playback resolution across server requests. */
export const sharedPlaybackSignedUrlCache = new SignedUrlCache({ maxEntries: 500 });

export type PlaybackAudioSource = "local_synth" | "ai" | "imported";

/** Why an AI track could not resolve a playable URL and must fall back to local synth. */
export type PlaybackDegradeReason =
  | "missing_storage_key"
  | "storage_not_configured"
  | "signed_url_failed";

export interface TrackPlaybackInput {
  audioSource: PlaybackAudioSource;
  audioStorageKey?: string | null;
}

export interface TrackPlaybackResolution {
  /**
   * Kept as "ai" for degraded tracks: the AI badge is an origin label (可信标识),
   * not a claim about which audio is currently playing.
   */
  audioSource: PlaybackAudioSource;
  audioUrl: string | null;
  /** True when the client should play local synth instead of the AI audio. */
  audioFallback: boolean;
  degradeReason: PlaybackDegradeReason | null;
}

/**
 * Resolves what `/play/[id]` passes to the client for a track:
 * - non-AI tracks never need a signed URL;
 * - AI tracks try a signed URL (cached upstream by SignedUrlCache for API use);
 * - any failure (no storage key / storage not configured / getSignedUrl throws)
 *   degrades to local synth playback instead of failing the load screen.
 */
export async function resolveTrackPlayback(
  input: TrackPlaybackInput,
  deps: {
    storage: AudioStorage | null;
    ttlSec: number;
    signedUrlCache?: SignedUrlCache;
    onSignedUrlError?: (error: unknown) => void;
  }
): Promise<TrackPlaybackResolution> {
  if (input.audioSource !== "ai") {
    return {
      audioSource: input.audioSource,
      audioUrl: null,
      audioFallback: false,
      degradeReason: null,
    };
  }
  const storageKey = (input.audioStorageKey ?? "").trim();
  if (!storageKey) {
    return {
      audioSource: "ai",
      audioUrl: null,
      audioFallback: true,
      degradeReason: "missing_storage_key",
    };
  }
  if (!deps.storage) {
    return {
      audioSource: "ai",
      audioUrl: null,
      audioFallback: true,
      degradeReason: "storage_not_configured",
    };
  }
  try {
    const url = deps.signedUrlCache
      ? (await deps.signedUrlCache.getOrCreate(storageKey, deps.ttlSec, () => deps.storage!.getSignedUrl(storageKey, deps.ttlSec))).url
      : await deps.storage.getSignedUrl(storageKey, deps.ttlSec);
    if (!url) throw new Error("empty_signed_url");
    return { audioSource: "ai", audioUrl: url, audioFallback: false, degradeReason: null };
  } catch (error) {
    deps.onSignedUrlError?.(error);
    return {
      audioSource: "ai",
      audioUrl: null,
      audioFallback: true,
      degradeReason: "signed_url_failed",
    };
  }
}
