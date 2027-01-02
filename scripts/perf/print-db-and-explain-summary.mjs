import postgres from "postgres";
import fs from "node:fs";
import { PERF_DB_URL, RESULTS_DIR } from "./lib-perf.mjs";

const sql = postgres(PERF_DB_URL, { max: 1 });
const c1 = (await sql.unsafe("SELECT count(*)::int AS c FROM public.tracks"))[0].c;
const c2 = (await sql.unsafe("SELECT count(*)::int AS c FROM public.generation_jobs"))[0].c;
const c3 = (await sql.unsafe("SELECT count(*)::int AS c FROM public.track_comments"))[0].c;
const exts = (await sql.unsafe("SELECT extname FROM pg_extension ORDER BY extname")).map((r) => r.extname);
const idxRows = await sql.unsafe("SELECT tablename, indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename IN ('tracks','generation_jobs','track_comments') ORDER BY tablename, indexname");
const idx = idxRows.map((r) => `${r.tablename}:${r.indexname}`);
const st = {
  counts: { tracks: c1, generation_jobs: c2, track_comments: c3 },
  extensions: exts,
  indexes: idx,
  initialIndexBaseline: [
    "track_comments:track_comments_pkey",
    "track_comments:track_comments_track_created_idx",
    "track_comments:track_comments_user_created_idx",
    "tracks:tracks_created_at_idx",
    "tracks:tracks_generation_job_id_unique",
    "tracks:tracks_pkey",
    "tracks:tracks_status_created_idx",
    "tracks:tracks_user_id_idx",
  ],
  verifiedAt: new Date().toISOString(),
};
fs.writeFileSync(`${RESULTS_DIR}/index-batch-final-db-state.json`, JSON.stringify(st, null, 2));
console.log("DB STATE:", JSON.stringify({ counts: st.counts, exts: st.extensions, indexCount: idx.length }));
await sql.end();

const exp = JSON.parse(fs.readFileSync(`${RESULTS_DIR}/index-explain-evidence.json`, "utf8"));
for (const [axis, data] of Object.entries(exp.candidates)) {
  for (const [q, p] of Object.entries(data.plans)) {
    console.log(`${axis} ${q}`);
    console.log(`  BEFORE exec=${p.before.executionTimeMs}ms nodes=${p.before.nodeTypes.join("/")} idx=${p.before.indexes.join(",")} seq=${p.before.seqScanRelations.join(",")} rmRows=${p.before.totalRowsRemovedByFilter}`);
    console.log(`  AFTER  exec=${p.after.executionTimeMs}ms nodes=${p.after.nodeTypes.join("/")} idx=${p.after.indexes.join(",")} seq=${p.after.seqScanRelations.join(",")} rmRows=${p.after.totalRowsRemovedByFilter} speedup=${p.execSpeedupX}x`);
  }
}
