/**
 * Direct DB query-layer benchmark (bypasses Next HTTP server floor and signed-URL HTTP calls).
 * Measures actual query functions used by routes against neon_perf (EAZO_LOCAL_PREVIEW_MOCK=0).
 *
 * Usage:
 *   node --import tsx scripts/perf/bench-db-layer.mts --label base --samples 80
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { performance } from "node:perf_hooks";
import { PERF_DB_URL, RESULTS_DIR, VIEWER_ID, AUTHOR_ID, PROJECT_ROOT } from "./lib-perf.mjs";

process.env.DATABASE_URL = PERF_DB_URL;
process.env.EAZO_LOCAL_PREVIEW_MOCK = "0";

function arg(name: string, fallback: string) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1]! : fallback;
}

const label = arg("label", "db-base");
const samples = Number(arg("samples", 80));
const warmup = Number(arg("warmup", 12));
const srcRoot = path.resolve(arg("src-root", path.join(PROJECT_ROOT, "src")));
const modUrl = (rel: string) => pathToFileURL(path.join(srcRoot, rel)).href;
console.log(`[bench-db-layer] srcRoot=${srcRoot} cwd=${process.cwd()}`);

const manifest = JSON.parse(fs.readFileSync(path.join(RESULTS_DIR, "seed-manifest.json"), "utf8"));
const { hotTrackId, localSynthTrackId } = manifest.trackIds;

const { queryTracks, getTrackById, listMyTracks, getMyTrackStats } = await import(modUrl("lib/db/queries/tracks.ts"));
const { listTrackComments } = await import(modUrl("lib/db/queries/track-comments.ts"));
const {
  listPendingGenerationResults,
  listSweepableGenerationJobs,
  countProviderInFlightGenerationJobs,
  countQuotaGenerationJobs,
} = await import(modUrl("lib/db/queries/generation-jobs.ts"));

function summarize(arr: number[]) {
  const s = [...arr].sort((a, b) => a - b);
  const n = s.length;
  const med = n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
  const mean = s.reduce((a, b) => a + b, 0) / n;
  const r2 = (x: number) => Math.round(x * 100) / 100;
  return {
    n,
    mean: r2(mean),
    median: r2(med),
    p95: r2(s[Math.min(n - 1, Math.floor(n * 0.95))]),
    min: r2(s[0]),
    max: r2(s[n - 1]),
  };
}

const hotP1 = await queryTracks({ sort: "hot", limit: 20 });
const latestP1 = await queryTracks({ sort: "latest", limit: 20 });

const scenarios: Array<{ name: string; fn: () => Promise<unknown> }> = [
  { name: "q_tracks_latest_anon", fn: () => queryTracks({ sort: "latest", limit: 20 }) },
  { name: "q_tracks_latest_auth", fn: () => queryTracks({ sort: "latest", limit: 20, viewerId: VIEWER_ID }) },
  { name: "q_tracks_hot_anon", fn: () => queryTracks({ sort: "hot", limit: 20 }) },
  { name: "q_tracks_hot_auth", fn: () => queryTracks({ sort: "hot", limit: 20, viewerId: VIEWER_ID }) },
  {
    name: "q_tracks_latest_cursor_auth",
    fn: () => queryTracks({ sort: "latest", limit: 20, viewerId: VIEWER_ID, cursor: latestP1.nextCursor }),
  },
  {
    name: "q_tracks_hot_cursor",
    fn: () => queryTracks({ sort: "hot", limit: 20, cursor: hotP1.nextCursor }),
  },
  {
    name: "q_tracks_search_nomatch",
    fn: () => queryTracks({ sort: "latest", keyword: "zz绝不匹配999", limit: 20 }),
  },
  {
    name: "q_tracks_search_hit",
    fn: () => queryTracks({ sort: "latest", keyword: "霓虹", limit: 20 }),
  },
  {
    name: "q_tracks_filter_hot_high",
    fn: () => queryTracks({ sort: "hot", bpm: "high", difficulty: "high", limit: 20 }),
  },
  { name: "q_track_by_id", fn: () => getTrackById(localSynthTrackId) },
  { name: "q_comments_offset0", fn: () => listTrackComments(hotTrackId, { limit: 20, offset: 0 }) },
  { name: "q_comments_offset10000", fn: () => listTrackComments(hotTrackId, { limit: 20, offset: 10000 }) },
  {
    name: "q_me_tracks_and_stats",
    fn: () => Promise.all([listMyTracks(AUTHOR_ID), getMyTrackStats(AUTHOR_ID)]),
  },
  { name: "q_gen_pending_viewer", fn: () => listPendingGenerationResults(VIEWER_ID, 20) },
  { name: "q_sweep_active_jobs", fn: () => listSweepableGenerationJobs(20) },
  { name: "q_provider_in_flight", fn: () => countProviderInFlightGenerationJobs() },
  { name: "q_quota_count", fn: () => countQuotaGenerationJobs(VIEWER_ID, new Date(Date.now() - 86400000)) },
];

const results: Record<string, unknown> = {};
const oracle: Record<string, string> = {};

for (const sc of scenarios) {
  for (let i = 0; i < warmup; i++) await sc.fn();
  const arr: number[] = [];
  const bodies: string[] = [];
  const wall: Array<[number, number]> = [];
  let firstJson = "";
  let allSamplesMatchFirst = true;
  for (let i = 0; i < samples; i++) {
    const t0 = Date.now();
    const t = performance.now();
    const res = await sc.fn();
    arr.push(performance.now() - t);
    const t1 = Date.now();
    wall.push([t0, t1]);
    const j = JSON.stringify(res, (_k, v) => (typeof v === "bigint" ? String(v) : v));
    bodies.push(j);
    if (i === 0) firstJson = j;
    else if (j !== firstJson) allSamplesMatchFirst = false;
  }
  oracle[sc.name] = firstJson;
  results[sc.name] = { summary: summarize(arr), raw: arr.map((x) => Math.round(x * 1000) / 1000), bodies, wall, allSamplesMatchFirst };
  const s = (results[sc.name] as { summary: { median: number; p95: number; mean: number } }).summary;
  console.log(`${sc.name.padEnd(30)} p50=${s.median}ms p95=${s.p95}ms mean=${s.mean}ms`);
}

const outPath = path.join(RESULTS_DIR, `db-layer-${label}.json`);
fs.writeFileSync(
  outPath,
  JSON.stringify(
    {
      label,
      capturedAt: new Date().toISOString(),
      srcRoot,
      cwd: process.cwd(),
      config: { samples, warmup },
      results,
      oracle,
    },
    null,
    2
  )
);
console.log(`Saved ${outPath}`);
process.exit(0);
