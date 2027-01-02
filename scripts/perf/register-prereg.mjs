/**
 * One-time pre-registration of candidate thresholds and browser specs BEFORE candidate generation/measurement.
 * Refuses to overwrite an existing preregistered-thresholds.json unless --force (never used once runs start).
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { RESULTS_DIR } from "./lib-perf.mjs";

const outFile = path.join(RESULTS_DIR, "preregistered-thresholds.json");
if (fs.existsSync(outFile) && !process.argv.includes("--force")) {
  throw new Error(`${outFile} already exists — refusing to overwrite pre-registered thresholds after measurements may exist!`);
}

const registeredAt = new Date().toISOString();

const thresholds = {
  registeredAt,
  decisionRule: "HTTP: contextValid && semantic.pass && bootstrap(seed=42,n=10000) median-improvement CI.lower95 > thresholdMs -> ACCEPT; semantic fail -> RESTORE; CI not above threshold -> REJECT. DB: same on DB-layer p50 with per-sample clock-verified deep body oracle. Browser: contextValid && guards pass && primary metric(s) CI.lower95 > threshold && nonRegression metrics ACCEPT. Pure fn microbench: bit-exact oracle + interleaved ABBA median diff CI.lower95 > case thresholdMs.",
  candidates: {},

  // C1: GenerationService / audio-url signed URL cache sharing
  "c1-gen-audio-cache-c0": {
    kind: "http",
    registeredAt,
    note: "Share SignedUrlCache singleton across getGenerationService() instances. Regime: eazo stub credDelay=0ms, limit 20 samples in scenario, concurrency 1, samples 40. Non-target scenarios given threshold 99999 to report semantic pass without claiming speedup.",
    defaultThresholdMs: 99999,
    urlCacheCandidate: true,
    scenarioThresholds: {
      api_gen_audio_url_repeat_auth: 4,
      api_gen_quota_auth: 99999,
      api_gen_pending_auth: 99999,
      api_gen_job_terminal_auth: 99999,
    },
  },
  "c1-gen-audio-cache-c20": {
    kind: "http",
    registeredAt,
    note: "Same C1 cache sharing under credDelay=20ms stub. Only api_gen_audio_url_repeat_auth is target (threshold 20ms); other scenarios non-target semantic guard.",
    defaultThresholdMs: 99999,
    urlCacheCandidate: true,
    scenarioThresholds: {
      api_gen_audio_url_repeat_auth: 20,
      api_gen_quota_auth: 99999,
      api_gen_pending_auth: 99999,
      api_gen_job_terminal_auth: 99999,
    },
  },

  // C2: resolveTrackPlayback SignedUrlCache passed from shared cache at 3 call sites
  "c2-playback-url-cache-c20": {
    kind: "http",
    registeredAt,
    note: "eazo stub credDelay=20ms, concurrency 1, samples 40, warmup 6. Scenarios repeat same URL so samples 7..40 are cache hits; credCalls must drop by >=80% on multi-track scenarios (checked via cred ratio in report) and strict JSON deepEqual on all scenarios (no cached/expiresInSec fields in playback response; eazo publicUrl constant). Non-targets threshold 99999.",
    defaultThresholdMs: 99999,
    urlCacheCandidate: false,
    strictCredDropScenarios: {
      api_tracks_latest_anon: 0.25,
      api_tracks_search_hit: 0.25,
      api_track_detail_anon: 0.25,
      page_play_ai_ssr: 0.25,
    },
    scenarioThresholds: {
      api_tracks_latest_anon: 25,
      api_tracks_search_hit: 30,
      api_track_detail_anon: 20,
      page_play_ai_ssr: 20,
      api_tracks_latest_auth: 99999,
      api_track_detail_auth: 99999,
      page_home_ssr: 99999,
    },
  },

  // C3: queryTracks count + rows parallelization (code overlay only, no index changes)
  "c3-tracks-count-parallel-db": {
    kind: "db",
    registeredAt,
    note: "queryTracks Promise.all([count, rawRows]) on postgres.js pool (default max=10). DB-layer samples=100 warmup=12. Non-target tracks scenarios threshold 99999.",
    defaultThresholdMs: 99999,
    scenarioThresholds: {
      q_tracks_search_nomatch: 18,
      q_tracks_search_hit: 18,
      q_tracks_latest_anon: 1.5,
      q_tracks_hot_anon: 99999,
      q_tracks_latest_auth: 99999,
      q_tracks_latest_cursor_auth: 99999,
      q_tracks_filter_hot_high: 99999,
    },
  },
  "c3-tracks-count-parallel-http": {
    kind: "http",
    registeredAt,
    note: "eazo stub credDelay=20ms, samples 40, concurrency 1, warmup 6. credCalls must NOT drop (search has 0 credCalls; latest keeps credCalls identical).",
    defaultThresholdMs: 99999,
    urlCacheCandidate: false,
    scenarioThresholds: {
      api_tracks_search_nomatch: 15,
      api_tracks_search_hit: 15,
      api_tracks_latest_anon: 99999,
      api_tracks_hot_anon: 99999,
      api_tracks_latest_auth: 99999,
    },
  },

  // I1..I5: DB index-only A/B (apply index + ANALYZE, restore DROP INDEX + ANALYZE)
  "i1-latest-expr-index-db": {
    kind: "db",
    registeredAt,
    note: "Partial index ON tracks (date_trunc('milliseconds', created_at) DESC, id DESC) WHERE status='visible'. Pure SQL/DB-layer A/B samples=100.",
    defaultThresholdMs: 99999,
    scenarioThresholds: {
      q_tracks_latest_anon: 15,
      q_tracks_latest_auth: 15,
      q_tracks_latest_cursor_auth: 15,
      q_tracks_hot_anon: 99999,
      q_tracks_search_nomatch: 99999,
    },
  },
  "i2-hot-index-db": {
    kind: "db",
    registeredAt,
    note: "Partial index ON tracks (likes_count DESC, date_trunc('milliseconds', created_at) DESC, id DESC) WHERE status='visible'. samples=100.",
    defaultThresholdMs: 99999,
    scenarioThresholds: {
      q_tracks_hot_anon: 15,
      q_tracks_hot_auth: 15,
      q_tracks_hot_cursor: 15,
      q_tracks_filter_hot_high: 10,
      q_tracks_latest_anon: 99999,
    },
  },
  "i3-comments-desc-index-db": {
    kind: "db",
    registeredAt,
    note: "Index ON track_comments (track_id, created_at DESC, id DESC). samples=100. Offset 10000 is target; offset 0 non-target.",
    defaultThresholdMs: 99999,
    scenarioThresholds: {
      q_comments_offset10000: 25,
      q_comments_offset0: 99999,
    },
  },
  "i4-jobs-active-partial-index-db": {
    kind: "db",
    registeredAt,
    note: "Partial index ON generation_jobs (created_at ASC) WHERE status IN ('queued','generating'). Empty active-set steady-state samples=100. PLUS separate non-empty active-set verification (250 synthetic active jobs).",
    defaultThresholdMs: 99999,
    scenarioThresholds: {
      q_sweep_active_jobs: 8,
      q_provider_in_flight: 8,
    },
  },
  "i5-pgtrgm-search-db": {
    kind: "db",
    registeredAt,
    note: "Exploratory: pg_trgm extension + GIN trigram indexes on title and artist. High prior of REJECT under C collation for Chinese keyword. samples=80.",
    defaultThresholdMs: 99999,
    scenarioThresholds: {
      q_tracks_search_hit: 10,
      q_tracks_search_nomatch: 10,
    },
  },
};

const browserSpecs = {
  "f1-synth-invariants": {
    label: "f1-synth-invariants",
    registeredAt,
    skipRhythm: false,
    metrics: [
      { name: "overlay_cold_readyMs", basePath: "overlayCold.readyMs", candPath: "overlayCold.readyMs", threshold: 40 },
      { name: "overlay_cold_longTaskMaxMs", basePath: "overlayCold.longTaskMaxMs", candPath: "overlayCold.longTaskMaxMs", threshold: 30 },
      { name: "rhythmLocal_clickTaskDurMs", basePath: "rhythmLocal.clickTaskDurMs", candPath: "rhythmLocal.clickTaskDurMs", threshold: 20 },
      { name: "rhythmAi_analysisWindowMaxTaskMs", basePath: "rhythmAi.analysisWindowMaxTaskMs", candPath: "rhythmAi.analysisWindowMaxTaskMs", threshold: -30, kind: "nonRegression", primary: false },
    ],
    guards: { overlayWavShaMatch: true, maxPageErrors: 0 },
  },
  "f2-overlay-wav-cache": {
    label: "f2-overlay-wav-cache",
    registeredAt,
    skipRhythm: true,
    metrics: [
      { name: "overlay_warm_readyMs", basePath: "overlayWarm.readyMs", candPath: "overlayWarm.readyMs", threshold: 40 },
      { name: "overlay_warm_longTaskMaxMs", basePath: "overlayWarm.longTaskMaxMs", candPath: "overlayWarm.longTaskMaxMs", threshold: 50 },
      { name: "overlay_cold_readyMs", basePath: "overlayCold.readyMs", candPath: "overlayCold.readyMs", threshold: -40, kind: "nonRegression", primary: false },
    ],
    guards: { overlayWavShaMatch: true, maxPageErrors: 0 },
  },
  "f3-bpm-worker": {
    label: "f3-bpm-worker",
    registeredAt,
    skipRhythm: false,
    metrics: [
      { name: "rhythmAi_analysisWindowMaxTaskMs", basePath: "rhythmAi.analysisWindowMaxTaskMs", candPath: "rhythmAi.analysisWindowMaxTaskMs", threshold: 60 },
      { name: "rhythmAi_timeToRunningMs", basePath: "rhythmAi.timeToRunningMs", candPath: "rhythmAi.timeToRunningMs", threshold: -150, kind: "nonRegression", primary: false },
      { name: "rhythmLocal_clickTaskDurMs", basePath: "rhythmLocal.clickTaskDurMs", candPath: "rhythmLocal.clickTaskDurMs", threshold: -50, kind: "nonRegression", primary: false },
    ],
    guards: { rhythmAiBpmTagMatch: true, maxPageErrors: 0 },
  },
  "f4-feed-progressive": {
    label: "f4-feed-progressive",
    registeredAt,
    skipRhythm: true,
    metrics: [
      { name: "feed_firstCardMs", basePath: "feedSamples.firstCardMs", candPath: "feedSamples.firstCardMs", threshold: 250 },
      { name: "feed_lastApiFinishMs", basePath: "feedSamples.lastApiFinishMs", candPath: "feedSamples.lastApiFinishMs", threshold: -300, kind: "nonRegression", primary: false },
    ],
    guards: { feedPoolExactMatch: true, maxPageErrors: 0 },
  },
};

const fnBenchPrereg = {
  "f1-synth-invariants-fn": {
    registeredAt,
    kind: "synth",
    note: "Thresholds on 48s@22050 default (case1) and 36s@22050 (case0) and ring-12 48s (case2). All cases must pass bit-exact PCM+WAV oracle.",
    caseThresholdsMs: { case0: 12, case1: 15, case2: 15 },
  },
};

// Convert into HTTP / DB runner shape by candidate kind + attach fn specs
const httpOrDbPrereg = {};
for (const [k, v] of Object.entries(thresholds)) {
  if (k === "registeredAt" || k === "decisionRule" || k === "candidates") continue;
  httpOrDbPrereg[k] = v;
}

const merged = {
  registeredAt,
  decisionRule: thresholds.decisionRule,
  fnBench: fnBenchPrereg,
  ...httpOrDbPrereg,
};

fs.writeFileSync(outFile, JSON.stringify(merged, null, 2));
const specsDir = path.join(RESULTS_DIR, "browser-specs");
fs.mkdirSync(specsDir, { recursive: true });
for (const [k, v] of Object.entries(browserSpecs)) {
  fs.writeFileSync(path.join(specsDir, `${k}.json`), JSON.stringify(v, null, 2));
}
const sha = crypto.createHash("sha256").update(fs.readFileSync(outFile)).digest("hex");
console.log(`Pre-registered ${Object.keys(httpOrDbPrereg).length} HTTP/DB entries, ${Object.keys(browserSpecs).length} browser specs, ${Object.keys(fnBenchPrereg).length} fn specs.`);
console.log(`registeredAt=${registeredAt} sha256=${sha}`);
