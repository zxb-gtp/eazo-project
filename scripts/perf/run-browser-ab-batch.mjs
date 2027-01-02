/**
 * run-browser-ab-batch.mjs — 串行跑剩余浏览器 A/B（F2 -> F4 -> F3），逐轴独立进程，绝不并发
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import fs from "node:fs";
import { RESULTS_DIR } from "./lib-perf.mjs";

const ROOT = process.cwd();
const BATCH = [
  { axis: "f2-overlay-wav-cache", iters: 12, reopens: 6 },
  { axis: "f4-feed-progressive", iters: 12, reopens: 6 },
  { axis: "f3-bpm-worker", iters: 12, reopens: 6 },
];

const summary = [];
for (const b of BATCH) {
  const candDir = path.join(process.env.TEMP, `neon-perf-cand-${b.axis}`);
  console.log(`\n================ BROWSER AB ${b.axis} ================`);
  const r = spawnSync(
    process.execPath,
    [
      path.join(ROOT, "scripts/perf/ab-browser.mjs"),
      "--axis", b.axis,
      "--cand-dir", candDir,
      "--iters", String(b.iters),
      "--reopens", String(b.reopens),
      "--cred-delay", "20",
    ],
    { cwd: ROOT, env: process.env, stdio: "inherit" }
  );
  const reportPath = path.join(RESULTS_DIR, `ab-browser-${b.axis}.json`);
  if (fs.existsSync(reportPath)) {
    const j = JSON.parse(fs.readFileSync(reportPath, "utf8"));
    summary.push({
      axis: b.axis,
      exitCode: r.status,
      contextValid: j.contextValid,
      guardsPass: j.guardsPass,
      overall: j.overall,
      metrics: j.metrics,
    });
  } else {
    summary.push({ axis: b.axis, exitCode: r.status, error: "report not written" });
  }
  fs.writeFileSync(path.join(RESULTS_DIR, "browser-ab-batch-summary.json"), JSON.stringify(summary, null, 2));
}

console.log("\n=== BROWSER AB BATCH SUMMARY ===");
for (const s of summary) {
  console.log(`${s.axis}: exit=${s.exitCode} overall=${s.overall} contextValid=${s.contextValid} guardsPass=${s.guardsPass}`);
  if (s.metrics) {
    for (const [k, m] of Object.entries(s.metrics)) {
      console.log(`  ${k} ${m.verdict} base=${m.baseMedian} cand=${m.candMedian} CI=${JSON.stringify(m.improvement95CIms)} th=${m.threshold}`);
    }
  }
}
