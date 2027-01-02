import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createCandDir, buildCandDir } from "./make-cand-dir.mjs";
import { RESULTS_DIR } from "./lib-perf.mjs";

const axes = process.argv.includes("--axes")
  ? process.argv[process.argv.indexOf("--axes") + 1].split(",")
  : [
      "c1-gen-audio-cache",
      "c2-playback-url-cache",
      "c3-tracks-count-parallel",
      "f1-synth-invariants",
      "f2-overlay-wav-cache",
      "f3-bpm-worker",
      "f4-feed-progressive",
    ];

const summaryPath = path.join(RESULTS_DIR, "candidate-builds.json");
const summary = fs.existsSync(summaryPath) ? JSON.parse(fs.readFileSync(summaryPath, "utf8")) : {};

for (const axis of axes) {
  const outDir = path.join(os.tmpdir(), `neon-perf-cand-${axis}`);
  const t0 = Date.now();
  const info = createCandDir(axis, outDir);
  const { dir, overlayFiles, overlayHashes } = info;
  const { buildId } = await buildCandDir(dir);
  const manifest = {
    axis,
    dir,
    buildId,
    overlayFiles,
    overlayHashes,
    baseSnapshotDir: path.join(os.tmpdir(), "neon-perf-base"),
    builtAt: new Date().toISOString(),
    buildMs: Date.now() - t0,
  };
  fs.writeFileSync(path.join(dir, "candidate-manifest.json"), JSON.stringify(manifest, null, 2));
  summary[axis] = { ...manifest, ok: true };
  fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2));
  console.log(`[build-ok] ${axis} buildId=${buildId} buildMs=${manifest.buildMs} overlayFiles=${overlayFiles.length}`);
}
console.log("ALL REQUESTED CANDIDATE BUILDS DONE");
