/**
 * Orchestrates an isolated server lifecycle around bench-http.mjs on the SAME port (default 3200)
 * so controlled context (port, DB, env, warmup, stub) is identical across sides.
 *
 * Usage:
 *   node scripts/perf/run-server-bench.mjs --dir C:\path\to\build-dir --port 3200 --label base --samples 40 --concurrency 1 --cred-delay 0
 * Optional: --env KEY=VAL --env KEY2=VAL2 ; --tag-only scenarioSubstring
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  PROJECT_ROOT,
  RESULTS_DIR,
  STUB_PORT,
  startStubServer,
  startNextServer,
  stopNextServer,
  waitForServer,
} from "./lib-perf.mjs";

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

const dir = arg("dir");
if (!dir || !fs.existsSync(path.join(dir, ".next", "BUILD_ID"))) {
  throw new Error(`Invalid build dir (missing .next/BUILD_ID): ${dir}`);
}
const port = Number(arg("port", 3200));
const label = arg("label", "run");
const samples = arg("samples", "40");
const concurrency = arg("concurrency", "1");
const credDelay = arg("cred-delay", "0");
const warmup = arg("warmup", "5");
const only = arg("only", "");

let stub = null;
let server = null;
try {
  stub = await startStubServer(STUB_PORT);
} catch (e) {
  if (e.code === "EADDRINUSE") {
    console.log("Stub port already in use; assuming existing perf stub is ours (will reuse if reachable).");
  } else throw e;
}

try {
  server = startNextServer({ dir, port, env: envOverrides });
  console.log(`Starting server from ${dir} on 127.0.0.1:${port} (pid=${server.child.pid}) ...`);
  await waitForServer(port, 90000);
  console.log("Server ready. Running bench-http.mjs ...");

  const benchArgs = [
    path.join(PROJECT_ROOT, "scripts/perf/bench-http.mjs"),
    "--url", `http://127.0.0.1:${port}`,
    "--label", label,
    "--samples", samples,
    "--concurrency", concurrency,
    "--cred-delay", credDelay,
    "--warmup", warmup,
  ];
  if (only) benchArgs.push("--only", only);

  await new Promise((resolve, reject) => {
    const p = spawn(process.execPath, benchArgs, { cwd: PROJECT_ROOT, stdio: "inherit", windowsHide: true });
    p.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`bench-http exited with code ${code}`))));
  });
} finally {
  await stopNextServer(server);
  if (stub) await new Promise((r) => stub.close(r));
  console.log("Server and stub stopped.");
}
