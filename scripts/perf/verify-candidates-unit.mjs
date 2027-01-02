/**
 * Runs unit/contract tests for candidate overlays inside isolated candidate source trees
 * (%TEMP%\neon-perf-test-<axis>) so cwd tsconfig.json `@/` resolves to candidate src and relative
 * imports resolve inside candidate src. Project src is never touched.
 */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { createCandDir } from "./make-cand-dir.mjs";
import { PROJECT_ROOT, PERF_DB_URL, STUB_BASE, RESULTS_DIR } from "./lib-perf.mjs";

function runNodeTests(dir, testFiles, envExtra = {}) {
  const env = { ...process.env, TSX_TSCONFIG_PATH: path.join(dir, "tsconfig.json"), EAZO_LOCAL_PREVIEW_MOCK: "0", ...envExtra };
  delete env.NODE_OPTIONS;
  const r = spawnSync(process.execPath, ["--import", "tsx", "--test", ...testFiles], {
    cwd: dir,
    env,
    encoding: "utf8",
    timeout: 180000,
  });
  return { code: r.status, stdout: r.stdout || "", stderr: r.stderr || "" };
}

const customTests = {
  "c1-gen-audio-cache": {
    files: ["src/lib/music/signed-url-cache.test.ts", "src/lib/music/generation-service.test.ts"],
    code: `import test from "node:test";
import assert from "node:assert/strict";
import { getGenerationService } from "./src/lib/music/generation-runtime.ts";
import { SignedUrlCache } from "./src/lib/music/signed-url-cache.ts";

test("C1: getGenerationService returns distinct services sharing one module-level SignedUrlCache", () => {
  const env = {
    DASHSCOPE_API_KEY: "perf-test-key",
    HAPPYSHRIMP_ENABLED: "1",
    HAPPYSHRIMP_ALLOW_DEV_CALLS: "1",
    HAPPYSHRIMP_WORKSPACE_ID: "ws-perf-test",
    HAPPYSHRIMP_BASE_URL: "${STUB_BASE}",
    AUDIO_STORAGE_DRIVER: "eazo",
    EAZO_PLATFORM_API_BASE: "${STUB_BASE}",
    DATABASE_URL: "${PERF_DB_URL}",
    EAZO_LOCAL_PREVIEW_MOCK: "0",
  };
  const s1 = getGenerationService(env);
  const s2 = getGenerationService(env);
  assert.notEqual(s1, s2, "service instances still per-call");
  const c1 = s1.signedUrlCache;
  const c2 = s2.signedUrlCache;
  assert.ok(c1 instanceof SignedUrlCache);
  assert.equal(c1, c2, "signedUrlCache MUST be shared across instances");
});
`,
  },

  "c2-playback-url-cache": {
    files: ["src/lib/music/playback.test.ts", "src/lib/music/signed-url-cache.test.ts"],
    code: `import test from "node:test";
import assert from "node:assert/strict";
import { resolveTrackPlayback, sharedPlaybackSignedUrlCache } from "./src/lib/music/playback.ts";
import { SignedUrlCache } from "./src/lib/music/signed-url-cache.ts";
import fs from "node:fs";

test("C2: with signedUrlCache repeated same key signs once, errors uncached, non-AI bypasses cache", async () => {
  const cache = new SignedUrlCache({ maxEntries: 10 });
  let calls = 0;
  let failNext = false;
  const storage = {
    getSignedUrl: async (key, ttl) => {
      calls++;
      if (failNext) throw new Error("boom");
      return "https://cdn.example/" + key + "?ttl=" + ttl;
    },
  };
  const deps = { storage, ttlSec: 900, signedUrlCache: cache };

  // Non-AI and missing key / null storage never touch cache or storage
  const rLocal = await resolveTrackPlayback({ audioSource: "local_synth", audioStorageKey: "k1" }, deps);
  assert.deepEqual(rLocal, { audioSource: "local_synth", audioUrl: null, audioFallback: false, degradeReason: null });
  const rMissing = await resolveTrackPlayback({ audioSource: "ai", audioStorageKey: "  " }, deps);
  assert.equal(rMissing.degradeReason, "missing_storage_key");
  const rNoStorage = await resolveTrackPlayback({ audioSource: "ai", audioStorageKey: "k1" }, { ...deps, storage: null });
  assert.equal(rNoStorage.degradeReason, "storage_not_configured");
  assert.equal(calls, 0, "non-AI / invalid inputs must not call storage");

  const a1 = await resolveTrackPlayback({ audioSource: "ai", audioStorageKey: "k1" }, deps);
  const a2 = await resolveTrackPlayback({ audioSource: "ai", audioStorageKey: "k1" }, deps);
  assert.equal(calls, 1, "second call for same key must be cache hit");
  assert.deepEqual(a1, a2);
  assert.deepEqual(a1, { audioSource: "ai", audioUrl: "https://cdn.example/k1?ttl=900", audioFallback: false, degradeReason: null });

  // Error not cached: first fails, second retries and succeeds
  failNext = true;
  let errCount = 0;
  const rFail = await resolveTrackPlayback({ audioSource: "ai", audioStorageKey: "errKey" }, { ...deps, onSignedUrlError: () => { errCount++; } });
  failNext = false;
  const rRetry = await resolveTrackPlayback({ audioSource: "ai", audioStorageKey: "errKey" }, { ...deps, onSignedUrlError: () => { errCount++; } });
  assert.equal(rFail.degradeReason, "signed_url_failed");
  assert.equal(rFail.audioFallback, true);
  assert.equal(rRetry.audioUrl, "https://cdn.example/errKey?ttl=900");
  assert.equal(errCount, 1);
  assert.equal(calls, 3); // 1 successful sign for k1 + 2 for errKey (1 failed + 1 successful retry)

  // Cold boundary measurement: 100 distinct keys on a cold shared cache still sign 100 times
  let coldCalls = 0;
  const coldStorage = { getSignedUrl: async (key) => { coldCalls++; return "https://cdn.example/" + key; } };
  const coldCache = new SignedUrlCache({ maxEntries: 500 });
  for (let i = 0; i < 100; i++) {
    await resolveTrackPlayback({ audioSource: "ai", audioStorageKey: "cold-" + i }, { storage: coldStorage, ttlSec: 900, signedUrlCache: coldCache });
  }
  fs.writeFileSync(process.env.C2_BOUNDARY_OUT, JSON.stringify({
    distinctKeysRequested: 100,
    storageGetSignedUrlCalls: coldCalls,
    secondPassColdKeysHitsStillCached: await (async () => {
      let secondPassCalls = 0;
      for (let i = 0; i < 100; i++) {
        await resolveTrackPlayback({ audioSource: "ai", audioStorageKey: "cold-" + i }, { storage: { getSignedUrl: async () => { secondPassCalls++; return "x"; } }, ttlSec: 900, signedUrlCache: coldCache });
      }
      return secondPassCalls;
    })(),
  }, null, 2));
  assert.equal(coldCalls, 100, "100 distinct cold keys MUST require 100 signed URL resolutions (no cold-start gain)");
});

test("C2: sharedPlaybackSignedUrlCache export is a SignedUrlCache instance", () => {
  assert.ok(sharedPlaybackSignedUrlCache instanceof SignedUrlCache);
});
`,
  },

  "f2-overlay-wav-cache": {
    files: [],
    code: `import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { WavPreviewCache } from "./src/lib/game/wav-preview-cache.ts";
import { renderDeterministicSynth, encodeWav16Bit } from "./src/lib/game/synth-render.ts";

function realRender(p) {
  const pcm = renderDeterministicSynth({ bpm: p.bpm, seed: p.seed, durationSec: p.durationSec, sampleRate: p.sampleRate });
  return encodeWav16Bit(pcm.left, pcm.right, pcm.sampleRate);
}
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");

test("F2: cache hit skips render, output byte-identical to fresh render, key covers all params (mutant key rejected)", () => {
  const cache = new WavPreviewCache({ maxEntries: 3, maxTotalBytes: 16 * 1024 * 1024 });
  const base = { bpm: 110, seed: 42, durationSec: 12, sampleRate: 22050 };
  const expected = realRender(base);
  let renderCalls = 0;
  const r1 = cache.getOrRender(base, () => { renderCalls++; return realRender(base); });
  const r2 = cache.getOrRender(base, () => { renderCalls++; return realRender({ ...base, bpm: 999 }); });
  assert.equal(renderCalls, 1, "second open must skip render callback");
  assert.equal(r1, r2);
  assert.equal(Buffer.compare(Buffer.from(r1), Buffer.from(expected)), 0, "cached WAV bytes must equal fresh render byte-for-byte");

  // Each parameter change MUST miss cache
  for (const patch of [{ bpm: 111 }, { seed: 43 }, { durationSec: 13 }, { sampleRate: 44100 }]) {
    const before = renderCalls;
    cache.getOrRender({ ...base, ...patch }, () => { renderCalls++; return realRender({ ...base, ...patch }); });
    assert.equal(renderCalls, before + 1, "param change " + JSON.stringify(patch) + " MUST be cache miss");
  }

  // Mutant self-check: a buggy cache omitting seed from key would wrongly hit for seed+1
  const badKeyOf = (k) => k.bpm + "|" + k.durationSec + "|" + k.sampleRate;
  assert.notEqual(WavPreviewCache.keyOf(base), WavPreviewCache.keyOf({ ...base, seed: 43 }));
  assert.equal(badKeyOf(base), badKeyOf({ ...base, seed: 43 }), "mutant key omits seed (sensitivity premise)");
});

test("F2: LRU eviction respects maxEntries & maxTotalBytes and evicted re-render is byte-identical", () => {
  const maxBytes = 16 * 1024 * 1024;
  const cache = new WavPreviewCache({ maxEntries: 3, maxTotalBytes: maxBytes });
  const hashes = new Map();
  for (let i = 0; i < 10; i++) {
    const p = { bpm: 100 + i, seed: 1000 + i, durationSec: 12, sampleRate: 22050 };
    const out = cache.getOrRender(p, () => realRender(p));
    hashes.set(i, sha(out));
    const st = cache.getStats();
    assert.ok(st.entries <= 3, "entries never exceeds maxEntries=3 (got " + st.entries + ")");
    assert.ok(st.totalBytes <= maxBytes, "totalBytes never exceeds 16 MiB");
  }
  // Re-request ALL 10 keys after eviction: byte hash must match first render every time
  for (let i = 0; i < 10; i++) {
    const p = { bpm: 100 + i, seed: 1000 + i, durationSec: 12, sampleRate: 22050 };
    const out = cache.getOrRender(p, () => realRender(p));
    assert.equal(sha(out), hashes.get(i), "evicted+recomputed WAV must be byte-identical to original");
  }

  // Tight byte budget: single item larger than budget is never cached and never breaks
  const tinyBudget = new WavPreviewCache({ maxEntries: 5, maxTotalBytes: 1000 });
  const p = { bpm: 120, seed: 7, durationSec: 1, sampleRate: 22050 };
  let tinyCalls = 0;
  const rA = tinyBudget.getOrRender(p, () => { tinyCalls++; return realRender(p); });
  tinyBudget.getOrRender(p, () => { tinyCalls++; return rA; });
  assert.equal(tinyCalls, 2, "oversized item (vs tiny budget) must not be cached");
  assert.equal(tinyBudget.getStats().entries, 0);
});
`,
  },

  "f3-bpm-worker": {
    files: ["src/lib/game/bpm-phase.test.ts", "src/lib/game/chart-generator.test.ts"],
    code: `import test from "node:test";
import assert from "node:assert/strict";
import { analyzeTempo, extractMono } from "./src/lib/game/bpm.ts";
import { analyzeTempoAsync } from "./src/lib/game/bpm-async.ts";

function makeAudioBufferLike({ bpm, sampleRate, seconds, channels = 2, invertCh1 = false, noise = 0.05 }) {
  const len = Math.floor(sampleRate * seconds);
  const ch = Array.from({ length: channels }, () => new Float32Array(len));
  const period = sampleRate * (60 / bpm);
  let s = 1234567;
  const rand = () => { s = (s * 1664525 + 1013904223) >>> 0; return (s / 4294967296) * 2 - 1; };
  for (let i = 0; i < len; i++) {
    const ph = (i % period) / sampleRate;
    const hit = Math.sin(2 * Math.PI * 95 * ph) * Math.exp(-ph / 0.035);
    for (let c = 0; c < channels; c++) {
      const sign = invertCh1 && c === 1 ? -1 : 1;
      ch[c][i] = sign * hit * (c === 0 ? 0.9 : 0.75) + rand() * noise;
    }
  }
  return {
    sampleRate, length: len, numberOfChannels: channels,
    getChannelData: (c) => ch[c],
  };
}

test("F3: worker computation (extractMono + analyzeTempo(mono, sr)) is deepStrictEqual to main-thread analyzeTempo(buf)", () => {
  const cases = [
    makeAudioBufferLike({ bpm: 120, sampleRate: 44100, seconds: 20, channels: 2 }),
    makeAudioBufferLike({ bpm: 128, sampleRate: 44100, seconds: 24, channels: 2 }),
    makeAudioBufferLike({ bpm: 96, sampleRate: 22050, seconds: 18, channels: 2 }),
    makeAudioBufferLike({ bpm: 140, sampleRate: 48000, seconds: 12, channels: 3 }),
    makeAudioBufferLike({ bpm: 110, sampleRate: 22050, seconds: 16, channels: 1, noise: 0.2 }),
    // Silence -> estimated
    { sampleRate: 22050, length: 44100 * 3, numberOfChannels: 2, getChannelData: () => new Float32Array(44100 * 3) },
  ];
  for (let i = 0; i < cases.length; i++) {
    const buf = cases[i];
    const direct = analyzeTempo(buf);
    const { mono, sampleRate } = extractMono(buf);
    const inWorker = analyzeTempo(mono, sampleRate);
    assert.deepEqual(inWorker, direct, "worker result must equal main-thread result for case " + i);
  }
  assert.equal(analyzeTempo(cases[0]).bpm, 120, "120 BPM click track detected as 120");
});

test("F3: analyzeTempoAsync returns exact result in Node sync fallback and simulated async Worker mode", async () => {
  const buf = makeAudioBufferLike({ bpm: 128, sampleRate: 22050, seconds: 12, channels: 2 });
  const expected = analyzeTempo(buf);
  // Node has no Web Worker global -> fallback path
  const rFallback = await analyzeTempoAsync(buf);
  assert.deepEqual(rFallback, expected, "fallback path deep-equal to sync analyzeTempo");

  // Float32Array source fallback path
  const mono = extractMono(buf).mono;
  const rFloat = await analyzeTempoAsync(mono, 22050);
  assert.deepEqual(rFloat, analyzeTempo(mono, 22050));

  // Simulate real async Worker global (runs exact worker message handler asynchronously)
  class SimWorker {
    constructor() { this.listeners = []; }
    addEventListener(type, fn) { if (type === "message") this.listeners.push(fn); }
    postMessage(msg) {
      setTimeout(() => {
        const result = analyzeTempo(msg.mono, msg.sampleRate);
        for (const fn of this.listeners) fn({ data: { id: msg.id, ok: true, result } });
      }, 5);
    }
    terminate() {}
  }
  const prevWorker = globalThis.Worker;
  globalThis.Worker = SimWorker;
  try {
    const mod = await import("./src/lib/game/bpm-async.ts?freshworker=1");
    const rAsync = await mod.analyzeTempoAsync(buf);
    assert.deepEqual(rAsync, expected, "async Worker round-trip returns exact analyzeTempo object");
  } finally {
    if (prevWorker === undefined) delete globalThis.Worker;
    else globalThis.Worker = prevWorker;
  }
});
`,
  },

  "f4-feed-progressive": {
    files: ["src/lib/community/feed-query.test.ts"],
    code: `import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
test("F4: feed.tsx progressive logic preserves full final applyTracks and loadError guard on first-page failure", () => {
  const src = fs.readFileSync(new URL("./src/components/community/feed.tsx", import.meta.url), "utf8");
  assert.ok(src.includes("applyTracksState(next);"), "final full pool applied after background completion");
  assert.ok(src.includes("if (initial && !firstPageShown) setLoadError(true);"), "first-page failure still sets loadError");
  assert.ok(src.includes("for (let page = 0; page < 5; page++)"), "still loads up to 5 pages");
  assert.ok(src.includes("if (!res.hasMore || !res.nextCursor) break;"), "stops early when feed has fewer pages");
});
`,
  },
};

// Also include F1 synth-render.test.ts
const extraProjectTests = {
  "f1-synth-invariants": ["src/lib/game/synth-render.test.ts"],
  "c3-tracks-count-parallel": ["src/lib/community/feed-query.test.ts"],
};

const summary = {};
const selectedAxes = process.argv.includes("--axis")
  ? [process.argv[process.argv.indexOf("--axis") + 1]]
  : Object.keys({ ...customTests, ...extraProjectTests });

for (const axis of selectedAxes) {
  const outDir = path.join(os.tmpdir(), `neon-perf-test-${axis}`);
  const { dir } = createCandDir(axis, outDir);
  const testFile = `verify-${axis}.test.mts`;
  const cTest = customTests[axis] || { files: [], code: `import test from "node:test"; import assert from "node:assert/strict"; test("smoke", () => assert.ok(true));` };
  fs.writeFileSync(path.join(dir, testFile), cTest.code, "utf8");
  const files = [...new Set([...(cTest.files || []), ...(extraProjectTests[axis] || []), testFile])];
  const envExtra = {};
  if (axis === "c2-playback-url-cache") envExtra.C2_BOUNDARY_OUT = path.join(RESULTS_DIR, "c2-cold-boundary.json");
  const r = runNodeTests(dir, files, envExtra);
  const tail = (r.stdout + "\n" + r.stderr).split(/\r?\n/).filter((l) => l.startsWith("#") || l.includes("fail") || l.includes("not ok") || l.includes("Error")).slice(0, 40);
  summary[axis] = { pass: r.code === 0, code: r.code, testFiles: files, dir, tail };
  console.log(`\n[unit:${axis}] exit=${r.code} files=${files.length}`);
  console.log(tail.slice(-20).join("\n"));
}

fs.writeFileSync(path.join(RESULTS_DIR, "candidate-unit-summary.json"), JSON.stringify({ capturedAt: new Date().toISOString(), results: summary }, null, 2));
const allPass = Object.values(summary).every((s) => s.pass);
console.log(`\nUNIT SUMMARY allPass=${allPass}`);
if (!allPass) process.exitCode = 1;
