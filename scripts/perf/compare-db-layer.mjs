/**
 * Compares two bench-db-layer.mts runs with strict JSON oracle + seeded bootstrap median-improvement CI.
 * Usage: node scripts/perf/compare-db-layer.mjs --base db-layer-base.json --cand db-layer-cand.json --out cmp.json [--only-prefix q_tracks]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { RESULTS_DIR } from "./lib-perf.mjs";
import { bootstrapMedianImprovement, canonicalize, deepEqual, formatCommentTimeLabel } from "./compare-http.mjs";

function clone(v) {
  return JSON.parse(JSON.stringify(v));
}

/**
 * Per-sample DB oracle when full bodies & wall intervals are recorded:
 * Verifies comment `time` against the sample's own wall interval (must equal formatCommentTimeLabel at
 * either interval endpoint — label is a monotonic step function of nowMs), strips ONLY `time`, and
 * compares the rest of every sample's body strictly against baseline's corresponding sample.
 * Also checks baseline and candidate intra-run stability after stripping verified clock labels.
 */
export function evaluateDbBodiesOracle(name, b, c) {
  if (!b.bodies || !c.bodies || !b.wall || !c.wall) {
    const exactOracleB = b.oracle === c.oracle;
    return { pass: exactOracleB && b.allSamplesMatchFirst !== false && c.allSamplesMatchFirst !== false, mode: "legacy-oracle", exactOracleB };
  }
  const isComments = name.includes("comment");
  // listTrackComments anchors `time` to createdAt + SQL ageSec (`now()::timestamp - created_at`), which differs
  // from Node wall clock by a FIXED session-timezone offset (e.g. +480 min for Asia/Shanghai on timestamp-without-tz).
  // Infer allowed constant offsets (15-min grid, covers all real timezones) from baseline sample 0 across all items,
  // then require one common offset to validate every item at [t0+off, t1+off] across ALL baseline & candidate samples.
  const labelOkAt = (item, t0, t1, offMin) => {
    const vLo = formatCommentTimeLabel(item.createdAt, t0 + offMin * 60000, "zh-CN");
    const vHi = formatCommentTimeLabel(item.createdAt, t1 + offMin * 60000, "zh-CN");
    return item.time === vLo || item.time === vHi;
  };
  let validOffsets = null;
  const cleanSample = (parsed, t0, t1, offMin) => {
    if (!isComments) return canonicalize(parsed);
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.items)) return null;
    const out = clone(parsed);
    for (const item of out.items) {
      if (!item || typeof item.time !== "string" || !item.createdAt) return null;
      if (!labelOkAt(item, t0, t1, offMin)) return null;
      delete item.time;
    }
    return canonicalize(out);
  };

  const nB = b.bodies.length, nC = c.bodies.length;
  if (nB !== nC || b.raw.length !== nB || c.raw.length !== nC) return { pass: false, mode: "per-sample-clock-verified", reason: "sample count mismatch" };

  if (isComments) {
    let firstP;
    try { firstP = JSON.parse(b.bodies[0]); } catch { return { pass: false, mode: "per-sample-clock-verified", side: "base", reason: "invalid baseline JSON", index: 0 }; }
    if (!firstP || !Array.isArray(firstP.items)) return { pass: false, mode: "per-sample-clock-verified", reason: "missing items" };
    const [t0_0, t1_0] = b.wall[0];
    validOffsets = [];
    for (let off = -840; off <= 840; off += 15) {
      if (firstP.items.every((it) => it && typeof it.time === "string" && it.createdAt && labelOkAt(it, t0_0, t1_0, off))) {
        validOffsets.push(off);
      }
    }
    if (!validOffsets.length) return { pass: false, mode: "per-sample-clock-verified", side: "base", reason: "no constant tz offset explains baseline sample 0 labels", index: 0 };
    // Also require candidate sample 0 compatible with at least one shared offset
    let candFirstP;
    try { candFirstP = JSON.parse(c.bodies[0]); } catch { return { pass: false, mode: "per-sample-clock-verified", side: "cand", reason: "invalid candidate JSON", index: 0 }; }
    if (!candFirstP || !Array.isArray(candFirstP.items)) return { pass: false, mode: "per-sample-clock-verified", side: "cand", reason: "missing candidate items", index: 0 };
    validOffsets = validOffsets.filter((off) =>
      candFirstP.items.every((it) => it && typeof it.time === "string" && it.createdAt && labelOkAt(it, c.wall[0][0], c.wall[0][1], off))
    );
    if (!validOffsets.length) return { pass: false, mode: "per-sample-clock-verified", reason: "no shared constant tz offset between baseline and candidate labels", index: 0 };
  }

  let parsedB = [], parsedC = [];
  for (let i = 0; i < nB; i++) {
    try { parsedB.push(JSON.parse(b.bodies[i])); } catch { return { pass: false, mode: "per-sample-clock-verified", side: "base", reason: "invalid baseline JSON", index: i }; }
  }
  for (let i = 0; i < nC; i++) {
    try { parsedC.push(JSON.parse(c.bodies[i])); } catch { return { pass: false, mode: "per-sample-clock-verified", side: "cand", reason: "invalid candidate JSON", index: i }; }
  }
  if (isComments) {
    validOffsets = validOffsets.filter((off) => {
      for (let i = 0; i < nB; i++) if (cleanSample(parsedB[i], b.wall[i][0], b.wall[i][1], off) === null) return false;
      for (let i = 0; i < nC; i++) if (cleanSample(parsedC[i], c.wall[i][0], c.wall[i][1], off) === null) return false;
      return true;
    });
    if (!validOffsets.length) return { pass: false, mode: "per-sample-clock-verified", reason: "no single constant tz offset valid across all baseline and candidate samples", index: -1 };
  }
  const offUsed = isComments ? validOffsets[0] : 0;
  let bClean0 = null;
  for (let i = 0; i < nB; i++) {
    const cl = cleanSample(parsedB[i], b.wall[i][0], b.wall[i][1], offUsed);
    if (cl === null) return { pass: false, mode: "per-sample-clock-verified", side: "base", reason: "baseline sample failed clean", index: i };
    const s = JSON.stringify(cl);
    if (bClean0 === null) bClean0 = s;
    else if (s !== bClean0) return { pass: false, mode: "per-sample-clock-verified", side: "base", reason: "baseline non-clock result drifted across samples", index: i };
  }
  for (let i = 0; i < nC; i++) {
    const cl = cleanSample(parsedC[i], c.wall[i][0], c.wall[i][1], offUsed);
    if (cl === null || JSON.stringify(cl) !== bClean0) {
      return { pass: false, mode: "per-sample-clock-verified", side: "cand", reason: "candidate sample mismatch or invalid clock label", index: i };
    }
  }
  return { pass: true, mode: isComments ? "per-sample-clock-verified-fixed-tz-offset" : "per-sample-exact-canonical", offsetUsedMinutes: offUsed, sharedConstantOffsetsMin: validOffsets, samplesCompared: nB };
}

export function runDbComparison(base, cand, { thresholdMs = 0, onlyPrefix = "", scenarioThresholds = null } = {}) {
  const contextChecks = { samples: base.config.samples === cand.config.samples };
  const contextValid = Object.values(contextChecks).every(Boolean);
  const scenarios = {};
  for (const name of Object.keys(base.results)) {
    if (onlyPrefix && !name.startsWith(onlyPrefix)) continue;
    if (!cand.results[name]) continue;
    const b = base.results[name];
    const c = cand.results[name];
    const dbOracle = evaluateDbBodiesOracle(name, { ...b, oracle: base.oracle?.[name] }, { ...c, oracle: cand.oracle?.[name] });
    const semanticPass = dbOracle.pass;
    const bStable = semanticPass;
    const cStable = semanticPass;
    const exactOracleB = semanticPass;
    const ci = bootstrapMedianImprovement(b.raw, c.raw);
    const th = scenarioThresholds && typeof scenarioThresholds[name] === "number" ? scenarioThresholds[name] : thresholdMs;
    let verdict = "REJECT";
    if (!contextValid) verdict = "REMEASURE";
    else if (!semanticPass) verdict = "RESTORE";
    else if (ci.lower95 > th) verdict = "ACCEPT";
    scenarios[name] = {
      verdict,
      thresholdMs: th,
      baseP50: b.summary.median,
      candP50: c.summary.median,
      medianImprovementMs: Math.round((b.summary.median - c.summary.median) * 100) / 100,
      medianImprovementPct: Math.round(((b.summary.median - c.summary.median) / b.summary.median) * 1000) / 10,
      improvement95CIms: [ci.lower95, ci.upper95],
      baseP95: b.summary.p95,
      candP95: c.summary.p95,
      semantic: { pass: semanticPass, exactOracleB, bStable, cStable, detail: dbOracle },
    };
  }
  return { contextValid, contextChecks, method: { thresholdMs, resamples: 10000, seed: 42, onlyPrefix }, scenarios };
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
  function arg(n, d) {
    const i = process.argv.indexOf(`--${n}`);
    return i >= 0 ? process.argv[i + 1] : d;
  }
  const base = JSON.parse(fs.readFileSync(path.resolve(RESULTS_DIR, arg("base"))), "utf8");
  const cand = JSON.parse(fs.readFileSync(path.resolve(RESULTS_DIR, arg("cand"))), "utf8");
    const thresholdMs = Number(arg("threshold-ms", 0));
  const onlyPrefix = arg("only-prefix", "");
  const rep = runDbComparison(base, cand, { thresholdMs, onlyPrefix });
  const out = arg("out", "compare-db-latest.json");
  fs.writeFileSync(path.resolve(RESULTS_DIR, out), JSON.stringify(rep, null, 2));
  console.log(`contextValid=${rep.contextValid} thresholdMs=${thresholdMs}`);
  for (const [k, v] of Object.entries(rep.scenarios)) {
    console.log(
      k.padEnd(32),
      v.verdict.padEnd(9),
      `base=${v.baseP50}ms cand=${v.candP50}ms diff=${v.medianImprovementPct}% CI=[${v.improvement95CIms[0]}, ${v.improvement95CIms[1]}] sem=${v.semantic.pass}`
    );
  }
}
