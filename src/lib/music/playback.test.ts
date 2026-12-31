import test from "node:test";
import assert from "node:assert/strict";
import type { AudioStorage } from "./audio-storage";
import { resolveTrackPlayback } from "./playback";

function fakeStorage(getSignedUrl: AudioStorage["getSignedUrl"]): AudioStorage {
  return {
    putObject: async () => {},
    getSignedUrl,
  };
}

test("resolveTrackPlayback passes non-AI tracks through without touching storage", async () => {
  let calls = 0;
  const storage = fakeStorage(async () => {
    calls += 1;
    return "https://cdn.example/never";
  });
  const local = await resolveTrackPlayback({ audioSource: "local_synth" }, { storage, ttlSec: 900 });
  assert.deepEqual(local, {
    audioSource: "local_synth",
    audioUrl: null,
    audioFallback: false,
    degradeReason: null,
  });
  const imported = await resolveTrackPlayback(
    { audioSource: "imported", audioStorageKey: "generation/x/audio.mp3" },
    { storage, ttlSec: 900 }
  );
  assert.equal(imported.audioSource, "imported");
  assert.equal(imported.audioUrl, null);
  assert.equal(imported.audioFallback, false);
  assert.equal(calls, 0);
});

test("resolveTrackPlayback returns the signed URL for a healthy AI track", async () => {
  const seen: Array<{ key: string; ttlSec?: number }> = [];
  const storage = fakeStorage(async (key, ttlSec) => {
    seen.push({ key, ttlSec });
    return "https://signed.example/audio.mp3?sig=abc";
  });
  const res = await resolveTrackPlayback(
    { audioSource: "ai", audioStorageKey: "generation/job-1/audio.mp3" },
    { storage, ttlSec: 900 }
  );
  assert.deepEqual(res, {
    audioSource: "ai",
    audioUrl: "https://signed.example/audio.mp3?sig=abc",
    audioFallback: false,
    degradeReason: null,
  });
  assert.deepEqual(seen, [{ key: "generation/job-1/audio.mp3", ttlSec: 900 }]);
});

test("resolveTrackPlayback degrades to local synth when the AI track has no storage key", async () => {
  let errors = 0;
  let calls = 0;
  const res = await resolveTrackPlayback(
    { audioSource: "ai", audioStorageKey: "  " },
    {
      storage: fakeStorage(async () => {
        calls += 1;
        return "https://signed.example/audio.mp3";
      }),
      ttlSec: 900,
      onSignedUrlError: () => {
        errors += 1;
      },
    }
  );
  assert.deepEqual(res, {
    audioSource: "ai",
    audioUrl: null,
    audioFallback: true,
    degradeReason: "missing_storage_key",
  });
  assert.equal(calls, 0);
  assert.equal(errors, 0);
});

test("resolveTrackPlayback degrades when audio storage is not configured", async () => {
  const res = await resolveTrackPlayback(
    { audioSource: "ai", audioStorageKey: "generation/job-1/audio.mp3" },
    { storage: null, ttlSec: 900 }
  );
  assert.deepEqual(res, {
    audioSource: "ai",
    audioUrl: null,
    audioFallback: true,
    degradeReason: "storage_not_configured",
  });
});

test("resolveTrackPlayback degrades and reports the error when getSignedUrl throws", async () => {
  const reported: unknown[] = [];
  const failure = new Error("storage_unreachable");
  const res = await resolveTrackPlayback(
    { audioSource: "ai", audioStorageKey: "generation/job-1/audio.mp3" },
    {
      storage: fakeStorage(async () => {
        throw failure;
      }),
      ttlSec: 900,
      onSignedUrlError: (error) => reported.push(error),
    }
  );
  assert.deepEqual(res, {
    audioSource: "ai",
    audioUrl: null,
    audioFallback: true,
    degradeReason: "signed_url_failed",
  });
  assert.deepEqual(reported, [failure]);
});

test("resolveTrackPlayback treats an empty signed URL as a failure and degrades", async () => {
  const res = await resolveTrackPlayback(
    { audioSource: "ai", audioStorageKey: "generation/job-1/audio.mp3" },
    { storage: fakeStorage(async () => ""), ttlSec: 900 }
  );
  assert.equal(res.audioUrl, null);
  assert.equal(res.audioFallback, true);
  assert.equal(res.degradeReason, "signed_url_failed");
});
