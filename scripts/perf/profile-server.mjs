/**
 * Server-side CPU profile diagnostic (for mechanism attribution ONLY, never for final A/B numbers).
 * Starts server with --inspect on a free inspect port, warms routes, then runs representative API load
 * while recording V8 CPU samples via CDP Profiler.start/stop.
 *
 * Usage:
 *   node scripts/perf/profile-server.mjs --dir C:\path\to\base-build --out server-base-cpu.json --ms 6000
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import {
  RESULTS_DIR,
  startStubServer,
  startNextServer,
  stopNextServer,
  waitForServer,
  mintSessionHeader,
  captureCdpCpuProfile,
  VIEWER_ID,
  STUB_PORT,
} from "./lib-perf.mjs";

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

const dir = arg("dir", "C:\\Users\\15203\\AppData\\Local\\Temp\\neon-perf-base");
const port = Number(arg("port", 3204));
const inspectPort = Number(arg("inspect-port", 9234));
const durationMs = Number(arg("ms", 6000));
const outName = arg("out", "server-cpu-summary.json");

let stub = null;
try {
  stub = await startStubServer(STUB_PORT);
} catch {
  console.log("Reusing existing stub on", STUB_PORT);
}

const srv = startNextServer({ dir, port, inspectPort });
const agent = new http.Agent({ keepAlive: true, maxSockets: 64 });
const token = mintSessionHeader(VIEWER_ID);

function get(pathStr, auth = false) {
  return new Promise((resolve) => {
    const t = performance.now();
    const req = http.get(
      { host: "127.0.0.1", port, path: pathStr, agent, headers: auth ? { "x-eazo-session": token } : {} },
      (res) => {
        let b = 0;
        res.on("data", (d) => (b += d.length));
        res.on("end", () => resolve({ ms: performance.now() - t, status: res.statusCode, bytes: b }));
      }
    );
    req.on("error", () => resolve({ ms: NaN, status: 0, bytes: 0 }));
  });
}

try {
  await waitForServer(port);
  const t0 = await (await fetch(`http://127.0.0.1:${port}/api/tracks?limit=20`)).json();
  const hotCursor = t0.nextCursor;
  const realId = t0.tracks[0].id;
  const paths = [
    ["/api/tracks?limit=20", false],
    ["/api/tracks?sort=hot&limit=20", false],
    [`/api/tracks?limit=20&cursor=${encodeURIComponent(hotCursor)}`, true],
    ["/api/generations/quota", true],
    ["/api/generations/pending", true],
    [`/api/tracks/${realId}`, true],
  ];
  for (let i = 0; i < 30; i++) await Promise.all(paths.map((p) => get(p[0], p[1])));

  const times = paths.map(() => []);
  const counts = paths.map(() => 0);
  let durationObserved = 0;

  const summary = await captureCdpCpuProfile(
    inspectPort,
    async (ms) => {
      const s = performance.now();
      let running = true;
      const stopAt = s + ms;
      const workers = Array.from({ length: 16 }, async (_, wi) => {
        while (running && performance.now() < stopAt) {
          const idx = (wi + Math.floor(Math.random() * paths.length)) % paths.length;
          const r = await get(paths[idx][0], paths[idx][1]);
          times[idx].push(r.ms);
          counts[idx]++;
        }
      });
      await Promise.all(workers);
      durationObserved = performance.now() - s;
    },
    durationMs,
    path.join(RESULTS_DIR, outName.replace(".json", ".cpuprofile"))
  );

  const perPath = paths.map((p, i) => {
    const arr = [...times[i]].filter(Number.isFinite).sort((a, b) => a - b);
    return {
      path: p[0].slice(0, 60),
      requests: counts[i],
      p50ms: arr.length ? Math.round(arr[Math.floor(arr.length / 2)] * 100) / 100 : null,
    };
  });
  const out = {
    dir,
    capturedAt: new Date().toISOString(),
    durationMsRequested: durationMs,
    durationMsObserved: durationObserved,
    totalSampledCpuMs: summary.totalSpanMs,
    requestsServed: counts.reduce((a, b) => a + b, 0),
    perPath,
    topSelf: summary.topSelf,
  };
  fs.writeFileSync(path.join(RESULTS_DIR, outName), JSON.stringify(out, null, 2));
  console.log(`Requests served during profile: ${out.requestsServed}, sampled CPU span: ${out.totalSampledCpuMs}ms`);
  console.log("Per-path p50 during profile:", JSON.stringify(perPath));
  for (const r of summary.topSelf.slice(0, 30)) {
    console.log(String(r.ms).padStart(8), String(r.pct).padStart(5) + "%", r.fn, r.url + ":" + r.line);
  }
} finally {
  await stopNextServer(srv);
  agent.destroy();
  if (stub) await new Promise((r) => stub.close(r));
}
