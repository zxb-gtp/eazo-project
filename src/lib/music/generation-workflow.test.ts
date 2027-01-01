import test from "node:test";
import assert from "node:assert/strict";
import { GenerationServiceError } from "./generation-service";
import type { HappyShrimpTaskResult } from "./happyshrimp";
import { makeHarness, makeWav } from "./generation-test-fixtures";

type Harness = ReturnType<typeof makeHarness>;

async function createSucceededJob(
  h: Harness,
  userId: string,
  requestId: string,
  options: { lyrics?: string; timedLyrics?: unknown; durationMs?: number } = {}
) {
  const { job } = await h.service.createJob({
    userId,
    prompt: "歌词服务",
    makeInstrumental: false,
    clientRequestId: requestId,
  });
  const audioUrl = `https://provider.example.test/${requestId}.wav`;
  h.audioByUrl.set(audioUrl, makeWav(options.durationMs ?? 46_000));
  h.provider.getTaskImpl = async (taskId) => ({
    taskId,
    status: "SUCCEEDED",
    audioUrl,
    durationSeconds: (options.durationMs ?? 46_000) / 1000,
    lyrics: options.lyrics,
    timedLyrics: options.timedLyrics as HappyShrimpTaskResult["timedLyrics"],
  });
  h.setNow(h.now() + 5_000);
  const succeeded = await h.service.getJob(userId, job.id);
  assert.equal(succeeded.status, "succeeded");
  return succeeded;
}

test("concurrent createJob calls reserve quota atomically before any provider call completes", async () => {
  // Per-user active cap is covered separately; keep it above the daily limit here.
  const h = makeHarness({ config: { maxActivePerUser: 5 } });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  h.provider.onCreateTask = () => gate;

  const attempts = Array.from({ length: 5 }, (_, i) =>
    h.service
      .createJob({
        userId: "u-concurrent",
        prompt: "并发配额",
        makeInstrumental: true,
        clientRequestId: `req-concurrent-${String(i).padStart(4, "0")}`,
      })
      .then(
        (value) => ({ ok: true as const, value }),
        (error: unknown) => ({ ok: false as const, error })
      )
  );

  // Quota is consumed by the reserved job rows while provider calls are still in flight.
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(await h.service.getQuota("u-concurrent"), {
    limit: 3,
    used: 3,
    remaining: 0,
  });
  assert.equal(h.provider.createInputs.length, 3);

  release();
  const results = await Promise.all(attempts);
  const fulfilled = results.filter((r) => r.ok);
  const rejected = results.filter((r) => !r.ok);
  assert.equal(fulfilled.length, 3);
  assert.equal(rejected.length, 2);
  for (const r of fulfilled) {
    if (r.ok) assert.equal(r.value.job.status, "queued");
  }
  for (const r of rejected) {
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.ok(r.error instanceof GenerationServiceError);
      assert.equal((r.error as GenerationServiceError).code, "daily_limit_reached");
    }
  }
  assert.equal(h.provider.createInputs.length, 3);

  // Idempotent replay after reservation does not call the provider again.
  const replay = await h.service.createJob({
    userId: "u-concurrent",
    prompt: "并发配额",
    makeInstrumental: true,
    clientRequestId: "req-concurrent-0000",
  });
  assert.equal(replay.reused, true);
  assert.equal(h.provider.createInputs.length, 3);
});

test("concurrent createJob calls enforce the per-user active cap atomically", async () => {
  const h = makeHarness();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  h.provider.onCreateTask = () => gate;

  const attempts = Array.from({ length: 4 }, (_, i) =>
    h.service
      .createJob({
        userId: "u-active-concurrent",
        prompt: "并发在途上限",
        makeInstrumental: true,
        clientRequestId: `req-active-${String(i).padStart(4, "0")}`,
      })
      .then(
        (value) => ({ ok: true as const, value }),
        (error: unknown) => ({ ok: false as const, error })
      )
  );

  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(h.provider.createInputs.length, 2);

  release();
  const results = await Promise.all(attempts);
  const fulfilled = results.filter((r) => r.ok);
  const rejected = results.filter((r) => !r.ok);
  assert.equal(fulfilled.length, 2);
  assert.equal(rejected.length, 2);
  for (const r of rejected) {
    assert.equal(r.ok, false);
    if (!r.ok) {
      assert.ok(r.error instanceof GenerationServiceError);
      assert.equal((r.error as GenerationServiceError).code, "too_many_active_jobs");
    }
  }
  assert.equal(h.provider.createInputs.length, 2);
  assert.deepEqual(await h.service.getQuota("u-active-concurrent"), {
    limit: 3,
    used: 2,
    remaining: 1,
  });
});

test("sweepActiveJobs advances active jobs, fires notifyUser once per terminal result, and skips finished jobs", async () => {
  const h = makeHarness();
  const { job: job1 } = await h.service.createJob({
    userId: "u-a",
    prompt: "完成",
    makeInstrumental: true,
    clientRequestId: "req-sweep-0001",
  });
  const { job: job2 } = await h.service.createJob({
    userId: "u-a",
    prompt: "进行中",
    makeInstrumental: true,
    clientRequestId: "req-sweep-0002",
  });
  const { job: job3 } = await h.service.createJob({
    userId: "u-b",
    prompt: "失败",
    makeInstrumental: true,
    clientRequestId: "req-sweep-0003",
  });
  const audioUrl = "https://provider.example.test/sweep-ok.wav";
  h.audioByUrl.set(audioUrl, makeWav(47_000));
  h.provider.getTaskImpl = async (taskId) => {
    if (taskId === job1.providerTaskId) {
      return { taskId, status: "SUCCEEDED", audioUrl, durationSeconds: 47 };
    }
    if (taskId === job3.providerTaskId) {
      return { taskId, status: "FAILED", code: "InvalidParameter", message: "bad prompt" };
    }
    return { taskId, status: "RUNNING" };
  };

  h.setNow(h.now() + 10_000);
  const first = await h.service.sweepActiveJobs();
  assert.deepEqual(first, {
    scanned: 3,
    succeeded: 1,
    failed: 1,
    canceled: 0,
    uncertain: 0,
    active: 1,
    errors: 0,
  });
  assert.equal(h.store.jobs.get(job1.id)?.status, "succeeded");
  assert.equal(h.store.jobs.get(job2.id)?.status, "generating");
  assert.equal(h.store.jobs.get(job3.id)?.status, "failed");
  assert.equal(h.store.jobs.get(job3.id)?.errorCode, "provider_failed");
  assert.equal(h.notifications.length, 2);
  assert.deepEqual(
    h.notifications.map((n) => `${n.userId}:${n.payload.jobId}:${n.payload.status}`).sort(),
    [`u-a:${job1.id}:succeeded`, `u-b:${job3.id}:failed`].sort()
  );
  assert.equal(h.notifications.find((n) => n.payload.jobId === job3.id)?.payload.errorCode, "provider_failed");

  // Second sweep only touches the still-running job and never re-notifies finished ones.
  h.setNow(h.now() + 10_000);
  const second = await h.service.sweepActiveJobs();
  assert.deepEqual(second, {
    scanned: 1,
    succeeded: 0,
    failed: 0,
    canceled: 0,
    uncertain: 0,
    active: 1,
    errors: 0,
  });
  assert.equal(h.notifications.length, 2);

  const audioUrl2 = "https://provider.example.test/sweep-ok2.wav";
  h.audioByUrl.set(audioUrl2, makeWav(46_000));
  h.provider.getTaskImpl = async (taskId) => ({
    taskId,
    status: "SUCCEEDED",
    audioUrl: audioUrl2,
    durationSeconds: 46,
  });
  h.setNow(h.now() + 10_000);
  const third = await h.service.sweepActiveJobs();
  assert.equal(third.succeeded, 1);
  assert.equal(third.scanned, 1);
  assert.equal(h.store.jobs.get(job2.id)?.status, "succeeded");
  assert.equal(h.notifications.length, 3);
  assert.equal(h.notifications[2].payload.jobId, job2.id);

  // An empty sweep is a no-op.
  const empty = await h.service.sweepActiveJobs();
  assert.equal(empty.scanned, 0);
});

test("sweep marks a reserved job without providerTaskId uncertain only after submitStaleMs", async () => {
  const h = makeHarness();
  const reserved = await h.store.create({
    userId: "u-stale",
    clientRequestId: "req-stale-0001",
    status: "queued",
    prompt: "提交中断",
    makeInstrumental: true,
    attemptCount: 0,
    createdAt: new Date(h.now()),
    updatedAt: new Date(h.now()),
  });

  h.setNow(h.now() + 119_000);
  const early = await h.service.sweepActiveJobs();
  assert.equal(early.scanned, 1);
  assert.equal(early.active, 1);
  assert.equal(h.store.jobs.get(reserved.id)?.status, "queued");
  assert.equal(h.provider.getCalls.length, 0);

  h.setNow(h.now() + 1_000);
  const stale = await h.service.sweepActiveJobs();
  assert.equal(stale.uncertain, 1);
  const updated = h.store.jobs.get(reserved.id);
  assert.equal(updated?.status, "uncertain");
  assert.equal(updated?.errorCode, "PROVIDER_SUBMIT_INTERRUPTED");
  assert.equal(updated?.providerTaskId, null);
  assert.equal(h.provider.getCalls.length, 0);
  assert.equal(h.provider.createInputs.length, 0);
  // Uncertain still counts against the daily quota and is not auto-retried.
  assert.deepEqual(await h.service.getQuota("u-stale"), { limit: 3, used: 1, remaining: 2 });
  assert.equal(h.notifications.length, 0);
});

test("sweep isolates a failing job so remaining active jobs still advance", async () => {
  const h = makeHarness();
  const { job: bad } = await h.service.createJob({
    userId: "u-err",
    prompt: "坏任务",
    makeInstrumental: true,
    clientRequestId: "req-sweep-err1",
  });
  const { job: good } = await h.service.createJob({
    userId: "u-err",
    prompt: "好任务",
    makeInstrumental: true,
    clientRequestId: "req-sweep-err2",
  });
  const audioUrl = "https://provider.example.test/good.wav";
  h.audioByUrl.set(audioUrl, makeWav(46_000));
  h.provider.getTaskImpl = async (taskId) => ({
    taskId,
    status: "SUCCEEDED",
    audioUrl,
    durationSeconds: 46,
  });
  // Persisting the first job's sync throws; the sweeper must count the error and
  // continue with the remaining jobs in the batch.
  const originalUpdateIfStatus = h.store.updateIfStatus.bind(h.store);
  h.store.updateIfStatus = async (id, expectedStatuses, patch) => {
    if (id === bad.id) throw new Error("database hiccup");
    return originalUpdateIfStatus(id, expectedStatuses, patch);
  };
  h.setNow(h.now() + 5_000);
  const summary = await h.service.sweepActiveJobs();
  assert.equal(summary.errors, 1);
  assert.equal(summary.succeeded, 1);
  assert.equal(h.store.jobs.get(bad.id)?.status, "queued");
  assert.equal(h.store.jobs.get(good.id)?.status, "succeeded");
});

test("successful job persists sanitized lyrics and timed lyrics and exposes them publicly", async () => {
  const h = makeHarness();
  const job = await createSucceededJob(h, "u-lyric", "req-lyric-0001", {
    lyrics: "  霓虹  \n 雨夜  ",
    timedLyrics: [
      { text: " 雨夜 ", startMs: 2000, endMs: 1500, confidence: 0.8 },
      { text: "霓虹", startMs: 1000, endMs: 3000, estimated: true },
      { text: "   ", startMs: 0, endMs: 10 },
      { text: "坏时间", startMs: Number.NaN, endMs: 5 },
      "not-an-object",
    ],
  });
  assert.equal(job.lyrics, "霓虹  \n 雨夜");
  assert.deepEqual(job.timedLyrics, [
    { text: "霓虹", startMs: 1000, endMs: 3000, estimated: true },
    { text: "雨夜", startMs: 2000, endMs: 2000, confidence: 0.8 },
  ]);
  const publicJob = h.service.toPublicJob(job);
  assert.equal(publicJob.lyrics, "霓虹  \n 雨夜");
  assert.equal(publicJob.timedLyrics?.length, 2);

  // Malformed provider payloads degrade to null instead of failing the job.
  const second = await createSucceededJob(h, "u-lyric", "req-lyric-0002", {
    lyrics: 12345 as unknown as string,
    timedLyrics: "not-a-list",
    durationMs: 50_000,
  });
  assert.equal(second.status, "succeeded");
  assert.equal(second.lyrics, null);
  assert.equal(second.timedLyrics, null);
  assert.equal(h.service.toPublicJob(second).lyrics, null);
});

test("pending results list only completed unacknowledged jobs; ack is idempotent and owner-scoped", async () => {
  const h = makeHarness();
  const succeeded = await createSucceededJob(h, "u-owner", "req-pending-0001", {
    durationMs: 46_000,
  });

  const { job: failing } = await h.service.createJob({
    userId: "u-owner",
    prompt: "失败提醒",
    makeInstrumental: true,
    clientRequestId: "req-pending-0002",
  });
  h.provider.getTaskImpl = async (taskId) => ({
    taskId,
    status: "FAILED",
    code: "InvalidParameter",
    message: "bad",
  });
  h.setNow(h.now() + 1_000);
  const failed = await h.service.getJob("u-owner", failing.id);
  assert.equal(failed.status, "failed");

  // Still-running job must not appear in pending results.
  const { job: active } = await h.service.createJob({
    userId: "u-owner",
    prompt: "进行中",
    makeInstrumental: true,
    clientRequestId: "req-pending-0003",
  });

  const otherUser = await createSucceededJob(h, "u-other", "req-pending-0004", {
    durationMs: 48_000,
  });

  const pending = await h.service.listPendingResults("u-owner");
  assert.deepEqual(
    pending.map((job) => job.id),
    [failed.id, succeeded.id]
  );
  assert.equal(
    pending.some((job) => job.id === active.id || job.id === otherUser.id),
    false
  );

  // Other users cannot acknowledge someone else's results.
  const cross = await h.service.acknowledgeResults("u-other", [succeeded.id, failed.id]);
  assert.equal(cross.acknowledged, 0);
  assert.equal((await h.service.listPendingResults("u-owner")).length, 2);

  // Active jobs and malformed ids are ignored; only completed owner rows are acknowledged.
  const partial = await h.service.acknowledgeResults("u-owner", [
    succeeded.id,
    active.id,
    "not-a-uuid",
  ]);
  assert.equal(partial.acknowledged, 1);
  assert.equal(h.store.jobs.get(active.id)?.resultAcknowledgedAt, null);
  assert.deepEqual(
    (await h.service.listPendingResults("u-owner")).map((job) => job.id),
    [failed.id]
  );

  const again = await h.service.acknowledgeResults("u-owner", [succeeded.id, failed.id]);
  assert.equal(again.acknowledged, 1);
  assert.deepEqual(await h.service.listPendingResults("u-owner"), []);

  // Acknowledgement is recorded, and the other user's result stays pending for them.
  assert.ok(h.store.jobs.get(succeeded.id)?.resultAcknowledgedAt instanceof Date);
  assert.equal((await h.service.listPendingResults("u-other")).length, 1);
});

test("notifyUser rejection never breaks a generation request", async () => {
  const h = makeHarness({
    userNotifier: {
      async notifyUser() {
        throw new Error("push channel down");
      },
    },
  });
  const job = await createSucceededJob(h, "u-notify", "req-notify-0001", {
    durationMs: 46_000,
  });
  assert.equal(job.status, "succeeded");
  await new Promise((resolve) => setImmediate(resolve));
});
