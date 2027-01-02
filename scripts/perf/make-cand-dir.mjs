/**
 * Build an isolated Next.js production build directory for a candidate axis WITHOUT touching project src/
 * or baseline build dir.
 * - Base files copied from PROJECT_ROOT (src/, public/, configs; never .env*, node_modules, .next).
 * - Overlay files from scripts/perf/candidates/<axis>/src/ copied on top of src/.
 * - node_modules junction to project node_modules.
 * - `next build --webpack` with clean controlled env (no NEXT_PUBLIC_* inherited).
 *
 * Usage: node scripts/perf/make-cand-dir.mjs --axis <axis> [--out C:\\...\\dir]
 */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { PROJECT_ROOT, PERF_DB_URL, PERF_PRIVATE_KEY, STUB_BASE } from "./lib-perf.mjs";

export function listFilesRecursive(dir, prefix = "") {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
    if (ent.isDirectory()) out.push(...listFilesRecursive(path.join(dir, ent.name), rel));
    else if (ent.isFile()) out.push(rel);
  }
  return out;
}

export function createCandDir(axis, outDir = path.join(os.tmpdir(), `neon-perf-cand-${axis}`)) {
  const overlayRoot = path.join(PROJECT_ROOT, "scripts", "perf", "candidates", axis, "src");
  if (!fs.existsSync(overlayRoot)) throw new Error(`Overlay src not found: ${overlayRoot}`);
  // Safety: only clean dedicated candidate dirs inside OS temp
  const resolvedOut = path.resolve(outDir);
  const allowedPrefixes = [path.join(os.tmpdir(), "neon-perf-cand-"), path.join(os.tmpdir(), "neon-perf-test-")];
  if (!allowedPrefixes.some((p) => resolvedOut.startsWith(p) && resolvedOut.length > p.length)) {
    throw new Error(`Refusing to clean non-dedicated candidate dir: ${resolvedOut}`);
  }
  fs.rmSync(resolvedOut, { recursive: true, force: true });
  fs.mkdirSync(resolvedOut, { recursive: true });

  const entries = [
    "src",
    "public",
    "components.json",
    "drizzle.config.ts",
    "next-env.d.ts",
    "next.config.ts",
    "package.json",
    "postcss.config.mjs",
    "tsconfig.json",
  ];
  // Copy from FROZEN BASELINE SNAPSHOT so candidate builds share exact baseline src/public/configs
  // (immune to uncommitted edits in live project worktree).
  const frozenBase = path.join(os.tmpdir(), "neon-perf-base");
  for (const e of entries) {
    const src = path.join(frozenBase, e);
    if (!fs.existsSync(src)) throw new Error(`Missing expected baseline snapshot entry: ${src}`);
    fs.cpSync(src, path.join(resolvedOut, e), { recursive: true });
  }

  // Apply axis overlay
  const overlayFiles = listFilesRecursive(overlayRoot).sort();
  for (const rel of overlayFiles) {
    const dst = path.join(resolvedOut, "src", rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.cpSync(path.join(overlayRoot, rel), dst);
  }

  // node_modules junction
  fs.symlinkSync(path.join(PROJECT_ROOT, "node_modules"), path.join(resolvedOut, "node_modules"), "junction");

  const hashes = {};
  for (const rel of overlayFiles) {
    hashes[rel] = crypto.createHash("sha256").update(fs.readFileSync(path.join(overlayRoot, rel))).digest("hex");
  }
  return { dir: resolvedOut, overlayFiles, overlayHashes: hashes };
}

export async function buildCandDir(dir) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.startsWith("NEXT_PUBLIC_")) delete env[k];
  Object.assign(env, {
    NODE_ENV: "production",
    DATABASE_URL: PERF_DB_URL,
    EAZO_LOCAL_PREVIEW_MOCK: "0",
    EAZO_PRIVATE_KEY: PERF_PRIVATE_KEY,
    EAZO_APP_ID: "perf-app",
    EAZO_PLATFORM_API_BASE: STUB_BASE,
    HAPPYSHRIMP_BASE_URL: STUB_BASE,
    HAPPYSHRIMP_WORKSPACE_ID: "ws-perf-test",
    HAPPYSHRIMP_ALLOW_DEV_CALLS: "1",
    HAPPYSHRIMP_ENABLED: "1",
    DASHSCOPE_API_KEY: "perf-dummy-key-never-real",
    NEXT_TELEMETRY_DISABLED: "1",
  });
  const nextBin = path.join(PROJECT_ROOT, "node_modules", "next", "dist", "bin", "next");
  const logPath = path.join(dir, "build.log");
  const fd = fs.openSync(logPath, "w");
  await new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [nextBin, "build", "--webpack"], {
      cwd: dir,
      env,
      stdio: ["ignore", fd, fd],
      windowsHide: true,
    });
    p.on("exit", (code) => {
      fs.closeSync(fd);
      if (code === 0) resolve();
      else reject(new Error(`next build failed for ${dir} (code ${code}), see ${logPath}`));
    });
  });
  const buildId = fs.readFileSync(path.join(dir, ".next", "BUILD_ID"), "utf8").trim();
  return { buildId };
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
  const i = process.argv.indexOf("--axis");
  const axis = i >= 0 ? process.argv[i + 1] : null;
  if (!axis) throw new Error("--axis required");
  const t = performance.now();
  const info = createCandDir(axis);
  console.log(`Created ${info.dir} with ${info.overlayFiles.length} overlay files. Building (webpack + typecheck)...`);
  const { buildId } = await buildCandDir(info.dir);
  const manifest = { axis, ...info, buildId, builtAt: new Date().toISOString(), elapsedSec: Math.round((performance.now() - t) / 100) / 10 };
  fs.writeFileSync(path.join(info.dir, "candidate-manifest.json"), JSON.stringify(manifest, null, 2));
  console.log(`Build OK: BUILD_ID=${buildId} in ${manifest.elapsedSec}s`);
}
