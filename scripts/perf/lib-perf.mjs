import crypto from "node:crypto";
import http from "node:http";
import path from "node:path";
import fs from "node:fs";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { ec: EC } = require("elliptic");

export const PERF_DIR = path.dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = path.resolve(PERF_DIR, "../..");
export const RESULTS_DIR = path.join(PERF_DIR, "results");
export const PG_HOST_URL = "postgresql://postgres:neon_local_dev@127.0.0.1:55432";
export const PERF_DB_NAME = process.env.PERF_DB_NAME || "neon_perf";
export const PERF_DB_URL = `${PG_HOST_URL}/${PERF_DB_NAME}`;
export const PERF_ADMIN_URL = `${PG_HOST_URL}/postgres`;
export const PERF_PRIVATE_KEY = crypto
  .createHash("sha256")
  .update("neon-perf-eazo-private-key-v1")
  .digest("hex");

fs.mkdirSync(RESULTS_DIR, { recursive: true });

export const VIEWER_ID = "perf-viewer-1";
export const AUTHOR_ID = "perf-author-1";
export const STUB_PORT = 18081;
export const STUB_BASE = `http://127.0.0.1:${STUB_PORT}`;

export function mintSessionHeader(userId = VIEWER_ID) {
  const ec = new EC("secp256k1");
  const recipientPub = ec.keyFromPrivate(PERF_PRIVATE_KEY, "hex").getPublic();
  const ephemeral = ec.genKeyPair();
  const shared = ephemeral.derive(recipientPub);
  const wrapKey = crypto
    .createHash("sha256")
    .update(Buffer.from(shared.toString(16).padStart(64, "0"), "hex"))
    .digest();
  const aesKey = crypto.randomBytes(32);
  const cipherIv = crypto.randomBytes(16);
  const wrapCipher = crypto.createCipheriv("aes-256-cbc", wrapKey, cipherIv);
  const wrapped = Buffer.concat([wrapCipher.update(aesKey), wrapCipher.final()]);
  const encryptedKey = Buffer.concat([
    Buffer.from(ephemeral.getPublic(true, "hex"), "hex"),
    cipherIv,
    wrapped,
  ]).toString("base64");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", aesKey, iv);
  const enc = Buffer.concat([
    cipher.update(
      JSON.stringify({
        userId,
        email: `${userId}@perf.local`,
        nickname: "PerfTester",
        avatarUrl: null,
      }),
      "utf8"
    ),
    cipher.final(),
  ]);
  return JSON.stringify({
    encryptedData: enc.toString("base64"),
    encryptedKey,
    iv: iv.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64"),
  });
}

let cachedStubWav = null;
function getStubWav() {
  if (cachedStubWav) return cachedStubWav;
  const sampleRate = 22050;
  const durationSec = 48;
  const frames = sampleRate * durationSec;
  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  // Strong 120 BPM kick every 0.5s + snare on beats 2/4 + offbeat hats so analyzeTempo finds rich onsets.
  const beatSec = 0.5;
  const totalBeats = Math.floor(durationSec / beatSec);
  for (let b = 0; b < totalBeats; b++) {
    const start = Math.floor(b * beatSec * sampleRate);
    const isSnare = b % 2 === 1;
    for (let i = 0; i < Math.floor(0.18 * sampleRate) && start + i < frames; i++) {
      const t = i / sampleRate;
      let v;
      if (!isSnare) {
        const env = Math.exp(-t / 0.05);
        const freq = 48 + 90 * Math.exp(-t / 0.02);
        v = Math.sin(2 * Math.PI * freq * t) * env * 0.85;
      } else {
        const env = Math.exp(-t / 0.06);
        const noise = Math.sin(i * 12.9898) * 43758.5453 % 1;
        v = (noise * 0.8 + Math.sin(2 * Math.PI * 190 * t) * 0.4) * env * 0.7;
      }
      left[start + i] += v;
      right[start + i] += v;
    }
    // offbeat hat
    const hatStart = Math.floor((b * beatSec + beatSec / 2) * sampleRate);
    for (let i = 0; i < Math.floor(0.04 * sampleRate) && hatStart + i < frames; i++) {
      const t = i / sampleRate;
      const noise = (Math.sin(i * 78.233) * 43758.5453) % 1;
      left[hatStart + i] += noise * Math.exp(-t / 0.012) * 0.35;
      right[hatStart + i] += noise * Math.exp(-t / 0.012) * 0.35;
    }
  }
  const dataBytes = frames * 4;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataBytes, 40);
  let off = 44;
  for (let i = 0; i < frames; i++) {
    const l = Math.max(-1, Math.min(1, left[i]));
    const r = Math.max(-1, Math.min(1, right[i]));
    buf.writeInt16LE(Math.round(l * 32767), off);
    buf.writeInt16LE(Math.round(r * 32767), off + 2);
    off += 4;
  }
  cachedStubWav = buf;
  return buf;
}

/**
 * Local stub for Eazo storage-credentials API + HappyShrimp provider API.
 * Keeps all external I/O inside 127.0.0.1 and counts calls per phase.
 */
export function startStubServer(port = STUB_PORT) {
  const state = {
    config: { credDelayMs: 0, providerDelayMs: 0 },
    counters: {
      credCalls: 0,
      providerCreateCalls: 0,
      providerPollCalls: 0,
      otherCalls: 0,
    },
  };
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      const url = new URL(req.url, `http://127.0.0.1:${port}`);
      const send = (status, obj) => {
        res.writeHead(status, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" });
        res.end(JSON.stringify(obj));
      };
      if (req.method === "GET" && url.pathname === "/__stats") {
        return send(200, { ...state.counters, config: { ...state.config } });
      }
      if (req.method === "POST" && url.pathname === "/__reset") {
        for (const k of Object.keys(state.counters)) state.counters[k] = 0;
        return send(200, { ok: true });
      }
      if (req.method === "POST" && url.pathname === "/__config") {
        try {
          Object.assign(state.config, JSON.parse(raw || "{}"));
        } catch {}
        return send(200, { ok: true, config: state.config });
      }
      if (url.pathname.startsWith("/media/")) {
        const wav = getStubWav();
        const cors = {
          "Content-Type": "audio/wav",
          "Accept-Ranges": "bytes",
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Headers": "Range, Content-Type",
          "Access-Control-Expose-Headers": "Content-Length, Content-Range",
        };
        if (req.method === "OPTIONS") {
          res.writeHead(204, cors);
          return res.end();
        }
        const range = req.headers.range;
        if (range && /^bytes=\d+-\d*$/.test(range)) {
          const [sStr, eStr] = range.replace("bytes=", "").split("-");
          const start = Number(sStr);
          const end = eStr ? Math.min(wav.length - 1, Number(eStr)) : wav.length - 1;
          const slice = wav.subarray(start, end + 1);
          res.writeHead(206, { ...cors, "Content-Range": `bytes ${start}-${end}/${wav.length}`, "Content-Length": slice.length });
          return res.end(slice);
        }
        res.writeHead(200, { ...cors, "Content-Length": wav.length });
        return res.end(wav);
      }
      if (req.method === "POST" && url.pathname === "/api/open/storage-credentials") {
        state.counters.credCalls++;
        let body = {};
        try {
          body = JSON.parse(raw || "{}");
        } catch {}
        const key = body.path || "unknown";
        const delay = state.config.credDelayMs;
        const reply = () =>
          send(200, {
            code: 0,
            data: {
              uploadUrl: `${STUB_BASE}/put/${encodeURIComponent(key)}`,
              publicUrl: `${STUB_BASE}/media/${encodeURIComponent(key)}.wav`,
            },
          });
        if (delay > 0) return setTimeout(reply, delay);
        return reply();
      }
      if (url.pathname.startsWith("/api/v1/services/aigc/")) {
        state.counters.providerCreateCalls++;
        return send(200, { output: { task_id: "stub-task-" + Date.now(), task_status: "PENDING" } });
      }
      if (url.pathname.startsWith("/api/v1/tasks")) {
        state.counters.providerPollCalls++;
        return send(200, {
          output: { task_id: "stub-task", task_status: "RUNNING" },
          usage: {},
          request_id: "stub-req",
        });
      }
      state.counters.otherCalls++;
      send(404, { error: "stub_unhandled", path: url.pathname });
    });
  });
  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}

export function serverEnv(overrides = {}) {
  return {
    ...process.env,
    NODE_ENV: "production",
    PORT: "3200",
    DATABASE_URL: PERF_DB_URL,
    EAZO_LOCAL_PREVIEW_MOCK: "0",
    EAZO_PRIVATE_KEY: PERF_PRIVATE_KEY,
    EAZO_APP_ID: "perf-app",
    EAZO_PLATFORM_API_BASE: STUB_BASE,
    AUDIO_STORAGE_DRIVER: "eazo",
    HAPPYSHRIMP_ENABLED: "true",
    DASHSCOPE_API_KEY: "perf-dummy-key-never-real",
    HAPPYSHRIMP_WORKSPACE_ID: "perf-stub-ws",
    HAPPYSHRIMP_BASE_URL: STUB_BASE,
    CRON_SECRET: "perf-cron-secret",
    GENERATION_SWEEP_MIN_INTERVAL_MS: "3600000",
    NEXT_TELEMETRY_DISABLED: "1",
    ...overrides,
  };
}

export function startNextServer({ dir, port, env = {}, cpuProfDir = null, inspectPort = null }) {
  const envAll = serverEnv({ PORT: String(port), ...env });
  const nextBin = path.join(PROJECT_ROOT, "node_modules", "next", "dist", "bin", "next");
  const logFile = path.join(RESULTS_DIR, `next-server-${port}.log`);
  const fd = fs.openSync(logFile, "a");
  const nodeArgs = [];
  if (inspectPort) nodeArgs.push(`--inspect=127.0.0.1:${inspectPort}`);
  if (cpuProfDir) {
    fs.mkdirSync(cpuProfDir, { recursive: true });
    nodeArgs.push("--cpu-prof", `--cpu-prof-dir=${cpuProfDir}`);
  }
  nodeArgs.push(nextBin, "start", "-H", "127.0.0.1", "-p", String(port));
  const child = spawn(process.execPath, nodeArgs, {
    cwd: dir,
    env: envAll,
    stdio: ["ignore", fd, fd],
    windowsHide: true,
  });
  return { child, port, dir, logFile, fd };
}

export async function stopNextServer(handle) {
  if (!handle) return;
  const { child, fd } = handle;
  try {
    if (child && child.exitCode === null && child.signalCode === null) {
      spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
        stdio: "ignore",
        windowsHide: true,
      });
      await new Promise((resolve) => {
        const t = setTimeout(resolve, 4000);
        child.once("exit", () => {
          clearTimeout(t);
          resolve();
        });
      });
    }
  } catch {}
  try {
    fs.closeSync(fd);
  } catch {}
}

export async function waitForServer(port, timeoutMs = 60000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/tracks?limit=1`);
      if (res.status === 200) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Server on port ${port} did not become ready within ${timeoutMs}ms`);
}

export function summarize(samples) {
  const arr = [...samples].sort((a, b) => a - b);
  if (!arr.length) return { n: 0 };
  const pick = (q) => arr[Math.min(arr.length - 1, Math.floor(q * arr.length))];
  const mean = arr.reduce((a, b) => a + b, 0) / arr.length;
  return {
    n: arr.length,
    mean: round2(mean),
    median: round2(pick(0.5)),
    p95: round2(pick(0.95)),
    min: round2(arr[0]),
    max: round2(arr[arr.length - 1]),
  };
}

function round2(x) {
  return Math.round(x * 100) / 100;
}

/** Capture V8 CPU profile via CDP while running a load function; returns { profile, outPath, topSelf }. */
export async function captureCdpCpuProfile(inspectPort, loadFn, durationMs = 6000, outPath) {
  const list = await (await fetch(`http://127.0.0.1:${inspectPort}/json/list`)).json();
  const target = list.find((t) => t.type === "node") || list[0];
  if (!target?.webSocketDebuggerUrl) throw new Error("No CDP target found on inspect port " + inspectPort);
  const WebSocket = require("ws");
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.once("open", resolve);
    ws.once("error", reject);
  });
  let seq = 0;
  const pending = new Map();
  ws.on("message", (data) => {
    const msg = JSON.parse(data.toString());
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(JSON.stringify(msg.error)));
      else resolve(msg.result);
    }
  });
  const call = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

  await call("Profiler.enable");
  await call("Profiler.setSamplingInterval", { interval: 500 }); // 0.5ms high-res sampling
  await call("Profiler.start");
  const loadPromise = loadFn(durationMs);
  await new Promise((r) => setTimeout(r, durationMs));
  const { profile } = await call("Profiler.stop");
  try {
    await Promise.race([loadPromise, new Promise((r) => setTimeout(r, 2000))]);
  } catch {}
  ws.close();

  if (outPath) fs.writeFileSync(outPath, JSON.stringify(profile));

  const nodes = new Map(profile.nodes.map((n) => [n.id, n]));
  const selfUs = new Map();
  const deltas = profile.timeDeltas || [];
  const samples = profile.samples || [];
  for (let i = 0; i < samples.length; i++) {
    selfUs.set(samples[i], (selfUs.get(samples[i]) || 0) + (deltas[i] || 0));
  }
  const totalMs = deltas.reduce((a, b) => a + b, 0) / 1000;
  const topSelf = [...selfUs.entries()]
    .map(([id, us]) => {
      const n = nodes.get(id);
      const cf = n.callFrame;
      return {
        fn: cf.functionName || "(anon)",
        url: (cf.url || "").split("/").slice(-3).join("/"),
        line: cf.lineNumber + 1,
        ms: Math.round((us / 1000) * 10) / 10,
        pct: Math.round((us / 1000 / Math.max(1, totalMs)) * 1000) / 10,
      };
    })
    .sort((a, b) => b.ms - a.ms)
    .slice(0, 40);
  return { profile, outPath, totalSpanMs: Math.round(totalMs), topSelf };
}
