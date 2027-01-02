import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createCandDir } from "./make-cand-dir.mjs";
import { PROJECT_ROOT, RESULTS_DIR, PERF_DB_URL } from "./lib-perf.mjs";

const baseDir = path.join(os.tmpdir(), "neon-perf-base");
const candOut = path.join(os.tmpdir(), "neon-perf-test-c3-tracks-count-parallel");
const { dir: candDir } = createCandDir("c3-tracks-count-parallel", candOut);

const script = path.join(PROJECT_ROOT, "scripts/perf/verify-c3-db-equivalence.mts");
function runSide(srcDir, outFile) {
  const r = spawnSync(process.execPath, ["--import", "tsx", script, "--src-dir", srcDir, "--out", outFile], {
    cwd: srcDir,
    env: { ...process.env, DATABASE_URL: PERF_DB_URL, EAZO_LOCAL_PREVIEW_MOCK: "0", TSX_TSCONFIG_PATH: path.join(srcDir, "tsconfig.json") },
    encoding: "utf8",
    timeout: 120000,
  });
  if (r.status !== 0) throw new Error(`verify-c3 failed for ${srcDir}: ${r.stderr}`);
}

const bOut = path.join(RESULTS_DIR, "c3-equiv-base.json");
const cOut = path.join(RESULTS_DIR, "c3-equiv-cand.json");
runSide(baseDir, bOut);
runSide(candDir, cOut);

const b = JSON.parse(fs.readFileSync(bOut, "utf8"));
const c = JSON.parse(fs.readFileSync(cOut, "utf8"));
assert.deepEqual(c, b, "queryTracks results across 19 filter combos and 16 cursor pages must be byte-identical JSON");
const summary = {
  pass: true,
  checkedAt: new Date().toISOString(),
  comboCount: b.combos.length,
  cursorPageCount: Object.values(b.walks).reduce((a, v) => a + v.length, 0),
  nonEmptyComboCount: b.combos.filter((s) => JSON.parse(s).tracks.length > 0).length,
  baseSrcDir: baseDir,
  candSrcDir: candDir,
};
fs.writeFileSync(path.join(RESULTS_DIR, "c3-equivalence.json"), JSON.stringify(summary, null, 2));
console.log("C3 cross-source equivalence PASSED:", JSON.stringify(summary));
