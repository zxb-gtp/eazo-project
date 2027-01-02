/**
 * Reproducible benchmark database setup for Neon.
 * Creates `neon_perf` (never touches user's `neon` DB), runs committed Drizzle migrations,
 * and loads a deterministic seeded dataset. Optionally runs EXPLAIN (ANALYZE, BUFFERS).
 *
 * Usage:
 *   node scripts/perf/setup-db.mjs --seed            # create (if needed), migrate, truncate, seed, analyze
 *   node scripts/perf/setup-db.mjs --explain <tag>   # capture EXPLAIN ANALYZE plans to results/explain-<tag>.json
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  PERF_DB_NAME,
  PERF_DB_URL,
  PERF_ADMIN_URL,
  PROJECT_ROOT,
  RESULTS_DIR,
  VIEWER_ID,
  AUTHOR_ID,
} from "./lib-perf.mjs";

const require = createRequire(import.meta.url);
const { drizzle } = require("drizzle-orm/postgres-js");
const { migrate } = require("drizzle-orm/postgres-js/migrator");

function mulberry32(a) {
  return function () {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const SEED_COUNTS = {
  users: 2000,
  tracks: 20000,
  authorTracks: 1000,
  jobs: 50000,
  viewerJobs: 600,
  hotTrackComments: 20000,
  totalComments: 100000,
  trackLikes: 120000,
  activeJobs: 12,
};

export const HOT_TRACK_INDEX = 50;

export async function ensureDatabase() {
  const admin = (await import("postgres")).default;
  const sql = admin(PERF_ADMIN_URL, { max: 1 });
  const rows = await sql`select 1 from pg_database where datname = ${PERF_DB_NAME}`;
  if (rows.length === 0) {
    console.log(`Creating database ${PERF_DB_NAME} ...`);
    await sql.unsafe(`CREATE DATABASE "${PERF_DB_NAME}"`);
  }
  await sql.end();

  const sqlPerf = admin(PERF_DB_URL, { max: 1 });
  const db = drizzle(sqlPerf);
  console.log(`Running migrations on ${PERF_DB_NAME} ...`);
  await migrate(db, { migrationsFolder: path.join(PROJECT_ROOT, "src/lib/db/migrations") });
  await sqlPerf.end();
}

export async function seedDatabase() {
  const { default: postgres } = await import("postgres");
  const sql = postgres(PERF_DB_URL, { max: 4 });
  const rand = mulberry32(20270101);
  const t0 = Date.now();

  console.log("Truncating benchmark tables ...");
  await sql.unsafe(`
    TRUNCATE TABLE moderation_logs, track_reports, artist_follows, track_comments, track_likes,
      tracks, generation_jobs, provider_circuit_breakers, users
    RESTART IDENTITY CASCADE;
  `);

  // 1. Users
  const userIds = [VIEWER_ID, AUTHOR_ID];
  for (let i = 2; i < SEED_COUNTS.users; i++) userIds.push(`user-${String(i).padStart(5, "0")}`);
  const baseNow = Date.UTC(2026, 11, 31, 16, 0, 0); // 2027-01-01 00:00 UTC+8
  for (let i = 0; i < userIds.length; i += 500) {
    const slice = userIds.slice(i, i + 500).map((id, j) => ({
      id,
      email: `${id}@perf.local`,
      name: `创作者${i + j}`,
      created_at: new Date(baseNow - 90 * 86400000),
      updated_at: new Date(baseNow - 90 * 86400000),
    }));
    await sql`insert into users ${sql(slice)}`;
  }

  // 2. Tracks (mix of ai + local_synth, realistic lyrics/timed_lyrics payload, ties in created_at)
  const templateIds = [
    "lane4-dot", "lane4-hold", "lane4-mixed",
    "lane6-dot", "lane6-hold", "lane6-mixed",
    "lane8-dot", "trackless-dot", "trackless-mixed", "ring-dot", "ring-mixed",
  ];
  const keywords = ["霓虹", "雨夜", "午夜", "机车", "海边", "电台", "梦境", "赛博", "信笺", "星光", "公路", "夜行"];
  const tagPool = ["电子", "合成器浪潮", "流行", "国风", "摇滚", "嘻哈", "氛围", "Chill", "CityPop", "鼓点"];

  // Deterministic UUID generator so IDs are stable across runs
  const trackIds = Array.from({ length: SEED_COUNTS.tracks }, (_, i) => {
    const hex = crypto.createHash("md5").update(`neon-perf-track-${i}`).digest("hex");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${((parseInt(hex.slice(16, 18), 16) & 0x3f) | 0x80).toString(16).padStart(2, "0")}${hex.slice(18, 20)}-${hex.slice(20, 32)}`;
  });

  const lyricLines = Array.from({ length: 12 }, (_, i) => `第${i + 1}句：霓虹映在湿漉漉的街角，晚风吹过未眠的城市`);

  for (let i = 0; i < trackIds.length; i += 500) {
    const end = Math.min(trackIds.length, i + 500);
    const batch = [];
    for (let k = i; k < end; k++) {
      const ownerIdx =
        k < SEED_COUNTS.authorTracks
          ? 1 // AUTHOR_ID
          : 2 + (k % (SEED_COUNTS.users - 2));
      const isAi = k % 2 === 0;
      const isHidden = k % 40 === 0; // 2.5% hidden
      const hasVocals = isAi && k % 4 === 0;
      // Spread over 60 days; create 200-cluster exact-timestamp ties to test cursor tie-breaking
      const tieGroup = Math.floor(k / 200);
      const createdMs =
        baseNow - Math.floor(rand() * 60 * 86400) * 1000 - (k % 7 === 0 ? tieGroup : k % 1000);
      const tags = [tagPool[k % tagPool.length], tagPool[(k * 7) % tagPool.length]];
      batch.push({
        id: trackIds[k],
        user_id: userIds[ownerIdx],
        title: `${keywords[k % keywords.length]}${k}号列车`,
        artist: `夜行${(k % 97) + 1}号`,
        bpm: 80 + (k % 100),
        difficulty: 1 + (k % 12),
        tags,
        prompt: `一首关于${keywords[k % keywords.length]}的合成器浪潮`,
        source_type: "generated",
        cover_seed: k + 1,
        chart_seed: (k * 7919) % 100000 + 1,
        likes_count: Math.floor(Math.pow(rand(), 2) * 50000),
        plays_count: Math.floor(rand() * 200000),
        created_at: new Date(createdMs),
        template_id: templateIds[k % templateIds.length],
        audio_storage_key: isAi ? `ai/audio-${k}.mp3` : null,
        audio_source: isAi ? "ai" : "local_synth",
        audio_duration_ms: isAi ? 48000 + (k % 12000) : 30000 + (k % 60000),
        audio_format: "mp3",
        audio_size_bytes: isAi ? 1200000 : null,
        ai_provider: isAi ? "happyshrimp" : null,
        ai_model: isAi ? "happyshrimp-2.0" : null,
        has_vocals: hasVocals,
        lyrics: hasVocals ? lyricLines.join("\n") : null,
        timed_lyrics: hasVocals
          ? JSON.stringify(
              lyricLines.map((text, idx) => ({
                text,
                startMs: idx * 4200,
                endMs: idx * 4200 + 3800,
              }))
            )
          : null,
        status: isHidden ? "hidden" : "visible",
      });
    }
    await sql`insert into tracks ${sql(batch)}`;
  }

  // 3. Generation jobs: 50k historical across users + 600 for VIEWER_ID (some unacknowledged) + 12 active
  const jobIds = [];
  for (let i = 0; i < 300; i++) {
    const hex = crypto.createHash("md5").update(`neon-perf-job-${i}`).digest("hex");
    jobIds.push(`${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${((parseInt(hex.slice(16, 18), 16) & 0x3f) | 0x80).toString(16).padStart(2, "0")}${hex.slice(18, 20)}-${hex.slice(20, 32)}`);
  }
  // Keep first 20 viewer succeeded job ids stable for audio-url benchmark
  const viewerJobIds = [];
  for (let i = 0; i < SEED_COUNTS.jobs; i += 500) {
    const end = Math.min(SEED_COUNTS.jobs, i + 500);
    const batch = [];
    for (let k = i; k < end; k++) {
      const isViewer = k < SEED_COUNTS.viewerJobs;
      const owner = isViewer ? VIEWER_ID : `user-${String(2 + (k % (SEED_COUNTS.users - 2))).padStart(5, "0")}`;
      const r = rand();
      let status = "succeeded";
      if (r < 0.72) status = "succeeded";
      else if (r < 0.88) status = "failed";
      else if (r < 0.99) status = "canceled";
      else status = "uncertain";
      if (k >= SEED_COUNTS.jobs - SEED_COUNTS.activeJobs) status = k % 2 === 0 ? "queued" : "generating";
      const created = new Date(baseNow - Math.floor(rand() * 50 * 86400) * 1000 - k * 1000);
      const completed = status === "succeeded" || status === "failed" || status === "canceled"
        ? new Date(created.getTime() + 60000 + (k % 50000))
        : null;
      const acknowledged = status === "succeeded" && (isViewer ? k % 5 !== 0 : k % 20 !== 0) ? completed : null;
      const id = `00000000-0000-4000-8000-${k.toString(16).padStart(12, "0")}`;
      if (isViewer && status === "succeeded" && batch.length > 0 && batch[batch.length - 1].audio_storage_key && viewerJobIds.length < 20) viewerJobIds.push(id);
      batch.push({
        id,
        user_id: owner,
        client_request_id: `req-${k}`,
        status,
        provider: "happyshrimp",
        model: "happyshrimp-2.0",
        provider_region: "cn-beijing",
        provider_task_id: status === "queued" ? null : `task-${k}`,
        provider_status: status === "succeeded" ? "SUCCEEDED" : status === "generating" || status === "queued" ? "RUNNING" : null,
        prompt: "午夜霓虹下的城市漫游，合成器贝斯与鼓点",
        make_instrumental: k % 3 !== 0,
        aigc_watermark_enabled: true,
        requested_duration_min_ms: 45000,
        requested_duration_max_ms: 60000,
        actual_duration_ms: status === "succeeded" ? 52000 : null,
        attempt_count: 1,
        audio_storage_key: status === "succeeded" && k % 5 !== 0 ? `gen/jobs/${id}.mp3` : null,
        audio_format: "mp3",
        audio_size_bytes: status === "succeeded" ? 1100000 : null,
        last_polled_at: status === "queued" || status === "generating" ? new Date(Date.now() + 3600_000) : new Date(created.getTime() + 5000),
        created_at: created,
        updated_at: created,
        completed_at: completed,
        lyrics: status === "succeeded" && k % 3 === 0 ? lyricLines.join("\n") : null,
        result_acknowledged_at: acknowledged,
      });
    }
    await sql`insert into generation_jobs ${sql(batch)}`;
  }

  // 4. Comments: 20k on hotTrackIndex=50 + spread the rest on first 2000 tracks
  for (let start = 0; start < SEED_COUNTS.totalComments; start += 2000) {
    const end = Math.min(SEED_COUNTS.totalComments, start + 2000);
    const batch = [];
    for (let k = start; k < end; k++) {
      const tIdx = k < SEED_COUNTS.hotTrackComments ? HOT_TRACK_INDEX : 1000 + (k % 2000);
      batch.push({
        track_id: trackIds[tIdx],
        user_id: userIds[2 + (k % (SEED_COUNTS.users - 2))],
        content: `节奏太上头了！第 ${k} 条评论，编曲细节很棒。`,
        likes_count: k % 50,
        created_at: new Date(baseNow - (SEED_COUNTS.totalComments - k) * 1000),
      });
    }
    await sql`insert into track_comments ${sql(batch)}`;
  }

  // 5. Likes (unique user_id+track_id), reports, follows
  const likeKeys = new Set();
  let likesAdded = 0;
  let cursorLike = 0;
  while (likesAdded < SEED_COUNTS.trackLikes && cursorLike < SEED_COUNTS.trackLikes * 5) {
    const uIdx = cursorLike % SEED_COUNTS.users;
    const tIdx = Math.floor(cursorLike / SEED_COUNTS.users) % SEED_COUNTS.tracks;
    cursorLike++;
    const key = `${uIdx}:${tIdx}`;
    if (likeKeys.has(key)) continue;
    likeKeys.add(key);
    likesAdded++;
    if (likesAdded % 5000 === 0 || likesAdded === SEED_COUNTS.trackLikes) {
      // batch flush below handles remainder
    }
  }
  // Deterministic bulk insert likes without per-row round trip
  for (let start = 0; start < likesAdded; start += 5000) {
    const batch = [];
    for (let k = start; k < Math.min(likesAdded, start + 5000); k++) {
      const uIdx = k % SEED_COUNTS.users;
      const tIdx = Math.floor(k / SEED_COUNTS.users) % SEED_COUNTS.tracks;
      batch.push({
        user_id: userIds[uIdx],
        track_id: trackIds[tIdx],
        created_at: new Date(baseNow - k * 1000),
      });
    }
    await sql`insert into track_likes ${sql(batch)} on conflict do nothing`;
  }
  // Viewer extra likes on visible recent tracks for getViewerTrackFlags overlap
  for (let start = 0; start < 1500; start += 500) {
    const batch = [];
    for (let k = start; k < start + 500; k++) {
      batch.push({
        user_id: VIEWER_ID,
        track_id: trackIds[k * 7],
        created_at: new Date(baseNow),
      });
    }
    await sql`insert into track_likes ${sql(batch)} on conflict do nothing`;
  }
  for (let start = 0; start < 300; start += 100) {
    const batch = [];
    for (let k = start; k < start + 100; k++) {
      batch.push({
        track_id: trackIds[k * 13],
        reporter_id: VIEWER_ID,
        reason: "other",
        status: "open",
        created_at: new Date(baseNow),
      });
    }
    await sql`insert into track_reports ${sql(batch)} on conflict do nothing`;
  }
  const followBatch = [];
  for (let k = 0; k < 200; k++) {
    followBatch.push({
      follower_id: VIEWER_ID,
      following_id: userIds[500 + k],
      created_at: new Date(baseNow),
    });
  }
  await sql`insert into artist_follows ${sql(followBatch)} on conflict do nothing`;
  await sql`insert into provider_circuit_breakers (provider, state, consecutive_failures) values ('happyshrimp', 'closed', 0) on conflict (provider) do update set state='closed', consecutive_failures=0, opened_until=null, probe_expires_at=null`;

  console.log("Running ANALYZE ...");
  await sql.unsafe("ANALYZE");
  await sql.end();

  const manifest = {
    seededAt: new Date().toISOString(),
    seedMs: Date.now() - t0,
    dbUrl: PERF_DB_URL.replace(/:[^:@]+@/, ":***@"),
    counts: SEED_COUNTS,
    viewerId: VIEWER_ID,
    authorId: AUTHOR_ID,
    viewerToken: null, // tokens minted on demand, not persisted
    trackIds: {
      hotTrackId: trackIds[HOT_TRACK_INDEX],
      localSynthTrackId: trackIds[1],
      aiTrackId: trackIds[2],
      sampleIds: trackIds.slice(0, 100),
    },
    viewerAudioJobId: viewerJobIds[0],
    viewerJobIds,
  };
  fs.writeFileSync(path.join(RESULTS_DIR, "seed-manifest.json"), JSON.stringify(manifest, null, 2));
  console.log(`Seed complete in ${manifest.seedMs}ms. Manifest written.`);
}

export async function explainQueries(tag) {
  const { default: postgres } = await import("postgres");
  const manifest = JSON.parse(fs.readFileSync(path.join(RESULTS_DIR, "seed-manifest.json"), "utf8"));
  const sql = postgres(PERF_DB_URL, { max: 1 });
  const uid = VIEWER_ID;
  const hotId = manifest.trackIds.hotTrackId;
  const plans = {};
  const explainRaw = async (name, sqlText, params = []) => {
    // EXPLAIN cannot be parameterized via extended protocol directly for all types in some drivers; use json or cast text
    const expanded = expandParams(sqlText, params);
    const r = await sql.unsafe(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${expanded}`);
    const first = r[0]?.["QUERY PLAN"]?.[0];
    plans[name] = {
      executionTimeMs: first?.["Execution Time"],
      planningTimeMs: first?.["Planning Time"],
      planText: extractPlanSummary(first?.Plan),
      raw: first,
    };
    console.log(`${name}: exec=${first?.["Execution Time"]}ms -> ${plans[name].planText[0]}`);
  };

  // Equivalent SQL shapes issued by Drizzle in queryTracks / listTrackComments / sweep / pending
  const baseWhere = `status = 'visible'`;
  const orderHot = `likes_count DESC NULLS LAST, created_at DESC NULLS LAST, id DESC`;
  await explainRaw("tracks_latest_page_20", `SELECT id, title, lyrics, timed_lyrics FROM tracks WHERE ${baseWhere} ORDER BY created_at DESC, id DESC LIMIT 21`);
  await explainRaw("tracks_hot_page_20", `SELECT id, title FROM tracks WHERE ${baseWhere} ORDER BY ${orderHot} LIMIT 21`);
  await explainRaw("tracks_hot_filtered_bpm_diff", `SELECT id FROM tracks WHERE ${baseWhere} AND bpm >= 126 AND difficulty >= 9 ORDER BY ${orderHot} LIMIT 21`);
  await explainRaw("tracks_keyword_ilike", `SELECT id FROM tracks WHERE ${baseWhere} AND (title ILIKE '%霓虹%' OR artist ILIKE '%霓虹%') ORDER BY created_at DESC, id DESC LIMIT 21`);
  await explainRaw("tracks_count_visible", `SELECT count(*) FROM tracks WHERE ${baseWhere}`);
  await explainRaw("track_comments_visible_check", `SELECT id FROM tracks WHERE id = '${hotId}' AND status = 'visible' LIMIT 1`);
  await explainRaw("track_comments_page_offset0", `SELECT * FROM track_comments WHERE track_id = '${hotId}' ORDER BY created_at DESC, id DESC LIMIT 20 OFFSET 0`);
  await explainRaw("track_comments_page_offset10000", `SELECT * FROM track_comments WHERE track_id = '${hotId}' ORDER BY created_at DESC, id DESC LIMIT 20 OFFSET 10000`);
  await explainRaw("track_comments_count", `SELECT count(*) FROM track_comments WHERE track_id = '${hotId}'`);
  await explainRaw("sweep_active_jobs", `SELECT id, status, created_at FROM generation_jobs WHERE status IN ('queued', 'generating') ORDER BY created_at ASC LIMIT 20`);
  await explainRaw("pending_results_viewer", `SELECT id, status, completed_at FROM generation_jobs WHERE user_id = '${uid}' AND status IN ('succeeded', 'failed', 'canceled') AND result_acknowledged_at IS NULL ORDER BY completed_at DESC LIMIT 20`);
  await explainRaw("viewer_flags_likes", `SELECT track_id FROM track_likes WHERE user_id = '${uid}' AND track_id IN (${trackIdsSql(manifest.trackIds.sampleIds.slice(0, 20))})`);

  await sql.end();
  const out = path.join(RESULTS_DIR, `explain-${tag}.json`);
  fs.writeFileSync(out, JSON.stringify({ tag, capturedAt: new Date().toISOString(), plans }, null, 2));
  console.log(`Saved EXPLAIN plans to ${out}`);
}

function trackIdsSql(ids) {
  return ids.map((s) => `'${s}'`).join(", ");
}

function expandParams(text, params) {
  return text.replace(/\$(\d+)/g, (_, n) => {
    const v = params[Number(n) - 1];
    if (v instanceof Date) return `'${v.toISOString()}'`;
    if (typeof v === "number") return String(v);
    return `'${String(v).replace(/'/g, "''")}'`;
  });
}

function extractPlanSummary(node, out = []) {
  if (!node || typeof node !== "object") return out;
  const label =
    node["Node Type"] +
    (node["Relation Name"] ? ` on ${node["Relation Name"]}` : "") +
    (node["Index Name"] ? ` using ${node["Index Name"]}` : "") +
    (node["Filter"] ? ` Filter: ${node["Filter"]}` : "");
  out.push(
    `${label} (actual ${node["Actual Rows"]} rows, loops=${node["Actual Loops"]}, ${node["Actual Total Time"]}ms, shared hit=${node["Shared Hit Blocks"] ?? 0} read=${node["Shared Read Blocks"] ?? 0})`
  );
  for (const c of node.Plans || []) extractPlanSummary(c, out);
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2);
  if (args.includes("--explain")) {
    const tag = args[args.indexOf("--explain") + 1] || "baseline";
    explainQueries(tag).catch((e) => {
      console.error(e);
      process.exit(1);
    });
  } else {
    (async () => {
      await ensureDatabase();
      await seedDatabase();
      await explainQueries("seed-baseline");
    })().catch((e) => {
      console.error(e);
      process.exit(1);
    });
  }
}

