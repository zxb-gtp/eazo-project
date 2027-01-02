/**
 * final-verify.mjs — 收尾核验：DB 完全恢复、预登记 SHA 未变、F3/F1 非预登记诊断指标统计
 */
import fs from "node:fs";
import crypto from "node:crypto";
import postgres from "postgres";
import { PERF_DB_URL, RESULTS_DIR } from "./lib-perf.mjs";
import { bootstrapMedianImprovement } from "./compare-http.mjs";

const EXPECTED_PREREG_SHA = "e51769a250522b265c8e36e5985b5150e6b88d152b41373716c2896848956cc7";
const preregBytes = fs.readFileSync(`${RESULTS_DIR}/preregistered-thresholds.json`);
const preregSha = crypto.createHash("sha256").update(preregBytes).digest("hex");

const sql = postgres(PERF_DB_URL, { max: 1 });
const countOf = async (t) => (await sql.unsafe(`SELECT count(*)::int AS c FROM public.${t}`))[0].c;
const dbCounts = {
  tracks: await countOf("tracks"),
  generation_jobs: await countOf("generation_jobs"),
  track_comments: await countOf("track_comments"),
};
const exts = (await sql.unsafe("SELECT extname FROM pg_extension ORDER BY extname")).map((r) => r.extname);
const indexes = (await sql.unsafe("SELECT tablename, indexname FROM pg_indexes WHERE schemaname = 'public' ORDER BY tablename, indexname")).map((r) => `${r.tablename}:${r.indexname}`);
const perfCandLeft = indexes.filter((x) => x.includes("perf_cand"));
await sql.end();

const dbOk =
  dbCounts.tracks === 20000 &&
  dbCounts.generation_jobs === 50000 &&
  dbCounts.track_comments === 100000 &&
  exts.length === 1 &&
  exts[0] === "plpgsql" &&
  perfCandLeft.length === 0;

function extractMetricSeries(runJson, section, field) {
  const out = [];
  const arr = (runJson.raw && runJson.raw[section]) || [];
  if (!Array.isArray(arr)) return out;
  for (const item of arr) {
    const v = item && item[field];
    if (typeof v === "number" && Number.isFinite(v)) out.push(v);
  }
  return out;
}

function median(arr) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

const f3b = JSON.parse(fs.readFileSync(`${RESULTS_DIR}/browser-abbase-f3-bpm-worker.json`, "utf8"));
const f3c = JSON.parse(fs.readFileSync(`${RESULTS_DIR}/browser-abcand-f3-bpm-worker.json`, "utf8"));

function nonRegDiagnostic(label, baseArr, candArr) {
  const ci = bootstrapMedianImprovement(baseArr, candArr, { seed: 42, resamples: 10000 });
  return {
    label,
    n: [baseArr.length, candArr.length],
    baseP50: median(baseArr),
    candP50: median(candArr),
    baseMinMax: baseArr.length ? [Math.min(...baseArr), Math.max(...baseArr)] : null,
    candMinMax: candArr.length ? [Math.min(...candArr), Math.max(...candArr)] : null,
    improvementMs: median(baseArr) !== null && median(candArr) !== null ? Math.round((median(baseArr) - median(candArr)) * 10) / 10 : null,
    improvement95CIms: ci ? [ci.lower95, ci.upper95] : null,
  };
}

const f3Diag = {
  note: "EXPLORATORY / NON-PRE-REGISTERED diagnostics computed after seeing F3 pre-registered REJECT; used only to explain mechanism, NOT to claim pre-registered ACCEPT.",
  postDecodeTaskDurMs: nonRegDiagnostic("rhythmAi.postDecodeTaskDurMs", extractMetricSeries(f3b, "rhythmAi", "postDecodeTaskDurMs"), extractMetricSeries(f3c, "rhythmAi", "postDecodeTaskDurMs")),
  longTaskMaxEarlyMs: nonRegDiagnostic("rhythmAi.longTaskMaxEarly", extractMetricSeries(f3b, "rhythmAi", "longTaskMaxEarly"), extractMetricSeries(f3c, "rhythmAi", "longTaskMaxEarly")),
  analysisWindowMaxTaskMs: nonRegDiagnostic("rhythmAi.analysisWindowMaxTaskMs", extractMetricSeries(f3b, "rhythmAi", "analysisWindowMaxTaskMs"), extractMetricSeries(f3c, "rhythmAi", "analysisWindowMaxTaskMs")),
  timeToRunningMs: nonRegDiagnostic("rhythmAi.timeToRunningMs", extractMetricSeries(f3b, "rhythmAi", "timeToRunningMs"), extractMetricSeries(f3c, "rhythmAi", "timeToRunningMs")),
};

// Summarize all 4 browser reports
const browserAxes = ["f1-synth-invariants", "f2-overlay-wav-cache", "f3-bpm-worker", "f4-feed-progressive"];
const browserSummary = {};
for (const axis of browserAxes) {
  const r = JSON.parse(fs.readFileSync(`${RESULTS_DIR}/ab-browser-${axis}.json`, "utf8"));
  browserSummary[axis] = {
    overall: r.overall,
    contextValid: r.contextValid,
    guardsPass: r.guardsPass,
    guards: r.guards,
    metrics: Array.isArray(r.metrics) ? r.metrics : Object.values(r.metrics || {}),
  };
}

const out = {
  verifiedAt: new Date().toISOString(),
  preregSha256: preregSha,
  preregShaUnchanged: preregSha === EXPECTED_PREREG_SHA,
  dbOk,
  dbCounts,
  extensions: exts,
  indexCountAllPublic: indexes.length,
  indexesOnThreeCoreTables: indexes.filter((i) => i.startsWith("tracks:") || i.startsWith("track_comments:") || i.startsWith("generation_jobs:")),
  leftoverPerfIndexes: perfCandLeft,
  browserSummary,
  f3ExploratoryDiagnostics: f3Diag,
};
fs.writeFileSync(`${RESULTS_DIR}/final-verification.json`, JSON.stringify(out, null, 2));
console.log("preregShaUnchanged:", out.preregShaUnchanged);
console.log("dbOk:", dbOk, "counts:", JSON.stringify(dbCounts), "exts:", JSON.stringify(exts), "coreTableIndexes:", out.indexesOnThreeCoreTables.length, "leftoverPerf:", perfCandLeft.length);
console.log("F3 exploratory diagnostics:", JSON.stringify(f3Diag, null, 2));
