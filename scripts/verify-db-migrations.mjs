#!/usr/bin/env node
/**
 * Verifies that a target PostgreSQL database (local OR deployed Eazo/Vercel DB)
 * has applied all Drizzle migrations on disk and has the schema required by the
 * current code.
 *
 * Usage (deployment environment: run with the deployed DATABASE_URL injected):
 *   npm run db:migrate && npm run db:verify
 *   # or against a specific database without changing .env.local:
 *   DATABASE_URL="postgres://..." node scripts/verify-db-migrations.mjs
 *
 * Safety: performs SELECTs only; smoke SQL runs inside a transaction that is
 * always rolled back. Never prints credentials (only host:port/database).
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import postgres from "postgres";

dotenv.config({ path: ".env.local", quiet: true });
dotenv.config({ path: ".env", quiet: true });

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error("❌ DATABASE_URL is not set (inject the target environment's DATABASE_URL).");
  process.exit(1);
}

let targetLabel = "(unparseable URL)";
try {
  const u = new URL(databaseUrl);
  targetLabel = `${u.hostname}:${u.port || "5432"}${u.pathname}`;
} catch {
  /* keep generic label */
}

const migrationsDir = path.join(process.cwd(), "src/lib/db/migrations");
const journal = JSON.parse(
  fs.readFileSync(path.join(migrationsDir, "meta/_journal.json"), "utf8")
);

const EXPECTED_TABLES = [
  "users",
  "tracks",
  "track_likes",
  "track_comments",
  "artist_follows",
  "generation_jobs",
  "track_reports",
  "moderation_logs",
  "provider_circuit_breakers",
];

const REQUIRED_COLUMNS = {
  tracks: [
    "status",
    "hidden_at",
    "hidden_reason",
    "lyrics",
    "timed_lyrics",
    "lyric_source",
    "lyric_edited",
    "audio_storage_key",
    "audio_source",
    "ai_provider",
    "ai_model",
    "generation_job_id",
  ],
  generation_jobs: [
    "client_request_id",
    "lyrics",
    "timed_lyrics",
    "custom_lyrics",
    "lyric_source",
    "result_acknowledged_at",
    "consecutive_poll_failures",
    "duration_retry_count",
    "cost_estimate",
  ],
  track_comments: ["track_id", "user_id", "content", "likes_count", "created_at"],
  artist_follows: ["follower_id", "following_id", "created_at"],
  track_reports: ["track_id", "reporter_id", "reason", "status"],
  moderation_logs: ["track_id", "actor_id", "action"],
  provider_circuit_breakers: [
    "provider",
    "state",
    "consecutive_failures",
    "opened_until",
    "probe_expires_at",
  ],
};

const failures = [];
const checks = [];
function record(name, ok, detail = "") {
  checks.push({ name, ok, detail });
  if (!ok) failures.push(name);
  console.log(`${ok ? "✅" : "❌"} ${name}${detail ? ` — ${detail}` : ""}`);
}

const sql = postgres(databaseUrl, { max: 1, connect_timeout: 15 });

try {
  console.log(`🔎 Verifying database migrations & schema on ${targetLabel}`);

  // 1. Migration hashes (same sha256 over SQL file content as drizzle-orm migrator).
  const expected = journal.entries.map((entry) => {
    const file = path.join(migrationsDir, `${entry.tag}.sql`);
    const content = fs.readFileSync(file, "utf8");
    return {
      tag: entry.tag,
      hash: createHash("sha256").update(content).digest("hex"),
    };
  });
  const appliedRows = await sql`select hash, created_at from drizzle.__drizzle_migrations`;
  const appliedHashes = new Set(appliedRows.map((r) => r.hash));
  const missing = expected.filter((m) => !appliedHashes.has(m.hash));
  record(
    "drizzle.__drizzle_migrations covers every local migration",
    missing.length === 0,
    missing.length
      ? `missing: ${missing.map((m) => m.tag).join(", ")} (applied ${appliedRows.length}/${expected.length})`
      : `applied ${appliedRows.length}/${expected.length} (${expected.map((m) => m.tag.slice(0, 4)).join(",")})`
  );

  // 2. Required tables exist.
  const tableRows = await sql`
    select tablename from pg_tables where schemaname = 'public'
  `;
  const tables = new Set(tableRows.map((r) => r.tablename));
  const missingTables = EXPECTED_TABLES.filter((t) => !tables.has(t));
  record(
    "All application tables exist",
    missingTables.length === 0,
    missingTables.length ? `missing: ${missingTables.join(", ")}` : `${EXPECTED_TABLES.length} tables`
  );

  // 3. Required columns exist (catch partially applied / drifted schemas).
  const colRows = await sql`
    select table_name, column_name
    from information_schema.columns
    where table_schema = 'public'
  `;
  const colsByTable = new Map();
  for (const r of colRows) {
    if (!colsByTable.has(r.table_name)) colsByTable.set(r.table_name, new Set());
    colsByTable.get(r.table_name).add(r.column_name);
  }
  for (const [table, cols] of Object.entries(REQUIRED_COLUMNS)) {
    const present = colsByTable.get(table) ?? new Set();
    const miss = cols.filter((c) => !present.has(c));
    record(
      `Columns on ${table}`,
      miss.length === 0,
      miss.length ? `missing: ${miss.join(", ")}` : `${cols.length} key columns present`
    );
  }

  // 4. Read-only smoke queries inside a transaction that is always rolled back.
  try {
    await sql.begin(async (tx) => {
      const bpmRows = await tx`select ${2147483647}::int4 as max_bpm`;
      if (Number(bpmRows[0].max_bpm) !== 2147483647) {
        throw new Error("int4 max BPM bind mismatch");
      }
      await tx`
        select id from tracks
        where status = 'visible'
        order by date_trunc('milliseconds', created_at) desc, id desc
        limit 1
      `;
      throw new Error("__ROLLBACK_SMOKE__");
    });
  } catch (err) {
    if (err instanceof Error && err.message === "__ROLLBACK_SMOKE__") {
      record("Keyset & BPM smoke queries execute (transaction rolled back)", true);
    } else {
      record("Keyset & BPM smoke queries execute (transaction rolled back)", false, String(err));
    }
  }
} catch (err) {
  record("Database connection / inspection succeeded", false, String(err?.message ?? err));
} finally {
  await sql.end({ timeout: 5 });
}

if (failures.length > 0) {
  console.error(`\n❌ Verification failed (${failures.length} check(s) failed).`);
  console.error("   Run `npm run db:migrate` (or `npm run db:migrate:node`) against this DATABASE_URL, then re-run `npm run db:verify`.");
  process.exit(1);
}
console.log(`\n✅ All ${checks.length} verification checks passed on ${targetLabel}.`);
