/**
 * Paired HTTP A/B runner: runs fresh baseline then candidate on the same port & DB, then runs runComparison
 * using pre-registered thresholds from scripts/perf/results/preregistered-thresholds.json [axis].
 *
 * Usage:
 *  node scripts/perf/ab-http.mjs --axis C2-playback-url-cache --cand-dir C:\...\cand --samples 50 --concurrency 1 --cred-delay 20
 *  (omit --cand-dir and pass --use-server-index for DB index-only A/B: baseline without index, apply SQL via --apply-sql, measure, drop SQL via --restore-sql)
 */
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { PROJECT_ROOT, RESULTS_DIR, PERF_DB_URL, STUB_PORT } from "./lib-perf.mjs";
import { runComparison } from "./compare-http.mjs";

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}
const args = process.argv.slice(2);
const envOverrides = {};
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--env") {
    const [k, ...rest] = args[i + 1].split("=");
    envOverrides[k] = rest.join("=");
    i++;
  }
}

const axis = arg("axis");
if (!axis) throw new Error("--axis required");
const preregPath = path.join(RESULTS_DIR, "preregistered-thresholds.json");
const preregAll = JSON.parse(fs.readFileSync(preregPath, "utf8"));
const prereg = preregAll[axis];
if (!prereg) throw new Error(`No pre-registered thresholds for axis "${axis}" in ${preregPath}. Register before measuring!`);

const baseDir = arg("base-dir", path.join(os.tmpdir(), "neon-perf-base"));
const candDir = arg("cand-dir", baseDir);
import os from "node:os";

const port = arg("port", "3200");
const samples = arg("samples", "50");
const concurrency = arg("concurrency", "1");
const credDelay = arg("cred-delay", "0");
const warmup = arg("warmup", "6");
const only = arg("only", "");
const applySql = arg("apply-sql", "");
const restoreSql = arg("restore-sql", "");

function runOneSide(label, dir) {
  return new Promise((resolve, reject) => {
    const cmd = [
      path.join(PROJECT_ROOT, "scripts/perf/run-server-bench.mjs"),
      "--dir", dir,
      "--port", String(port),
      "--label", label,
      "--samples", String(samples),
      "--concurrency", String(concurrency),
      "--cred-delay", String(credDelay),
      "--warmup", String(warmup),
    ];
    if (only) cmd.push("--only", only);
    for (const [k, v] of Object.entries(envOverrides)) cmd.push("--env", `${k}=${v}`);
    const p = spawn(process.execPath, cmd, { cwd: PROJECT_ROOT, stdio: "inherit", windowsHide: true });
    p.on("exit", (c) => (c === 0 ? resolve() : reject(new Error(`side ${label} failed with code ${c}`))));
  });
}

const baseLabel = `abbase-${axis.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
const candLabel = `abcand-${axis.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;

let sql = null;
try {
  await runOneSide(baseLabel, baseDir);
  if (applySql) {
    sql = postgres(PERF_DB_URL, { max: 1 });
    console.log("Applying index SQL on neon_perf:", applySql);
    await sql.unsafe(applySql);
    await sql.unsafe("ANALYZE");
  }
  await runOneSide(candLabel, candDir);
} finally {
  if (restoreSql) {
    if (!sql) sql = postgres(PERF_DB_URL, { max: 1 });
    console.log("Restoring DB state:", restoreSql);
    try { await sql.unsafe(restoreSql); await sql.unsafe("ANALYZE"); } catch (e) { console.error("Restore SQL failed!", e); }
  }
  if (sql) await sql.end();
}

const base = JSON.parse(fs.readFileSync(path.join(RESULTS_DIR, `http-${baseLabel}.json`), "utf8"));
const cand = JSON.parse(fs.readFileSync(path.join(RESULTS_DIR, `http-${candLabel}.json`), "utf8"));
const report = runComparison({
  base,
  cand,
  thresholdMs: prereg.defaultThresholdMs ?? 0,
  scenarioThresholds: prereg.scenarioThresholds || null,
  urlCacheCandidate: Boolean(prereg.urlCacheCandidate),
});
report.axis = axis;
report.preregisteredAt = prereg.registeredAt;
report.preregisteredNote = prereg.note || "";
report.contextExtra = { samples: Number(samples), concurrency: Number(concurrency), credDelayMs: Number(credDelay), envOverrides };
const outFile = path.join(RESULTS_DIR, `ab-${axis}.json`);
fs.writeFileSync(outFile, JSON.stringify(report, null, 2));

console.log(`\n=== AB RESULT axis=${axis} contextValid=${report.contextValid} ===`);
console.log(
  "scenario".padEnd(32), "verdict".padEnd(9), "baseP50".padStart(8), "candP50".padStart(8), "diff%".padStart(8), "95%CI(ms)".padStart(20), "th(ms)".padStart(7), "cred(B->C)".padStart(12)
);
for (const [k, v] of Object.entries(report.scenarios)) {
  console.log(
    k.padEnd(32), v.verdict.padEnd(9), String(v.base.median).padStart(8), String(v.cand.median).padStart(8),
    (v.medianImprovementPct + "%").padStart(8), `[${v.improvement95CIms[0]}, ${v.improvement95CIms[1]}]`.padStart(20),
    String(v.thresholdMs).padStart(7), `${v.credCalls[0]}->${v.credCalls[1]}`.padStart(12)
  );
}
console.log(`Saved ${outFile}`);
