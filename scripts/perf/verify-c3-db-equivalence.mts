/**
 * Runs a deterministic suite of queryTracks parameter combinations and cursor walks against neon_perf
 * from a specified source root (--src-dir), writing canonical JSON for exact cross-tree comparison.
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

function arg(n: string, d: string) {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? process.argv[i + 1] : d;
}

const srcDir = path.resolve(arg("src-dir", path.join(os.tmpdir(), "neon-perf-base")));
import os from "node:os";
const outPath = arg("out", "");
process.env.DATABASE_URL = "postgresql://postgres:neon_local_dev@127.0.0.1:55432/neon_perf";
process.env.EAZO_LOCAL_PREVIEW_MOCK = "0";

const manifest = JSON.parse(fs.readFileSync("C:\\Users\\15203\\Desktop\\eazo-project\\scripts\\perf\\results\\seed-manifest.json", "utf8"));
const { VIEWER_ID } = { VIEWER_ID: "perf-viewer-1" };

const { queryTracks } = await import(pathToFileURL(path.join(srcDir, "src", "lib", "db", "queries", "tracks.ts")).href);

const combos = [
  { sort: "latest", limit: 20 },
  { sort: "latest", limit: 20, viewerId: VIEWER_ID },
  { sort: "hot", limit: 20 },
  { sort: "hot", limit: 20, viewerId: VIEWER_ID },
  { sort: "latest", limit: 5 },
  { sort: "hot", limit: 100 },
  { sort: "latest", mode: "lane", limit: 20 },
  { sort: "hot", difficulty: "high", limit: 20 },  { sort: "hot", bpm: "high", difficulty: "high", limit: 20, viewerId: VIEWER_ID },
  { sort: "latest", bpm: "low", limit: 20, viewerId: VIEWER_ID },
  { sort: "latest", keyword: "neon", limit: 20 },
  { sort: "hot", keyword: "neon", limit: 20, viewerId: VIEWER_ID },
  { sort: "latest", keyword: "nonexistent-keyword-xyz-999", limit: 20 },
  { sort: "hot", keyword: "100%", limit: 20 },
  { sort: "latest", keyword: "a_b", limit: 20 },
  { sort: "hot", keyword: "霓虹", limit: 20 },
  { sort: "hot", difficulty: "mid", bpm: "mid", limit: 15, viewerId: VIEWER_ID },
  { sort: "latest", limit: 1 },
  { sort: "hot", limit: 1 },
];

const output = { combos: [], walks: {} };
for (const c of combos) {
  const r = await queryTracks(c);
  output.combos.push(JSON.stringify(r, (_k, v) => (typeof v === "bigint" ? String(v) : v)));
}

for (const sort of ["latest", "hot"]) {
  let cursor = null;
  const pages = [];
  for (let p = 0; p < 8; p++) {
    const r = await queryTracks({ sort, limit: 20, cursor, viewerId: VIEWER_ID });
    pages.push(JSON.stringify(r, (_k, v) => (typeof v === "bigint" ? String(v) : v)));
    if (!r.hasMore || !r.nextCursor) break;
    cursor = r.nextCursor;
  }
  output.walks[sort] = pages;
}

fs.writeFileSync(outPath, JSON.stringify(output, null, 2));
console.log(`Wrote ${combos.length} combos + ${Object.values(output.walks).reduce((a, b) => a + b.length, 0)} cursor pages from ${srcDir}`);
process.exit(0);
