/**
 * Paired real-browser A/B runner using pre-registered browser spec in results/browser-specs/<axis>.json.
 * Runs fresh baseline browser benchmark then candidate browser benchmark sequentially (never concurrent),
 * then runs runBrowserComparison. Also verifies spec registeredAt exists and predates candidate run start.
 */
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { PROJECT_ROOT, RESULTS_DIR } from "./lib-perf.mjs";
import { runBrowserComparison } from "./compare-browser.mjs";

function arg(n, d) {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? process.argv[i + 1] : d;
}

const axis = arg("axis");
const candDir = arg("cand-dir");
const baseDir = arg("base-dir", path.join(process.env.TEMP || "/tmp", "neon-perf-base"));
if (!axis || !candDir) throw new Error("--axis and --cand-dir required");

const specPath = path.join(RESULTS_DIR, "browser-specs", `${axis}.json`);
const spec = JSON.parse(fs.readFileSync(specPath, "utf8"));
if (!spec.registeredAt) throw new Error(`Browser spec for ${axis} lacks registeredAt (not pre-registered!)`);

const runStart = new Date().toISOString();
if (Date.parse(spec.registeredAt) >= Date.parse(runStart)) throw new Error("Spec registration timestamp is not before measurement start");

const safe = axis.toLowerCase().replace(/[^a-z0-9]+/g, "-");
const baseLabel = `abbase-${safe}`;
const candLabel = `abcand-${safe}`;
const port = arg("port", "3200");
const iters = arg("iters", "14");
const reopens = arg("reopens", "8");
const credDelay = arg("cred-delay", "20");
const skipRhythm = spec.skipRhythm ? "1" : "0";

function runSide(label, dir) {
  return new Promise((resolve, reject) => {
    const p = spawn(
      process.execPath,
      [
        path.join(PROJECT_ROOT, "scripts/perf/bench-browser.mjs"),
        "--dir", dir,
        "--label", label,
        "--iters", String(iters),
        "--reopens", String(reopens),
        "--cred-delay", String(credDelay),
        "--port", String(port),
        "--skip-rhythm", skipRhythm,
      ],
      { cwd: PROJECT_ROOT, stdio: "inherit", windowsHide: true }
    );
    p.on("exit", (c) => (c === 0 ? resolve() : reject(new Error(`browser side ${label} failed with code ${c}`))));
  });
}

await runSide(baseLabel, baseDir);
await runSide(candLabel, candDir);

const base = JSON.parse(fs.readFileSync(path.join(RESULTS_DIR, `browser-${baseLabel}.json`), "utf8"));
const cand = JSON.parse(fs.readFileSync(path.join(RESULTS_DIR, `browser-${candLabel}.json`), "utf8"));
const rep = runBrowserComparison(base, cand, spec);
const outPath = path.join(RESULTS_DIR, `ab-browser-${axis}.json`);
fs.writeFileSync(outPath, JSON.stringify(rep, null, 2));

console.log(`\n=== BROWSER AB axis=${axis} overall=${rep.overall} contextValid=${rep.contextValid} guardsPass=${rep.guardsPass} ===`);
console.log("guards:", JSON.stringify(rep.guards));
for (const [k, v] of Object.entries(rep.metrics)) {
  console.log(`${k.padEnd(36)} ${v.verdict.padEnd(10)} base=${v.baseMedian}ms cand=${v.candMedian}ms diff=${v.improvementPct}% CI=[${v.improvement95CIms[0]}, ${v.improvement95CIms[1]}] th=${v.threshold}ms n=${v.nBase}->${v.nCand}`);
}
console.log(`Saved ${outPath}`);
if (rep.overall !== "ACCEPT") process.exitCode = 0; // REJECT/RESTORE are valid scientific outcomes, not script crashes
