/**
 * Real Chromium page/interaction performance benchmark for Neon.
 * Measures (in page time base, cross-process round-trip excluded):
 *  1. Feed cold load: first [data-el=track-card] visible ms, LCP ms, /api/tracks request waterfall & bytes,
 *     main-thread Long Tasks before first card.
 *  2. Player overlay local_synth open & repeated re-opens (cold open #0 vs warm re-opens #1..N):
 *     click-to-blob-audio-load ms (via non-invasive HTMLMediaElement.prototype.load hook), Long Tasks.
 *  3. Rhythm game start on AI track (analyzeTempo path) & local_synth track (renderDeterministicSynth path):
 *     Long Tasks during countdown window, time from #game-start-btn click to running state.
 *
 * Usage:
 *   node scripts/perf/bench-browser.mjs --dir C:\path\to\build --label base-browser --iters 10 --cred-delay 20
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import postgres from "postgres";
import {
  PERF_DB_URL,
  RESULTS_DIR,
  STUB_PORT,
  startStubServer,
  startNextServer,
  stopNextServer,
  waitForServer,
} from "./lib-perf.mjs";

const require = createRequire(import.meta.url);

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

function findPlaywrightCore() {
  const explicit = arg("pw-path", "");
  if (explicit) return explicit;
  const fsReal = fs.realpathSync;
  void fsReal;
  const cacheRoot =
    process.env.PW_NPX_CACHE ||
    "C:\\Users\\15203\\AppData\\Local\\Doubao\\User Data\\sandbox_runtime\\.cache\\node\\npm-cache\\_npx";
  for (const d of fs.readdirSync(cacheRoot)) {
    const p = path.join(cacheRoot, d, "node_modules", "playwright-core");
    if (fs.existsSync(path.join(p, "package.json"))) return p;
  }
  throw new Error("Cannot find cached playwright-core; pass --pw-path");
}

const chromiumExecutable =
  arg("chrome", "C:\\Users\\15203\\AppData\\Local\\ms-playwright\\chromium-1228\\chrome-win64\\chrome.exe");

const pwPath = findPlaywrightCore();
const { chromium } = require(pwPath);

const DIR = arg("dir");
if (!DIR) throw new Error("--dir is required");
const LABEL = arg("label", "browser-run");
const ITERS = Number(arg("iters", 10));
const REOPENS = Number(arg("reopens", 10));
const CRED_DELAY = Number(arg("cred-delay", 20));
const PORT = Number(arg("port", 3200));

// Pick a known visible local_synth track for /play/<id> test (k odd -> local_synth)
const manifest = JSON.parse(fs.readFileSync(path.join(RESULTS_DIR, "seed-manifest.json"), "utf8"));
const localPlayTrackId = manifest.trackIds.localSynthTrackId;
const aiPlayTrackId = manifest.trackIds.aiTrackId;

let stub = null;
let server = null;
let browser = null;

try {
  stub = await startStubServer(STUB_PORT);
} catch (e) {
  if (e.code !== "EADDRINUSE") throw e;
  console.log("Reusing stub on", STUB_PORT);
  stub = null;
}

try {
  server = startNextServer({
    dir: DIR,
    port: PORT,
    env: { AUDIO_STORAGE_DRIVER: "eazo", EAZO_PLATFORM_API_BASE: `http://127.0.0.1:${STUB_PORT}` },
  });
  console.log(`Browser bench starting server from ${DIR} on ${PORT} ...`);
  await waitForServer(PORT, 90000);

  await fetch(`http://127.0.0.1:${STUB_PORT}/__config`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ credDelayMs: CRED_DELAY, providerDelayMs: 0 }),
  });

  // Pre-fetch rendered-pool local_synth IDs from DB to identify local_synth cards on screen
  const sql = postgres(PERF_DB_URL, { max: 1 });
  const localRows = await sql`select id from tracks where audio_source = 'local_synth' and status = 'visible'`;
  await sql.end();
  const localIdSet = new Set(localRows.map((r) => r.id));

  // Warm server route modules before browser measurement (SSR + APIs)
  for (let i = 0; i < 5; i++) {
    await fetch(`http://127.0.0.1:${PORT}/`);
    await fetch(`http://127.0.0.1:${PORT}/api/tracks?limit=20`);
  }

  browser = await chromium.launch({
    executablePath: chromiumExecutable,
    headless: true,
    args: [
      "--autoplay-policy=no-user-gesture-required",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "--no-first-run",
      "--disable-dev-shm-usage",
    ],
  });

  const initScript = () => {
    window.__longTasks = [];
    window.__mediaLoads = [];
    window.__lcp = 0;
    window.__feedFirstCardMs = null;
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          window.__longTasks.push({ start: e.startTime, dur: e.duration });
        }
      }).observe({ entryTypes: ["longtask"] });
    } catch {}
    try {
      new PerformanceObserver((list) => {
        const es = list.getEntries();
        if (es.length) window.__lcp = es[es.length - 1].startTime;
      }).observe({ type: "largest-contentful-paint", buffered: true });
    } catch {}
    window.__decodeDone = null;
    try {
      const proto = (typeof BaseAudioContext !== "undefined" && BaseAudioContext.prototype) || window.AudioContext.prototype;
      if (proto && proto.decodeAudioData) {
        const origDecode = proto.decodeAudioData;
        proto.decodeAudioData = function (...args) {
          const p = origDecode.apply(this, args);
          return p.then((buf) => {
            window.__decodeDone = performance.now();
            return buf;
          });
        };
      }
    } catch {}
    const origLoad = HTMLMediaElement.prototype.load;
    HTMLMediaElement.prototype.load = function (...args) {
      try {
        window.__mediaLoads.push({ t: performance.now(), src: this.src || "" });
        window.__lastAudioEl = this;
      } catch {}
      return origLoad.apply(this, args);
    };
    const obs = new MutationObserver(() => {
      if (window.__feedFirstCardMs == null && document.querySelector('[data-el="track-card"]')) {
        window.__feedFirstCardMs = performance.now();
      }
    });
    const startObs = () => obs.observe(document.documentElement, { childList: true, subtree: true });
    if (document.documentElement) startObs();
    else window.addEventListener("DOMContentLoaded", startObs);
  };

  const summarizeArr = (arr) => {
    const s = arr.filter(Number.isFinite).sort((a, b) => a - b);
    if (!s.length) return { n: 0, median: null, p95: null, min: null, max: null };
    const r2 = (x) => Math.round(x * 100) / 100;
    return {
      n: s.length,
      median: r2(s[Math.floor((s.length - 1) / 2)]),
      p95: r2(s[Math.min(s.length - 1, Math.floor(s.length * 0.95))]),
      min: r2(s[0]),
      max: r2(s[s.length - 1]),
    };
  };

  const feedSamples = [];
  const overlayCold = [];
  const overlayWarm = [];
  const overlayAllLongTaskMax = [];
  const rhythmAi = [];
  const rhythmLocal = [];
  const pageErrors = [];

  async function newTrackedPage() {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => pageErrors.push(String(e.message || e)));
    await page.addInitScript(initScript);
    return { ctx, page };
  }

  // 1 & 2: Feed cold load + local_synth overlay cold/warm open (run in one page load per iteration)
  for (let iter = 0; iter < ITERS; iter++) {
    const { ctx, page } = await newTrackedPage();
    const apiCalls = [];
    const pendingSizes = [];
    const navWallStart = performance.now();
    page.on("request", (req) => {
      if (new URL(req.url()).pathname === "/api/tracks") {
        req._neonStart = performance.now();
      }
    });
    page.on("requestfinished", (req) => {
      if (new URL(req.url()).pathname === "/api/tracks") {
        const endWall = performance.now();
        const startWall = req._neonStart || endWall;
        const p = req.sizes().then((sz) => {
          apiCalls.push({
            startMs: Math.round((startWall - navWallStart) * 10) / 10,
            endMs: Math.round((endWall - navWallStart) * 10) / 10,
            durMs: Math.round((endWall - startWall) * 10) / 10,
            bytes: sz.responseBodySize,
          });
        });
        pendingSizes.push(p);
      }
    });

    await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.waitForSelector('[data-el="track-card"]', { timeout: 60000 });
    // Wait for initial waterfall to settle (no new /api/tracks request for 400ms, max 15s)
    await page.waitForTimeout(1200);
    await Promise.all(pendingSizes);
    const settled = await page.evaluate(() => ({
      firstCardMs: window.__feedFirstCardMs,
      lcpMs: window.__lcp,
      longTasks: window.__longTasks.slice(),
    }));
    const longBeforeCard = settled.longTasks.filter((t) => t.start <= (settled.firstCardMs || 0));
    feedSamples.push({
      iter,
      firstCardMs: settled.firstCardMs,
      lcpMs: settled.lcpMs,
      apiTracksCount: apiCalls.length,
      apiTracksBytesTotal: apiCalls.reduce((a, b) => a + b.bytes, 0),
      lastApiFinishMs: apiCalls.length ? Math.max(...apiCalls.map((c) => c.endMs)) : null,
      longTaskCountBeforeCard: longBeforeCard.length,
      longTaskMaxBeforeCard: longBeforeCard.length ? Math.max(...longBeforeCard.map((t) => t.dur)) : 0,
      cardIdsFirstSix: await page.$$eval('[data-el="track-card"]', (els) => els.slice(0, 6).map((e) => e.dataset.id || null)),
      apiCalls: apiCalls.sort((a, b) => a.startMs - b.startMs),
    });    console.log(
      `[iter ${iter}] feed firstCard=${settled.firstCardMs?.toFixed(1)}ms lcp=${settled.lcpMs?.toFixed(1)}ms apiTracks=${apiCalls.length} lastApiFinish=${feedSamples[iter].lastApiFinishMs}ms`
    );

    // Pick a local_synth track card currently rendered in DOM
    const renderedIds = await page.$$eval('[data-el="track-card"]', (els) => els.map((e) => e.dataset.id));
    let targetId = renderedIds.find((id) => localIdSet.has(id));
    if (!targetId) {
      // Click load-more once to expose more cards
      const btn = await page.$('[data-el="feed-load-more"]');
      if (btn) await page.evaluate((b) => b.click(), btn);
      await page.waitForTimeout(200);
      const moreIds = await page.$$eval('[data-el="track-card"]', (els) => els.map((e) => e.dataset.id));
      targetId = moreIds.find((id) => localIdSet.has(id));
      if (!targetId) console.log("Debug renderedIds sample:", renderedIds.slice(0, 5), "local sample:", [...localIdSet].slice(0, 3));
    }
    if (!targetId) throw new Error("No local_synth track card found in rendered feed");

    for (let r = 0; r < REOPENS; r++) {
      // Open overlay atomically with page-time timestamp and prepare media load tracker
      await page.evaluate((id) => {
        window.__longTasks = [];
        window.__mediaLoads = [];
        window.__tClick = performance.now();
        const el = document.querySelector(`[data-el="track-title"][data-id="${id}"]`);
        if (!el) throw new Error("card title not found");
        el.click();
      }, targetId);

      await page.waitForFunction(
        () => window.__mediaLoads.some((m) => m.src.startsWith("blob:")),
        null,
        { timeout: 20000, polling: 10 }
      );
      await page.waitForTimeout(80); // deliver pending PerformanceObserver longtask callbacks

      const m = await page.evaluate(async () => {
        const entry = window.__mediaLoads.find((x) => x.src.startsWith("blob:"));
        const readyMs = entry.t - window.__tClick;
        const lts = window.__longTasks.filter((t) => t.start >= window.__tClick - 2 && t.start <= window.__tClick + readyMs + 40);
        let wavSha256 = null;
        let wavBytes = 0;
        if (entry) {
          const ab = await fetch(entry.src).then((r) => r.arrayBuffer());
          wavBytes = ab.byteLength;
          const h = await crypto.subtle.digest("SHA-256", ab);
          wavSha256 = Array.from(new Uint8Array(h)).map((b) => b.toString(16).padStart(2, "0")).join("");
        }
        return {
          readyMs,
          longTaskCount: lts.length,
          longTaskSumMs: lts.reduce((a, b) => a + b.dur, 0),
          longTaskMaxMs: lts.length ? Math.max(...lts.map((t) => t.dur)) : 0,
          wavSha256,
          wavBytes,
          audioDurationSec: window.__lastAudioEl && Number.isFinite(window.__lastAudioEl.duration) ? window.__lastAudioEl.duration : null,
          trackId: document.querySelector('[data-el="player-layer"]') ? window.__openedTrackId || null : null,
        };
      });
      m.targetId = targetId;
      (r === 0 ? overlayCold : overlayWarm).push(m);
      overlayAllLongTaskMax.push(m.longTaskMaxMs);

      // Close overlay and settle before next open
      await page.evaluate(() => {
        const b = document.querySelector('[data-el="player-back"]');
        if (b) b.click();
      });
      await page.waitForTimeout(150);
    }
    await ctx.close();
  }

  // 3 & 4: Rhythm game start on AI track and local_synth track
  async function measureRhythmStart(trackId, bucket) {
    for (let iter = 0; iter < ITERS; iter++) {
      const { ctx, page } = await newTrackedPage();
      await page.goto(`http://127.0.0.1:${PORT}/play/${trackId}`, { waitUntil: "domcontentloaded", timeout: 60000 });
      await page.waitForSelector("#game-start-btn", { timeout: 30000 });
      await page.waitForTimeout(400); // let hydration settle before clicking

      await page.evaluate(() => {
        window.__longTasks = [];
        window.__tStart = performance.now();
        window.__tRunning = null;
        const startEl = document.querySelector("#game-start-overlay");
        const cdEl = document.querySelector("#game-countdown-overlay");
        const obs = new MutationObserver(() => {
          if (window.__tRunning == null && startEl && cdEl && startEl.hidden && cdEl.hidden) {
            window.__tRunning = performance.now();
          }
        });
        if (startEl) obs.observe(startEl, { attributes: true, attributeFilter: ["hidden"] });
        if (cdEl) obs.observe(cdEl, { attributes: true, attributeFilter: ["hidden"] });
        document.querySelector("#game-start-btn").click();
      });

      // Attribute Long Tasks to (a) click task containing local_synth renderDeterministicSynth and
      // (b) continuation task right after decodeAudioData containing analyzeTempo.
      await page.waitForTimeout(1700);
      const early = await page.evaluate(() => {
        const lts = window.__longTasks.filter((t) => t.start >= window.__tStart - 50 && t.start <= window.__tStart + 1700);
        const clickTask = lts.filter((t) => t.start <= window.__tStart + 0.5 && t.start + t.dur >= window.__tStart - 0.5);
        const dd = window.__decodeDone;
        const postDecode = dd != null ? lts.filter((t) => t.start <= dd && t.start + t.dur >= dd) : [];
        const winEnd = Math.min(dd != null ? dd + 1500 : 0, window.__tRunning || Infinity);
        const anaWinTasks = dd != null ? lts.filter((t) => t.start >= dd - 2 && t.start < winEnd) : [];
        return {
          longTaskCountEarly: lts.length,
          longTaskSumEarly: lts.reduce((a, b) => a + b.dur, 0),
          longTaskMaxEarly: lts.length ? Math.max(...lts.map((t) => t.dur)) : 0,
          clickTaskDurMs: clickTask.length ? Math.max(...clickTask.map((t) => t.dur)) : 0,
          postDecodeTaskDurMs: postDecode.length ? Math.max(...postDecode.map((t) => t.dur)) : 0,
          analysisWindowMaxTaskMs: anaWinTasks.length ? Math.max(...anaWinTasks.map((t) => t.dur)) : 0,
          decodeDoneRelMs: dd != null ? dd - window.__tStart : null,
        };
      });
      await page.waitForFunction(() => window.__tRunning !== null, null, { timeout: 20000, polling: 10 });
      const runningMs = await page.evaluate(() => window.__tRunning - window.__tStart);
      const bpmTagAfter = await page.$eval("#game-start-overlay .game-tags span", (el) => el.textContent);
      bucket.push({ iter, ...early, timeToRunningMs: runningMs, bpmTagAfter });
      await ctx.close();
    }
  }

  if (arg("skip-rhythm", "0") !== "1") {
    await measureRhythmStart(aiPlayTrackId, rhythmAi);
    await measureRhythmStart(localPlayTrackId, rhythmLocal);
  }
  const summary = {
    feed_firstCardMs: summarizeArr(feedSamples.map((s) => s.firstCardMs)),
    feed_lcpMs: summarizeArr(feedSamples.map((s) => s.lcpMs)),
    feed_apiTracksCount: summarizeArr(feedSamples.map((s) => s.apiTracksCount)),
    feed_apiTracksBytesTotal: summarizeArr(feedSamples.map((s) => s.apiTracksBytesTotal)),
    feed_lastApiFinishMs: summarizeArr(feedSamples.map((s) => s.lastApiFinishMs)),
    feed_longTaskMaxBeforeCard: summarizeArr(feedSamples.map((s) => s.longTaskMaxBeforeCard)),
    overlay_cold_readyMs: summarizeArr(overlayCold.map((s) => s.readyMs)),
    overlay_cold_longTaskSumMs: summarizeArr(overlayCold.map((s) => s.longTaskSumMs)),
    overlay_warm_readyMs: summarizeArr(overlayWarm.map((s) => s.readyMs)),
    overlay_warm_longTaskSumMs: summarizeArr(overlayWarm.map((s) => s.longTaskSumMs)),
    overlay_warm_longTaskMaxMs: summarizeArr(overlayWarm.map((s) => s.longTaskMaxMs)),
    overlay_warm_wavSha256Set: [...new Set(overlayWarm.map((s) => s.wavSha256))],
    overlay_all_wavSha256Set: [...new Set([...overlayCold, ...overlayWarm].map((s) => s.wavSha256))],
    rhythmAi_analysisWindowMaxTaskMs: summarizeArr(rhythmAi.map((s) => s.analysisWindowMaxTaskMs)),
    rhythmAi_postDecodeTaskDurMs: summarizeArr(rhythmAi.map((s) => s.postDecodeTaskDurMs)),
    rhythmAi_decodeDoneRelMs: summarizeArr(rhythmAi.map((s) => s.decodeDoneRelMs).filter((x) => x != null)),
    rhythmAi_longTaskSumEarly: summarizeArr(rhythmAi.map((s) => s.longTaskSumEarly)),
    rhythmAi_longTaskMaxEarly: summarizeArr(rhythmAi.map((s) => s.longTaskMaxEarly)),
    rhythmAi_timeToRunningMs: summarizeArr(rhythmAi.map((s) => s.timeToRunningMs)),
    rhythmLocal_clickTaskDurMs: summarizeArr(rhythmLocal.map((s) => s.clickTaskDurMs)),
    rhythmLocal_longTaskSumEarly: summarizeArr(rhythmLocal.map((s) => s.longTaskSumEarly)),
    rhythmLocal_longTaskMaxEarly: summarizeArr(rhythmLocal.map((s) => s.longTaskMaxEarly)),
    rhythmLocal_timeToRunningMs: summarizeArr(rhythmLocal.map((s) => s.timeToRunningMs)),
  };

  const out = {
    label: LABEL,
    capturedAt: new Date().toISOString(),
    config: { iters: ITERS, reopens: REOPENS, credDelayMs: CRED_DELAY, port: PORT, dir: DIR, skipRhythm: arg("skip-rhythm", "0") === "1" },
    targets: { aiPlayTrackId, localPlayTrackId },
    summary,
    raw: { feedSamples, overlayCold, overlayWarm, rhythmAi, rhythmLocal },
    pageErrors,
  };
  const outPath = path.join(RESULTS_DIR, `browser-${LABEL}.json`);
  fs.writeFileSync(outPath, JSON.stringify(out, null, 2));
  console.log("\n=== SUMMARY ===");
  for (const [k, v] of Object.entries(summary)) console.log(k.padEnd(34), JSON.stringify(v));
  console.log(`pageErrors count = ${pageErrors.length}${pageErrors.length ? " -> " + pageErrors.slice(0, 3).join(" | ") : ""}`);
  console.log(`Saved ${outPath}`);
} finally {
  if (browser) await browser.close().catch(() => {});
  await stopNextServer(server);
  if (stub) await new Promise((r) => stub.close(r));
}
