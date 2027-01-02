/**
 * Runs EXPLAIN (ANALYZE, BUFFERS) on exact Drizzle-generated SQL matching queryTracks / listTrackComments / generation-jobs.
 * Usage: node --import tsx scripts/perf/explain-index-queries.mts --out <path> [--src-root <dir>] [--tag <tag>]
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { and, desc, eq, gte, ilike, lt, lte, or, sql } from "drizzle-orm";

function arg(n: string, d: string) {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? process.argv[i + 1]! : d;
}

const srcRoot = path.resolve(arg("src-root", path.join(process.env.TEMP || "/tmp", "neon-perf-base")));
const out = arg("out");
const tag = arg("tag", "");
process.env.DATABASE_URL = "postgresql://postgres:neon_local_dev@127.0.0.1:55432/neon_perf";
process.env.EAZO_LOCAL_PREVIEW_MOCK = "0";

const manifest = JSON.parse(
  fs.readFileSync("C:\\Users\\15203\\Desktop\\eazo-project\\scripts\\perf\\results\\seed-manifest.json", "utf8")
);
const hotTrackId: string = manifest.trackIds.hotTrackId;

const { tracks } = await import(pathToFileURL(path.join(srcRoot, "src/lib/db/schema/tracks.ts")).href);
const { trackComments } = await import(pathToFileURL(path.join(srcRoot, "src/lib/db/schema/track-comments.ts")).href);
const { users } = await import(pathToFileURL(path.join(srcRoot, "src/lib/db/schema/users.ts")).href);

const pgPool = postgres(process.env.DATABASE_URL, { max: 2 });
const drizzleDb = drizzle(pgPool);

const baseSelect = {
  id: tracks.id, userId: tracks.userId, title: tracks.title, artist: tracks.artist,
  bpm: tracks.bpm, difficulty: tracks.difficulty, tags: tracks.tags, prompt: tracks.prompt,
  sourceType: tracks.sourceType, coverSeed: tracks.coverSeed, chartSeed: tracks.chartSeed,
  templateId: tracks.templateId, likesCount: tracks.likesCount, playsCount: tracks.playsCount,
  audioStorageKey: tracks.audioStorageKey, audioSource: tracks.audioSource,
  audioDurationMs: tracks.audioDurationMs, audioFormat: tracks.audioFormat,
  audioSizeBytes: tracks.audioSizeBytes, aiProvider: tracks.aiProvider, aiModel: tracks.aiModel,
  generationJobId: tracks.generationJobId, hasVocals: tracks.hasVocals, lyrics: tracks.lyrics,
  timedLyrics: tracks.timedLyrics, lyricSource: tracks.lyricSource, lyricEdited: tracks.lyricEdited,
  status: tracks.status, hiddenAt: tracks.hiddenAt, hiddenReason: tracks.hiddenReason, createdAt: tracks.createdAt,
};
const createdAtMs = sql`date_trunc('milliseconds', ${tracks.createdAt})`;
const vis = eq(tracks.status, "visible");

const page1 = await pgPool`SELECT id, created_at FROM public.tracks WHERE status = 'visible' ORDER BY date_trunc('milliseconds', created_at) DESC, id DESC LIMIT 1 OFFSET 19`;
const curIso = new Date(page1[0].created_at).toISOString();
const cursorTs = sql`${curIso}::timestamptz at time zone 'UTC'`;
const latestCursorWhere = or(lt(createdAtMs, cursorTs), and(eq(createdAtMs, cursorTs), lt(tracks.id, page1[0].id)));

const kwHit = `%霓虹%`;
const kwMiss = `%zz绝不匹配999%`;

const queries: Record<string, { sql: string; params: any[] }> = {
  q_tracks_latest_anon: drizzleDb.select(baseSelect).from(tracks).where(vis).orderBy(desc(createdAtMs), desc(tracks.id)).limit(21).toSQL(),
  q_tracks_latest_cursor: drizzleDb.select(baseSelect).from(tracks).where(and(vis, latestCursorWhere)).orderBy(desc(createdAtMs), desc(tracks.id)).limit(21).toSQL(),
  q_tracks_hot_anon: drizzleDb.select(baseSelect).from(tracks).where(vis).orderBy(desc(tracks.likesCount), desc(createdAtMs), desc(tracks.id)).limit(21).toSQL(),
  q_tracks_search_nomatch: drizzleDb.select(baseSelect).from(tracks).where(
    and(vis, or(ilike(tracks.title, kwMiss), ilike(tracks.artist, kwMiss), sql`array_to_string(${tracks.tags}, ' ') ILIKE ${kwMiss}`))
  ).orderBy(desc(createdAtMs), desc(tracks.id)).limit(21).toSQL(),
  q_tracks_search_hit: drizzleDb.select(baseSelect).from(tracks).where(
    and(vis, or(ilike(tracks.title, kwHit), ilike(tracks.artist, kwHit), sql`array_to_string(${tracks.tags}, ' ') ILIKE ${kwHit}`))
  ).orderBy(desc(createdAtMs), desc(tracks.id)).limit(21).toSQL(),
  q_tracks_filter_hot_high: drizzleDb.select(baseSelect).from(tracks).where(
    and(vis, gte(tracks.difficulty, 9), lte(tracks.difficulty, 12), gte(tracks.bpm, 126), lte(tracks.bpm, 2_147_483_647))
  ).orderBy(desc(tracks.likesCount), desc(createdAtMs), desc(tracks.id)).limit(21).toSQL(),
  q_comments_offset0: commentQuery(0),
  q_comments_offset10000: commentQuery(10000),
  q_sweep_active_jobs: { sql: `SELECT * FROM public.generation_jobs WHERE status IN ('queued', 'generating') ORDER BY created_at ASC LIMIT $1`, params: [20] },
  q_provider_in_flight: { sql: `SELECT count(*)::int AS count FROM public.generation_jobs WHERE status = 'generating' AND provider_task_id IS NOT NULL`, params: [] },
};

function commentQuery(offset: number) {
  return drizzleDb
    .select({
      id: trackComments.id, trackId: trackComments.trackId, userId: trackComments.userId,
      content: trackComments.content, likesCount: trackComments.likesCount,
      createdAt: trackComments.createdAt,
      ageSec: sql<number>`(extract(epoch from (now()::timestamp - ${trackComments.createdAt})))::float8`,
      userName: users.name, avatarUrl: users.avatarUrl,
    })
    .from(trackComments)
    .leftJoin(users, eq(trackComments.userId, users.id))
    .where(eq(trackComments.trackId, hotTrackId))
    .orderBy(desc(trackComments.createdAt), desc(trackComments.id))
    .limit(20)
    .offset(offset)
    .toSQL();
}

function collectPlanStats(root: any, full: any) {
  const types = new Set<string>();
  const indexes = new Set<string>();
  const seqRel = new Set<string>();
  let rowsRemoved = 0;
  function walk(n: any) {
    if (!n || typeof n !== "object") return;
    if (n["Node Type"]) types.add(n["Node Type"]);
    if (n["Index Name"]) indexes.add(n["Index Name"]);
    if (n["Node Type"] === "Seq Scan" && n["Relation Name"]) seqRel.add(n["Relation Name"]);
    rowsRemoved += Number(n["Rows Removed by Filter"] || 0);
    for (const key of Object.keys(n)) {
      if (Array.isArray(n[key])) for (const c of n[key]) walk(c);
    }
  }
  walk(root);
  return {
    nodeType: root["Node Type"],
    actualRows: root["Actual Rows"],
    rootActualTotalTimeMs: root["Actual Total Time"],
    planningTimeMs: full["Planning Time"],
    executionTimeMs: full["Execution Time"],
    sharedHitBlocks: root["Shared Hit Blocks"],
    sharedReadBlocks: root["Shared Read Blocks"],
    nodeTypes: [...types].sort(),
    indexes: [...indexes].sort(),
    seqScanRelations: [...seqRel].sort(),
    totalRowsRemovedByFilter: rowsRemoved,
  };
}

const outObj: Record<string, unknown> = { tag, capturedAt: new Date().toISOString(), plans: {} };
for (const [name, q] of Object.entries(queries)) {
  const { sql: text, params } = q;
  const res = await pgPool.unsafe(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${text}`, params);
  const row0: any = Array.isArray(res) ? res[0] : res;
  const top = row0["QUERY PLAN"];
  const planArr = typeof top === "string" ? JSON.parse(top) : top;
  const root = planArr[0].Plan;
  (outObj.plans as any)[name] = {
    sql: text,
    stats: collectPlanStats(root, planArr[0]),
    rawPlan: planArr,
  };
  const st = (outObj.plans as any)[name].stats;
  console.log(`[${tag}] ${name.padEnd(28)} exec=${st.executionTimeMs}ms nodes=${st.nodeTypes.join(",")} idx=${st.indexes.join(",") || "-"} seq=${st.seqScanRelations.join(",") || "-"}`);
}

await pgPool.end();
fs.writeFileSync(out, JSON.stringify(outObj, null, 2));
process.exit(0);
