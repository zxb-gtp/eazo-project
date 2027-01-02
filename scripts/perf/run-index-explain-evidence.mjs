/**
 * Collects before/after EXPLAIN (ANALYZE, BUFFERS) plans for pure index candidates I1-I5 on neon_perf.
 * Restores all indexes/extensions in finally and verifies zero perf_cand_* leftovers.
 * MUST run sequentially with NO benchmarks executing concurrently.
 */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import postgres from "postgres";
import { PROJECT_ROOT, RESULTS_DIR, PERF_DB_URL } from "./lib-perf.mjs";

const baseDir = path.join(os.tmpdir(), "neon-perf-base");
const explainScript = path.join(PROJECT_ROOT, "scripts/perf/explain-index-queries.mts");
const sql = postgres(PERF_DB_URL, { max: 1 });

const ALL_RESTORE = [
  "DROP INDEX IF EXISTS public.perf_cand_tracks_latest_ms",
  "DROP INDEX IF EXISTS public.perf_cand_tracks_feed_hot",
  "DROP INDEX IF EXISTS public.perf_cand_comments_track_time_id",
  "DROP INDEX IF EXISTS public.perf_cand_jobs_active_created",
  "DROP INDEX IF EXISTS public.perf_cand_tracks_title_trgm",
  "DROP INDEX IF EXISTS public.perf_cand_tracks_artist_trgm",
  "DROP EXTENSION IF EXISTS pg_trgm",
  "ANALYZE",
];

const candidates = [
  {
    axis: "i1-latest-expr-index-db",
    apply: [
      "CREATE INDEX perf_cand_tracks_latest_ms ON public.tracks (date_trunc('milliseconds', created_at) DESC, id DESC) WHERE status = 'visible'",
      "ANALYZE public.tracks",
    ],
    plans: ["q_tracks_latest_anon", "q_tracks_latest_cursor", "q_tracks_search_hit", "q_tracks_search_nomatch"],
  },
  {
    axis: "i2-hot-index-db",
    apply: [
      "CREATE INDEX perf_cand_tracks_feed_hot ON public.tracks (likes_count DESC, date_trunc('milliseconds', created_at) DESC, id DESC) WHERE status = 'visible'",
      "ANALYZE public.tracks",
    ],
    plans: ["q_tracks_hot_anon", "q_tracks_filter_hot_high"],
  },
  {
    axis: "i3-comments-desc-index-db",
    apply: [
      "CREATE INDEX perf_cand_comments_track_time_id ON public.track_comments (track_id, created_at DESC, id DESC)",
      "ANALYZE public.track_comments",
    ],
    plans: ["q_comments_offset10000", "q_comments_offset0"],
  },
  {
    axis: "i4-jobs-active-partial-index-db",
    apply: [
      "CREATE INDEX perf_cand_jobs_active_created ON public.generation_jobs (created_at ASC) WHERE status IN ('queued', 'generating')",
      "ANALYZE public.generation_jobs",
    ],
    plans: ["q_sweep_active_jobs", "q_provider_in_flight"],
  },
  {
    axis: "i5-pgtrgm-search-db",
    apply: [
      "CREATE EXTENSION IF NOT EXISTS pg_trgm",
      "CREATE INDEX perf_cand_tracks_title_trgm ON public.tracks USING gin (title gin_trgm_ops)",
      "CREATE INDEX perf_cand_tracks_artist_trgm ON public.tracks USING gin (artist gin_trgm_ops)",
      "ANALYZE public.tracks",
    ],
    plans: ["q_tracks_search_hit", "q_tracks_search_nomatch"],
  },
];

function runExplain(tag) {
  const outFile = path.join(RESULTS_DIR, `explain-${tag}.json`);
  const r = spawnSync(
    process.execPath,
    ["--import", "tsx", explainScript, "--src-root", baseDir, "--out", outFile, "--tag", tag],
    {
      cwd: baseDir,
      env: { ...process.env, TSX_TSCONFIG_PATH: path.join(baseDir, "tsconfig.json"), DATABASE_URL: PERF_DB_URL, EAZO_LOCAL_PREVIEW_MOCK: "0" },
      encoding: "utf8",
      timeout: 120000,
    }
  );
  if (r.status !== 0) throw new Error(`explain failed (${tag}): ${r.stderr}\n${r.stdout}`);
  return { outFile, data: JSON.parse(fs.readFileSync(outFile, "utf8")) };
}

async function dropAll() {
  for (const stmt of ALL_RESTORE) {
    try { await sql.unsafe(stmt); } catch (e) { console.error("Drop/restore warning:", stmt, e.message); }
  }
}

const summary = { startedAt: new Date().toISOString(), candidates: {} };

try {
  await dropAll();
  const baseRun = runExplain("index-exp-baseline");
  const basePlans = baseRun.data.plans;
  summary.baselineFile = baseRun.outFile;
  summary.baseline = Object.fromEntries(Object.entries(basePlans).map(([k, v]) => [k, v.stats]));

  for (const c of candidates) {
    try {
      for (const stmt of c.apply) await sql.unsafe(stmt);
      const candRun = runExplain(`index-exp-${c.axis}`);
      summary.candidates[c.axis] = { afterFile: candRun.outFile, plans: {} };
      for (const p of c.plans) {
        const b = basePlans[p].stats;
        const a = candRun.data.plans[p].stats;
        summary.candidates[c.axis].plans[p] = {
          before: b,
          after: a,
          execSpeedupX: Math.round((b.executionTimeMs / Math.max(0.001, a.executionTimeMs)) * 100) / 100,
        };
        console.log(`[EXPLAIN] ${c.axis} ${p}: ${b.executionTimeMs}ms (${b.nodeType}) -> ${a.executionTimeMs}ms (${a.nodeType} idx=${a.indexes.join(",") || "-"}) x${summary.candidates[c.axis].plans[p].execSpeedupX}`);
      }
    } finally {
      await dropAll();
    }
  }
} finally {
  await dropAll();
  const leftIdx = await sql`SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname LIKE 'perf_cand_%'`;
  const exts = await sql`SELECT extname FROM pg_extension ORDER BY extname`;
  summary.restoredChecks = {
    leftoverPerfIndexes: leftIdx.map((r) => r.indexname),
    extensions: exts.map((r) => r.extname),
    finishedAt: new Date().toISOString(),
  };
  await sql.end();
}

fs.writeFileSync(path.join(RESULTS_DIR, "index-explain-evidence.json"), JSON.stringify(summary, null, 2));
console.log("Index EXPLAIN evidence saved. Leftover perf indexes:", summary.restoredChecks.leftoverPerfIndexes.length, "extensions:", summary.restoredChecks.extensions.join(","));
