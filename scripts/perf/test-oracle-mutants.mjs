/**
 * Bidirectional self-test of semantic oracles and bootstrap/verdict logic:
 * - equivalent copies PASS, faithful faster candidates get ACCEPT
 * - representative mutants FAIL oracle and get RESTORE (not ACCEPT)
 * - bootstrap sign/directionality verified on deterministic separated samples
 */
import assert from "node:assert/strict";
import {
  bootstrapMedianImprovement,
  evaluateScenarioOracle,
  runComparison,
  formatCommentTimeLabel,
} from "./compare-http.mjs";
import { runDbComparison } from "./compare-db-layer.mjs";
import { runBrowserComparison } from "./compare-browser.mjs";

let passed = 0;
function ok(name) {
  passed++;
  console.log(`PASS ${passed}. ${name}`);
}

// 1. Bootstrap sign & directionality
{
  const base = Array.from({ length: 50 }, (_, i) => 100 + (i % 5));
  const cand = Array.from({ length: 50 }, (_, i) => 20 + (i % 3));
  const ciFast = bootstrapMedianImprovement(base, cand);
  assert.ok(ciFast.lower95 > 0, `expected lower95 > 0, got ${JSON.stringify(ciFast)}`);
  const ciSwap = bootstrapMedianImprovement(cand, base);
  assert.ok(ciSwap.upper95 < 0, `expected upper95 < 0 for swapped, got ${JSON.stringify(ciSwap)}`);
  // Identical samples -> CI straddles 0
  const ciSame = bootstrapMedianImprovement(base, base);
  assert.ok(ciSame.lower95 <= 0 && ciSame.upper95 >= 0, `expected CI straddle 0, got ${JSON.stringify(ciSame)}`);
  ok("bootstrap CI sign, direction, and zero-signal behavior verified");
}

// Helpers to fabricate minimal bench-http shapes
function makeRun(label, msArr, bodyText) {
  const raw = msArr.map((ms, i) => ({ i, ms, status: 200, bytes: bodyText.length, body: bodyText }));
  return {
    label,
    config: { samples: msArr.length, concurrency: 1, credDelayMs: 20 },
    manifestDigest: { counts: 20000, aiTrackId: "x" },
    results: {
      api_tracks_latest_anon: { summary: { warm: summarize(msArr), all: summarize(msArr), stubDelta: { credCalls: 100 } }, raw },
    },
    oracle: { api_tracks_latest_anon: bodyText },
  };
}
function summarize(a) {
  const s = [...a].sort((x, y) => x - y);
  return { median: s[Math.floor(s.length / 2)], p95: s[Math.min(s.length - 1, Math.floor(s.length * 0.95))], mean: s.reduce((x, y) => x + y, 0) / s.length };
}

const tracksBody = JSON.stringify({
  ok: true,
  total: 19500,
  hasMore: true,
  nextCursor: "abc",
  tracks: [
    { id: "t1", title: "霓虹", audioUrl: "https://cdn/a" },
    { id: "t2", title: "夜", audioUrl: "https://cdn/b" },
  ],
});

// 2. Equivalent faster candidate passes; oracle passes
{
  const b = makeRun("b", Array.from({ length: 40 }, (_, i) => 40 + (i % 5)), tracksBody);
  const c = makeRun("c", Array.from({ length: 40 }, (_, i) => 20 + (i % 4)), tracksBody);
  const rep = runComparison({ base: b, cand: c, thresholdMs: 5 });
  assert.equal(rep.contextValid, true);
  assert.equal(rep.scenarios.api_tracks_latest_anon.semantic.pass, true);
  assert.equal(rep.scenarios.api_tracks_latest_anon.verdict, "ACCEPT");
  ok("equivalent faster candidate passes strict oracle and gets ACCEPT");
}

// 3. Mutants of tracks JSON must all fail oracle & RESTORE despite being "faster"
const fastMs = Array.from({ length: 40 }, (_, i) => 20 + (i % 4));
const bTracks = makeRun("b", Array.from({ length: 40 }, (_, i) => 40 + (i % 5)), tracksBody);
const mutants = [
  ["reordered tracks array", JSON.stringify({ ...JSON.parse(tracksBody), tracks: [JSON.parse(tracksBody).tracks[1], JSON.parse(tracksBody).tracks[0]] })],
  ["dropped track (cardinality change)", JSON.stringify({ ...JSON.parse(tracksBody), tracks: [JSON.parse(tracksBody).tracks[0]] })],
  ["changed total count", JSON.stringify({ ...JSON.parse(tracksBody), total: 19499 })],
  ["wrong audioUrl", tracksBody.replace("https://cdn/a", "https://cdn/WRONG")],
  ["missing nextCursor", JSON.stringify({ ...JSON.parse(tracksBody), nextCursor: null })],
];
for (const [name, mBody] of mutants) {
  const c = makeRun("mut", fastMs, mBody);
  const rep = runComparison({ base: bTracks, cand: c, thresholdMs: 5 });
  assert.equal(rep.scenarios.api_tracks_latest_anon.semantic.pass, false, `${name} should fail oracle`);
  assert.equal(rep.scenarios.api_tracks_latest_anon.verdict, "RESTORE", `${name} should get RESTORE`);
}
ok(`5 HTTP JSON mutants all caught (oracle false -> verdict RESTORE): ${mutants.map((m) => m[0]).join("; ")}`);

// 3b. Internal sample drift mutant (sample 5 differs from oracle even if sample 0 matches)
{
  const c = makeRun("drift", fastMs, tracksBody);
  c.results.api_tracks_latest_anon.raw[5].body = tracksBody.replace("霓虹", "篡改");
  const o = evaluateScenarioOracle("api_tracks_latest_anon", bTracks.results.api_tracks_latest_anon, c.results.api_tracks_latest_anon, tracksBody, tracksBody);
  assert.equal(o.pass, false);
  ok("internal sample drift mutant (non-first sample altered) caught by all-samples oracle");
}

// 4. Audio URL contract: cached candidate passes ONLY with explicit urlCacheCandidate flag, and URL/exp mutants fail
{
  const url = "http://127.0.0.1:18081/media/generation%2Fjob.wav";
  function audioRun(n, exps, urls, creds) {
    const raw = Array.from({ length: n }, (_, i) => ({
      i,
      ms: i === 0 ? 80 : exps[i] < 900 ? 15 : 80,
      status: 200,
      body: JSON.stringify({ ok: true, url: urls?.[i] || url, expiresInSec: exps[i] }),
      url: urls?.[i] || url,
      expiresInSec: exps[i],
    }));
    const ms = raw.map((r) => r.ms);
    return {
      summary: { warm: summarize(ms.slice(1)), all: summarize(ms), stubDelta: { credCalls: creds } },
      raw,
    };
  }
  const b = audioRun(30, Array(30).fill(900), null, 30);
  const goodC = audioRun(30, Array.from({ length: 30 }, (_, i) => 899 - Math.floor(i / 4)), null, 0);
  const oracleB = JSON.stringify({ ok: true, url, expiresInSec: 900 });

  const oStrict = evaluateScenarioOracle("api_gen_audio_url_repeat_auth", b, goodC, oracleB, oracleB, { urlCacheCandidate: false });
  assert.equal(oStrict.pass, false, "cached behavior must NOT pass non-cache-candidate exact fields oracle");

  const oCache = evaluateScenarioOracle("api_gen_audio_url_repeat_auth", b, goodC, oracleB, oracleB, { urlCacheCandidate: true });
  assert.equal(oCache.pass, true, `valid cached sequence should pass, got ${JSON.stringify(oCache)}`);

  // Mutant A: wrong URL at sample 10
  const mUrl = audioRun(30, Array.from({ length: 30 }, (_, i) => (i === 0 ? 900 : 890)), Array.from({ length: 30 }, (_, i) => (i === 10 ? url + ".wrong" : url)), 2);
  assert.equal(evaluateScenarioOracle("api_gen_audio_url_repeat_auth", b, mUrl, oracleB, oracleB, { urlCacheCandidate: true }).pass, false);

  // Mutant B: expiresInSec exceeds original TTL (stale or overlong life)
  const badExps = Array.from({ length: 30 }, (_, i) => (i === 0 ? 900 : 890));
  badExps[12] = 905;
  assert.equal(evaluateScenarioOracle("api_gen_audio_url_repeat_auth", b, audioRun(30, badExps, null, 2), oracleB, oracleB, { urlCacheCandidate: true }).pass, false);

  // Mutant C: expiresInSec not monotonic (increases after cache warm)
  const incExps = Array.from({ length: 30 }, (_, i) => (i === 0 ? 900 : 880));
  incExps[15] = 895;
  assert.equal(evaluateScenarioOracle("api_gen_audio_url_repeat_auth", b, audioRun(30, incExps, null, 2), oracleB, oracleB, { urlCacheCandidate: true }).pass, false);

  // Mutant D: candidate never caches (credCalls stays 30) -> credDrop guard fails
  const fakeCache = audioRun(30, Array(30).fill(900), null, 30);
  assert.equal(evaluateScenarioOracle("api_gen_audio_url_repeat_auth", b, fakeCache, oracleB, oracleB, { urlCacheCandidate: true }).pass, false);
  ok("audio-url cache contract: positive passes only in cache mode; 4 mutants (URL/exp bound/monotonic/no-cred-drop) caught");
}

// 5. DB layer comparison: equal passes ACCEPT when faster, changed JSON -> RESTORE
{
  const b = {
    config: { samples: 30 },
    results: { q_tracks_latest: { summary: { median: 20, p95: 25 }, raw: Array.from({ length: 30 }, (_, i) => 18 + (i % 4)), allSamplesMatchFirst: true } },
    oracle: { q_tracks_latest: '[{"id":"a"},{"id":"b"}]' },
  };
  const c = structuredClone(b);
  c.results.q_tracks_latest.summary.median = 5;
  c.results.q_tracks_latest.raw = Array.from({ length: 30 }, (_, i) => 4 + (i % 3));
  assert.equal(runDbComparison(b, c, { thresholdMs: 5 }).scenarios.q_tracks_latest.verdict, "ACCEPT");
  const m = structuredClone(c);
  m.oracle.q_tracks_latest = '[{"id":"b"},{"id":"a"}]';
  assert.equal(runDbComparison(b, m, { thresholdMs: 5 }).scenarios.q_tracks_latest.verdict, "RESTORE");
  const m2 = structuredClone(c);
  m2.results.q_tracks_latest.allSamplesMatchFirst = false;
  assert.equal(runDbComparison(b, m2, { thresholdMs: 5 }).scenarios.q_tracks_latest.verdict, "RESTORE");
  ok("DB-layer oracle: exact match positive, order-changed and intra-run-drift mutants -> RESTORE");
}

console.log(`\nClock-field verification tests:`);

// 6. Clock-derived fields: valid live progression passes; tampered/frozen/wrong labels fail
{
  const createdIso = new Date(Date.now() - 3600_000).toISOString();
  const mk = (label, elapsedOffsetFn, bodyTextLabelFn) => {
    const raw = Array.from({ length: 20 }, (_, i) => {
      const t0 = Date.now() + i * 20;
      const t1 = t0 + 10;
      const elapsedMs = t0 - new Date(createdIso).getTime() + elapsedOffsetFn(i, t0);
      const body = bodyTextLabelFn
        ? bodyTextLabelFn(i, t0, elapsedMs)
        : JSON.stringify({ ok: true, job: { id: "j1", createdAt: createdIso, elapsedMs } });
      return { i, t0, t1, ms: 10 + (i % 3), status: 200, body };
    });
    const ms = raw.map((r) => r.ms);
    const body0 = raw[0].body;
    return {
      run: {
        config: { samples: 20, concurrency: 1, credDelayMs: 0 },
        manifestDigest: { a: 1 },
        wallStartMs: raw[0].t0,
        wallEndMs: raw[19].t1,
        results: { k: { summary: { warm: { median: 10 }, all: { median: 10 }, stubDelta: { credCalls: 0 } }, raw } },
        oracle: { k: body0 },
      },
      body0,
    };
  };
  const b = mk("b", () => 0);
  const goodC = mk("c", () => 0);
  assert.equal(evaluateScenarioOracle("k", b.run.results.k, goodC.run.results.k, b.body0, goodC.body0).pass, true);
  // Mutant: elapsedMs frozen or tampered +60s
  const badElapsed = mk("badE", () => 60_000);
  assert.equal(evaluateScenarioOracle("k", b.run.results.k, badElapsed.run.results.k, b.body0, badElapsed.body0).pass, false);

  // Comments `time` label: valid label passes, wrong label fails
  const cmk = (customTime) => {
    const raw = Array.from({ length: 10 }, (_, i) => {
      const t0 = Date.now();
      const t1 = t0 + 5;
      const time = customTime || formatCommentTimeLabel(createdIso, t0, "en-US");
      return {
        i, t0, t1, ms: 8, status: 200,
        body: JSON.stringify({ ok: true, comments: [{ id: "c1", createdAt: createdIso, text: "hi", time }] }),
      };
    });
    const run = {
      config: { samples: 10, concurrency: 1, credDelayMs: 0 },
      manifestDigest: { a: 1 },
      wallStartMs: raw[0].t0,
      wallEndMs: raw[9].t1,
      results: { c: { summary: { warm: { median: 8 }, all: { median: 8 }, stubDelta: { credCalls: 0 } }, raw } },
      oracle: { c: raw[0].body },
    };
    return { run, body: raw[0].body };
  };
  const cb = cmk();
  const cc = cmk();
  assert.equal(evaluateScenarioOracle("c", cb.run.results.c, cc.run.results.c, cb.body, cc.body).pass, true);
  const mBadTime = cmk("999d ago");
  assert.equal(evaluateScenarioOracle("c", cb.run.results.c, mBadTime.run.results.c, cb.body, mBadTime.body).pass, false);
  ok("wall-clock fields verified: valid elapsedMs/time pass, +60s tampered elapsedMs and fake label rejected");
}

// 8. Browser comparison guards: WAV SHA match positive, SHA/bytes/BPM mutants caught
{
  const sha = "a".repeat(64);
  const mkBr = (label, readyMs, warmSha, bpmTag = "BPM 120") => {
    const cold = Array.from({ length: 8 }, (_, i) => ({ readyMs: readyMs + 2, wavSha256: sha, wavBytes: 1000000, targetId: "t1", trackId: null }));
    const warm = Array.from({ length: 56 }, (_, i) => ({ readyMs: readyMs + (i % 4), wavSha256: warmSha, wavBytes: 1000000, targetId: "t1", trackId: null }));
    const rhythmAi = Array.from({ length: 10 }, (_, i) => ({ analysisWindowMaxTaskMs: readyMs + (i % 3), bpmTagAfter: bpmTag }));
    return {
      label,
      config: { iters: 8, reopens: 8, credDelayMs: 20 },
      raw: { overlayCold: cold, overlayWarm: warm, rhythmAi },
      pageErrors: [],
    };
  };
  const spec = {
    label: "test",
    metrics: [{ name: "warmReady", basePath: "overlayWarm.readyMs", candPath: "overlayWarm.readyMs", threshold: 50 }],
    guards: { overlayWavShaMatch: true, rhythmAiBpmTagMatch: true },
  };
  const b = mkBr("b", 170, sha);
  const goodC = mkBr("c", 10, sha);
  assert.equal(runBrowserComparison(b, goodC, spec).overall, "ACCEPT");
  const badSha = mkBr("badSha", 10, "b".repeat(64));
  const r1 = runBrowserComparison(b, badSha, spec);
  assert.equal(r1.guardsPass, false);
  assert.equal(r1.overall, "RESTORE");
  const badBpm = mkBr("badBpm", 10, sha, "BPM 132");
  assert.equal(runBrowserComparison(b, badBpm, spec).overall, "RESTORE");
  // Equal-speed candidate gets REJECT (not ACCEPT)
  const slowC = mkBr("slowC", 170, sha);
  assert.equal(runBrowserComparison(b, slowC, spec).overall, "REJECT");
  ok("browser guards: WAV SHA/BPM positive pass, SHA & BPM mutants -> RESTORE, zero-gain -> REJECT");
  // Feed pool guard
  const feedB = { label: "fb", config: { iters: 2, reopens: 0, credDelayMs: 20 }, raw: { feedSamples: [{ apiTracksCount: 5, apiTracksBytesTotal: 631896, cardIdsFirstSix: ["a", "b"] }, { apiTracksCount: 5, apiTracksBytesTotal: 631896, cardIdsFirstSix: ["a", "b"] }], overlayCold: [], overlayWarm: [], rhythmAi: [] }, pageErrors: [] };
  const feedGoodC = JSON.parse(JSON.stringify(feedB));
  const specFeed = { label: "f", metrics: [], guards: { feedPoolExactMatch: true } };
  assert.equal(runBrowserComparison(feedB, feedGoodC, specFeed).guardsPass, true);
  const feedBadC = JSON.parse(JSON.stringify(feedB));
  feedBadC.raw.feedSamples[0].apiTracksCount = 1;
  assert.equal(runBrowserComparison(feedB, feedBadC, specFeed).guardsPass, false);
  ok("browser feedPoolExactMatch guard: identical pool passes, truncated API count rejected");
}

// 9. DB-layer per-sample clock-verified oracle
{
  const mkSampleBodies = (mutateFn) => {
    const created = new Date(Date.now() - 3 * 3600_000).toISOString();
    const bodies = [], wall = [];
    for (let i = 0; i < 20; i++) {
      const t0 = Date.now() + i * 20, t1 = t0 + 5;
      const obj = { items: [{ id: "c1", createdAt: created, time: formatCommentTimeLabel(created, (t0 + t1) / 2, "zh-CN"), text: "hello" }], total: 100 };
      const copy = JSON.parse(JSON.stringify(obj));
      if (mutateFn) mutateFn(copy, t0, t1, i);
      bodies.push(JSON.stringify(copy));
      wall.push([t0, t1]);
    }
    const raw = Array.from({ length: 20 }, () => 10);
    return { bodies, wall, raw, allSamplesMatchFirst: false, summary: { median: 10, p95: 12 } };
  };
  const b = mkSampleBodies(null);
  const fast = mkSampleBodies(null);
  fast.raw = fast.raw.map(() => 3); fast.summary.median = 3;
  const eq = runDbComparison({ config: { samples: 20 }, results: { q_comments_offset0: b }, oracle: { q_comments_offset0: b.bodies[0] } }, { config: { samples: 20 }, results: { q_comments_offset0: fast }, oracle: { q_comments_offset0: fast.bodies[0] } }, { thresholdMs: 2 });
  assert.equal(eq.scenarios.q_comments_offset0.verdict, "ACCEPT", "DB comments with valid clock labels pass strict rest-of-body comparison");
  const badTime = mkSampleBodies((o) => { o.items[0].time = "99 分钟前"; });
  badTime.raw = badTime.raw.map(() => 3); badTime.summary.median = 3;
  const rBadTime = runDbComparison({ config: { samples: 20 }, results: { q_comments_offset0: b } }, { config: { samples: 20 }, results: { q_comments_offset0: badTime } }, { thresholdMs: 2 });
  assert.equal(rBadTime.scenarios.q_comments_offset0.verdict, "RESTORE");
  const nonFirstText = mkSampleBodies((o, t0, t1, idx) => { if (idx === 15) o.items[0].text = "tampered"; });
  nonFirstText.raw = nonFirstText.raw.map(() => 3); nonFirstText.summary.median = 3;
  const rNonFirst = runDbComparison({ config: { samples: 20 }, results: { q_comments_offset0: b } }, { config: { samples: 20 }, results: { q_comments_offset0: nonFirstText } }, { thresholdMs: 2 });
  assert.equal(rNonFirst.scenarios.q_comments_offset0.verdict, "RESTORE");
  // Canonical-format but wrong age bucket label (e.g. 2 小时前 vs actual 3 小时前) must also be rejected
  const wrongBucket = mkSampleBodies((o, t0, t1) => {
    const cMs = new Date(o.items[0].createdAt).getTime();
    o.items[0].time = formatCommentTimeLabel(o.items[0].createdAt, cMs + 2 * 3600_000 + 60_000, "zh-CN");
  });
  wrongBucket.raw = wrongBucket.raw.map(() => 3); wrongBucket.summary.median = 3;
  const rWrongBucket = runDbComparison({ config: { samples: 20 }, results: { q_comments_offset0: b } }, { config: { samples: 20 }, results: { q_comments_offset0: wrongBucket } }, { thresholdMs: 2 });
  assert.equal(rWrongBucket.scenarios.q_comments_offset0.verdict, "RESTORE", "canonical-format wrong-bucket label must be RESTORE");
  // Fixed +480min (Asia/Shanghai UTC+8) constant tz offset on both sides is a legitimate positive case
  const mkTzShifted = () => {
    const created = new Date(Date.now() - 3 * 3600_000).toISOString();
    const bodies = [], wall = [];
    for (let i = 0; i < 20; i++) {
      const t0 = Date.now() + i * 20, t1 = t0 + 5;
      const obj = { items: [{ id: "c1", createdAt: created, time: formatCommentTimeLabel(created, (t0 + t1) / 2 + 480 * 60000, "zh-CN"), text: "hello" }], total: 100 };
      bodies.push(JSON.stringify(obj));
      wall.push([t0, t1]);
    }
    const raw = Array.from({ length: 20 }, (_, i) => 10 - (i % 3));
    return { bodies, wall, raw, allSamplesMatchFirst: false, summary: { median: 10, p95: 12 } };
  };
  const tzB = mkTzShifted(), tzC = mkTzShifted();
  tzC.raw = tzC.raw.map(() => 3); tzC.summary.median = 3;
  const rTz = runDbComparison({ config: { samples: 20 }, results: { q_comments_offset0: tzB } }, { config: { samples: 20 }, results: { q_comments_offset0: tzC } }, { thresholdMs: 2 });
  assert.equal(rTz.scenarios.q_comments_offset0.verdict, "ACCEPT", "fixed +480min session-tz offset labels on both sides must pass and allow ACCEPT");
  ok("DB-layer per-sample clock oracle: valid labels & +480m fixed tz pass, fake label, canonical wrong-bucket label and non-first text tamper -> RESTORE");
}

console.log('All ' + passed + ' oracle/bootstrap self-tests passed.');
