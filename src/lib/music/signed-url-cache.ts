export const SIGNED_URL_CACHE_TTL_MS = 5 * 60_000;
const SIGNED_URL_EXPIRY_SAFETY_MS = 60_000;
const DEFAULT_MAX_CACHE_ENTRIES = 500;

export interface CachedSignedUrl {
  url: string;
  /** Remaining validity of the returned URL, in seconds. */
  expiresInSec: number;
  /** True when served from cache or coalesced with an in-flight request. */
  cached: boolean;
}

type CacheEntry = {
  url: string;
  cachedUntilMs: number;
  expiresAtMs: number;
};

export interface SignedUrlCacheOptions {
  ttlMs?: number;
  maxEntries?: number;
  now?: () => number;
}

/**
 * Small in-process cache with single-flight for storage signed URLs. Storage
 * credentials (Eazo) or presign lookups are not free, so repeated preview/play
 * requests for the same object reuse a URL until it approaches expiry.
 */
export class SignedUrlCache {
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;
  private readonly entries = new Map<string, CacheEntry>();
  private readonly pending = new Map<string, Promise<CacheEntry>>();

  constructor(options: SignedUrlCacheOptions = {}) {
    this.ttlMs = Math.max(0, options.ttlMs ?? SIGNED_URL_CACHE_TTL_MS);
    this.maxEntries = Math.max(1, options.maxEntries ?? DEFAULT_MAX_CACHE_ENTRIES);
    this.now = options.now ?? (() => Date.now());
  }

  async getOrCreate(
    key: string,
    ttlSec: number,
    load: () => Promise<string>
  ): Promise<CachedSignedUrl> {
    const nowMs = this.now();
    const existing = this.entries.get(key);
    if (existing && nowMs < existing.cachedUntilMs && nowMs < existing.expiresAtMs) {
      return {
        url: existing.url,
        expiresInSec: Math.max(1, Math.floor((existing.expiresAtMs - nowMs) / 1000)),
        cached: true,
      };
    }
    if (existing) this.entries.delete(key);

    let pending = this.pending.get(key);
    const coalesced = pending !== undefined;
    if (!pending) {
      const request = (async (): Promise<CacheEntry> => {
        const url = await load();
        const signedAtMs = this.now();
        const expiresAtMs = signedAtMs + Math.max(1, ttlSec) * 1000;
        const cacheableMs = Math.min(
          this.ttlMs,
          Math.max(0, expiresAtMs - signedAtMs - SIGNED_URL_EXPIRY_SAFETY_MS)
        );
        const entry: CacheEntry = {
          url,
          expiresAtMs,
          cachedUntilMs: signedAtMs + cacheableMs,
        };
        if (cacheableMs > 0) this.store(key, entry);
        return entry;
      })();
      pending = request;
      this.pending.set(key, request);
      void request
        .finally(() => {
          if (this.pending.get(key) === request) this.pending.delete(key);
        })
        .catch(() => {});
    }

    const entry = await pending;
    if (coalesced) {
      const afterMs = this.now();
      return {
        url: entry.url,
        expiresInSec: Math.max(1, Math.floor((entry.expiresAtMs - afterMs) / 1000)),
        cached: true,
      };
    }
    return { url: entry.url, expiresInSec: ttlSec, cached: false };
  }

  clear(): void {
    this.entries.clear();
    this.pending.clear();
  }

  private store(key: string, entry: CacheEntry): void {
    this.entries.delete(key);
    this.entries.set(key, entry);
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }
}
