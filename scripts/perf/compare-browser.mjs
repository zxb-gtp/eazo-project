/**
 * Deterministic A/B comparison for bench-browser.mjs outputs using pre-registered spec.
 * Spec JSON example:
 * {
 *   "label": "overlay-wav-cache",
 *   "metrics": [
 *     { "name": "overlay_warm_readyMs", "basePath": "overlayWarm.readyMs", "candPath": "overlayWarm.readyMs", "threshold": 20 },
 *     { "name": "overlay_warm_longTaskMaxMs", "basePath": "overlayWarm.longTaskMaxMs", "candPath": "overlayWarm.longTaskMaxMs", "threshold": 20 }
 *   ],
 *   "guards": { "overlayWavShaMatch": true, "rhythmAiBpmTagMatch": false }
 * }
 * Verdict rule per metric: ACCEPT iff contextValid && semanticPass && all target metrics CI lower95 > threshold
 * (each metric's verdict is also reported individually).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { RESULTS_DIR } from "./lib-perf.mjs";
import { bootstrapMedianImprovement } from "./compare-http.mjs";

export function getByPath(obj, p) {
  return p.split(".").reduce((acc, k) => (acc == null ? undefined : acc[k]), obj);
}

export function evaluateBrowserGuards(base, cand, guards = {}) {
  const results = {};
  if (guards.maxPageErrors !== undefined && guards.maxPageErrors !== null) {
    results.pageErrors = { pass: cand.pageErrors.length <= guards.maxPageErrors, base: base.pageErrors.length, cand: cand.pageErrors.length, limit: guards.maxPageErrors };
  }
  if (guards.overlayWavShaMatch) {
    // Map trackId -> baseline cold sha (from cold opens; also check all baseline opens for that track agree)
    const baseByTrack = new Map();
    for (const s of [...base.raw.overlayCold, ...base.raw.overlayWarm]) {
      if (!s.wavSha256 || !/^[0-9a-f]{64}$/.test(s.wavSha256)) {
        results.overlayWavShaMatch = { pass: false, reason: "missing/invalid wavSha256 in baseline" };
        break;
      }
      if (baseByTrack.has(s.trackId || s.targetId) && baseByTrack.get(s.trackId || s.targetId).sha !== s.wavSha256) {
        results.overlayWavShaMatch = { pass: false, reason: "baseline produced different WAV for same track across opens" };
        break;
      }
      baseByTrack.set(s.trackId || s.targetId, { sha: s.wavSha256, bytes: s.wavBytes });
    }
    if (!results.overlayWavShaMatch) {
      let ok = true;
      let mismatches = 0;
      let checked = 0;
      for (const s of [...cand.raw.overlayCold, ...cand.raw.overlayWarm]) {
        const key = s.trackId || s.targetId;
        const exp = baseByTrack.get(key);
        if (!exp) continue; // only compare tracks present in both runs
        checked++;
        if (!s.wavSha256 || s.wavSha256 !== exp.sha || s.wavBytes !== exp.bytes) {
          ok = false;
          mismatches++;
        }
      }
      if (checked === 0) ok = false;
      results.overlayWavShaMatch = { pass: ok, checked, mismatches };
    }
  }
  if (guards.rhythmAiBpmTagMatch) {
    const bSet = [...new Set(base.raw.rhythmAi.map((s) => s.bpmTagAfter))].sort();
    const cSet = [...new Set(cand.raw.rhythmAi.map((s) => s.bpmTagAfter))].sort();
    results.rhythmAiBpmTagMatch = { pass: JSON.stringify(bSet) === JSON.stringify(cSet) && bSet.length > 0 && !bSet.includes(null), base: bSet, cand: cSet };
  }
  if (guards.feedPoolExactMatch) {
    const bF = base.raw.feedSamples, cF = cand.raw.feedSamples;
    let ok = bF.length === cF.length && bF.length > 0 && bF.length === base.config.iters;
    let reason = ok ? "" : "feed sample count mismatch or empty";
    for (let i = 0; ok && i < bF.length; i++) {
      const a = bF[i], b = cF[i];
      if (!Array.isArray(a.cardIdsFirstSix) || a.cardIdsFirstSix.length === 0 || a.cardIdsFirstSix.some((x) => !x)) {
        ok = false; reason = "missing cardIdsFirstSix in baseline"; break;
      }
      if (a.apiTracksCount !== b.apiTracksCount || a.apiTracksBytesTotal !== b.apiTracksBytesTotal || JSON.stringify(a.cardIdsFirstSix) !== JSON.stringify(b.cardIdsFirstSix)) {
        ok = false; reason = `feed settled pool differs at iter ${i}: count ${a.apiTracksCount}->${b.apiTracksCount}, bytes ${a.apiTracksBytesTotal}->${b.apiTracksBytesTotal}, first6 match=${JSON.stringify(a.cardIdsFirstSix) === JSON.stringify(b.cardIdsFirstSix)}`;
      }
    }
    results.feedPoolExactMatch = { pass: ok, reason, checkedIters: bF.length };
  }
  return results;
}

export function runBrowserComparison(base, cand, spec) {
  const contextChecks = {
    iters: base.config.iters === cand.config.iters,
    reopens: base.config.reopens === cand.config.reopens,
    credDelayMs: base.config.credDelayMs === cand.config.credDelayMs,
  };
  const contextValid = Object.values(contextChecks).every(Boolean);
  const guardResults = evaluateBrowserGuards(base, cand, { maxPageErrors: 0, ...spec.guards });
  const guardsPass = Object.values(guardResults).every((g) => g.pass);

  const metrics = {};
  for (const m of spec.metrics) {
    const bArr = m.basePath.split(".").slice(0, -1).reduce((o, k) => o[k], base.raw).flatMap((x) => {
      const leaf = m.basePath.split(".").pop();
      return Array.isArray(x[leaf]) ? x[leaf] : [x[leaf]];
    }).filter(Number.isFinite);
    const cArr = m.candPath.split(".").slice(0, -1).reduce((o, k) => o[k], cand.raw).flatMap((x) => {
      const leaf = m.candPath.split(".").pop();
      return Array.isArray(x[leaf]) ? x[leaf] : [x[leaf]];
    }).filter(Number.isFinite);
    const ci = bootstrapMedianImprovement(bArr, cArr);
    const bMed = bArr.length ? [...bArr].sort((a, b) => a - b)[Math.floor((bArr.length - 1) / 2)] : null;
    const cMed = cArr.length ? [...cArr].sort((a, b) => a - b)[Math.floor((cArr.length - 1) / 2)] : null;
    let verdict = "REJECT";
    if (m.kind === "nonRegression") {
      // Non-regression guard: improvement CI lower95 must not fall below (-maxRegressionMs), passed via m.threshold as negative allowed bound.
      verdict = !contextValid ? "REMEASURE" : !guardsPass ? "RESTORE" : ci.lower95 > m.threshold ? "ACCEPT" : "REGRESSION";
    } else {
      if (!contextValid) verdict = "REMEASURE";
      else if (!guardsPass) verdict = "RESTORE";
      else if (ci.lower95 > m.threshold) verdict = "ACCEPT";
    }
    metrics[m.name] = {
      verdict,
      nBase: bArr.length,
      nCand: cArr.length,
      baseMedian: bMed && Math.round(bMed * 100) / 100,
      candMedian: cMed && Math.round(cMed * 100) / 100,
      improvementPct: bMed ? Math.round(((bMed - cMed) / bMed) * 1000) / 10 : null,
      improvement95CIms: [ci.lower95, ci.upper95],
      threshold: m.threshold,
    };
  }

  const primary = spec.metrics.filter((m) => m.primary !== false && m.kind !== "nonRegression").map((m) => m.name);
  const nonRegNames = spec.metrics.filter((m) => m.kind === "nonRegression").map((m) => m.name);
  const nonRegFailed = nonRegNames.some((k) => metrics[k]?.verdict !== "ACCEPT");
  let overall = "REJECT";
  if (!contextValid) overall = "REMEASURE";
  else if (!guardsPass || nonRegFailed) overall = "RESTORE";
  else if (primary.length > 0 && primary.every((k) => metrics[k]?.verdict === "ACCEPT")) overall = "ACCEPT";

  return { comparedAt: new Date().toISOString(), baseLabel: base.label, candLabel: cand.label, contextValid, contextChecks, guards: guardResults, guardsPass, overall, primary, metrics, spec };
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
  function arg(n, d) {
    const i = process.argv.indexOf(`--${n}`);
    return i >= 0 ? process.argv[i + 1] : d;
  }
  const base = JSON.parse(fs.readFileSync(path.resolve(RESULTS_DIR, arg("base"))), "utf8");
  const cand = JSON.parse(fs.readFileSync(path.resolve(RESULTS_DIR, arg("cand"))), "utf8");
  const specPath = arg("spec");
  const spec = JSON.parse(fs.readFileSync(path.isAbsolute(specPath) ? specPath : path.resolve(RESULTS_DIR, specPath), "utf8"));
  const rep = runBrowserComparison(base, cand, spec);
  const out = arg("out", `compare-browser-${spec.label}.json`);
  fs.writeFileSync(path.resolve(RESULTS_DIR, out), JSON.stringify(rep, null, 2));
  console.log(`overall=${rep.overall} contextValid=${rep.contextValid} guardsPass=${rep.guardsPass} guards=${JSON.stringify(rep.guards)}`);
  for (const [k, v] of Object.entries(rep.metrics)) {
    console.log(`${k.padEnd(36)} ${v.verdict.padEnd(9)} base=${v.baseMedian}ms cand=${v.candMedian}ms diff=${v.improvementPct}% CI=[${v.improvement95CIms[0]}, ${v.improvement95CIms[1]}] (n=${v.nBase}->${v.nCand})`);
  }
}
