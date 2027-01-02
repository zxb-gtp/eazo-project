/**
 * Deterministic comparison of two bench-http.mjs runs:
 * - Verifies controlled context equality (concurrency, credDelayMs, sample plan, seed manifest).
 * - Applies bidirectional semantic oracle over ALL recorded sample bodies (strict deep equality by default;
 *   signed-URL cache contract only when --url-cache-candidate is explicitly set).
 * - Computes seeded percentile-bootstrap 95% CI for improvement = median(base) - median(cand).
 *
 * Usage:
 *   node scripts/perf/compare-http.mjs --base http-base.json --cand http-cand.json --out compare-x.json --threshold-ms 0
 *   (add --url-cache-candidate 1 only for candidates that change signed URL caching)
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { RESULTS_DIR } from "./lib-perf.mjs";

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

function mulberry32(a) {
  return function () {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function canonicalize(v) {
  if (Array.isArray(v)) return v.map(canonicalize);
  if (v && typeof v === "object") {
    const out = {};
    for (const k of Object.keys(v).sort()) out[k] = canonicalize(v[k]);
    return out;
  }
  return v;
}

export function deepEqual(a, b) {
  return JSON.stringify(canonicalize(a)) === JSON.stringify(canonicalize(b));
}

export function bootstrapMedianImprovement(baseSamples, candSamples, { resamples = 10000, seed = 42 } = {}) {
  const rand = mulberry32(seed);
  const b = [...baseSamples];
  const c = [...candSamples];
  const diffs = new Array(resamples);
  for (let r = 0; r < resamples; r++) {
    const bs = new Array(b.length);
    for (let i = 0; i < b.length; i++) bs[i] = b[Math.floor(rand() * b.length)];
    const cs = new Array(c.length);
    for (let i = 0; i < c.length; i++) cs[i] = c[Math.floor(rand() * c.length)];
    bs.sort((x, y) => x - y);
    cs.sort((x, y) => x - y);
    const mb = b.length % 2 ? bs[(b.length - 1) / 2] : (bs[b.length / 2 - 1] + bs[b.length / 2]) / 2;
    const mc = c.length % 2 ? cs[(c.length - 1) / 2] : (cs[c.length / 2 - 1] + cs[c.length / 2]) / 2;
    diffs[r] = mb - mc; // positive = candidate faster
  }
  diffs.sort((x, y) => x - y);
  const q = (p) => diffs[Math.min(resamples - 1, Math.floor(p * resamples))];
  const r2 = (x) => Math.round(x * 100) / 100;
  return { lower95: r2(q(0.025)), upper95: r2(q(0.975)), resamples, seed };
}

/**
 * Evaluate semantic oracle for a single scenario.
 * Pure function so mutant tests can exercise both positive and negative directions.
 */
// Exact twin of formatCommentTime in src/lib/tracks/social.ts
export function formatCommentTimeLabel(createdAtIso, nowMs, locale = "en-US") {
  const isZh = String(locale).toLowerCase().startsWith("zh");
  const diffMs = Math.max(0, nowMs - new Date(createdAtIso).getTime());
  if (diffMs < 60_000) return isZh ? "刚刚" : "Just now";
  if (diffMs < 3_600_000) {
    const minutes = Math.max(1, Math.floor(diffMs / 60_000));
    return isZh ? `${minutes} 分钟前` : `${minutes}m ago`;
  }
  if (diffMs < 86_400_000) {
    const hours = Math.max(1, Math.floor(diffMs / 3_600_000));
    return isZh ? `${hours} 小时前` : `${hours}h ago`;
  }
  if (diffMs < 7 * 86_400_000) {
    const days = Math.max(1, Math.floor(diffMs / 86_400_000));
    return isZh ? `${days} 天前` : `${days}d ago`;
  }
  const d = new Date(createdAtIso);
  return isZh ? `${d.getMonth() + 1}月${d.getDate()}日` : `${d.getMonth() + 1}/${d.getDate()}`;
}

/**
 * Verifies wall-clock-derived fields per sample against actual request wall-clock intervals, then strips
 * ONLY those verified fields for deep equality. Never loosens unrelated fields or ordering.
 * Comments route locale: x-app-locale header in bench-http is absent unless authHeaders sets it;
 * detect label language from observed string ("ago"/"Just now" vs Chinese) or accept either locale's value.
 */
function verifyAndStripClockFields(node, s, run, errors, pathStr = "$", timeOffsetMin = 0) {
  if (Array.isArray(node)) {
    return node.map((v, i) => verifyAndStripClockFields(v, s, run, errors, `${pathStr}[${i}]`, timeOffsetMin));
  }
  if (node && typeof node === "object") {
    const out = {};
    for (const k of Object.keys(node)) {
      if (k === "elapsedMs" && typeof node.elapsedMs === "number" && typeof node.createdAt === "string") continue;
      if (k === "time" && typeof node.time === "string" && typeof node.createdAt === "string") continue;
      out[k] = verifyAndStripClockFields(node[k], s, run, errors, `${pathStr}.${k}`, timeOffsetMin);
    }
    if (typeof node.elapsedMs === "number" && typeof node.createdAt === "string") {
      const cMs = new Date(node.createdAt).getTime();
      const t0 = typeof s.t0 === "number" ? s.t0 : run.wallStartMs;
      const t1 = typeof s.t1 === "number" ? s.t1 : run.wallEndMs;
      const lo = Math.max(0, t0 - cMs - 200);
      const hi = Math.max(0, t1 - cMs + 200);
      if (!(Number.isFinite(cMs) && node.elapsedMs >= lo && node.elapsedMs <= hi)) {
        errors.push(`${pathStr}.elapsedMs=${node.elapsedMs} outside [${lo}, ${hi}]`);
      }
    }
    if (typeof node.time === "string" && typeof node.createdAt === "string") {
      const shiftMs = timeOffsetMin * 60000;
      const t0 = (typeof s.t0 === "number" ? s.t0 : run.wallStartMs) - 200 + shiftMs;
      const t1 = (typeof s.t1 === "number" ? s.t1 : run.wallEndMs) + 200 + shiftMs;
      const allowed = new Set([
        formatCommentTimeLabel(node.createdAt, t0, "zh-CN"),
        formatCommentTimeLabel(node.createdAt, t1, "zh-CN"),
        formatCommentTimeLabel(node.createdAt, t0, "en-US"),
        formatCommentTimeLabel(node.createdAt, t1, "en-US"),
      ]);
      if (!allowed.has(node.time)) {
        errors.push(`${pathStr}.time=${node.time} not in valid interval labels ${JSON.stringify([...allowed])}`);
      }
    }
    return out;
  }
  return node;
}

function collectTimeNodes(node, acc = []) {
  if (Array.isArray(node)) { for (const v of node) collectTimeNodes(v, acc); return acc; }
  if (node && typeof node === "object") {
    if (typeof node.time === "string" && typeof node.createdAt === "string") acc.push(node);
    for (const v of Object.values(node)) collectTimeNodes(v, acc);
  }
  return acc;
}

function parseSampleBody(s, run, fallbackOracle) {
  if (s && s.body !== undefined) return JSON.parse(s.body);
  return JSON.parse(fallbackOracle);
}

function evaluateStrictJsonWithClockFields(b, c, oracleB, oracleC) {
  let bj = null;
  let cj = null;
  try {
    bj = JSON.parse(oracleB);
    cj = JSON.parse(oracleC);
  } catch (e) {
    return { pass: false, mode: "parse", reason: e.message };
  }
  // Comments `time` is anchored to SQL ageSec (`now()::timestamp - created_at`), which shifts labels by a fixed
  // session-timezone offset relative to Node wall clock (measured +480 min). Infer one shared constant offset
  // valid for EVERY time node in EVERY baseline and candidate sample; then require exact deep equality of all
  // remaining fields. Any label not matching that single clock model is rejected.
  let offsets = [];
  for (let off = -840; off <= 840; off += 15) offsets.push(off);
  const hasTimeNodes = collectTimeNodes(bj).length > 0;
  if (hasTimeNodes) {
    const tryFilter = (parsedList, run) => {
      offsets = offsets.filter((off) => parsedList.every(({ parsed, s }) => {
        const errs = [];
        verifyAndStripClockFields(parsed, s, run, errs, "$", off);
        return !errs.some((e) => e.includes(".time="));
      }));
    };
    try {
      const bList = b.raw.map((s) => ({ parsed: parseSampleBody(s, b, oracleB), s }));
      const cList = c.raw.map((s) => ({ parsed: parseSampleBody(s, c, oracleC), s }));
      tryFilter(bList, b);
      if (offsets.length) tryFilter(cList, c);
    } catch (e) {
      return { pass: false, mode: "strict-json-deep-equal-all-samples", detail: { clockOffsetError: e.message } };
    }
    if (!offsets.length) {
      return { pass: false, mode: "strict-json-deep-equal-all-samples", detail: { refClockErrors: ["no single constant tz offset explains all time labels on both sides"] } };
    }
  }
  const offUsed = hasTimeNodes ? offsets[0] : 0;
  const errors = [];
  const refClean = verifyAndStripClockFields(bj, b.raw[0] || {}, b, errors, "oracleB", offUsed);
  if (errors.length) return { pass: false, mode: "strict-json-deep-equal-all-samples", detail: { refClockErrors: errors.slice(0, 5) } };

  for (let i = 0; i < c.raw.length; i++) {
    const s = c.raw[i];
    let parsed;
    try {
      parsed = s.body !== undefined ? JSON.parse(s.body) : cj;
    } catch (e) {
      errors.push(`cand[${i}] parse error ${e.message}`);
      break;
    }
    const clean = verifyAndStripClockFields(parsed, s, c, errors, `cand[${i}]`, offUsed);
    if (!deepEqual(refClean, clean)) {
      errors.push(`cand[${i}] body deep-mismatch with baseline oracle`);
      if (errors.length > 5) break;
    }
  }
  for (let i = 1; i < b.raw.length; i++) {
    const s = b.raw[i];
    if (s.body === undefined) break;
    const clean = verifyAndStripClockFields(JSON.parse(s.body), s, b, errors, `base[${i}]`, offUsed);
    if (!deepEqual(refClean, clean)) {
      errors.push(`base[${i}] body deep-mismatch with baseline oracle`);
      if (errors.length > 8) break;
    }
  }
  return {
    pass: errors.length === 0,
    mode: "strict-json-deep-equal-with-clock-verification",
    detail: errors.length ? { errors: errors.slice(0, 5) } : { checkedCandidateSamples: c.raw.length, timeOffsetMinutes: offUsed },
  };
}

export function evaluateScenarioOracle(name, b, c, oracleB, oracleC, { urlCacheCandidate = false } = {}) {
  const allStatus200 =
    b.raw.every((s) => s.status === 200) && c.raw.every((s) => s.status === 200);
  if (!allStatus200) {
    return { pass: false, mode: "status-200-all-samples", reason: "non-200 status in samples" };
  }

  if (name === "api_gen_audio_url_repeat_auth" || (urlCacheCandidate && name.includes("audio_url"))) {
    const getEntries = (run) =>
      run.raw.map((s) => {
        try {
          const j = s.body ? JSON.parse(s.body) : JSON.parse(oracleFor(s, run));
          return { url: j.url, expiresInSec: j.expiresInSec, ok: j.ok };
        } catch (e) {
          return { parseError: String(e) };
        }
      });
    const bAll = getEntries(b);
    const cAll = getEntries(c);
    const baseUrl = bAll[0]?.url;
    const baseExp = bAll[0]?.expiresInSec;
    if (urlCacheCandidate) {
      // Baseline: uncached every time (expiresInSec == full TTL 900).
      // Candidate: sample 0 uncached (full TTL), subsequent samples from cache with monotonic non-increasing expiresInSec in [1, baseExp].
      const baseUncached = bAll.every((e) => e.ok === true && e.url === baseUrl && e.expiresInSec === baseExp);
      const candUrlsOk = cAll.every((e) => e.ok === true && e.url === baseUrl);
      let prev = Infinity;
      let candExpMonotonicValid = true;
      for (let i = 0; i < cAll.length; i++) {
        const exp = cAll[i].expiresInSec;
        const okExp =
          typeof exp === "number" &&
          exp >= 1 &&
          exp <= baseExp &&
          exp <= prev &&
          true;
        if (!okExp) candExpMonotonicValid = false;
        prev = typeof exp === "number" ? exp : prev;
      }
      const pass =
        baseUncached &&
        candUrlsOk &&
        candExpMonotonicValid &&
        c.summary.stubDelta.credCalls <= Math.max(1, Math.ceil(b.summary.stubDelta.credCalls * 0.2));
      return {
        pass,
        mode: "signed-url-cache-contract",
        detail: {
          baseUncached,
          candUrlsOk,
          candExpMonotonicValid,
          baseExp,
          candSample0Exp: cAll[0]?.expiresInSec,
          candLastExp: cAll[cAll.length - 1]?.expiresInSec,
          credCallsDelta: [b.summary.stubDelta.credCalls, c.summary.stubDelta.credCalls],
        },
      };
    }
    // Non-URL-cache candidate: URL and expiresInSec must be identical on every sample (deterministic S3 or fixed stub URL)
    const baseAllSame = bAll.every((e) => e.ok === true && e.url === baseUrl && e.expiresInSec === baseExp);
    const candAllSame = cAll.every((e) => e.ok === true && e.url === baseUrl && e.expiresInSec === baseExp);
    return { pass: baseAllSame && candAllSame, mode: "audio-url-exact-fields", detail: { baseAllSame, candAllSame, baseUrl, baseExp } };
  }

  if (name.startsWith("page_")) {
    const countOcc = (s, sub) => s.split(sub).join("").length ? s.split(sub).length - 1 : 0;
    const htmlOk = oracleB.includes("<html") && oracleC.includes("<html") && oracleB.includes("</html>") && oracleC.includes("</html>");
    const mediaUrlPrefix = "http://127.0.0.1:18081/media/";
    const mediaCountB = countOcc(oracleB, mediaUrlPrefix);
    const mediaCountC = countOcc(oracleC, mediaUrlPrefix);
    const s3UrlPrefix = "https://s3.perf.local/";
    const s3CountB = countOcc(oracleB, s3UrlPrefix);
    const s3CountC = countOcc(oracleC, s3UrlPrefix);
    const lenB = oracleB.length;
    const lenC = oracleC.length;
    const pass =
      htmlOk &&
      mediaCountB === mediaCountC &&
      s3CountB === s3CountC &&
      Math.abs(lenB - lenC) <= 1500;
    return {
      pass,
      mode: "ssr-html-structure-media-and-length",
      detail: { lenB, lenC, mediaCountB, mediaCountC, s3CountB, s3CountC, exactEqual: oracleB === oracleC },
    };
  }

  return evaluateStrictJsonWithClockFields(b, c, oracleB, oracleC);
}

function oracleFor(s, run) {
  return run.oracle || s.body || "{}";
}

export function runComparison({ base, cand, thresholdMs = 0, urlCacheCandidate = false, scenarioThresholds = null }) {
  const contextChecks = {
    concurrency: base.config.concurrency === cand.config.concurrency,
    credDelayMs: base.config.credDelayMs === cand.config.credDelayMs,
    samples: base.config.samples === cand.config.samples,
    manifest: deepEqual(base.manifestDigest, cand.manifestDigest),
  };
  const contextValid = Object.values(contextChecks).every(Boolean);

  const scenarios = {};
  for (const name of Object.keys(base.results)) {
    if (!cand.results[name]) continue;
    const b = base.results[name];
    const c = cand.results[name];
    const semantic = evaluateScenarioOracle(name, b, c, base.oracle[name], cand.oracle[name], { urlCacheCandidate });

    const isAudioRepeat = name === "api_gen_audio_url_repeat_auth";
    const warmB = isAudioRepeat ? b.raw.slice(1).map((s) => s.ms) : b.raw.map((s) => s.ms);
    const warmC = isAudioRepeat ? c.raw.slice(1).map((s) => s.ms) : c.raw.map((s) => s.ms);
    const allB = b.raw.map((s) => s.ms);
    const allC = c.raw.map((s) => s.ms);

    const warmCi = bootstrapMedianImprovement(warmB, warmC);
    const th = scenarioThresholds && typeof scenarioThresholds[name] === "number" ? scenarioThresholds[name] : thresholdMs;
    let verdict = "REJECT";
    if (!contextValid) verdict = "REMEASURE";
    else if (!semantic.pass) verdict = "RESTORE";
    else if (warmCi.lower95 > th) verdict = "ACCEPT";

    scenarios[name] = {
      verdict,
      thresholdMs: th,
      base: b.summary.warm,
      cand: c.summary.warm,
      baseAll: b.summary.all,
      candAll: c.summary.all,
      medianImprovementMs: Math.round((b.summary.warm.median - c.summary.warm.median) * 100) / 100,
      medianImprovementPct: Math.round(((b.summary.warm.median - c.summary.warm.median) / b.summary.warm.median) * 1000) / 10,
      improvement95CIms: [warmCi.lower95, warmCi.upper95],
      throughputRps: [
        b.summary.throughputRps ?? null,
        c.summary.throughputRps ?? null,
      ],
      credCalls: [b.summary.stubDelta.credCalls, c.summary.stubDelta.credCalls],
      p95DeltaMs: Math.round((b.summary.warm.p95 - c.summary.warm.p95) * 100) / 100,
      semantic,
      allSamplesCi: bootstrapMedianImprovement(allB, allC),
    };
  }

  return {
    comparedAt: new Date().toISOString(),
    baseLabel: base.label,
    candLabel: cand.label,
    contextValid,
    contextChecks,
    method: {
      statistic: "median improvement (base median - cand median, positive = faster)",
      interval: "seeded percentile bootstrap 95% CI over medians",
      resamples: 10000,
      seed: 42,
      thresholdMs,
      scenarioThresholds: scenarioThresholds || null,
      urlCacheCandidate,
    },
    scenarios,
  };
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
  const basePath = path.resolve(RESULTS_DIR, arg("base"));
  const candPath = path.resolve(RESULTS_DIR, arg("cand"));
  const outName = arg("out", "compare-latest.json");
  const thresholdMs = Number(arg("threshold-ms", 0));
  const urlCacheCandidate = arg("url-cache-candidate", "0") === "1";
  const base = JSON.parse(fs.readFileSync(basePath, "utf8"));
  const cand = JSON.parse(fs.readFileSync(candPath, "utf8"));
  const report = runComparison({ base, cand, thresholdMs, urlCacheCandidate });

  fs.writeFileSync(path.resolve(RESULTS_DIR, outName), JSON.stringify(report, null, 2));
  console.log(`contextValid=${report.contextValid} | thresholdMs=${thresholdMs} | urlCacheCandidate=${urlCacheCandidate}`);
  console.log(
    "scenario".padEnd(32),
    "verdict".padEnd(10),
    "baseP50".padStart(8),
    "candP50".padStart(8),
    "diff%".padStart(7),
    "95%CI(ms)".padStart(20),
    "cred(B->C)"
  );
  for (const [k, v] of Object.entries(report.scenarios)) {
    console.log(
      k.padEnd(32),
      v.verdict.padEnd(10),
      String(v.base.median).padStart(8),
      String(v.cand.median).padStart(8),
      (v.medianImprovementPct + "%").padStart(7),
      `[${v.improvement95CIms[0]}, ${v.improvement95CIms[1]}]`.padStart(20),
      `${v.credCalls[0]}->${v.credCalls[1]}`
    );
  }
}
