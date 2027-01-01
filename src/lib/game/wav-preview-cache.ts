/**
 * Bounded in-memory LRU cache for deterministic local_synth preview WAV bytes.
 * - Key covers every input that affects renderDeterministicSynth in overlay playback
 *   (bpm, seed, durationSec, sampleRate; templateId is intentionally not passed by overlay).
 * - Returned Uint8Array is immutable by contract: pass to Blob (which snapshots bytes), never mutate.
 * - Memory is bounded by BOTH maxEntries and maxTotalBytes (defaults: 3 entries, 16 MiB).
 */

export interface SynthWavPreviewKey {
  bpm: number;
  seed: number;
  durationSec: number;
  sampleRate: number;
}

export interface WavPreviewCacheOptions {
  maxEntries?: number;
  maxTotalBytes?: number;
}

export class WavPreviewCache {
  private readonly maxEntries: number;
  private readonly maxTotalBytes: number;
  private readonly entries = new Map<string, Uint8Array>();
  private totalBytes = 0;

  constructor(options: WavPreviewCacheOptions = {}) {
    this.maxEntries = Math.max(1, Math.floor(options.maxEntries ?? 3));
    this.maxTotalBytes = Math.max(1, Math.floor(options.maxTotalBytes ?? 16 * 1024 * 1024));
  }

  static keyOf(key: SynthWavPreviewKey): string {
    return `${key.bpm}|${key.seed}|${key.durationSec}|${key.sampleRate}`;
  }

  getStats(): { entries: number; totalBytes: number } {
    return { entries: this.entries.size, totalBytes: this.totalBytes };
  }

  clear(): void {
    this.entries.clear();
    this.totalBytes = 0;
  }

  getOrRender(key: SynthWavPreviewKey, render: () => Uint8Array): Uint8Array {
    const mapKey = WavPreviewCache.keyOf(key);
    const hit = this.entries.get(mapKey);
    if (hit) {
      // Move to most-recent position in LRU order
      this.entries.delete(mapKey);
      this.entries.set(mapKey, hit);
      return hit;
    }
    const wav = render();
    if (wav.byteLength > this.maxTotalBytes) {
      // Oversized item is returned uncached so it never blows the memory budget.
      return wav;
    }
    while (
      this.entries.size > 0 &&
      (this.entries.size >= this.maxEntries || this.totalBytes + wav.byteLength > this.maxTotalBytes)
    ) {
      const oldestKey = this.entries.keys().next().value as string | undefined;
      if (oldestKey === undefined) break;
      const oldest = this.entries.get(oldestKey);
      this.entries.delete(oldestKey);
      if (oldest) this.totalBytes -= oldest.byteLength;
    }
    this.entries.set(mapKey, wav);
    this.totalBytes += wav.byteLength;
    return wav;
  }
}

const sharedInstance = new WavPreviewCache({ maxEntries: 3, maxTotalBytes: 16 * 1024 * 1024 });

export function getSharedWavPreviewCache(): WavPreviewCache {
  return sharedInstance;
}
