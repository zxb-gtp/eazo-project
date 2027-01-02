/**
 * I4 non-empty active-set verification on neon_perf (250 synthetic queued/generating jobs):
 * Phase A (no index) -> Phase B (with partial index) -> restore index -> Phase A2 (no index again).
 * Asserts exact row identity and order across all phases (non-vacuous: 20 sweep rows, 125 in-flight count)
 * and measures 80 samples per phase. Always deletes synthetic rows and drops index in finally.
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import crypto from "node:crypto";
import postgres from "postgres";
import { performance } from "node:perf_hooks";

function arg(n: string, d: string) {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? process.argv[i + 1]! : d;
}

const srcRoot = path.resolve(arg("src-root", path.join(process.env.TEMP || "/tmp", "neon-perf-base")));
const outFile = arg("out", "");
process.env.DATABASE_URL = "postgresql://postgres:neon_local_dev@127.0.0.1:55432/neon_perf";
process.env.EAZO_LOCAL_PREVIEW_MOCK = "0";

const { listSweepableGenerationJobs, countProviderInFlightGenerationJobs } = await import(
  pathToFileURL(path.join(srcRoot, "src/lib/db/queries/generation-jobs.ts")).href
);

const sql = postgres(process.env.DATABASE_URL, { max: 2 });
const N = 250;
const SAMPLES = 80;
const WARMUP = 6;

const totalBefore = (await sql`SELECT count(*)::int AS c FROM generation_jobs`)[0].c;
const tplRows = await sql`SELECT * FROM generation_jobs LIMIT 1`;
const tpl = tplRows[0];
const colsMeta = await sql`SELECT column_name, character_maximum_length FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'generation_jobs'`;
const maxLen = (col: string, fallback = 255) => colsMeta.find((c) => c.column_name === col)?.character_maximum_length || fallback;

function fit(col: string, s: string) {
  return s.slice(0, Math.min(maxLen(col, s.length), s.length));
}

const generatedIds: string[] = [];
const rowsToInsert: Record<string, unknown>[] = [];
const idMax = maxLen("id", 64);
for (let i = 0; i < N; i++) {
  let id = crypto.randomUUID();
  if (id.length > idMax) id = `pi4${i.toString(36)}${Date.now().toString(36)}`.slice(0, idMax);
  generatedIds.push(id);
  const status = i % 2 === 0 ? "queued" : "generating";
  const row: Record<string, unknown> = {
    ...tpl,
    id,
    status,
    provider_task_id: status === "generating" ? fit("provider_task_id", `perf-task-${i}`) : null,
    created_at: new Date(Date.UTC(2026, 11, 30, 0, 0, i)), // distinct 1s-apart timestamps, oldest for sweep order
    updated_at: new Date(Date.UTC(2026, 11, 30, 0, 0, i)),
  };
  if ("client_request_id" in row && row.client_request_id !== undefined) {
    row.client_request_id = fit("client_request_id", `perf-i4-ne-${i}-${id.slice(0, 8)}`);
  }
  rowsToInsert.push(row);
}

function summarize(arr: number[]) {
  const s = [...arr].sort((a, b) => a - b);
  const r2 = (x: number) => Math.round(x * 100) / 100;
  const n = s.length;
  return {
    n,
    median: r2((s[Math.floor((n - 1) / 2)] + s[Math.ceil((n - 1) / 2)]) / 2),
    p95: r2(s[Math.min(n - 1, Math.floor(n * 0.95))]),
    mean: r2(s.reduce((a, b) => a + b, 0) / n),
  };
}

async function measurePhase(label: string) {
  for (let i = 0; i < WARMUP; i++) {
    await listSweepableGenerationJobs(20);
    await countProviderInFlightGenerationJobs();
  }
  const sweepMs: number[] = [];
  const inFlightMs: number[] = [];
  let sweepJsonFirst = "";
  let inFlightFirst = -1;
  for (let i = 0; i < SAMPLES; i++) {
    let t = performance.now();
    const rows = await listSweepableGenerationJobs(20);
    sweepMs.push(performance.now() - t);
    t = performance.now();
    const cnt = await countProviderInFlightGenerationJobs();
    inFlightMs.push(performance.now() - t);
    if (i === 0) {
      sweepJsonFirst = JSON.stringify(rows);
      inFlightFirst = cnt;
    }
  }
  const planSweep = await sql`EXPLAIN (ANALYZE, BUFFERS) SELECT * FROM public.generation_jobs WHERE status IN ('queued', 'generating') ORDER BY created_at ASC LIMIT 20`;
  const planInFlight = await sql`EXPLAIN (ANALYZE, BUFFERS) SELECT count(*)::int FROM public.generation_jobs WHERE status = 'generating' AND provider_task_id IS NOT NULL`;
  return {
    label,
    sweepMs: summarize(sweepMs),
    sweepRaw: sweepMs.map((x) => Math.round(x * 100) / 100),
    inFlightMs: summarize(inFlightMs),
    inFlightRaw: inFlightMs.map((x) => Math.round(x * 100) / 100),
    sweepJsonFirst,
    inFlightFirst,
    planSweepSummary: JSON.stringify(planSweep[0]["QUERY PLAN"]).slice(0, 400),
    planInFlightSummary: JSON.stringify(planInFlight[0]["QUERY PLAN"]).slice(0, 400),
  };
}

const report: Record<string, unknown> = { startedAt: new Date().toISOString(), srcRoot, totalBefore };
try {
  await sql`INSERT INTO public.generation_jobs ${sql(rowsToInsert)}`;
  const insertedCheck = (await sql`SELECT count(*)::int AS c FROM generation_jobs WHERE id IN ${sql(generatedIds)}`)[0].c;
  if (insertedCheck !== N) throw new Error(`Expected ${N} synthetic rows inserted, got ${insertedCheck}`);

  // Clean partial index guard before Phase A
  await sql.unsafe("DROP INDEX IF EXISTS public.perf_cand_jobs_active_created");
  await sql.unsafe("ANALYZE public.generation_jobs");
  const phaseA = await measurePhase("A_no_index");

  await sql.unsafe("CREATE INDEX perf_cand_jobs_active_created ON public.generation_jobs (created_at ASC) WHERE status IN ('queued', 'generating')");
  await sql.unsafe("ANALYZE public.generation_jobs");
  const phaseB = await measurePhase("B_with_index");

  await sql.unsafe("DROP INDEX IF EXISTS public.perf_cand_jobs_active_created");
  await sql.unsafe("ANALYZE public.generation_jobs");
  const phaseA2 = await measurePhase("A2_index_removed");

  const eqAB = phaseA.sweepJsonFirst === phaseB.sweepJsonFirst && phaseA.inFlightFirst === phaseB.inFlightFirst;
  const eqAA2 = phaseA.sweepJsonFirst === phaseA2.sweepJsonFirst && phaseA.inFlightFirst === phaseA2.inFlightFirst;
  report.phases = [
    { label: phaseA.label, sweepMs: phaseA.sweepMs, inFlightMs: phaseA.inFlightMs, inFlightCount: phaseA.inFlightFirst, returnedSweepRows: JSON.parse(phaseA.sweepJsonFirst).length, planSweep: phaseA.planSweepSummary, planInFlight: phaseA.planInFlightSummary },
    { label: phaseB.label, sweepMs: phaseB.sweepMs, inFlightMs: phaseB.inFlightMs, inFlightCount: phaseB.inFlightFirst, returnedSweepRows: JSON.parse(phaseB.sweepJsonFirst).length, planSweep: phaseB.planSweepSummary, planInFlight: phaseB.planInFlightSummary },
    { label: phaseA2.label, sweepMs: phaseA2.sweepMs, inFlightMs: phaseA2.inFlightMs, inFlightCount: phaseA2.inFlightFirst, returnedSweepRows: JSON.parse(phaseA2.sweepJsonFirst).length },
  ];
  report.oracle = {
    nonVacuous: JSON.parse(phaseA.sweepJsonFirst).length === 20 && phaseA.inFlightFirst === 125,
    rowsAndCountsEqualA_B: eqAB,
    rowsAndCountsEqualA_A2: eqAA2,
  };
  report.oraclePass = (report.oracle as any).nonVacuous && eqAB && eqAA2;
  report.pass = false;
  // Re-evaluate pass after finally cleanup below
  (report as any)._rawForOracleOnly = { aRaw: phaseA.sweepRaw, bRaw: phaseB.sweepRaw, inFlightARaw: phaseA.inFlightRaw, inFlightBRaw: phaseB.inFlightRaw };
} finally {
  await sql.unsafe("DROP INDEX IF EXISTS public.perf_cand_jobs_active_created");
  await sql.unsafe("ANALYZE public.generation_jobs");
  await sql`DELETE FROM public.generation_jobs WHERE id IN ${sql(generatedIds)}`;
  await sql.unsafe("ANALYZE public.generation_jobs");
  const totalAfter = (await sql`SELECT count(*)::int AS c FROM generation_jobs`)[0].c;
  const leftoverIdx = await sql`SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname LIKE 'perf_cand_%'`;
  report.cleanup = { totalAfter, rowsRestored: totalAfter === totalBefore, leftoverPerfIndexes: leftoverIdx.map((r) => r.indexname) };
  report.pass = Boolean(report.oraclePass) && totalAfter === totalBefore && leftoverIdx.length === 0;
}

fs.writeFileSync(outFile, JSON.stringify(report, null, 2));
console.log(`I4 non-empty active verification: pass=${report.pass} oraclePass=${report.oraclePass} cleanup=${JSON.stringify(report.cleanup)}`);
console.log(JSON.stringify((report as any).phases?.map((p: any) => ({ label: p.label, sweepP50: p.sweepMs.median, inFlightP50: p.inFlightMs.median, rows: p.returnedSweepRows, cnt: p.inFlightCount })), null, 2));
process.exit(report.pass ? 0 : 1);
