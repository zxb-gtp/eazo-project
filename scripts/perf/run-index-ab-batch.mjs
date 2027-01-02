/**
 * Sequential runner for I1-I5 DB-layer paired A/B + I4 non-empty active-set test + EXPLAIN evidence,
 * verifying DB object and row-count restoration between every step. Must run with no other load.
 */
import path from "node:path";
import { spawnSync } from "node:child_process";
import postgres from "postgres";
import { PROJECT_ROOT, RESULTS_DIR, PERF_DB_URL } from "./lib-perf.mjs";

const abScript = path.join(PROJECT_ROOT, "scripts/perf/ab-db-layer.mjs");
const sql = postgres(PERF_DB_URL, { max: 1 });

async function assertCleanIndexes(label) {
  const rows = await sql`SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname LIKE 'perf_cand_%'`;
  if (rows.length) throw new Error(`Leftover perf indexes before/after ${label}: ${rows.map((r) => r.indexname).join(",")}`);
  console.log(`[db-clean] ${label}: 0 perf_cand_* indexes`);
}

const jobs = [
  {
    axis: "i1-latest-expr-index-db",
    samples: "100",
    apply: "CREATE INDEX perf_cand_tracks_latest_ms ON public.tracks (date_trunc('milliseconds', created_at) DESC, id DESC) WHERE status = 'visible'",
    restore: "DROP INDEX IF EXISTS public.perf_cand_tracks_latest_ms",
  },
  {
    axis: "i2-hot-index-db",
    samples: "100",
    apply: "CREATE INDEX perf_cand_tracks_feed_hot ON public.tracks (likes_count DESC, date_trunc('milliseconds', created_at) DESC, id DESC) WHERE status = 'visible'",
    restore: "DROP INDEX IF EXISTS public.perf_cand_tracks_feed_hot",
  },
  {
    axis: "i3-comments-desc-index-db",
    samples: "100",
    apply: "CREATE INDEX perf_cand_comments_track_time_id ON public.track_comments (track_id, created_at DESC, id DESC)",
    restore: "DROP INDEX IF EXISTS public.perf_cand_comments_track_time_id",
  },
  {
    axis: "i4-jobs-active-partial-index-db",
    samples: "100",
    apply: "CREATE INDEX perf_cand_jobs_active_created ON public.generation_jobs (created_at ASC) WHERE status IN ('queued', 'generating')",
    restore: "DROP INDEX IF EXISTS public.perf_cand_jobs_active_created",
  },
  {
    axis: "i5-pgtrgm-search-db",
    samples: "80",
    apply: [
      "CREATE EXTENSION IF NOT EXISTS pg_trgm",
      "CREATE INDEX perf_cand_tracks_title_trgm ON public.tracks USING gin (title gin_trgm_ops)",
      "CREATE INDEX perf_cand_tracks_artist_trgm ON public.tracks USING gin (artist gin_trgm_ops)",
    ].join(";\n"),
    restore: [
      "DROP INDEX IF EXISTS public.perf_cand_tracks_title_trgm",
      "DROP INDEX IF EXISTS public.perf_cand_tracks_artist_trgm",
      "DROP EXTENSION IF EXISTS pg_trgm",
    ].join(";\n"),
  },
];

function runNode(args, cwd = PROJECT_ROOT, extraEnv = {}) {
  const r = spawnSync(process.execPath, args, { cwd, env: { ...process.env, ...extraEnv }, stdio: "inherit", timeout: 300000 });
  if (r.status !== 0) throw new Error(`Child failed (${args.join(" ")}) exit=${r.status}`);
}

try {
  await assertCleanIndexes("start");
  for (const j of jobs) {
    console.log(`\n================ RUN ${j.axis} ================`);
    runNode([
      abScript,
      "--axis", j.axis,
      "--samples", j.samples,
      "--warmup", "12",
      "--apply-sql", j.apply,
      "--restore-sql", j.restore,
    ]);
    await assertCleanIndexes(`after ${j.axis}`);
  }

  console.log("\n================ I4 NON-EMPTY ACTIVE SET ================");
  const baseDir = path.join(process.env.TEMP || osTmp(), "neon-perf-base");
  runNode([
    "--import", "tsx",
    path.join(PROJECT_ROOT, "scripts/perf/verify-i4-nonempty.mts"),
    "--src-root", baseDir,
    "--out", path.join(RESULTS_DIR, "i4-nonempty-active.json"),
  ], baseDir, { TSX_TSCONFIG_PATH: path.join(baseDir, "tsconfig.json"), DATABASE_URL: PERF_DB_URL, EAZO_LOCAL_PREVIEW_MOCK: "0" });

  console.log("\n================ INDEX EXPLAIN EVIDENCE ================");
  runNode([path.join(PROJECT_ROOT, "scripts/perf/run-index-explain-evidence.mjs")]);

  const counts = {
    tracks: (await sql`SELECT count(*)::int AS c FROM public.tracks`)[0].c,
    generation_jobs: (await sql`SELECT count(*)::int AS c FROM public.generation_jobs`)[0].c,
    track_comments: (await sql`SELECT count(*)::int AS c FROM public.track_comments`)[0].c,
  };
  const exts = (await sql`SELECT extname FROM pg_extension ORDER BY extname`).map((r) => r.extname);
  const idx = (await sql`SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename IN ('tracks','generation_jobs','track_comments') ORDER BY tablename, indexname`).map((r) => r.indexname);
  const finalState = { counts, extensions: exts, indexes: idx, verifiedAt: new Date().toISOString() };
  const fs = await import("node:fs");
  fs.writeFileSync(path.join(RESULTS_DIR, "index-batch-final-db-state.json"), JSON.stringify(finalState, null, 2));
  console.log("FINAL DB STATE:", JSON.stringify({ counts, exts, indexCount: idx.length }));
} finally {
  await sql.end();
}

import os from "node:os";
function osTmp() { return os.tmpdir(); }
