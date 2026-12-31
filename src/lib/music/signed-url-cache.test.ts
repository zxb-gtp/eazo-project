import test from "node:test";
import assert from "node:assert/strict";
import { SIGNED_URL_CACHE_TTL_MS, SignedUrlCache } from "./signed-url-cache";

function makeClock(start = 1_000_000) {
  let nowMs = start;
  return {
    now: () => nowMs,
    advance: (ms: number) => {
      nowMs += ms;
    },
  };
}

test("caches signed URLs within the TTL and reports remaining validity", async () => {
  const clock = makeClock();
  const cache = new SignedUrlCache({ now: clock.now });
  let loads = 0;
  const load = async () => `https://cdn.example.test/a.mp3?sig=${++loads}`;

  const first = await cache.getOrCreate("generation/job-1/audio.mp3", 900, load);
  assert.equal(first.cached, false);
  assert.equal(first.expiresInSec, 900);
  assert.equal(loads, 1);

  clock.advance(60_000);
  const second = await cache.getOrCreate("generation/job-1/audio.mp3", 900, load);
  assert.equal(second.cached, true);
  assert.equal(second.url, first.url);
  assert.equal(second.expiresInSec, 840);
  assert.equal(loads, 1);
});

test("refreshes the URL once the cache TTL elapses", async () => {
  const clock = makeClock();
  const cache = new SignedUrlCache({ now: clock.now });
  let loads = 0;
  const load = async () => `https://cdn.example.test/b.mp3?sig=${++loads}`;

  await cache.getOrCreate("key-b", 900, load);
  clock.advance(SIGNED_URL_CACHE_TTL_MS - 1);
  const stillCached = await cache.getOrCreate("key-b", 900, load);
  assert.equal(stillCached.cached, true);
  assert.equal(loads, 1);

  clock.advance(1);
  const refreshed = await cache.getOrCreate("key-b", 900, load);
  assert.equal(refreshed.cached, false);
  assert.equal(loads, 2);
  assert.notEqual(refreshed.url, stillCached.url);
});

test("coalesces concurrent requests for the same key into one load", async () => {
  const cache = new SignedUrlCache({ now: () => 1_000 });
  let loads = 0;
  let release: (url: string) => void = () => {};
  const gate = new Promise<string>((resolve) => {
    release = resolve;
  });
  const load = () => {
    loads += 1;
    return gate;
  };

  const pendingA = cache.getOrCreate("key-c", 900, load);
  const pendingB = cache.getOrCreate("key-c", 900, load);
  release("https://cdn.example.test/c.mp3");
  const [a, b] = await Promise.all([pendingA, pendingB]);
  assert.equal(loads, 1);
  assert.equal(a.url, b.url);
  assert.equal(a.cached, false);
  assert.equal(b.cached, true);
});

test("does not cache when the requested TTL is too short to be safe", async () => {
  const cache = new SignedUrlCache({ now: () => 1_000 });
  let loads = 0;
  const load = async () => `https://cdn.example.test/short.mp3?sig=${++loads}`;

  await cache.getOrCreate("key-short", 30, load);
  const second = await cache.getOrCreate("key-short", 30, load);
  assert.equal(second.cached, false);
  assert.equal(loads, 2);
});

test("evicts the oldest entry when maxEntries is exceeded", async () => {
  const cache = new SignedUrlCache({ now: () => 1_000, maxEntries: 1 });
  let loads = 0;
  const load = async () => `https://cdn.example.test/evict.mp3?sig=${++loads}`;

  await cache.getOrCreate("key-old", 900, load);
  await cache.getOrCreate("key-new", 900, load);
  const reloaded = await cache.getOrCreate("key-old", 900, load);
  assert.equal(reloaded.cached, false);
  assert.equal(loads, 3);
});

test("a failed load is not cached and can be retried", async () => {
  const cache = new SignedUrlCache({ now: () => 1_000 });
  let attempts = 0;
  const load = async () => {
    attempts += 1;
    if (attempts === 1) throw new Error("storage down");
    return "https://cdn.example.test/retry.mp3";
  };

  await assert.rejects(() => cache.getOrCreate("key-fail", 900, load), /storage down/);
  const ok = await cache.getOrCreate("key-fail", 900, load);
  assert.equal(ok.url, "https://cdn.example.test/retry.mp3");
  assert.equal(attempts, 2);
});
