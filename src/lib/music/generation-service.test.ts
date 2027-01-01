import test from "node:test";
import assert from "node:assert/strict";
import { createRetryDelayMs, GenerationServiceError, getGenerationRuntimeConfig } from "./generation-service";
import type { HappyShrimpTaskResult } from "./happyshrimp";
import {
  BASE_TIME,
  flushAsync,
  makeHarness,
  makeWav,
  providerError,
} from "./generation-test-fixtures";

test("createJob stores provider task, defaults watermark off, is idempotent, and trims prompt", async () => {
  const h = makeHarness();
  const first = await h.service.createJob({
    userId: "u1",
    prompt: "  赛博雨夜电子乐  ",
    makeInstrumental: true,
    clientRequestId: "req-00000001",
  });
  assert.equal(first.reused, false);
  assert.equal(first.job.status, "queued");
  assert.equal(first.job.prompt, "赛博雨夜电子乐");
  assert.equal(first.job.aigcWatermarkEnabled, false);
  assert.equal(first.job.attemptCount, 1);
  assert.equal(first.job.costEstimate, 0.2);
  assert.equal(first.job.providerTaskId, "task-1");
  assert.equal(h.provider.createInputs.length, 1);
  assert.equal(h.provider.createInputs[0].enableAigcWatermark, false);
  assert.equal(h.service.toPublicJob(first.job).aigcWatermarkEnabled, false);

  const second = await h.service.createJob({
    userId: "u1",
    prompt: "另一个描述",
    makeInstrumental: false,
    clientRequestId: "req-00000001",
  });
  assert.equal(second.reused, true);
  assert.equal(second.job.id, first.job.id);
  assert.equal(h.provider.createInputs.length, 1);
  assert.deepEqual(await h.service.getQuota("u1"), { limit: 3, used: 1, remaining: 2 });
});

test("validation and missing storage fail before any provider call", async () => {
  const h = makeHarness({ storage: null });
  await assert.rejects(
    () =>
      h.service.createJob({
        userId: "u1",
        prompt: "雨夜",
        makeInstrumental: true,
        clientRequestId: "req-00000002",
      }),
    (error: unknown) => error instanceof GenerationServiceError && error.code === "storage_not_configured"
  );
  await assert.rejects(
    () => h.service.createJob({ userId: "u1", prompt: "   ", makeInstrumental: true }),
    (error: unknown) => error instanceof GenerationServiceError && error.code === "invalid_prompt"
  );
  await assert.rejects(
    () =>
      h.service.createJob({
        userId: "u1",
        prompt: "字".repeat(501),
        makeInstrumental: true,
      }),
    (error: unknown) => error instanceof GenerationServiceError && error.code === "prompt_too_long"
  );
  assert.equal(h.provider.createInputs.length, 0);
});

test("daily quota rejects the 4th job and failed jobs do not consume quota", async () => {
  // Active concurrency cap is covered separately; lift it so this test targets the daily quota.
  const h = makeHarness({ config: { maxActivePerUser: 3 } });
  for (let i = 0; i < 3; i++) {
    h.provider.createOutcomes.push({
      ok: false,
      error: providerError("insufficient_balance", "insufficient balance", 400),
    });
    const { job } = await h.service.createJob({
      userId: "u2",
      prompt: "雨夜",
      makeInstrumental: true,
      clientRequestId: `req-fail-0000${i}`,
    });
    assert.equal(job.status, "failed");
    assert.equal(job.errorCode, "insufficient_balance");
    assert.equal(job.completedAt instanceof Date, true);
  }
  assert.deepEqual(await h.service.getQuota("u2"), { limit: 3, used: 0, remaining: 3 });

  for (let i = 0; i < 3; i++) {
    await h.service.createJob({
      userId: "u2",
      prompt: "雨夜",
      makeInstrumental: true,
      clientRequestId: `req-ok-00000${i}`,
    });
  }
  await assert.rejects(
    () =>
      h.service.createJob({
        userId: "u2",
        prompt: "雨夜",
        makeInstrumental: true,
        clientRequestId: "req-over-limit",
      }),
    (error: unknown) => error instanceof GenerationServiceError && error.code === "daily_limit_reached"
  );
  assert.equal(h.provider.createInputs.length, 6);
});

test("create retries one definite rate-limit, but marks unreachable submission uncertain once", async () => {
  const h = makeHarness();
  h.provider.createOutcomes.push(
    { ok: false, error: providerError("rate_limited", "busy", 429, true) },
    { ok: true, result: { taskId: "task-retry", status: "PENDING" } }
  );
  const retried = await h.service.createJob({
    userId: "u3",
    prompt: "纯音乐",
    makeInstrumental: true,
    clientRequestId: "req-retry-0001",
  });
  assert.equal(retried.job.status, "queued");
  assert.equal(retried.job.attemptCount, 2);
  assert.equal(retried.job.providerTaskId, "task-retry");
  assert.deepEqual(h.sleeps, [500], "retryable rate limit waits the configured base backoff");

  h.provider.createOutcomes.push({
    ok: false,
    error: providerError("provider_unreachable", "timeout", undefined, true),
  });
  const uncertain = await h.service.createJob({
    userId: "u4",
    prompt: "纯音乐",
    makeInstrumental: true,
    clientRequestId: "req-uncertain-1",
  });
  assert.equal(uncertain.job.status, "uncertain");
  assert.equal(uncertain.job.errorCode, "PROVIDER_CREATE_UNCERTAIN");
  assert.equal(uncertain.job.attemptCount, 1);
  assert.equal(uncertain.job.providerTaskId, null);
  assert.equal(h.provider.createInputs.length, 3);
});

test("polling downloads, validates 46s WAV, uploads to private storage and never stores provider URL", async () => {
  const h = makeHarness();
  const { job: created } = await h.service.createJob({
    userId: "u1",
    prompt: "赛博雨夜",
    makeInstrumental: false,
    clientRequestId: "req-happy-0001",
  });
  const audioUrl = "https://provider.example.test/temp/audio.wav?sig=secret";
  h.audioByUrl.set(audioUrl, makeWav(46_000));
  let calls = 0;
  h.provider.getTaskImpl = async (taskId) => {
    calls += 1;
    if (calls === 1) return { taskId, status: "RUNNING" };
    return { taskId, status: "SUCCEEDED", audioUrl, durationSeconds: 46 };
  };

  const generating = await h.service.getJob("u1", created.id);
  assert.equal(generating.status, "generating");
  assert.equal(generating.providerStatus, "RUNNING");

  h.setNow(BASE_TIME + 5_000);
  const succeeded = await h.service.getJob("u1", created.id);
  assert.equal(succeeded.status, "succeeded");
  assert.equal(succeeded.audioFormat, "wav");
  assert.equal(succeeded.actualDurationMs, 46_000);
  assert.equal(succeeded.audioStorageKey, `generation/${created.id}/audio.wav`);
  assert.ok((succeeded.audioSizeBytes ?? 0) > 44);
  assert.equal(succeeded.errorCode, null);
  assert.ok(succeeded.completedAt instanceof Date);
  assert.equal(JSON.stringify(succeeded).includes("provider.example.test"), false);
  assert.equal(JSON.stringify(succeeded).includes("sig=secret"), false);

  const stored = h.storage.objects.get(succeeded.audioStorageKey!);
  assert.ok(stored);
  assert.equal(stored.contentType, "audio/wav");
  assert.equal(stored.bytes.length, succeeded.audioSizeBytes);

  const signed = await h.service.getAudioUrl("u1", created.id);
  assert.equal(signed.expiresInSec, 900);
  assert.match(signed.url, /^https:\/\/storage\.example\.test\/generation\//);
  assert.equal(h.storage.signedTtl.at(-1), 900);

  await assert.rejects(
    () => h.service.getJob("other-user", created.id),
    (error: unknown) => error instanceof GenerationServiceError && error.code === "not_found"
  );
  await assert.rejects(
    () => h.service.getAudioUrl("other-user", created.id),
    (error: unknown) => error instanceof GenerationServiceError && error.code === "not_found"
  );
});

test("audio outside 45-60s auto-retries once, then fails without upload or quota charge", async () => {
  const h = makeHarness();
  const { job } = await h.service.createJob({
    userId: "u5",
    prompt: "太短",
    makeInstrumental: true,
    clientRequestId: "req-short-0001",
  });
  const audioUrl = "https://provider.example.test/short.wav";
  h.audioByUrl.set(audioUrl, makeWav(30_000));
  h.provider.getTaskImpl = async (taskId) => ({
    taskId,
    status: "SUCCEEDED",
    audioUrl,
    durationSeconds: 30,
  });

  // First validation failure: one automatic replacement provider task in the same job.
  const retrying = await h.service.getJob("u5", job.id);
  assert.equal(retrying.status, "queued");
  assert.equal(retrying.providerTaskId, "task-2");
  assert.equal(retrying.durationRetryCount, 1);
  assert.equal(retrying.attemptCount, 2);
  assert.equal(retrying.actualDurationMs, 30_000);
  assert.equal(retrying.costEstimate, 0.4);
  assert.equal(h.provider.createInputs.length, 2);
  assert.equal(h.storage.objects.size, 0);
  assert.deepEqual(await h.service.getQuota("u5"), { limit: 3, used: 1, remaining: 2 });
  assert.equal(h.notifications.length, 0);

  // Second validation failure: no third provider task, job fails and releases quota.
  h.setNow(BASE_TIME + 5_000);
  const failed = await h.service.getJob("u5", job.id);
  assert.equal(failed.status, "failed");
  assert.equal(failed.errorCode, "AUDIO_DURATION_OUT_OF_RANGE");
  assert.equal(failed.actualDurationMs, 30_000);
  assert.equal(failed.audioStorageKey, null);
  assert.equal(h.provider.createInputs.length, 2);
  assert.equal(h.storage.objects.size, 0);
  assert.deepEqual(await h.service.getQuota("u5"), { limit: 3, used: 0, remaining: 3 });
  assert.equal(h.notifications.length, 1);
  assert.equal(h.notifications[0].payload.status, "failed");
});

test("audible watermark defaults to off across initial and duration-retry submits; env or config can opt in", async () => {
  assert.equal(getGenerationRuntimeConfig({}).aigcWatermarkEnabled, false);
  assert.equal(getGenerationRuntimeConfig({ GENERATION_AIGC_WATERMARK: "1" }).aigcWatermarkEnabled, true);

  const h = makeHarness();
  const { job } = await h.service.createJob({
    userId: "u-no-wm",
    prompt: "默认无语音水印重生成验证",
    makeInstrumental: false,
    clientRequestId: "req-no-wm-0001",
  });
  assert.equal(job.aigcWatermarkEnabled, false);
  const shortUrl = "https://provider.example.test/no-wm-short.wav";
  const goodUrl = "https://provider.example.test/no-wm-good.wav";
  h.audioByUrl.set(shortUrl, makeWav(20_000));
  h.audioByUrl.set(goodUrl, makeWav(52_000));
  h.provider.getTaskImpl = async (taskId) =>
    taskId === "task-1"
      ? { taskId, status: "SUCCEEDED" as const, audioUrl: shortUrl, durationSeconds: 20 }
      : { taskId, status: "SUCCEEDED" as const, audioUrl: goodUrl, durationSeconds: 52 };

  await h.service.getJob("u-no-wm", job.id); // triggers duration retry to task-2
  assert.equal(h.provider.createInputs.length, 2);
  assert.equal(h.provider.createInputs[0].enableAigcWatermark, false);
  assert.equal(h.provider.createInputs[1].enableAigcWatermark, false, "retry submit must not re-enable watermark");

  const hOn = makeHarness({ config: { aigcWatermarkEnabled: true } });
  const { job: onJob } = await hOn.service.createJob({
    userId: "u-wm-on",
    prompt: "显式开启水印",
    makeInstrumental: true,
    clientRequestId: "req-wm-on-0001",
  });
  assert.equal(onJob.aigcWatermarkEnabled, true);
  assert.equal(hOn.provider.createInputs[0].enableAigcWatermark, true);
});

test("content duration inside 45-60s passes despite ~2.3s watermark tail pushing file length past 60s", async () => {
  const h = makeHarness();
  const { job } = await h.service.createJob({
    userId: "u-wm-pass",
    prompt: "接近60秒正歌带水印尾音",
    makeInstrumental: false,
    clientRequestId: "req-wm-pass-01",
  });
  const audioUrl = "https://provider.example.test/wm-585.wav";
  // Real observed watermark tail is ~2.27s: 58.5s song -> 60.8s MP3 file.
  h.audioByUrl.set(audioUrl, makeWav(60_800));
  h.provider.getTaskImpl = async (taskId) => ({
    taskId,
    status: "SUCCEEDED",
    audioUrl,
    durationSeconds: 58.5,
  });

  const done = await h.service.getJob("u-wm-pass", job.id);
  assert.equal(done.status, "succeeded");
  assert.equal(done.durationRetryCount, 0);
  assert.equal(h.provider.createInputs.length, 1, "must not submit a second paid task for watermark tail");
  assert.equal(done.costEstimate, 0.2);
  // Stored playback duration still reflects the actual audio file length.
  assert.equal(done.actualDurationMs, 60_800);
  assert.equal(h.storage.objects.size, 1);
});

test("content duration below 45s still retries even if watermark tail pushes file length above 45s", async () => {
  const h = makeHarness();
  const { job } = await h.service.createJob({
    userId: "u-wm-short",
    prompt: "正歌44秒加水印超过45秒",
    makeInstrumental: true,
    clientRequestId: "req-wm-short-01",
  });
  const audioUrl = "https://provider.example.test/wm-44.wav";
  h.audioByUrl.set(audioUrl, makeWav(46_300));
  h.provider.getTaskImpl = async (taskId) => ({
    taskId,
    status: "SUCCEEDED",
    audioUrl,
    durationSeconds: 44,
  });

  const retrying = await h.service.getJob("u-wm-short", job.id);
  assert.equal(retrying.status, "queued");
  assert.equal(retrying.providerTaskId, "task-2");
  assert.equal(retrying.durationRetryCount, 1);
  assert.equal(retrying.actualDurationMs, 44_000);
  assert.equal(retrying.costEstimate, 0.4);
  assert.equal(h.provider.createInputs.length, 2);
  assert.equal(h.storage.objects.size, 0);
});

test("transient storage failure keeps job generating and recovers without a second paid task", async () => {
  const h = makeHarness();
  const { job } = await h.service.createJob({
    userId: "u6",
    prompt: "存储重试",
    makeInstrumental: true,
    clientRequestId: "req-storage-01",
  });
  const audioUrl = "https://provider.example.test/retry.wav";
  h.audioByUrl.set(audioUrl, makeWav(50_000));
  h.provider.getTaskImpl = async (taskId) => ({
    taskId,
    status: "SUCCEEDED",
    audioUrl,
  });
  h.storage.failPuts = 1;

  const first = await h.service.getJob("u6", job.id);
  assert.equal(first.status, "generating");
  assert.equal(first.providerStatus, "SUCCEEDED");
  assert.equal(first.errorCode, "AUDIO_STORAGE_FAILED");
  assert.equal(h.storage.objects.size, 0);

  h.setNow(BASE_TIME + 5_000);
  const second = await h.service.getJob("u6", job.id);
  assert.equal(second.status, "succeeded");
  assert.equal(second.errorCode, null);
  assert.equal(h.storage.objects.size, 1);
  assert.equal(h.provider.createInputs.length, 1);
});

test("default per-user active cap rejects extra concurrent jobs without quota or provider spend", async () => {
  const h = makeHarness();
  const first = await h.service.createJob({
    userId: "u-cap",
    prompt: "第一首",
    makeInstrumental: true,
    clientRequestId: "req-cap-0001",
  });
  await h.service.createJob({
    userId: "u-cap",
    prompt: "第二首",
    makeInstrumental: true,
    clientRequestId: "req-cap-0002",
  });
  await assert.rejects(
    () =>
      h.service.createJob({
        userId: "u-cap",
        prompt: "第三首",
        makeInstrumental: true,
        clientRequestId: "req-cap-0003",
      }),
    (error: unknown) =>
      error instanceof GenerationServiceError &&
      error.code === "too_many_active_jobs" &&
      error.httpStatus === 429
  );
  assert.equal(h.provider.createInputs.length, 2);
  assert.deepEqual(await h.service.getQuota("u-cap"), { limit: 3, used: 2, remaining: 1 });

  // Idempotent replay is still served while at the active cap.
  const replay = await h.service.createJob({
    userId: "u-cap",
    prompt: "第一首",
    makeInstrumental: true,
    clientRequestId: "req-cap-0001",
  });
  assert.equal(replay.reused, true);
  assert.equal(replay.job.id, first.job.id);
  assert.equal(h.provider.createInputs.length, 2);

  // Finishing one job frees the active slot and a new job is accepted.
  h.provider.getTaskImpl = async (taskId) => ({
    taskId,
    status: "FAILED",
    code: "InvalidParameter",
    message: "bad",
  });
  h.setNow(BASE_TIME + 5_000);
  const finished = await h.service.getJob("u-cap", first.job.id);
  assert.equal(finished.status, "failed");
  const third = await h.service.createJob({
    userId: "u-cap",
    prompt: "第三首",
    makeInstrumental: true,
    clientRequestId: "req-cap-0003",
  });
  assert.equal(third.reused, false);
  assert.equal(third.job.status, "queued");
  assert.equal(h.provider.createInputs.length, 3);
});

test("create retry backoff waits the configured base delay and skips non-retryable errors", async () => {
  const h = makeHarness({ config: { createRetryBaseDelayMs: 250 } });
  h.provider.createOutcomes.push(
    { ok: false, error: providerError("rate_limited", "busy", 429, true) },
    { ok: true, result: { taskId: "task-backoff", status: "PENDING" } }
  );
  const { job } = await h.service.createJob({
    userId: "u-backoff",
    prompt: "退避",
    makeInstrumental: true,
    clientRequestId: "req-backoff-0001",
  });
  assert.equal(job.status, "queued");
  assert.equal(job.attemptCount, 2);
  assert.deepEqual(h.sleeps, [250]);

  h.provider.createOutcomes.push({
    ok: false,
    error: providerError("invalid_request", "bad prompt", 400),
  });
  const failed = await h.service.createJob({
    userId: "u-backoff-other",
    prompt: "坏请求",
    makeInstrumental: true,
    clientRequestId: "req-backoff-0002",
  });
  assert.equal(failed.job.status, "failed");
  assert.equal(failed.job.errorCode, "invalid_request");
  assert.deepEqual(h.sleeps, [250], "non-retryable failures never wait");
});

test("5xx create failure does not auto-retry, marks job uncertain and counts toward daily quota", async () => {
  const h = makeHarness();
  // Second outcome is a trap: old auto-retry policy would consume it and create a paid task.
  h.provider.createOutcomes.push(
    { ok: false, error: providerError("provider_unavailable", "upstream 503", 503, true) },
    { ok: true, result: { taskId: "task-should-not-exist", status: "PENDING" } }
  );
  const { job, reused } = await h.service.createJob({
    userId: "u-5xx",
    prompt: "上游 5xx",
    makeInstrumental: true,
    clientRequestId: "req-5xx-0001",
  });
  assert.equal(reused, false);
  assert.equal(job.status, "uncertain");
  assert.equal(job.errorCode, "PROVIDER_CREATE_UNCERTAIN");
  assert.equal(job.providerStatus, "UNKNOWN");
  assert.equal(job.providerTaskId, null);
  assert.equal(job.attemptCount, 1);
  assert.equal(job.completedAt, null);
  assert.deepEqual(h.sleeps, [], "5xx must not wait/backoff for an automatic retry");
  assert.equal(h.provider.createInputs.length, 1, "provider create must be called exactly once");

  assert.deepEqual(await h.service.getQuota("u-5xx"), {
    limit: 3,
    used: 1,
    remaining: 2,
  });

  // clientRequestId replay returns the existing uncertain job without a new paid call.
  const replay = await h.service.createJob({
    userId: "u-5xx",
    prompt: "上游 5xx",
    makeInstrumental: true,
    clientRequestId: "req-5xx-0001",
  });
  assert.equal(replay.reused, true);
  assert.equal(replay.job.id, job.id);
  assert.equal(h.provider.createInputs.length, 1);

  // resume=1 cannot resurrect a submission that never got a providerTaskId.
  const resumed = await h.service.getJob("u-5xx", job.id, { resume: true });
  assert.equal(resumed.status, "uncertain");
  assert.equal(h.provider.getCalls.length, 0);
  assert.equal(h.provider.createInputs.length, 1);
});

test("5xx create failures still trip the circuit breaker without auto-retrying", async () => {
  const h = makeHarness({ config: { breakerFailureThreshold: 3, breakerCooldownMs: 60_000 } });
  for (let i = 0; i < 3; i++) {
    h.provider.createOutcomes.push({
      ok: false,
      error: providerError("provider_unavailable", `upstream 503 #${i}`, 503, true),
    });
    const { job } = await h.service.createJob({
      userId: `u-5xx-cb-${i}`,
      prompt: "上游持续 5xx",
      makeInstrumental: true,
      clientRequestId: `req-5xx-cb-${i}`,
    });
    assert.equal(job.status, "uncertain");
    assert.equal(job.attemptCount, 1);
  }
  assert.equal(h.provider.createInputs.length, 3, "each user 5xx calls provider once, never retries");

  // 4th job fails fast on the open breaker: not called, not uncertain, quota untouched.
  const blocked = await h.service.createJob({
    userId: "u-5xx-cb-blocked",
    prompt: "熔断后新单",
    makeInstrumental: true,
    clientRequestId: "req-5xx-cb-blocked",
  });
  assert.equal(blocked.job.status, "failed");
  assert.equal(blocked.job.errorCode, "provider_circuit_open");
  assert.equal(blocked.job.attemptCount, 0);
  assert.equal(h.provider.createInputs.length, 3);
  assert.deepEqual(await h.service.getQuota("u-5xx-cb-blocked"), {
    limit: 3,
    used: 0,
    remaining: 3,
  });
});

test("createRetryDelayMs grows exponentially, caps at 60s and disables on zero base", () => {
  assert.equal(createRetryDelayMs(1, 500), 500);
  assert.equal(createRetryDelayMs(2, 500), 1_000);
  assert.equal(createRetryDelayMs(3, 500), 2_000);
  assert.equal(createRetryDelayMs(10, 500), 60_000);
  assert.equal(createRetryDelayMs(1, 0), 0);
  assert.equal(createRetryDelayMs(0, 500), 0);
});

test("provider circuit breaker opens after consecutive failures, blocks paid creates, and recovers via one probe", async () => {
  const h = makeHarness({ config: { breakerFailureThreshold: 2, breakerCooldownMs: 60_000 } });
  // A request-level error means the provider answered: it must not count toward opening.
  h.provider.createOutcomes.push({
    ok: false,
    error: providerError("invalid_request", "bad prompt", 400),
  });
  const rejected = await h.service.createJob({
    userId: "u-cb0",
    prompt: "坏参数",
    makeInstrumental: true,
    clientRequestId: "req-cb-0000",
  });
  assert.equal(rejected.job.status, "failed");
  assert.equal(rejected.job.errorCode, "invalid_request");

  // Two unreachable submissions open the circuit.
  for (const [index, requestId] of ["req-cb-0001", "req-cb-0002"].entries()) {
    h.provider.createOutcomes.push({
      ok: false,
      error: providerError("provider_unreachable", "timeout", undefined, true),
    });
    const { job } = await h.service.createJob({
      userId: `u-cb${index + 1}`,
      prompt: "断网",
      makeInstrumental: true,
      clientRequestId: requestId,
    });
    assert.equal(job.status, "uncertain");
  }
  assert.equal(h.provider.createInputs.length, 3);

  // While open, createJob fails fast without calling the provider or consuming quota.
  const blocked = await h.service.createJob({
    userId: "u-cb3",
    prompt: "熔断",
    makeInstrumental: true,
    clientRequestId: "req-cb-0003",
  });
  assert.equal(blocked.job.status, "failed");
  assert.equal(blocked.job.errorCode, "provider_circuit_open");
  assert.equal(blocked.job.attemptCount, 0);
  assert.equal(blocked.job.providerTaskId, null);
  assert.equal(h.provider.createInputs.length, 3);
  assert.deepEqual(await h.service.getQuota("u-cb3"), { limit: 3, used: 0, remaining: 3 });

  // Cooldown elapsed: a failed half-open probe re-opens the circuit immediately.
  h.setNow(h.now() + 60_000);
  h.provider.createOutcomes.push({
    ok: false,
    error: providerError("provider_unreachable", "still down", undefined, true),
  });
  const probeFailed = await h.service.createJob({
    userId: "u-cb4",
    prompt: "探针",
    makeInstrumental: true,
    clientRequestId: "req-cb-0004",
  });
  assert.equal(probeFailed.job.status, "uncertain");
  assert.equal(h.provider.createInputs.length, 4);
  const blockedAgain = await h.service.createJob({
    userId: "u-cb5",
    prompt: "再熔断",
    makeInstrumental: true,
    clientRequestId: "req-cb-0005",
  });
  assert.equal(blockedAgain.job.status, "failed");
  assert.equal(blockedAgain.job.errorCode, "provider_circuit_open");
  assert.equal(h.provider.createInputs.length, 4);

  // Next cooldown: a successful probe closes the circuit and normal creation resumes.
  h.setNow(h.now() + 60_000);
  const recovered = await h.service.createJob({
    userId: "u-cb6",
    prompt: "恢复",
    makeInstrumental: true,
    clientRequestId: "req-cb-0006",
  });
  assert.equal(recovered.job.status, "queued");
  assert.equal(h.provider.createInputs.length, 5);
  const normal = await h.service.createJob({
    userId: "u-cb7",
    prompt: "正常",
    makeInstrumental: true,
    clientRequestId: "req-cb-0007",
  });
  assert.equal(normal.job.status, "queued");
  assert.equal(h.provider.createInputs.length, 6);
});

test("finalize retries stop at the configured cap, fail the job and release quota", async () => {
  const h = makeHarness({
    config: { finalizeRetryAlertThreshold: 2, finalizeMaxAttempts: 3 },
  });
  const { job } = await h.service.createJob({
    userId: "u-fin2",
    prompt: "存储失败上限",
    makeInstrumental: true,
    clientRequestId: "req-fin2-0001",
  });
  const audioUrl = "https://provider.example.test/fin2.wav";
  h.audioByUrl.set(audioUrl, makeWav(50_000));
  h.provider.getTaskImpl = async (taskId) => ({ taskId, status: "SUCCEEDED", audioUrl });
  h.storage.failPuts = 10;

  for (let i = 0; i < 2; i++) {
    h.setNow(h.now() + 5_000);
    const synced = await h.service.getJob("u-fin2", job.id);
    assert.equal(synced.status, "generating");
    assert.equal(synced.errorCode, "AUDIO_STORAGE_FAILED");
  }
  assert.equal(h.alerts.filter((alert) => alert.type === "finalize_retry_spike").length, 1);

  h.setNow(h.now() + 5_000);
  const failed = await h.service.getJob("u-fin2", job.id);
  assert.equal(failed.status, "failed");
  assert.equal(failed.errorCode, "AUDIO_STORAGE_FAILED_EXHAUSTED");
  assert.equal(failed.providerStatus, "SUCCEEDED");
  assert.equal(failed.completedAt instanceof Date, true);
  assert.equal(failed.audioStorageKey, null);
  assert.deepEqual(await h.service.getQuota("u-fin2"), { limit: 3, used: 0, remaining: 3 });
  assert.equal(h.notifications.length, 1);
  assert.equal(h.notifications[0].payload.status, "failed");
  const providerCallsAfterFailure = h.provider.getCalls.length;

  // Terminal failed jobs are no longer swept or retried.
  const sweep = await h.service.sweepActiveJobs();
  assert.equal(sweep.scanned, 0);
  assert.equal(h.provider.getCalls.length, providerCallsAfterFailure);
  assert.equal(h.storage.objects.size, 0);
});

test("120s is a soft hint while 10min absolute limit becomes WAIT_TIMEOUT without polling", async () => {
  const h = makeHarness();
  const { job } = await h.service.createJob({
    userId: "u7",
    prompt: "慢任务",
    makeInstrumental: true,
    clientRequestId: "req-timeout-01",
  });
  h.setNow(BASE_TIME + 120_000);
  const hinted = await h.service.getJob("u7", job.id);
  assert.equal(hinted.status, "generating");
  assert.equal(h.service.toPublicJob(hinted).softTimeoutReached, true);

  const callsBeforeDeadline = h.provider.getCalls.length;
  h.setNow(BASE_TIME + 600_000);
  const timedOut = await h.service.getJob("u7", job.id);
  assert.equal(timedOut.status, "failed");
  assert.equal(timedOut.errorCode, "WAIT_TIMEOUT");
  assert.equal(timedOut.completedAt instanceof Date, true);
  assert.equal(h.provider.getCalls.length, callsBeforeDeadline);
  assert.deepEqual(await h.service.getQuota("u7"), { limit: 3, used: 0, remaining: 3 });
});

test("three consecutive query failures become uncertain and can be resumed explicitly", async () => {
  const h = makeHarness();
  const { job } = await h.service.createJob({
    userId: "u8",
    prompt: "查询失败",
    makeInstrumental: true,
    clientRequestId: "req-query-fail",
  });
  let mode: "fail" | "run" = "fail";
  h.provider.getTaskImpl = async (taskId) => {
    if (mode === "fail") throw providerError("provider_unreachable", "network down", undefined, true);
    return { taskId, status: "RUNNING" };
  };
  const first = await h.service.getJob("u8", job.id);
  assert.equal(first.status, "queued");
  assert.equal(first.consecutivePollFailures, 1);
  await h.service.getJob("u8", job.id);
  const third = await h.service.getJob("u8", job.id);
  assert.equal(third.status, "uncertain");
  assert.equal(third.errorCode, "PROVIDER_QUERY_FAILED");
  assert.equal(third.consecutivePollFailures, 3);
  const spikes = h.alerts.filter((alert) => alert.type === "poll_failure_spike");
  assert.equal(spikes.length, 1);
  assert.equal(spikes[0].data.consecutiveFailures, 3);

  const calls = h.provider.getCalls.length;
  const stillUncertain = await h.service.getJob("u8", job.id);
  assert.equal(stillUncertain.status, "uncertain");
  assert.equal(h.provider.getCalls.length, calls);

  mode = "run";
  const resumed = await h.service.getJob("u8", job.id, { resume: true });
  assert.equal(resumed.status, "generating");
  assert.equal(h.provider.getCalls.length, calls + 1);
});

test("provider UNKNOWN, FAILED and CANCELED map to internal statuses", async () => {
  const h = makeHarness();
  const cases: Array<{ userId: string; result: Partial<HappyShrimpTaskResult>; status: string; code: string | null }> = [
    { userId: "ua", result: { status: "UNKNOWN" }, status: "uncertain", code: "PROVIDER_STATUS_UNKNOWN" },
    {
      userId: "ub",
      result: { status: "FAILED", code: "InvalidParameter", message: "bad prompt" },
      status: "failed",
      code: "provider_failed",
    },
    { userId: "uc", result: { status: "CANCELED" }, status: "canceled", code: "provider_canceled" },
  ];
  for (const item of cases) {
    const { job } = await h.service.createJob({
      userId: item.userId,
      prompt: "状态映射",
      makeInstrumental: true,
      clientRequestId: `req-status-${item.userId}`,
    });
    h.provider.getTaskImpl = async (taskId) => ({ taskId, ...item.result } as HappyShrimpTaskResult);
    const synced = await h.service.getJob(item.userId, job.id);
    assert.equal(synced.status, item.status);
    assert.equal(synced.errorCode, item.code);
  }
});

async function createSucceededJob(h: ReturnType<typeof makeHarness>, userId: string, requestId: string) {
  const { job } = await h.service.createJob({
    userId,
    prompt: "缓存播放",
    makeInstrumental: true,
    clientRequestId: requestId,
  });
  const audioUrl = `https://provider.example.test/${requestId}.wav`;
  h.audioByUrl.set(audioUrl, makeWav(46_000));
  h.provider.getTaskImpl = async (taskId) => ({
    taskId,
    status: "SUCCEEDED",
    audioUrl,
    durationSeconds: 46,
  });
  h.setNow(h.now() + 5_000);
  const succeeded = await h.service.getJob(userId, job.id);
  assert.equal(succeeded.status, "succeeded");
  return succeeded;
}

test("getAudioUrl reuses a cached signed URL and refreshes it after 5 minutes", async () => {
  const h = makeHarness();
  const job = await createSucceededJob(h, "u-cache", "req-cache-0001");
  const signedAt = h.now();

  const first = await h.service.getAudioUrl("u-cache", job.id);
  assert.equal(h.storage.signedTtl.length, 1);
  assert.equal(first.expiresInSec, 900);

  h.setNow(signedAt + 60_000);
  const second = await h.service.getAudioUrl("u-cache", job.id);
  assert.equal(h.storage.signedTtl.length, 1);
  assert.equal(second.url, first.url);
  assert.equal(second.expiresInSec, 840);

  h.setNow(signedAt + 6 * 60_000);
  const third = await h.service.getAudioUrl("u-cache", job.id);
  assert.equal(h.storage.signedTtl.length, 2);
  assert.equal(third.expiresInSec, 900);
});

test("insufficient balance create failure raises one critical alert per day", async () => {
  const h = makeHarness();
  for (let i = 0; i < 2; i++) {
    h.provider.createOutcomes.push({
      ok: false,
      error: providerError("insufficient_balance", "no balance", 400),
    });
    const { job } = await h.service.createJob({
      userId: "u-bal",
      prompt: "雨夜",
      makeInstrumental: true,
      clientRequestId: `req-bal-000${i}`,
    });
    assert.equal(job.errorCode, "insufficient_balance");
  }
  const alerts = h.alerts.filter((alert) => alert.type === "provider_insufficient_balance");
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].severity, "critical");
  assert.equal(alerts[0].data.stage, "create");
});

test("daily cost threshold alert fires once when estimated spend crosses the ratio", async () => {
  const h = makeHarness({ config: { dailyBudgetCny: 0.5, costAlertRatio: 0.8 } });
  for (const userId of ["u-th1", "u-th2", "u-th3"]) {
    await h.service.createJob({
      userId,
      prompt: "阈值",
      makeInstrumental: true,
      clientRequestId: `req-th-${userId}`,
    });
    await flushAsync();
  }
  const alerts = h.alerts.filter((alert) => alert.type === "daily_cost_threshold");
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].data.estimatedCostCny, 0.4);
  assert.equal(alerts[0].data.thresholdCny, 0.4);
  assert.equal(alerts[0].severity, "warning");
});

test("repeated finalize failures raise one spike alert at the threshold", async () => {
  const h = makeHarness({ config: { finalizeRetryAlertThreshold: 3 } });
  const { job } = await h.service.createJob({
    userId: "u-fin",
    prompt: "存储一直失败",
    makeInstrumental: true,
    clientRequestId: "req-fin-0001",
  });
  const audioUrl = "https://provider.example.test/fin.wav";
  h.audioByUrl.set(audioUrl, makeWav(50_000));
  h.provider.getTaskImpl = async (taskId) => ({ taskId, status: "SUCCEEDED", audioUrl });
  h.storage.failPuts = 10;

  for (let i = 0; i < 4; i++) {
    h.setNow(h.now() + 5_000);
    const synced = await h.service.getJob("u-fin", job.id);
    assert.equal(synced.status, "generating");
    assert.equal(synced.errorCode, "AUDIO_STORAGE_FAILED");
  }
  const spikes = h.alerts.filter((alert) => alert.type === "finalize_retry_spike");
  assert.equal(spikes.length, 1);
  assert.equal(spikes[0].data.consecutiveFailures, 3);
  assert.equal(spikes[0].data.costEstimateCny, 0.2);
  assert.equal(spikes[0].data.currency, "CNY");
});
