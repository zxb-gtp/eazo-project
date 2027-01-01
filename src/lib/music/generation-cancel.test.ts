import test from "node:test";
import assert from "node:assert/strict";
import {
  GenerationServiceError,
  startOfShanghaiDay,
} from "./generation-service";
import {
  flushAsync,
  makeHarness,
  makeWav,
  providerError,
} from "./generation-test-fixtures";
import { createHappyShrimpClient, HappyShrimpError } from "./happyshrimp";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

async function expectServiceError(
  run: () => Promise<unknown>,
  code: string,
  httpStatus: number
): Promise<void> {
  let caught: unknown;
  try {
    await run();
  } catch (error) {
    caught = error;
  }
  assert.ok(caught instanceof GenerationServiceError, `expected GenerationServiceError, got ${caught}`);
  assert.equal(caught.code, code);
  assert.equal(caught.httpStatus, httpStatus);
}

const baseInput = { prompt: "霓虹雨夜 synthwave", makeInstrumental: true };

test("cancel by clientRequestId during in-flight createTask prevents resurrection and cancels orphan upstream task", async () => {
  const h = makeHarness();
  const gate = deferred();
  h.provider.onCreateTask = () => gate.promise;

  const createPromise = h.service.createJob({
    userId: "user-a",
    ...baseInput,
    clientRequestId: "req-cancel-inflight-1",
  });
  for (let i = 0; i < 50 && h.provider.createInputs.length === 0; i++) await flushAsync();
  assert.equal(h.provider.createInputs.length, 1);

  const canceled = await h.service.cancelJob("user-a", {
    clientRequestId: "req-cancel-inflight-1",
  });
  assert.equal(canceled.job.status, "canceled");
  assert.equal(canceled.job.errorCode, "USER_CANCELED");
  assert.equal(canceled.alreadyCanceled, false);
  assert.equal(canceled.preCanceled, false);
  assert.ok(canceled.job.resultAcknowledgedAt !== null);
  assert.equal(
    await h.store.countQuotaUsage("user-a", startOfShanghaiDay(h.now())),
    0
  );

  gate.resolve();
  const created = await createPromise;
  assert.equal(created.job.status, "canceled");

  const row = await h.store.findById(canceled.job.id);
  assert.equal(row?.status, "canceled");
  assert.equal(row?.errorCode, "USER_CANCELED");
  assert.equal(row?.providerTaskId, "task-1");
  assert.equal(row?.completedAt?.getTime(), canceled.job.completedAt?.getTime());
  await flushAsync();
  assert.deepEqual(h.provider.cancelCalls, ["task-1"]);
  assert.equal((await h.store.listPendingResults("user-a", 10)).length, 0);
  assert.equal(h.notifications.length, 0);
});

test("pre-cancel by clientRequestId before reservation writes a tombstone that blocks any paid provider call", async () => {
  const h = makeHarness();
  const pre = await h.service.cancelJob("user-a", { clientRequestId: "req-pre-cancel-0001" });
  assert.equal(pre.job.status, "canceled");
  assert.equal(pre.preCanceled, true);
  assert.equal(pre.job.errorCode, "USER_CANCELED_PRE_SUBMIT");

  const created = await h.service.createJob({
    userId: "user-a",
    ...baseInput,
    clientRequestId: "req-pre-cancel-0001",
  });
  assert.equal(created.reused, true);
  assert.equal(created.job.status, "canceled");
  assert.equal(h.provider.createInputs.length, 0);
  assert.equal(await h.store.countQuotaUsage("user-a", startOfShanghaiDay(h.now())), 0);
});

test("cancel of a generating job releases quota and concurrency slot immediately and stops polling/sweeping", async () => {
  const h = makeHarness({ config: { dailyLimit: 2, maxActivePerUser: 1, dailyCancelLimit: 3 } });
  h.provider.createOutcomes.push({
    ok: true,
    result: { taskId: "task-running-1", status: "RUNNING" },
  });
  const { job: first } = await h.service.createJob({ userId: "user-a", ...baseInput });
  assert.equal(first.status, "generating");

  await expectServiceError(
    () => h.service.createJob({ userId: "user-a", ...baseInput }),
    "too_many_active_jobs",
    429
  );

  const res = await h.service.cancelJob("user-a", { jobId: first.id });
  assert.equal(res.job.status, "canceled");
  assert.equal(res.cancelLimit, 3);
  assert.equal(res.cancelRemaining, 2);

  const polled = await h.service.getJob("user-a", first.id);
  assert.equal(polled.status, "canceled");
  assert.equal(h.provider.getCalls.length, 0);
  const sweep = await h.service.sweepActiveJobs();
  assert.equal(sweep.scanned, 0);

  const { job: second } = await h.service.createJob({ userId: "user-a", ...baseInput });
  assert.equal(second.status, "queued");
});

test("in-flight getTask returning SUCCEEDED after cancel cannot overwrite canceled status or fire notifications", async () => {
  const h = makeHarness();
  const { job } = await h.service.createJob({ userId: "user-a", ...baseInput });
  h.audioByUrl.set("https://cdn.example.test/song.wav", makeWav(50_000));
  const gate = deferred();
  let started = false;
  h.provider.getTaskImpl = async (taskId) => {
    started = true;
    await gate.promise;
    return {
      taskId,
      status: "SUCCEEDED",
      audioUrl: "https://cdn.example.test/song.wav",
      durationSeconds: 50,
    };
  };

  const pollPromise = h.service.getJob("user-a", job.id);
  for (let i = 0; i < 50 && !started; i++) await flushAsync();
  assert.equal(started, true);

  await h.service.cancelJob("user-a", { jobId: job.id });
  gate.resolve();
  const result = await pollPromise;
  assert.equal(result.status, "canceled");

  const stored = await h.store.findById(job.id);
  assert.equal(stored?.status, "canceled");
  assert.equal(stored?.audioStorageKey, null);
  assert.equal(stored?.errorCode, "USER_CANCELED");
  await flushAsync();
  assert.equal(h.notifications.length, 0);
});

test("cancel during audio download/validation prevents a paid duration-retry replacement task", async () => {
  const h = makeHarness();
  const { job } = await h.service.createJob({ userId: "user-a", ...baseInput });
  // 20s audio is outside the 45-60s window and would normally trigger a replacement createTask.
  h.audioByUrl.set("https://cdn.example.test/short.wav", makeWav(20_000));
  const gate = deferred();
  let started = false;
  h.provider.getTaskImpl = async (taskId) => {
    started = true;
    await gate.promise;
    return {
      taskId,
      status: "SUCCEEDED",
      audioUrl: "https://cdn.example.test/short.wav",
      durationSeconds: 20,
    };
  };

  const pollPromise = h.service.getJob("user-a", job.id);
  for (let i = 0; i < 50 && !started; i++) await flushAsync();
  assert.equal(started, true);

  await h.service.cancelJob("user-a", { jobId: job.id });
  gate.resolve();
  await pollPromise;
  await flushAsync();

  assert.equal(h.provider.createInputs.length, 1);
  assert.equal((await h.store.findById(job.id))?.status, "canceled");
});

test("daily cancel-refund cap returns cancel_limit_reached without mutating job, keeps idempotency and exempts yesterday jobs", async () => {
  const h = makeHarness({ config: { dailyLimit: 5, maxActivePerUser: 5, dailyCancelLimit: 2 } });
  const a = (await h.service.createJob({ userId: "user-a", ...baseInput })).job;
  const b = (await h.service.createJob({ userId: "user-a", ...baseInput })).job;
  const r1 = await h.service.cancelJob("user-a", { jobId: a.id });
  const r2 = await h.service.cancelJob("user-a", { jobId: b.id });
  assert.equal(r1.cancelRemaining, 1);
  assert.equal(r2.cancelRemaining, 0);

  const c = (await h.service.createJob({ userId: "user-a", ...baseInput })).job;
  await expectServiceError(
    () => h.service.cancelJob("user-a", { jobId: c.id }),
    "cancel_limit_reached",
    429
  );
  assert.equal((await h.store.findById(c.id))?.status, "queued");

  const repeat = await h.service.cancelJob("user-a", { jobId: a.id });
  assert.equal(repeat.alreadyCanceled, true);
  assert.equal(repeat.cancelRemaining, 0);

  // Yesterday's active job never consumed today's quota: cancel it without spending today's refund cap.
  const yesterday = (await h.service.createJob({ userId: "user-a", ...baseInput })).job;
  await h.store.update(yesterday.id, {
    createdAt: new Date(startOfShanghaiDay(h.now()).getTime() - 60_000),
  });
  const yRes = await h.service.cancelJob("user-a", { jobId: yesterday.id });
  assert.equal(yRes.job.status, "canceled");
  assert.equal(yRes.cancelRemaining, 0);

  const off = makeHarness({ config: { dailyLimit: 3, dailyCancelLimit: 0 } });
  const j = (await off.service.createJob({ userId: "user-a", ...baseInput })).job;
  await expectServiceError(
    () => off.service.cancelJob("user-a", { jobId: j.id }),
    "cancel_limit_reached",
    429
  );
});

test("cancel rejects terminal/uncertain states, cross-user access, mismatched ids and invalid input", async () => {
  const h = makeHarness({ config: { dailyLimit: 10, maxActivePerUser: 10 } });
  const succeededJob = (await h.service.createJob({ userId: "user-a", ...baseInput })).job;
  h.audioByUrl.set("https://cdn.example.test/ok.wav", makeWav(50_000));
  h.provider.getTaskImpl = async (taskId) => ({
    taskId,
    status: "SUCCEEDED",
    audioUrl: "https://cdn.example.test/ok.wav",
    durationSeconds: 50,
  });
  await h.service.getJob("user-a", succeededJob.id);
  assert.equal((await h.store.findById(succeededJob.id))?.status, "succeeded");

  h.provider.getTaskImpl = async (taskId) => ({ taskId, status: "RUNNING" });
  h.provider.createOutcomes.push({
    ok: false,
    error: providerError("provider_unavailable", "bad gateway", 502, false),
  });
  const uncertainJob = (await h.service.createJob({ userId: "user-a", ...baseInput })).job;
  assert.equal(uncertainJob.status, "uncertain");

  await expectServiceError(
    () => h.service.cancelJob("user-a", { jobId: succeededJob.id }),
    "job_not_cancelable",
    409
  );
  await expectServiceError(
    () => h.service.cancelJob("user-a", { jobId: uncertainJob.id }),
    "job_not_cancelable",
    409
  );
  assert.equal((await h.store.findById(uncertainJob.id))?.status, "uncertain");

  const other = (await h.service.createJob({ userId: "user-b", ...baseInput })).job;
  await expectServiceError(
    () => h.service.cancelJob("user-a", { jobId: other.id }),
    "not_found",
    404
  );
  assert.equal((await h.store.findById(other.id))?.status, "queued");

  await expectServiceError(
    () => h.service.cancelJob("user-a", { jobId: "not-a-uuid" }),
    "not_found",
    404
  );
  await expectServiceError(
    () => h.service.cancelJob("user-a", {}),
    "invalid_input",
    400
  );
  await expectServiceError(
    () => h.service.cancelJob("user-a", { clientRequestId: "short" }),
    "invalid_client_request_id",
    400
  );
});

test("createHappyShrimpClient.cancelTask posts to task cancel endpoint and surfaces non-2xx errors", async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify({ request_id: "req-1" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;

  const client = createHappyShrimpClient(
    { apiKey: "sk-test", workspaceId: "ws-123" },
    fakeFetch
  );
  assert.equal(typeof client.cancelTask, "function");
  await client.cancelTask!("task-abc/1");
  assert.equal(calls.length, 1);
  assert.equal(
    calls[0]!.url,
    "https://ws-123.cn-beijing.maas.aliyuncs.com/api/v1/tasks/task-abc%2F1/cancel"
  );
  assert.equal(calls[0]!.init?.method, "POST");
  assert.equal(
    (calls[0]!.init?.headers as Record<string, string>)?.Authorization,
    "Bearer sk-test"
  );

  const failingFetch = (async () =>
    new Response(JSON.stringify({ code: "UnsupportedOperation", message: "RUNNING" }), {
      status: 400,
      headers: { "content-type": "application/json" },
    })) as typeof fetch;
  const failingClient = createHappyShrimpClient(
    { apiKey: "sk-test", workspaceId: "ws-123" },
    failingFetch
  );
  await assert.rejects(() => failingClient.cancelTask!("task-running"), HappyShrimpError);
});
