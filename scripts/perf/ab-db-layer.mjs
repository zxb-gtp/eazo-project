/**
 * Paired DB-layer A/B on neon_perf with optional SQL apply/restore (for index A/B without code rebuild).
 * Usage:
 *  node scripts/perf/ab-db-layer.mjs --axis I1-latest-expr-index --samples 80 --only-prefix q_tracks \
 *    --apply-sql "CREATE INDEX ... " --restore-sql "DROP INDEX IF EXISTS ..."
 */
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import postgres from "postgres";
import { PROJECT_ROOT, RESULTS_DIR, PERF_DB_URL } from "./lib-perf.mjs";
import { runDbComparison } from "./compare-db-layer.mjs";

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

import os from "node:os";
const axis = arg("axis");
const srcDir = path.resolve(arg("src-dir", path.join(os.tmpdir(), "neon-perf-base")));
const srcDirCand = path.resolve(arg("cand-src-dir", srcDir));
const samples = Number(arg("samples", 80));
const warmup = Number(arg("warmup", 12));
const onlyPrefix = arg("only-prefix", "");
const applySql = arg("apply-sql", "");
const restoreSql = arg("restore-sql", "");

const preregPath = path.join(RESULTS_DIR, "preregistered-thresholds.json");
const prereg = JSON.parse(fs.readFileSync(preregPath, "utf8"))[axis];
if (!prereg) throw new Error(`No pre-registered thresholds for axis "${axis}"`);

const safe = axis.toLowerCase().replace(/[^a-z0-9]+/g, "-");
const baseLabel = `abbase-${safe}`;
const candLabel = `abcand-${safe}`;

function runLayer(label, dir) {
  return new Promise((resolve, reject) => {
    const p = spawn(
      process.execPath,
      ["--import", "tsx", path.join(PROJECT_ROOT, "scripts/perf/bench-db-layer.mts"), "--label", label, "--samples", String(samples), "--warmup", String(warmup), "--src-root", path.join(dir, "src")],
      { cwd: dir, stdio: "inherit", env: { ...process.env, DATABASE_URL: PERF_DB_URL, EAZO_LOCAL_PREVIEW_MOCK: "0", TSX_TSCONFIG_PATH: path.join(dir, "tsconfig.json") }, windowsHide: true }
    );
    p.on("exit", (c) => (c === 0 ? resolve() : reject(new Error(`${label} exited ${c}`))));
  });
}

let sql = null;
try {
  await runLayer(baseLabel, srcDir);
  if (applySql) {
    sql = postgres(PERF_DB_URL, { max: 1 });
    console.log("[ab-db-layer] Applying SQL on neon_perf...");
    for (const stmt of applySql.split(/;\s*\n|;\s*$/).map((s) => s.trim()).filter(Boolean)) {
      await sql.unsafe(stmt);
    }
    await sql.unsafe("ANALYZE");
  }
  await runLayer(candLabel, srcDirCand);
} finally {
  if (restoreSql) {
    if (!sql) sql = postgres(PERF_DB_URL, { max: 1 });
    console.log("[ab-db-layer] Restoring SQL on neon_perf...");
    for (const stmt of restoreSql.split(/;\s*\n|;\s*$/).map((s) => s.trim()).filter(Boolean)) {
      try { await sql.unsafe(stmt); } catch (e) { console.error("Restore stmt failed:", stmt, e.message); }
    }
    await sql.unsafe("ANALYZE");
  }
  if (sql) await sql.end();
}

const base = JSON.parse(fs.readFileSync(path.join(RESULTS_DIR, `db-layer-${baseLabel}.json`), "utf8"));
const cand = JSON.parse(fs.readFileSync(path.join(RESULTS_DIR, `db-layer-${candLabel}.json`), "utf8"));
  const rep = runDbComparison(base, cand, {
    thresholdMs: prereg.defaultThresholdMs ?? 0,
    onlyPrefix,
    scenarioThresholds: prereg.scenarioThresholds || null,
  });
  // Also verify candidate and baseline ran from distinct expected srcRoot trees when candidate code differs
  const srcRoots = { baseSrcRoot: base.srcRoot, candSrcRoot: cand.srcRoot };
rep.axis = axis;
rep.preregisteredAt = prereg.registeredAt;
rep.srcRoots = srcRoots;
rep.config = { samples, warmup, onlyPrefix, srcDir, srcDirCand };
const outPath = path.join(RESULTS_DIR, `ab-db-${axis}.json`);
fs.writeFileSync(outPath, JSON.stringify(rep, null, 2));
console.log(`\n=== DB LAYER AB axis=${axis} contextValid=${rep.contextValid} ===`);
for (const [k, v] of Object.entries(rep.scenarios)) {
  console.log(
    k.padEnd(32), v.verdict.padEnd(9), `base=${v.baseP50}ms cand=${v.candP50}ms diff=${v.medianImprovementPct}% CI=[${v.improvement95CIms[0]}, ${v.improvement95CIms[1]}] th=${v.thresholdMs} sem=${v.semantic.pass}`
  );
}
console.log(`Saved ${outPath}`);
