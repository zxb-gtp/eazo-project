/**
 * Post-merge combined verification (NOT a new pre-registered axis; never overwrites prereg or ab-* files):
 * - Baseline arm: frozen commit 0e2a3b1 build, original DB indexes.
 * - Candidate arm: current merged workspace (C1+C2+C3+F2+F4 + pre-existing buildCursorWhere fix) + migration 0007 indexes on neon_perf.
 * - Outputs ONLY postmerge-*.json (and run-server-bench labels postmerge-*).
 * - Finally restores neon_perf indexes (drops the 3 index names added here, ANALYZE) and verifies exact original index list.
 */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import postgres from "postgres";
import { PROJECT_ROOT, RESULTS_DIR, PERF_DB_URL } from "./lib-perf.mjs";
import { buildCandDir } from "./make-cand-dir.mjs";
import { runComparison } from "./compare-http.mjs";
import { runDbComparison } from "./compare-db-layer.mjs";

const PREREG_EXPECTED_SHA = "e51769a250522b265c8e36e5985b5150e6b88d152b41373716c2896848956cc7";
const sha256File = (p) => crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");

const preregPath = path.join(RESULTS_DIR, "preregistered-thresholds.json");
if (sha256File(preregPath) !== PREREG_EXPECTED_SHA) throw new Error("Prereg SHA changed before run!");

// 1. Verify project src files match the isolated production build we already compiled.
const mergedBuildDir = path.join(os.tmpdir(), "neon-perf-test-merged-src");
if (!fs.existsSync(path.join(mergedBuildDir, ".next", "BUILD_ID"))) {
  throw new Error(`Missing merged isolated build: ${mergedBuildDir}`);
}
const mustMatch = [
  "src/lib/music/generation-runtime.ts",
  "src/lib/music/playback.ts",
  "src/app/api/tracks/route.ts",
  "src/app/api/tracks/[id]/route.ts",
  "src/app/play/[id]/page.tsx",
  "src/lib/db/queries/tracks.ts",
  "src/components/community/feed.tsx",
  "src/components/community/player-overlay.tsx",
  "src/lib/game/wav-preview-cache.ts",
  "src/lib/db/schema/tracks.ts",
  "src/lib/db/schema/generation-jobs.ts",
];
for (const rel of mustMatch) {
  const a = sha256File(path.join(PROJECT_ROOT, rel));
  const b = sha256File(path.join(mergedBuildDir, rel));
  if (a !== b) throw new Error(`Stale merged build for ${rel}: project=${a.slice(0, 12)} buildDir=${b.slice(0, 12)}`);
}
console.log("[postmerge] Merged isolated build src hashes match project src (11/11 files).");

// 2. Materialize & build frozen baseline 0e2a3b1 in Temp.
const baseDir = path.join(os.tmpdir(), "neon-perf-test-base-postmerge");
const resolvedBase = path.resolve(baseDir);
if (!resolvedBase.startsWith(path.join(os.tmpdir(), "neon-perf-test-"))) throw new Error("Unsafe baseDir");
if (!fs.existsSync(path.join(resolvedBase, ".next", "BUILD_ID"))) {
  fs.rmSync(resolvedBase, { recursive: true, force: true });
  fs.mkdirSync(resolvedBase, { recursive: true });
  console.log("[postmerge] Exporting git archive 0e2a3b1 ...");
  execFileSync("git", ["archive", "--format=tar", "--output", path.join(resolvedBase, "base.tar"), "0e2a3b142dc40dd009428d8942129bad95bccd1c", "src", "public", "components.json", "drizzle.config.ts", "next.config.ts", "package.json", "postcss.config.mjs", "tsconfig.json"], { cwd: PROJECT_ROOT, stdio: "inherit" });
  execFileSync("tar", ["-xf", path.join(resolvedBase, "base.tar"), "-C", resolvedBase], { stdio: "inherit" });
  fs.rmSync(path.join(resolvedBase, "base.tar"), { force: true });
  fs.symlinkSync(path.join(PROJECT_ROOT, "node_modules"), path.join(resolvedBase, "node_modules"), "junction");
  const t0 = Date.now();
  const { buildId } = await buildCandDir(resolvedBase);
  console.log(`[postmerge] Baseline build OK buildId=${buildId} in ${Math.round((Date.now() - t0) / 100) / 10}s`);
} else {
  console.log("[postmerge] Reusing existing baseline build at", resolvedBase);
}
// Guard: make sure baseline tracks.ts is really 0e2a3b1 (no buildCursorWhere local literal fix).
const baseTracksSrc = fs.readFileSync(path.join(resolvedBase, "src/lib/db/queries/tracks.ts"), "utf8");
if (baseTracksSrc.includes("toLocalWallTimestampLiteral")) throw new Error("Baseline unexpectedly contains worktree cursor fix");

const sqlAdmin = postgres(PERF_DB_URL, { max: 1 });
const getIndexNames = async () =>
  (await sqlAdmin.unsafe("SELECT indexname FROM pg_indexes WHERE schemaname='public' AND tablename IN ('tracks','generation_jobs') ORDER BY indexname")).map((r) => r.indexname);

const initialIndexes = await getIndexNames();
const migSqlPath = path.join(PROJECT_ROOT, "src/lib/db/migrations/0007_perf_feed_active_indexes.sql");
const migStatements = fs
  .readFileSync(migSqlPath, "utf8")
  .split("--> statement-breakpoint")
  .map((s) => s.trim())
  .filter(Boolean);
console.log("[postmerge] Migration statements to toggle on neon_perf:", migStatements.length);

function runDbLayer(label, srcRoot, cwdDir) {
  return new Promise((resolve, reject) => {
    const p = spawn(
      process.execPath,
      ["--import", "tsx", path.join(PROJECT_ROOT, "scripts/perf/bench-db-layer.mts"), "--label", label, "--samples", "80", "--warmup", "12", "--src-root", srcRoot],
      {
        cwd: cwdDir,
        stdio: "inherit",
        env: { ...process.env, DATABASE_URL: PERF_DB_URL, EAZO_LOCAL_PREVIEW_MOCK: "0", TSX_TSCONFIG_PATH: path.join(cwdDir, "tsconfig.json") },
        windowsHide: true,
      }
    );
    p.on("exit", (c) => (c === 0 ? resolve() : reject(new Error(`db layer ${label} exited ${c}`))));
  });
}

function runHttpSide(label, dir, credDelay, samples = 40) {
  return new Promise((resolve, reject) => {
    const p = spawn(
      process.execPath,
      [path.join(PROJECT_ROOT, "scripts/perf/run-server-bench.mjs"), "--dir", dir, "--port", "3200", "--label", label, "--samples", String(samples), "--concurrency", "1", "--cred-delay", String(credDelay), "--warmup", "6"],
      { cwd: PROJECT_ROOT, stdio: "inherit", windowsHide: true }
    );
    p.on("exit", (c) => (c === 0 ? resolve() : reject(new Error(`http side ${label} exited ${c}`))));
  });
}

const cursorCompleteness = {};
let runError = null;

try {
  // ---- DB layer A/B with indexes on for candidate arm ----
  await runDbLayer("postmerge-db-base", path.join(resolvedBase, "src"), resolvedBase);
  for (const stmt of migStatements) await sqlAdmin.unsafe(stmt);
  await sqlAdmin.unsafe("ANALYZE");

  // Cursor completeness oracle on merged project tracks.ts WITH I1/I2 indexes present.
  process.env.DATABASE_URL = PERF_DB_URL;
  process.env.EAZO_LOCAL_PREVIEW_MOCK = "0";
  const { queryTracks } = await import(pathToFileURL(path.join(PROJECT_ROOT, "src/lib/db/queries/tracks.ts")).href);
  const expectedCount = (await sqlAdmin.unsafe("SELECT count(*)::int AS c FROM public.tracks WHERE status='visible'"))[0].c;
  const expectedIdsSet = new Set((await sqlAdmin.unsafe("SELECT id FROM public.tracks WHERE status='visible'")).map((r) => r.id));
  for (const sort of ["latest", "hot"]) {
    const t0 = performance.now();
    const seen = new Set();
    let cursor;
    let pages = 0;
    let firstTotal = null;
    const maxPages = Math.ceil(expectedCount / 20) + 50;
    do {
      const res = await queryTracks({ sort, limit: 20, ...(cursor ? { cursor } : {}) });
      if (firstTotal === null) firstTotal = res.total;
      pages++;
      for (const t of res.tracks) seen.add(t.id);
      cursor = res.nextCursor;
      if (!res.hasMore || !cursor) break;
      if (pages > maxPages) throw new Error(`Pagination exceeded maxPages (${maxPages}) on ${sort}`);
    } while (true);
    cursorCompleteness[sort] = {
      expectedVisibleCount: expectedCount,
      firstPageTotalField: firstTotal,
      pagesFetched: pages,
      uniqueIdsCollected: seen.size,
      exactSetMatch: seen.size === expectedCount && [...seen].every((id) => expectedIdsSet.has(id)),
      elapsedMs: Math.round(performance.now() - t0),
    };
    console.log(`[postmerge] cursor completeness sort=${sort}:`, JSON.stringify(cursorCompleteness[sort]));
  }

  await runDbLayer("postmerge-db-cand", path.join(PROJECT_ROOT, "src"), PROJECT_ROOT);
  for (const name of ["generation_jobs_active_created_idx", "tracks_visible_created_ms_id_idx", "tracks_visible_feed_hot_idx"]) {
    await sqlAdmin.unsafe(`DROP INDEX IF EXISTS public."${name}"`);
  }
  await sqlAdmin.unsafe("ANALYZE");

  const dbBase = JSON.parse(fs.readFileSync(path.join(RESULTS_DIR, "db-layer-postmerge-db-base.json"), "utf8"));
  const dbCand = JSON.parse(fs.readFileSync(path.join(RESULTS_DIR, "db-layer-postmerge-db-cand.json"), "utf8"));
  const dbRep = runDbComparison(dbBase, dbCand, { thresholdMs: 0, onlyPrefix: "", scenarioThresholds: null });
  dbRep.kind = "postmerge-combined-confirmation-not-preregistered-axis";
  dbRep.cursorCompleteness = cursorCompleteness;
  fs.writeFileSync(path.join(RESULTS_DIR, "postmerge-ab-db.json"), JSON.stringify(dbRep, null, 2));
  console.log("\n=== POSTMERGE DB COMPARISON (threshold=0ms, cand includes I1+I2+I4) ===");
  for (const [k, v] of Object.entries(dbRep.scenarios)) {
    console.log(`${k.padEnd(32)} base=${String(v.baseP50).padStart(7)} cand=${String(v.candP50).padStart(7)} diff=${String(v.medianImprovementPct).padStart(6)}% CI=[${v.improvement95CIms[0]},${v.improvement95CIms[1]}] sem=${v.semantic.pass}`);
  }

  // ---- HTTP layer A/B at credDelay=50 and credDelay=0 ----
  for (const credDelay of [50, 0]) {
    const tag = credDelay === 0 ? "c0" : "c50";
    const baseLabel = `postmerge-http-base-${tag}`;
    const candLabel = `postmerge-http-cand-${tag}`;
    await runHttpSide(baseLabel, resolvedBase, credDelay, 40);
    // Apply I1+I2+I4 for candidate arm (and keep applied only during candidate HTTP measurement)
    for (const stmt of migStatements) await sqlAdmin.unsafe(stmt);
    await sqlAdmin.unsafe("ANALYZE");
    try {
      await runHttpSide(candLabel, mergedBuildDir, credDelay, 40);
    } finally {
      for (const name of ["generation_jobs_active_created_idx", "tracks_visible_created_ms_id_idx", "tracks_visible_feed_hot_idx"]) {
        await sqlAdmin.unsafe(`DROP INDEX IF EXISTS public."${name}"`);
      }
      await sqlAdmin.unsafe("ANALYZE");
    }
    const b = JSON.parse(fs.readFileSync(path.join(RESULTS_DIR, `http-${baseLabel}.json`), "utf8"));
    const c = JSON.parse(fs.readFileSync(path.join(RESULTS_DIR, `http-${candLabel}.json`), "utf8"));
    const rep = runComparison({ base: b, cand: c, thresholdMs: 0, urlCacheCandidate: true });
    rep.kind = "postmerge-combined-confirmation-not-preregistered-axis";
    rep.config = { credDelayMs: credDelay, samples: 40, concurrency: 1, warmup: 6, baselineCode: "0e2a3b1 (no I1/I2/I4)", candidateCode: "merged workspace (C1+C2+C3+F2+F4 + pre-existing buildCursorWhere fix) + I1/I2/I4 indexes" };
    fs.writeFileSync(path.join(RESULTS_DIR, `postmerge-ab-http-${tag}.json`), JSON.stringify(rep, null, 2));
    console.log(`\n=== POSTMERGE HTTP COMPARISON (${tag}, credDelay=${credDelay}ms, threshold=0ms) ===`);
    for (const [k, v] of Object.entries(rep.scenarios)) {
      console.log(`${k.padEnd(32)} base=${String(v.base.median).padStart(7)} cand=${String(v.cand.median).padStart(7)} diff=${String(v.medianImprovementPct).padStart(6)}% CI=[${String(v.improvement95CIms[0]).padStart(6)},${String(v.improvement95CIms[1]).padStart(6)}] sem=${v.semantic.pass} cred=${v.credCalls[0]}->${v.credCalls[1]}`);
    }
  }
} catch (e) {
  runError = e;
  console.error("[postmerge] FAILED:", e);
} finally {
  for (const name of ["generation_jobs_active_created_idx", "tracks_visible_created_ms_id_idx", "tracks_visible_feed_hot_idx"]) {
    try { await sqlAdmin.unsafe(`DROP INDEX IF EXISTS public."${name}"`); } catch {}
  }
  try { await sqlAdmin.unsafe("ANALYZE"); } catch {}
  let restoredExact = false;
  try {
    const afterIndexes = await getIndexNames();
    restoredExact = JSON.stringify(afterIndexes) === JSON.stringify(initialIndexes);
    fs.writeFileSync(
      path.join(RESULTS_DIR, "postmerge-db-state-restored.json"),
      JSON.stringify({ restoredExact, initialCount: initialIndexes.length, afterCount: afterIndexes.length, afterIndexes, preregShaUnchanged: sha256File(preregPath) === PREREG_EXPECTED_SHA }, null, 2)
    );
    console.log(`[postmerge] neon_perf indexes restored exact=${restoredExact} (${afterIndexes.length} indexes)`);
  } catch (e) {
    runError = runError || e;
  }
  if (sha256File(preregPath) !== PREREG_EXPECTED_SHA && !runError) runError = new Error("Prereg SHA changed during run!");
  try { await sqlAdmin.end(); } catch {}
  process.exit(runError ? 1 : 0);
}
