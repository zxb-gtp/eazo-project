import test from "node:test";
import assert from "node:assert/strict";
import { GenerationServiceError } from "./generation-service";
import { HappyShrimpError } from "./happyshrimp";
import { BASE_TIME, makeHarness, makeWav } from "./generation-test-fixtures";

const ABANDON_CODE = "USER_ABANDONED_UNCERTAIN";

function uncertainCreateError(message = "upstream 503", requestId?: string): HappyShrimpError {
  return new HappyShrimpError({
    code: "provider_unavailable",
    message,
    httpStatus: 503,
    providerCode: "ServiceUnavailable",
    retryable: true,
    ...(requestId ? { requestId } : {}),
  });
}

async function createUncertainJob(
  h: ReturnType<typeof makeHarness>,
  userId: string,
  reqKey: string,
  requestId?: string
) {
  h.provider.createOutcomes.push({
    ok: false,
    error: uncertainCreateError("upstream 503", requestId),
  });
  const { job } = await h.service.createJob({
    userId,
    prompt: "未确认任务",
    makeInstrumental: true,
    clientRequestId: reqKey,
  });
  assert.equal(job.status, "uncertain");
  assert.equal(job.providerTaskId, null);
  return job;
}

test("5xx response carrying task_id is rescued and attached to polling instead of uncertain", async () => {
  const h = makeHarness();
  h.provider.createOutcomes.push(
    {
      ok: false,
      error: new HappyShrimpError({
        code: "provider_unavailable",
        message: "gateway 503 after task created",
        httpStatus: 503,
        providerCode: "ServiceUnavailable",
        retryable: true,
        providerTaskId: "task-rescued-1",
        requestId: "req-rescued-1",
      }),
    },
    // Trap outcome: must NOT be consumed by a second create attempt.
    { ok: true, result: { taskId: "task-should-not-be-created", status: "PENDING" } }
  );

  const { job } = await h.service.createJob({
    userId: "u-rescue",
    prompt: "抢救任务号",
    makeInstrumental: true,
    clientRequestId: "req-rescue-0001",
  });
  assert.equal(h.provider.createInputs.length, 1, "rescued task must not trigger a second create POST");
  assert.equal(job.status, "queued");
  assert.equal(job.providerTaskId, "task-rescued-1");
  assert.equal(job.errorCode, null);
  assert.deepEqual(await h.service.getQuota("u-rescue"), { limit: 3, used: 1, remaining: 2 });

  // Normal polling can now query the rescued task id and finish.
  const audioUrl = "https://provider.example.test/rescued.wav";
  h.audioByUrl.set(audioUrl, makeWav(48_000));
  h.provider.getTaskImpl = async (taskId) => ({
    taskId,
    status: "SUCCEEDED",
    audioUrl,
    durationSeconds: 48,
  });
  const synced = await h.service.getJob("u-rescue", job.id);
  assert.deepEqual(h.provider.getCalls, ["task-rescued-1"]);
  assert.equal(synced.status, "succeeded");
});

test("definite non-uncertain rejection with a stray task_id is never rescued", async () => {
  const h = makeHarness();
  h.provider.createOutcomes.push({
    ok: false,
    error: new HappyShrimpError({
      code: "insufficient_balance",
      message: "balance insufficient",
      httpStatus: 400,
      providerCode: "INSUFFICIENT_BALANCE_FOR_POSTPAY_ORDER",
      retryable: false,
      providerTaskId: "task-stray-on-400",
      requestId: "req-400-balance",
    }),
  });

  const { job } = await h.service.createJob({
    userId: "u-no-rescue-400",
    prompt: "余额不足",
    makeInstrumental: true,
    clientRequestId: "req-no-rescue-400",
  });
  assert.equal(job.status, "failed");
  assert.equal(job.errorCode, "insufficient_balance");
  assert.equal(job.providerTaskId, null, "definite failures must never attach a stray task id");
  assert.deepEqual(await h.service.getQuota("u-no-rescue-400"), { limit: 3, used: 0, remaining: 3 });
});

test("5xx uncertain persists request_id in errorMessage without breaking 240-char public truncation", async () => {
  const h = makeHarness();
  const longMsg = `upstream busy ${"x".repeat(400)}`;
  h.provider.createOutcomes.push({
    ok: false,
    error: uncertainCreateError(longMsg, "req-trace-abc-123"),
  });
  const { job } = await h.service.createJob({
    userId: "u-reqid",
    prompt: "保留排障号",
    makeInstrumental: true,
    clientRequestId: "req-reqid-0001",
  });
  assert.equal(job.status, "uncertain");
  assert.ok(job.errorMessage?.includes("req-trace-abc-123"), "stored errorMessage must include request_id");
  const pub = h.service.toPublicJob(job);
  assert.ok(
    pub.errorMessage?.includes("req-trace-abc-123"),
    "request_id must survive toPublicJob 240-char truncation (placed at prefix)"
  );
});

test("abandon releases daily quota immediately, marks canceled and never polls or notifies", async () => {
  const h = makeHarness({ config: { maxActivePerUser: 5 } });
  const jobs = [];
  for (let i = 0; i < 3; i++) {
    jobs.push(await createUncertainJob(h, "u-full", `req-full-${i}`));
  }
  assert.deepEqual(await h.service.getQuota("u-full"), { limit: 3, used: 3, remaining: 0 });
  await assert.rejects(
    () =>
      h.service.createJob({
        userId: "u-full",
        prompt: "第四次",
        makeInstrumental: true,
        clientRequestId: "req-full-blocked",
      }),
    (e: unknown) => e instanceof GenerationServiceError && e.code === "daily_limit_reached"
  );

  const result = await h.service.abandonUncertainJob("u-full", jobs[0].id);
  assert.equal(result.alreadyAbandoned, false);
  assert.equal(result.abandonLimit, 2);
  assert.equal(result.abandonRemaining, 1);
  assert.equal(result.job.status, "canceled");
  assert.equal(result.job.errorCode, ABANDON_CODE);
  assert.ok(result.job.completedAt instanceof Date);
  assert.ok(result.job.resultAcknowledgedAt instanceof Date);
  assert.equal(result.job.providerStatus, "UNKNOWN", "abandon is local-only, must not fake provider CANCELED");

  assert.deepEqual(await h.service.getQuota("u-full"), { limit: 3, used: 2, remaining: 1 });
  assert.equal(h.provider.getCalls.length, 0, "abandon must never call provider getTask");
  assert.equal(h.notifications.length, 0, "abandon while user is on screen must not push a cancel notification");
  assert.deepEqual(await h.service.listPendingResults("u-full"), [], "abandoned job is pre-acknowledged");

  const afterResume = await h.service.getJob("u-full", jobs[0].id, { resume: true });
  assert.equal(afterResume.status, "canceled", "resume=1 must never resurrect an abandoned job");

  // Freed slot can be used right away for a fresh generation.
  const fresh = await h.service.createJob({
    userId: "u-full",
    prompt: "释放后再试",
    makeInstrumental: true,
    clientRequestId: "req-after-abandon",
  });
  assert.equal(fresh.job.status, "queued");
});

test("daily abandon refund cap rejects further refunds without changing job state", async () => {
  const h2 = makeHarness({ config: { dailyAbandonLimit: 2 } });
  const a = await createUncertainJob(h2, "u-cap2", "req-cap-a");
  const b = await createUncertainJob(h2, "u-cap2", "req-cap-b");
  const c = await createUncertainJob(h2, "u-cap2", "req-cap-c");
  assert.deepEqual(await h2.service.getQuota("u-cap2"), { limit: 3, used: 3, remaining: 0 });

  const r1 = await h2.service.abandonUncertainJob("u-cap2", a.id);
  assert.equal(r1.abandonRemaining, 1);
  const r2 = await h2.service.abandonUncertainJob("u-cap2", b.id);
  assert.equal(r2.abandonRemaining, 0);
  assert.deepEqual(await h2.service.getQuota("u-cap2"), { limit: 3, used: 1, remaining: 2 });

  // Third distinct abandon exceeds cap (limit 2): must fail and leave c untouched.
  await assert.rejects(
    () => h2.service.abandonUncertainJob("u-cap2", c.id),
    (e: unknown) => {
      assert.ok(e instanceof GenerationServiceError);
      assert.equal(e.code, "abandon_limit_reached");
      assert.equal(e.httpStatus, 429);
      return true;
    }
  );
  const stillC = await h2.store.findById(c.id);
  assert.equal(stillC?.status, "uncertain");
  assert.equal(stillC?.errorCode, "PROVIDER_CREATE_UNCERTAIN");
  assert.deepEqual(await h2.service.getQuota("u-cap2"), { limit: 3, used: 1, remaining: 2 });

  // Re-abandoning an ALREADY abandoned job is idempotent and succeeds even when daily cap is exhausted.
  const beforeCompletedAt = r1.job.completedAt?.getTime();
  const idempotent = await h2.service.abandonUncertainJob("u-cap2", a.id);
  assert.equal(idempotent.alreadyAbandoned, true);
  assert.equal(idempotent.abandonRemaining, 0);
  assert.equal(idempotent.job.id, a.id);
  assert.equal(idempotent.job.completedAt?.getTime(), beforeCompletedAt);
  assert.deepEqual(await h2.service.getQuota("u-cap2"), { limit: 3, used: 1, remaining: 2 });
});

test("abandon enforces ownership, job eligibility and valid uuid without side effects", async () => {
  const h = makeHarness();
  const own = await createUncertainJob(h, "u-owner", "req-own-0001");

  await assert.rejects(
    () => h.service.abandonUncertainJob("u-other-user", own.id),
    (e: unknown) => e instanceof GenerationServiceError && e.code === "not_found" && e.httpStatus === 404
  );
  await assert.rejects(
    () => h.service.abandonUncertainJob("u-owner", "not-a-uuid"),
    (e: unknown) => e instanceof GenerationServiceError && e.code === "not_found" && e.httpStatus === 404
  );

  // Active job with a provider task must not be abandonable.
  const { job: active } = await h.service.createJob({
    userId: "u-owner",
    prompt: "正常生成中",
    makeInstrumental: true,
    clientRequestId: "req-active-0001",
  });
  await assert.rejects(
    () => h.service.abandonUncertainJob("u-owner", active.id),
    (e: unknown) =>
      e instanceof GenerationServiceError && e.code === "job_not_abandonable" && e.httpStatus === 409
  );

  // uncertain WITH providerTaskId (e.g. poll failures) is resumable and must NOT be abandonable.
  const pollUncertain = await h.service.createJob({
    userId: "u-owner",
    prompt: "查询失败型",
    makeInstrumental: true,
    clientRequestId: "req-poll-uncertain",
  });
  await h.service.getJob("u-owner", pollUncertain.job.id); // advances poll failure
  h.provider.getTaskImpl = async () => {
    throw new Error("poll timeout");
  };
  let polled = pollUncertain.job;
  for (let i = 0; i < 3; i++) {
    h.setNow(h.now() + 10_000);
    polled = await h.service.getJob("u-owner", pollUncertain.job.id);
  }
  assert.equal(polled.status, "uncertain");
  assert.ok(polled.providerTaskId);
  await assert.rejects(
    () => h.service.abandonUncertainJob("u-owner", polled.id),
    (e: unknown) => e instanceof GenerationServiceError && e.code === "job_not_abandonable"
  );

  assert.equal((await h.store.findById(own.id))?.status, "uncertain");
});

test("daily abandon allowance resets at Beijing midnight and yesterday's stale uncertain costs no refund slot", async () => {
  // 2026-12-31T15:59:00Z == 2026-12-31 23:59 Asia/Shanghai.
  const beforeMidnight = Date.UTC(2026, 11, 31, 15, 59, 0);
  const afterMidnight = Date.UTC(2026, 11, 31, 16, 0, 1);
  const h = makeHarness();
  h.setNow(beforeMidnight);
  const y1 = await createUncertainJob(h, "u-day", "req-day-y1");
  const y2 = await createUncertainJob(h, "u-day", "req-day-y2");
  const y3 = await createUncertainJob(h, "u-day", "req-day-y3");
  await h.service.abandonUncertainJob("u-day", y1.id);
  await h.service.abandonUncertainJob("u-day", y2.id);
  // Both refund slots for Beijing 12-31 used; y3 cannot be refunded on 12-31.
  await assert.rejects(
    () => h.service.abandonUncertainJob("u-day", y3.id),
    (e: unknown) => e instanceof GenerationServiceError && e.code === "abandon_limit_reached"
  );

  // Cross into Beijing 2027-01-01 00:00:01: allowance resets for jobs created today.
  h.setNow(afterMidnight);
  const t1 = await createUncertainJob(h, "u-day", "req-day-t1");
  const rToday = await h.service.abandonUncertainJob("u-day", t1.id);
  assert.equal(rToday.abandonRemaining, 1, "today's first refund consumes today's fresh daily allowance");

  // y3 was created YESTERDAY: it no longer consumes today's quota, so abandoning it is free
  // (does not consume today's remaining refund slot either).
  const rOld = await h.service.abandonUncertainJob("u-day", y3.id);
  assert.equal(rOld.job.status, "canceled");
  assert.equal(rOld.abandonRemaining, 1, "yesterday's job costs 0 of today's abandon-refund quota");
});

test("concurrent abandon requests never exceed daily refund cap", async () => {
  const h = makeHarness({ config: { dailyAbandonLimit: 2, dailyLimit: 10 } });
  const jobs = [];
  for (let i = 0; i < 5; i++) {
    jobs.push(await createUncertainJob(h, "u-race", `req-race-${i}`));
  }
  const results = await Promise.allSettled(
    jobs.map((job) => h.service.abandonUncertainJob("u-race", job.id))
  );
  const succeeded = results.filter((r) => r.status === "fulfilled").length;
  const capped = results.filter(
    (r) => r.status === "rejected" && r.reason?.code === "abandon_limit_reached"
  ).length;
  assert.equal(succeeded, 2);
  assert.equal(capped, 3);

  let canceledCount = 0;
  for (const job of jobs) {
    const stored = await h.store.findById(job.id);
    if (stored?.status === "canceled") canceledCount += 1;
    else assert.equal(stored?.status, "uncertain");
  }
  assert.equal(canceledCount, 2, "exactly 2 rows transitioned to canceled in storage");
});

test("duration-regeneration uncertain clears stale providerTaskId and resume never polls old task", async () => {
  const h = makeHarness();
  const { job } = await h.service.createJob({
    userId: "u-dur",
    prompt: "时长重生成测试",
    makeInstrumental: true,
    clientRequestId: "req-dur-0001",
  });
  // First task task-1 returns too-short audio -> triggers duration regeneration.
  const shortUrl = "https://provider.example.test/short-regen.wav";
  h.audioByUrl.set(shortUrl, makeWav(30_000));
  h.provider.getTaskImpl = async (taskId) => ({
    taskId,
    status: "SUCCEEDED",
    audioUrl: shortUrl,
    durationSeconds: 30,
  });
  // Regeneration create hits 5xx uncertain.
  h.provider.createOutcomes.push({
    ok: false,
    error: uncertainCreateError("regen upstream 503", "req-regen-5xx"),
  });

  const uncertain = await h.service.getJob("u-dur", job.id);
  assert.equal(uncertain.status, "uncertain");
  assert.equal(uncertain.errorCode, "PROVIDER_CREATE_UNCERTAIN");
  assert.equal(uncertain.providerTaskId, null, "stale providerTaskId from short audio must be cleared");
  assert.ok(uncertain.errorMessage?.includes("req-regen-5xx"));

  // resume=1 must NOT poll the old short-audio task.
  h.provider.getCalls.length = 0;
  const resumed = await h.service.getJob("u-dur", job.id, { resume: true });
  assert.equal(resumed.status, "uncertain");
  assert.deepEqual(h.provider.getCalls, [], "must never query the old duration-rejected provider task");

  // Historical legacy row (uncertain + PROVIDER_CREATE_UNCERTAIN but stale taskId still set) is also guarded.
  const legacyId = "11111111-2222-4333-8444-555555555555";
  const legacyCreated = await h.store.create({
    id: legacyId,
    userId: "u-dur",
    status: "uncertain",
    prompt: "历史遗留脏数据",
    providerTaskId: "old-task-from-first-attempt",
    errorCode: "PROVIDER_CREATE_UNCERTAIN",
    createdAt: new Date(BASE_TIME),
  });
  h.provider.getCalls.length = 0;
  const legacyResumed = await h.service.getJob("u-dur", legacyCreated.id, { resume: true });
  assert.equal(legacyResumed.status, "uncertain");
  assert.deepEqual(h.provider.getCalls, [], "legacy unconfirmed rows must not resume stale task ids either");

  // Positive control: genuine query-failure uncertain (with valid taskId) STILL resumes normally.
  const { job: qJob } = await h.service.createJob({
    userId: "u-dur",
    prompt: "正常查询失败恢复",
    makeInstrumental: true,
    clientRequestId: "req-query-resume-ok",
  });
  h.provider.getTaskImpl = async () => {
    throw new Error("temporary network error");
  };
  let qUpdated = qJob;
  for (let i = 0; i < 3; i++) {
    h.setNow(h.now() + 10_000);
    qUpdated = await h.service.getJob("u-dur", qJob.id);
  }
  assert.equal(qUpdated.status, "uncertain");
  assert.equal(qUpdated.errorCode, "PROVIDER_QUERY_FAILED");
  assert.ok(qUpdated.providerTaskId);
  h.provider.getTaskImpl = async (taskId) => ({ taskId, status: "RUNNING" });
  const okResumed = await h.service.getJob("u-dur", qJob.id, { resume: true });
  assert.equal(okResumed.status, "generating");
  assert.ok(h.provider.getCalls.includes(qUpdated.providerTaskId!));
});

test("config reads GENERATION_DAILY_ABANDON_LIMIT default 2 with 0 allowed to disable", async () => {
  const { getGenerationRuntimeConfig } = await import("./generation-service");
  assert.equal(getGenerationRuntimeConfig({}).dailyAbandonLimit, 2);
  assert.equal(getGenerationRuntimeConfig({ GENERATION_DAILY_ABANDON_LIMIT: "5" }).dailyAbandonLimit, 5);
  assert.equal(getGenerationRuntimeConfig({ GENERATION_DAILY_ABANDON_LIMIT: "0" }).dailyAbandonLimit, 0);
});
