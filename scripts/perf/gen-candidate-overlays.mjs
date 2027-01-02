/**
 * Deterministic single-variable candidate overlay generator.
 * - Always reads original files from PROJECT_ROOT/src (never modifies PROJECT_ROOT/src).
 * - Every replacement asserts exact anchor occurrence count (throws on mismatch).
 * - Writes overlays to scripts/perf/candidates/<axis>/src/... and a unified patch to
 *   scripts/perf/candidates/<axis>.patch (verified with `git apply --check` without applying).
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { PROJECT_ROOT } from "./lib-perf.mjs";

const FROZEN_BASE_DIR = path.join(os.tmpdir(), "neon-perf-base");

export function applyExact(content, oldStr, newStr, expectedCount = 1) {
  const parts = content.split(oldStr);
  const found = parts.length - 1;
  if (found !== expectedCount) {
    throw new Error(`Anchor expected ${expectedCount} occurrence(s), found ${found}: ${JSON.stringify(oldStr.slice(0, 110))}`);
  }
  return parts.join(newStr);
}

function sha256(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function makeUnifiedPatch(relFiles, changedMap) {
  // Build patch via git diff --no-index and rewrite headers to repo-relative a/ b/ paths
  let combined = "";
  const tmpBase = path.join(PROJECT_ROOT, "scripts", "perf", "candidates", "_tmp_patch_orig");
  fs.mkdirSync(tmpBase, { recursive: true });
  try {
    for (const rel of relFiles) {
      const origAbs = path.join(FROZEN_BASE_DIR, rel);
      const isNew = !fs.existsSync(origAbs);
      const tmpOrig = path.join(tmpBase, "orig");
      fs.writeFileSync(tmpOrig, isNew ? "" : fs.readFileSync(origAbs));
      const tmpNew = path.join(tmpBase, "new");
      fs.writeFileSync(tmpNew, changedMap.get(rel));
      const r = spawnSync("git", ["diff", "--no-index", "--no-color", tmpOrig, tmpNew], {
        cwd: PROJECT_ROOT,
        encoding: "utf8",
        maxBuffer: 20 * 1024 * 1024,
      });
      const out = r.stdout || "";
      if (!out.trim()) continue;
      const lines = out.split(/\r?\n/);
      const header = `diff --git a/${rel} b/${rel}\n`;
      const rest = [];
      for (const line of lines) {
        if (line.startsWith("diff --git ")) continue;
        if (line.startsWith("index ")) {
          rest.push(line);
          continue;
        }
        if (line.startsWith("--- ")) {
          rest.push(isNew ? "--- /dev/null" : `--- a/${rel}`);
          continue;
        }
        if (line.startsWith("+++ ")) {
          rest.push(`+++ b/${rel}`);
          continue;
        }
        rest.push(line);
      }
      // Strip trailing empty line duplication safely
      let body = rest.join("\n");
      if (!body.endsWith("\n")) body += "\n";
      if (isNew) {
        body = "new file mode 100644\n" + body;
      }
      combined += header + body;
    }
  } finally {
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }
  return combined;
}

export function generateAllOverlays() {
  const candidatesRoot = path.join(PROJECT_ROOT, "scripts", "perf", "candidates");
  fs.mkdirSync(candidatesRoot, { recursive: true });
  const results = {};

  function buildAxis(axis, spec) {
    const changedMap = new Map();
    const notes = spec.notes || "";
    for (const [rel, fn] of Object.entries(spec.files || {})) {
      const origPath = path.join(FROZEN_BASE_DIR, rel);
      const origRaw = fs.readFileSync(origPath, "utf8");
      const useCrlf = origRaw.includes("\r\n");
      const origText = origRaw.replace(/\r\n/g, "\n");
      const outNormalized = fn(origText);
      const newText = useCrlf ? outNormalized.replace(/\n/g, "\r\n") : outNormalized;
      if (newText === origRaw) throw new Error(`Axis ${axis} file ${rel} produced no change`);
      changedMap.set(rel, newText);
    }
    for (const [rel, content] of Object.entries(spec.newFiles || {})) {
      if (changedMap.has(rel)) throw new Error(`Duplicate file in axis ${axis}: ${rel}`);
      changedMap.set(rel, content.replace(/\r?\n/g, "\n"));
    }

    const axisDir = path.join(candidatesRoot, axis);
    fs.rmSync(axisDir, { recursive: true, force: true });
    const manifestFiles = [];
    for (const [rel, content] of changedMap) {
      const dst = path.join(axisDir, rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.writeFileSync(dst, content, "utf8");
      const origPath = path.join(FROZEN_BASE_DIR, rel);
      manifestFiles.push({
        path: rel,
        status: fs.existsSync(origPath) ? "modified" : "added",
        sha256: sha256(Buffer.from(content, "utf8")),
      });
    }
    const patch = makeUnifiedPatch([...changedMap.keys()], changedMap);
    const patchPath = path.join(candidatesRoot, `${axis}.patch`);
    fs.writeFileSync(patchPath, patch, "utf8");

    // Verify patch applies cleanly against project worktree WITHOUT applying (`git apply --check`)
    let patchCheck = { pass: true, stderr: "" };
    if (patch.trim()) {
      const r = spawnSync("git", ["apply", "--check", "--unsafe-paths", patchPath], {
        cwd: PROJECT_ROOT,
        encoding: "utf8",
      });
      patchCheck = { pass: r.status === 0, stderr: (r.stderr || "").trim() };
      if (!patchCheck.pass) throw new Error(`git apply --check failed for ${axis}: ${patchCheck.stderr}`);
    }

    const manifest = {
      axis,
      baseSnapshotDir: FROZEN_BASE_DIR,
      createdAt: new Date().toISOString(),
      notes,
      files: manifestFiles.sort((a, b) => a.path.localeCompare(b.path)),
      patch: path.relative(PROJECT_ROOT, patchPath).replace(/\\/g, "/"),
      patchSha256: sha256(Buffer.from(patch, "utf8")),
      patchCheck,
    };
    fs.writeFileSync(path.join(axisDir, "manifest.json"), JSON.stringify(manifest, null, 2));
    results[axis] = manifest;
    console.log(`Overlay OK: ${axis} (${manifestFiles.length} files, patch verified)`);
  }

  // 1. C1: share SignedUrlCache across GenerationService instances in getGenerationService
  buildAxis("c1-gen-audio-cache", {
    notes: "Module-level shared SignedUrlCache injected into getGenerationService() (mirrors existing getSharedProviderBreaker precedent). GenerationService default already supports deps.signedUrlCache.",
    files: {
      "src/lib/music/generation-runtime.ts": (s) => {
        let t = applyExact(
          s,
          'import { createSweepThrottle, type SweepThrottle } from "./sweep-scheduler";',
          'import { createSweepThrottle, type SweepThrottle } from "./sweep-scheduler";\nimport { SignedUrlCache } from "./signed-url-cache";'
        );
        t = applyExact(
          t,
          "let sharedCircuitBreaker: { key: string; breaker: PostgresCircuitBreaker } | null = null;",
          "let sharedCircuitBreaker: { key: string; breaker: PostgresCircuitBreaker } | null = null;\nconst sharedSignedUrlCache = new SignedUrlCache();"
        );
        t = applyExact(
          t,
          "    providerBreaker: getSharedProviderBreaker(config),\n    alertNotifier: createCostAlertNotifier({ webhookUrl: env.COST_ALERT_WEBHOOK_URL }),",
          "    providerBreaker: getSharedProviderBreaker(config),\n    signedUrlCache: sharedSignedUrlCache,\n    alertNotifier: createCostAlertNotifier({ webhookUrl: env.COST_ALERT_WEBHOOK_URL }),"
        );
        return t;
      },
    },
  });

  // 2. C2: optional SignedUrlCache in resolveTrackPlayback + shared instance at 3 call sites
  buildAxis("c2-playback-url-cache", {
    notes: "resolveTrackPlayback gains optional deps.signedUrlCache (omitted -> exact legacy behavior so existing unit tests unchanged). Three production call sites pass module-level sharedPlaybackSignedUrlCache.",
    files: {
      "src/lib/music/playback.ts": (s) => {
        let t = applyExact(
          s,
          'import type { AudioStorage } from "./audio-storage";',
          'import type { AudioStorage } from "./audio-storage";\nimport { SignedUrlCache } from "./signed-url-cache";\n\n/** Shared signed-URL cache for track playback resolution across server requests. */\nexport const sharedPlaybackSignedUrlCache = new SignedUrlCache({ maxEntries: 500 });'
        );
        t = applyExact(
          t,
          "    storage: AudioStorage | null;\n    ttlSec: number;\n    onSignedUrlError?: (error: unknown) => void;",
          "    storage: AudioStorage | null;\n    ttlSec: number;\n    signedUrlCache?: SignedUrlCache;\n    onSignedUrlError?: (error: unknown) => void;"
        );
        t = applyExact(
          t,
          "    const url = await deps.storage.getSignedUrl(storageKey, deps.ttlSec);",
          "    const url = deps.signedUrlCache\n      ? (await deps.signedUrlCache.getOrCreate(storageKey, deps.ttlSec, () => deps.storage!.getSignedUrl(storageKey, deps.ttlSec))).url\n      : await deps.storage.getSignedUrl(storageKey, deps.ttlSec);"
        );
        return t;
      },
      "src/app/api/tracks/route.ts": (s) => {
        let t = applyExact(
          s,
          'import { resolveTrackPlayback } from "@/lib/music/playback";',
          'import { resolveTrackPlayback, sharedPlaybackSignedUrlCache } from "@/lib/music/playback";'
        );
        t = applyExact(
          t,
          "{ storage, ttlSec: DEFAULT_SIGNED_URL_TTL_SEC }",
          "{ storage, ttlSec: DEFAULT_SIGNED_URL_TTL_SEC, signedUrlCache: sharedPlaybackSignedUrlCache }"
        );
        return t;
      },
      "src/app/api/tracks/[id]/route.ts": (s) => {
        let t = applyExact(
          s,
          'import { resolveTrackPlayback } from "@/lib/music/playback";',
          'import { resolveTrackPlayback, sharedPlaybackSignedUrlCache } from "@/lib/music/playback";'
        );
        t = applyExact(
          t,
          "      { storage: getAudioStorage(), ttlSec: DEFAULT_SIGNED_URL_TTL_SEC }",
          "      { storage: getAudioStorage(), ttlSec: DEFAULT_SIGNED_URL_TTL_SEC, signedUrlCache: sharedPlaybackSignedUrlCache }"
        );
        return t;
      },
      "src/app/play/[id]/page.tsx": (s) => {
        let t = applyExact(
          s,
          'import { resolveTrackPlayback } from "@/lib/music/playback";',
          'import { resolveTrackPlayback, sharedPlaybackSignedUrlCache } from "@/lib/music/playback";'
        );
        t = applyExact(
          t,
          "      storage: getAudioStorage(),\n      ttlSec: DEFAULT_SIGNED_URL_TTL_SEC,",
          "      storage: getAudioStorage(),\n      ttlSec: DEFAULT_SIGNED_URL_TTL_SEC,\n      signedUrlCache: sharedPlaybackSignedUrlCache,"
        );
        return t;
      },
    },
  });

  // 3. C3: queryTracks parallel count + page rows
  buildAxis("c3-tracks-count-parallel", {
    notes: "Parallelize count(*) and page rows SELECT via Promise.all over postgres.js pool (max 10 connections). No change to WHERE/ORDER BY/cursor/limit/visibility gate.",
    files: {
      "src/lib/db/queries/tracks.ts": (s) => {
        let t = applyExact(
          s,
          "  const [countRow] = await db.select({ value: count() }).from(tracks).where(baseWhere);",
          "  const countQuery = db.select({ value: count() }).from(tracks).where(baseWhere);"
        );
        t = applyExact(
          t,
          "  const rawRows = await db\n    .select(baseSelect)\n    .from(tracks)\n    .where(where)\n    .orderBy(...orderBy)\n    .limit(limit + 1);",
          "  const rowsQuery = db\n    .select(baseSelect)\n    .from(tracks)\n    .where(where)\n    .orderBy(...orderBy)\n    .limit(limit + 1);\n  const [countRows, rawRows] = await Promise.all([countQuery, rowsQuery]);\n  const countRow = countRows[0];"
        );
        return t;
      },
    },
  });

  // 4. F1: bit-exact synth-render invariants (memo midiToHz, per-step pan/twoPiAf, hoisted constants)
  buildAxis("f1-synth-invariants", {
    notes: "Only caches pure midiToHz and per-stepIndex constants (pan, twoPiAf, twoPiAf2) and hoists loop-invariant fadeSamples/arpDecay. Preserves exact FP association (i/sampleRate, t/stepSec, ((2*PI)*af)*at) and returns fresh Float32Arrays per call.",
    files: {
      "src/lib/game/synth-render.ts": (s) => {
        let t = applyExact(
          s,
          "function midiToHz(midi: number): number {\n  return 440 * Math.pow(2, (midi - 69) / 12);\n}",
          "function midiToHz(midi: number): number {\n  return 440 * Math.pow(2, (midi - 69) / 12);\n}\n\n// Pure memoized midiToHz: same midi input returns the exact same IEEE-754 double.\nconst midiHzCache = new Map<number, number>();\nfunction midiToHzCached(midi: number): number {\n  let hz = midiHzCache.get(midi);\n  if (hz === undefined) {\n    hz = midiToHz(midi);\n    midiHzCache.set(midi, hz);\n  }\n  return hz;\n}"
        );
        t = applyExact(
          t,
          "  let noiseIdx = 0;\n  let bassLp = 0;\n\n  for (let i = 0; i < length; i++) {",
          "  let noiseIdx = 0;\n  let bassLp = 0;\n  const fadeSamples = Math.min(0.04 * sampleRate, length / 4);\n  const arpDecay = 0.09 * brightness;\n  let lastStepIndex = -1;\n  let cachedPan = 0.5;\n  let cachedTwoPiAf = 0;\n  let cachedTwoPiAf2 = 0;\n\n  for (let i = 0; i < length; i++) {"
        );
        t = applyExact(
          t,
          "      const bf = midiToHz(chord[0]);",
          "      const bf = midiToHzCached(chord[0]);"
        );
        t = applyExact(
          t,
          "      const af = midiToHz(chord[noteIdx] + 12) * (brightness > 1.2 ? 1 : 1);\n      const at = stepFrac;\n      const aEnv = Math.min(1, at / 0.006) * Math.exp(-at / (0.09 * brightness));\n      const tone =\n        (Math.sin(2 * Math.PI * af * at) * 0.65 + Math.sin(2 * Math.PI * af * 2 * at) * 0.22) * aEnv * 0.14;\n      const pan = 0.5 + 0.35 * Math.sin(stepIndex * 0.9);",
          "      if (stepIndex !== lastStepIndex) {\n        const af = midiToHzCached(chord[noteIdx] + 12) * (brightness > 1.2 ? 1 : 1);\n        cachedTwoPiAf = 2 * Math.PI * af;\n        cachedTwoPiAf2 = 2 * Math.PI * af * 2;\n        cachedPan = 0.5 + 0.35 * Math.sin(stepIndex * 0.9);\n        lastStepIndex = stepIndex;\n      }\n      const at = stepFrac;\n      const aEnv = Math.min(1, at / 0.006) * Math.exp(-at / arpDecay);\n      const tone =\n        (Math.sin(cachedTwoPiAf * at) * 0.65 + Math.sin(cachedTwoPiAf2 * at) * 0.22) * aEnv * 0.14;\n      const pan = cachedPan;"
        );
        t = applyExact(
          t,
          "    // Short 40ms fade-in / fade-out to avoid clicks.\n    const fadeSamples = Math.min(0.04 * sampleRate, length / 4);\n    let fade = 1;",
          "    // Short 40ms fade-in / fade-out to avoid clicks.\n    let fade = 1;"
        );
        return t;
      },
    },
  });

  // 5. F2: WAV preview LRU cache for local_synth overlay playback (max 3 entries / 16 MiB)
  buildAxis("f2-overlay-wav-cache", {
    notes: "Caches encoded WAV bytes for local_synth overlay previews in a bounded LRU (max 3 entries and 16 MiB). Key is exact render input tuple (bpm, seed, durationSec, sampleRate). Never applies to AI tracks without URLs. Blob snapshots immutable WAV bytes.",
    files: {
      "src/components/community/player-overlay.tsx": (s) => {
        let t = applyExact(
          s,
          'import { encodeWav16Bit, renderDeterministicSynth } from "@/lib/game/synth-render";',
          'import { encodeWav16Bit, renderDeterministicSynth } from "@/lib/game/synth-render";\nimport { getSharedWavPreviewCache } from "@/lib/game/wav-preview-cache";'
        );
        t = applyExact(
          t,
          "          const durationSec = Math.min(90, Math.max(10, fallbackDuration));\n          const pcm = renderDeterministicSynth({\n            bpm: track.bpm,\n            seed: track.chartSeed || 1,\n            durationSec,\n            sampleRate: 22050,\n          });\n          const wav = encodeWav16Bit(pcm.left, pcm.right, pcm.sampleRate);\n          const copy = new Uint8Array(wav.byteLength);\n          copy.set(wav);\n          const objectUrl = URL.createObjectURL(new Blob([copy.buffer], { type: \"audio/wav\" }));",
          "          const durationSec = Math.min(90, Math.max(10, fallbackDuration));\n          const wav = getSharedWavPreviewCache().getOrRender(\n            {\n              bpm: track.bpm,\n              seed: track.chartSeed || 1,\n              durationSec,\n              sampleRate: 22050,\n            },\n            () => {\n              const pcm = renderDeterministicSynth({\n                bpm: track.bpm,\n                seed: track.chartSeed || 1,\n                durationSec,\n                sampleRate: 22050,\n              });\n              return encodeWav16Bit(pcm.left, pcm.right, pcm.sampleRate);\n            },\n          );\n          const objectUrl = URL.createObjectURL(new Blob([wav as unknown as BlobPart], { type: \"audio/wav\" }));"
        );
        return t;
      },
    },
    newFiles: {
      "src/lib/game/wav-preview-cache.ts": `/**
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
    return \`\${key.bpm}|\${key.seed}|\${key.durationSec}|\${key.sampleRate}\`;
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
`,
    },
  });

  // 6. F3: analyzeTempo offloaded to Web Worker on rhythm-game (exact same analyzeTempo in worker, main-thread extractMono)
  buildAxis("f3-bpm-worker", {
    notes: "rhythm-game uses analyzeTempoAsync which runs exact extractMono (now exported from bpm.ts, zero code change) on main thread and analyzeTempo(mono, sampleRate) inside a dedicated Worker via transfer; falls back to sync analyzeTempo(source) when Worker unavailable or errors. Two call sites in rhythm-game.tsx await result.",
    files: {
      "src/lib/game/bpm.ts": (s) =>
        applyExact(
          s,
          "function extractMono(source: BpmSource, explicitSampleRate?: number): { mono: Float32Array; sampleRate: number } {",
          "export function extractMono(source: BpmSource, explicitSampleRate?: number): { mono: Float32Array; sampleRate: number } {"
        ),
      "src/components/rhythm/rhythm-game.tsx": (s) => {
        let t = applyExact(
          s,
          'import { analyzeTempo } from "@/lib/game/bpm";',
          'import { analyzeTempoAsync } from "@/lib/game/bpm-async";'
        );
        t = applyExact(
          t,
          "          const ana = analyzeTempo(buf);",
          "          const ana = await analyzeTempoAsync(buf);",
          2
        );
        return t;
      },
    },
    newFiles: {
      "src/lib/game/bpm.worker.ts": `import { analyzeTempo } from "./bpm";

interface BpmWorkerRequest {
  id: number;
  mono: Float32Array;
  sampleRate: number;
}

self.onmessage = (ev: MessageEvent<BpmWorkerRequest>) => {
  const { id, mono, sampleRate } = ev.data;
  try {
    const result = analyzeTempo(mono, sampleRate);
    (self as unknown as { postMessage: (msg: unknown) => void }).postMessage({ id, ok: true, result });
  } catch (error) {
    (self as unknown as { postMessage: (msg: unknown) => void }).postMessage({
      id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
`,
      "src/lib/game/bpm-async.ts": `import { analyzeTempo, extractMono, type AudioBufferLike, type TempoAnalysis } from "./bpm";

type BpmAsyncSource = AudioBufferLike | Float32Array;

interface WorkerLike {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  addEventListener(type: string, listener: (ev: MessageEvent) => void): void;
  terminate(): void;
}

let workerSingleton: WorkerLike | null | undefined;
let nextId = 1;
const pending = new Map<number, { resolve: (r: TempoAnalysis) => void; reject: (err: Error) => void }>();

function getWorker(): WorkerLike | null {
  if (workerSingleton !== undefined) return workerSingleton;
  if (typeof Worker === "undefined") {
    workerSingleton = null;
    return null;
  }
  try {
    const w = new Worker(new URL("./bpm.worker.ts", import.meta.url)) as unknown as WorkerLike;
    w.addEventListener("message", (ev: MessageEvent) => {
      const data = ev.data as { id: number; ok: boolean; result?: TempoAnalysis; error?: string };
      if (!data || typeof data.id !== "number") return;
      const item = pending.get(data.id);
      if (!item) return;
      pending.delete(data.id);
      if (data.ok && data.result) item.resolve(data.result);
      else item.reject(new Error(data.error || "bpm_worker_failed"));
    });
    w.addEventListener("error", () => {
      for (const item of pending.values()) item.reject(new Error("bpm_worker_script_error"));
      pending.clear();
      try { w.terminate(); } catch {}
      workerSingleton = null;
    });
    workerSingleton = w;
    return w;
  } catch {
    workerSingleton = null;
    return null;
  }
}

/**
 * Runs the exact same analyzeTempo computation off the main thread when Worker is available.
 * Mono extraction uses the exported extractMono from bpm.ts, so analyzeTempo(mono, sr) inside the
 * worker receives the identical Float32Array + sampleRate as analyzeTempo(source) on main thread.
 */
export async function analyzeTempoAsync(source: BpmAsyncSource, explicitSampleRate?: number): Promise<TempoAnalysis> {
  const w = getWorker();
  if (!w) {
    return source instanceof Float32Array ? analyzeTempo(source, explicitSampleRate ?? 44100) : analyzeTempo(source);
  }

  const { mono, sampleRate } = extractMono(source, explicitSampleRate);
  const canTransfer = !(source instanceof Float32Array) && mono.byteOffset === 0 && mono.byteLength === mono.buffer.byteLength;

  const id = nextId++;
  return new Promise<TempoAnalysis>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    try {
      if (canTransfer) w.postMessage({ id, mono, sampleRate }, [mono.buffer as ArrayBuffer]);
      else w.postMessage({ id, mono, sampleRate });
    } catch (err) {
      pending.delete(id);
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  }).catch(() => {
    // Fallback uses original source (never the potentially transferred/detached mono buffer).
    return source instanceof Float32Array ? analyzeTempo(source, explicitSampleRate ?? 44100) : analyzeTempo(source);
  });
}
`,
    },
  });

  // 7. F4: progressive first-page feed rendering with full background 5-page pool completion
  buildAxis("f4-feed-progressive", {
    notes: "Fetch same up to 5 cursor-linked pages in exact same order (limit 100, same Map dedup). Page 1 immediately hydrates cards/liked/reported and ends initial skeleton; remaining pages continue sequentially in background and final applyTracks writes the exact same settled tracks/liked/reported/loadError/loading state as baseline. Initial fetch failure keeps identical error state; later-page failure keeps already-shown cards.",
    files: {
      "src/components/community/feed.tsx": (s) => {
        let t = applyExact(
          s,
          `async function loadAllVisibleTracks(): Promise<DemoTrack[]> {
  const collected = new Map<string, DemoTrack>();
  let cursor: string | null = null;
  for (let page = 0; page < 5; page++) {
    const res = await fetchTracksPage({ limit: 100, cursor });
    for (const row of res.tracks) {
      collected.set(row.id, trackToDemoTrack(row));
    }
    if (!res.hasMore || !res.nextCursor) break;
    cursor = res.nextCursor;
  }
  return [...collected.values()];
}`,
          `async function loadAllVisibleTracks(onFirstPage?: (tracks: DemoTrack[]) => void): Promise<DemoTrack[]> {
  const collected = new Map<string, DemoTrack>();
  let cursor: string | null = null;
  for (let page = 0; page < 5; page++) {
    const res = await fetchTracksPage({ limit: 100, cursor });
    for (const row of res.tracks) {
      collected.set(row.id, trackToDemoTrack(row));
    }
    if (page === 0 && onFirstPage) onFirstPage([...collected.values()]);
    if (!res.hasMore || !res.nextCursor) break;
    cursor = res.nextCursor;
  }
  return [...collected.values()];
}`
        );

        const oldRefresh = `    try {
      const next = await loadAllVisibleTracks();
      if (seq !== loadSeq.current) return;
      setTracks(next);
      // Hydrate viewer liked/reported flags from server without clobbering in-flight toggles.
      setLikedIds((prev) => {
        const nextSet = new Set(prev);
        for (const item of next) {
          if (pendingLikeIdsRef.current.has(item.id)) continue;
          if (item.liked) nextSet.add(item.id);
          else nextSet.delete(item.id);
        }
        return nextSet;
      });
      setReportedIds((prev) => {
        let changed = false;
        const nextSet = new Set(prev);
        for (const item of next) {
          if (item.reported && !nextSet.has(item.id)) {
            nextSet.add(item.id);
            changed = true;
          }
        }
        return changed ? nextSet : prev;
      });
      setLoadError(false);
    } catch {
      if (seq !== loadSeq.current) return;
      if (initial) setLoadError(true);
    } finally {
      if (initial && seq === loadSeq.current) setLoading(false);
    }`;

        const newRefresh = `    let firstPageShown = false;
    const applyTracksState = (next: DemoTrack[]) => {
      setTracks(next);
      // Hydrate viewer liked/reported flags from server without clobbering in-flight toggles.
      setLikedIds((prev) => {
        const nextSet = new Set(prev);
        for (const item of next) {
          if (pendingLikeIdsRef.current.has(item.id)) continue;
          if (item.liked) nextSet.add(item.id);
          else nextSet.delete(item.id);
        }
        return nextSet;
      });
      setReportedIds((prev) => {
        let changed = false;
        const nextSet = new Set(prev);
        for (const item of next) {
          if (item.reported && !nextSet.has(item.id)) {
            nextSet.add(item.id);
            changed = true;
          }
        }
        return changed ? nextSet : prev;
      });
    };
    try {
      const next = await loadAllVisibleTracks(initial
        ? (firstTracks) => {
            if (seq !== loadSeq.current) return;
            firstPageShown = true;
            applyTracksState(firstTracks);
            setLoadError(false);
            setLoading(false);
          }
        : undefined);
      if (seq !== loadSeq.current) return;
      applyTracksState(next);
      setLoadError(false);
    } catch {
      if (seq !== loadSeq.current) return;
      if (initial && !firstPageShown) setLoadError(true);
    } finally {
      if (initial && seq === loadSeq.current) setLoading(false);
    }`;
        t = applyExact(t, oldRefresh, newRefresh);
        return t;
      },
    },
  });

  return results;
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
  const all = generateAllOverlays();
  console.log(`Generated ${Object.keys(all).length} candidate overlays, all patches verified via git apply --check.`);
}
