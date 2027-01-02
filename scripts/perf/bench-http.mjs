/**
 * Reproducible HTTP endpoint benchmark for Neon.
 * Measures clean latency (no profiler / no SQL debug) with recorded order, warmup,
 * stub-side storage/provider call counts, and semantic oracle snapshots.
 *
 * Usage:
 *   node scripts/perf/bench-http.mjs --url http://127.0.0.1:3200 --label base-eazo-0ms --samples 40 --concurrency 1 --cred-delay 0
 *   node scripts/perf/bench-http.mjs --url http://127.0.0.1:3200 --label base-eazo-50ms --samples 30 --concurrency 1 --cred-delay 50
 *   node scripts/perf/bench-http.mjs --url http://127.0.0.1:3200 --label base-c16 --samples 60 --concurrency 16 --cred-delay 0
 */
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { RESULTS_DIR, STUB_BASE, VIEWER_ID, AUTHOR_ID, mintSessionHeader, summarize } from "./lib-perf.mjs";

const httpAgent = new http.Agent({ keepAlive: true, maxSockets: 64, keepAliveMsecs: 60000 });

function httpGet(baseUrl, pathAndQuery, headers = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(baseUrl + pathAndQuery);
    const t0 = performance.now();
    const req = http.get(
      {
        host: u.hostname,
        port: Number(u.port),
        path: u.pathname + u.search,
        headers,
        agent: httpAgent,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const buf = Buffer.concat(chunks);
          resolve({
            status: res.statusCode || 0,
            bytes: buf.byteLength,
            text: buf.toString("utf8"),
            ms: performance.now() - t0,
          });
        });
      }
    );
    req.on("error", reject);
  });
}

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

const BASE_URL = arg("url", "http://127.0.0.1:3200");
const LABEL = arg("label", "run");
const SAMPLES = Number(arg("samples", 40));
const CONCURRENCY = Number(arg("concurrency", 1));
const CRED_DELAY_MS = Number(arg("cred-delay", 0));
const WARMUP = Number(arg("warmup", 5));
const ONLY = arg("only", "");

const manifest = JSON.parse(fs.readFileSync(path.join(RESULTS_DIR, "seed-manifest.json"), "utf8"));
const viewerToken = mintSessionHeader(VIEWER_ID);
const authorToken = mintSessionHeader(AUTHOR_ID);
const authHeaders = { "x-eazo-session": viewerToken };
const authorHeaders = { "x-eazo-session": authorToken };

async function postJson(url, body) {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return res.json();
}

async function getJson(url, headers = {}) {
  const res = await fetch(url, { headers });
  return res.json();
}

await postJson(`${STUB_BASE}/__config`, { credDelayMs: CRED_DELAY_MS, providerDelayMs: 0 });
await postJson(`${STUB_BASE}/__reset`);

const tracksP1 = await getJson(`${BASE_URL}/api/tracks?limit=20`);
const latestCursor = tracksP1.nextCursor;
if (!latestCursor) throw new Error("Expected nextCursor from seeded dataset");

const { hotTrackId, localSynthTrackId, aiTrackId } = manifest.trackIds;
const viewerAudioJobId = manifest.viewerAudioJobId;

const scenarios = [
  // Pages (SSR / HTML TTFB + full body read)
  { name: "page_home_ssr", path: "/", kind: "page" },
  { name: "page_create_ssr", path: "/create", kind: "page" },
  { name: "page_play_local_ssr", path: `/play/${localSynthTrackId}`, kind: "page" },
  { name: "page_play_ai_ssr", path: `/play/${aiTrackId}`, kind: "page" },

  // Public feed / detail APIs
  { name: "api_tracks_latest_anon", path: "/api/tracks?limit=20" },
  { name: "api_tracks_hot_anon", path: "/api/tracks?sort=hot&limit=20" },
  { name: "api_tracks_search_nomatch", path: `/api/tracks?q=${encodeURIComponent("zz绝不匹配999")}&limit=20` },
  { name: "api_tracks_search_hit", path: `/api/tracks?q=${encodeURIComponent("霓虹")}&limit=20` },
  { name: "api_tracks_filter_hot", path: "/api/tracks?sort=hot&bpm=high&difficulty=high&limit=20" },
  { name: "api_tracks_latest_auth", path: "/api/tracks?limit=20", headers: authHeaders },
  {
    name: "api_tracks_cursor_p2_auth",
    path: `/api/tracks?limit=20&cursor=${encodeURIComponent(latestCursor)}`,
    headers: authHeaders,
  },
  { name: "api_track_detail_anon", path: `/api/tracks/${aiTrackId}` },
  { name: "api_track_detail_auth", path: `/api/tracks/${aiTrackId}`, headers: authHeaders },
  { name: "api_me_tracks_auth", path: "/api/me/tracks", headers: authorHeaders },

  // Comments
  { name: "api_comments_first_page", path: `/api/tracks/${hotTrackId}/comments?limit=20` },
  { name: "api_comments_deep_offset", path: `/api/tracks/${hotTrackId}/comments?limit=20&offset=10000` },

  // Generation APIs
  { name: "api_gen_quota_auth", path: "/api/generations/quota", headers: authHeaders },
  { name: "api_gen_pending_auth", path: "/api/generations/pending", headers: authHeaders },
  {
    name: "api_gen_job_terminal_auth",
    path: `/api/generations/${manifest.viewerJobIds[1]}`,
    headers: authHeaders,
  },
  {
    name: "api_gen_audio_url_repeat_auth",
    path: `/api/generations/${viewerAudioJobId}/audio-url`,
    headers: authHeaders,
    warmupPerScenario: 1, // explicitly measure cold #0 and warm #1.. separately below
  },
];

async function runOne(sc) {
  const res = await httpGet(BASE_URL, sc.path, sc.headers || {});
  const text = res.text;
  let urlField = null;
  let expiresInSecField = null;
  if (sc.name === "api_gen_audio_url_repeat_auth" && res.status === 200) {
    try {
      const j = JSON.parse(text);
      urlField = j.url ?? null;
      expiresInSecField = typeof j.expiresInSec === "number" ? j.expiresInSec : null;
    } catch {}
  }
  return { ms: res.ms, status: res.status, bytes: res.bytes, text, urlField, expiresInSecField };
}

const results = {};
const oracle = {};

for (const sc of scenarios) {
  if (ONLY && !sc.name.includes(ONLY)) continue;
  const warm = sc.warmupPerScenario ?? WARMUP;
  for (let i = 0; i < warm; i++) {
    const r = await runOne(sc);
    if (r.status !== 200) {
      console.error(`WARMUP FAILED for ${sc.name}: status=${r.status} body=${r.text.slice(0, 300)}`);
      throw new Error(`Scenario ${sc.name} failed warmup`);
    }
  }

  await postJson(`${STUB_BASE}/__reset`);
  const s0 = await getJson(`${STUB_BASE}/__stats`);
  const wallStartMs = Date.now();
  const samples = new Array(SAMPLES);
  let nextIndex = 0;
  let maxBytes = 0;

  async function worker() {
    while (true) {
      const idx = nextIndex++;
      if (idx >= SAMPLES) return;
      const t0 = Date.now();
      const r = await runOne(sc);
      const t1 = Date.now();
      samples[idx] = {
        i: idx,
        t0,
        t1,
        ms: Math.round(r.ms * 100) / 100,
        status: r.status,
        bytes: r.bytes,
        body: r.text,
        ...(sc.name === "api_gen_audio_url_repeat_auth"
          ? { url: r.urlField, expiresInSec: r.expiresInSecField }
          : {}),
      };
      maxBytes = Math.max(maxBytes, r.bytes);
      if (idx === 0) oracle[sc.name] = r.text;
      else if (sc.name !== "api_gen_audio_url_repeat_auth" && CONCURRENCY === 1 && r.text !== oracle[sc.name]) {
        if (!sc._mismatchSample) sc._mismatchSample = { idx, sample: r.text.slice(0, 2000), first: oracle[sc.name].slice(0, 2000) };
      }
    }
  }
  const batchStart = performance.now();
  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
  const elapsedMs = performance.now() - batchStart;
  const s1 = await getJson(`${STUB_BASE}/__stats`);
  const wallEndMs = Date.now();

  const allMs = samples.map((s) => s.ms);
  const warmMs = sc.name === "api_gen_audio_url_repeat_auth" ? allMs.slice(1) : allMs;
  const summary = {
    all: summarize(allMs),
    warm: summarize(warmMs),
    elapsedMs: Math.round(elapsedMs),
    throughputRps: Math.round((SAMPLES / (elapsedMs / 1000)) * 10) / 10,
    statusCounts: samples.reduce((acc, s) => {
      acc[s.status] = (acc[s.status] || 0) + 1;
      return acc;
    }, {}),
    maxBytes,
    stubDelta: {
      credCalls: s1.credCalls - s0.credCalls,
      providerCreateCalls: s1.providerCreateCalls - s0.providerCreateCalls,
      providerPollCalls: s1.providerPollCalls - s0.providerPollCalls,
    },
    mismatchSample: sc._mismatchSample || null,
  };
  results[sc.name] = { summary, raw: samples, wallStartMs, wallEndMs };
  console.log(
    `${sc.name.padEnd(32)} n=${SAMPLES} p50=${summary.warm.median}ms p95=${summary.warm.p95}ms mean=${summary.warm.mean}ms rps=${summary.throughputRps} credCalls=${summary.stubDelta.credCalls}/${SAMPLES} maxBytes=${maxBytes}`
  );
}

httpAgent.destroy();

const outFile = path.join(RESULTS_DIR, `http-${LABEL}.json`);
fs.writeFileSync(
  outFile,
  JSON.stringify(
    {
      label: LABEL,
      capturedAt: new Date().toISOString(),
      baseUrl: BASE_URL,
      config: { samples: SAMPLES, concurrency: CONCURRENCY, credDelayMs: CRED_DELAY_MS, warmup: WARMUP, only: ONLY || null },
      manifestDigest: { counts: manifest.counts, hotTrackId, localSynthTrackId, aiTrackId, viewerAudioJobId },
      results,
      oracle,
    },
    null,
    2
  )
);
console.log(`Saved ${outFile}`);
