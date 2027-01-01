import test from "node:test";
import assert from "node:assert/strict";
import { makeHarness, makeWav } from "./generation-test-fixtures";

test("concurrent syncJob calls never submit duplicate duration-retry provider tasks", async () => {
  const h = makeHarness({ config: { globalConcurrencyLimit: 4 } as never });
  const { job } = await h.service.createJob({
    userId: "u-conc",
    prompt: "霓虹雨夜",
    makeInstrumental: true,
    clientRequestId: "req-conc-retry-1",
  });
  assert.equal(h.provider.createInputs.length, 1);

  const shortUrl = "https://provider.example.test/concurrent-short.wav";
  h.audioByUrl.set(shortUrl, makeWav(25_000));
  h.provider.getTaskImpl = async (taskId) => {
    // Slow download window increases overlap of concurrent syncJob executions.
    await new Promise((r) => setTimeout(r, 15));
    return { taskId, status: "SUCCEEDED" as const, audioUrl: shortUrl, durationSeconds: 25 };
  };
  const baseFetch = (async (input: RequestInfo | URL) => {
    const res = await fetch(input);
    await new Promise((r) => setTimeout(r, 20));
    return res;
  }) as typeof fetch;
  void baseFetch;

  const results = await Promise.all(
    Array.from({ length: 12 }, () => h.service.getJob("u-conc", job.id))
  );
  void results;
  const finalRow = await h.store.findById(job.id);
  assert.equal(h.provider.createInputs.length, 2, "only ONE replacement paid task may be created");
  assert.equal(finalRow?.durationRetryCount, 1);
});

test("duration retry uses directional prompt correction and passes native customLyrics", async () => {
  const h = makeHarness();
  const { job } = await h.service.createJob({
    userId: "u-dir",
    prompt: "雨夜电子",
    makeInstrumental: false,
    customLyrics: "第一行词\n第二行词",
  });
  const shortUrl = "https://provider.example.test/dir-short.wav";
  h.audioByUrl.set(shortUrl, makeWav(22_000));
  h.provider.getTaskImpl = async (taskId) => ({
    taskId,
    status: "SUCCEEDED" as const,
    audioUrl: shortUrl,
    durationSeconds: 22,
  });
  await h.service.getJob("u-dir", job.id);
  assert.equal(h.provider.createInputs.length, 2);
  const second = h.provider.createInputs[1];
  assert.notEqual(second.prompt, "雨夜电子");
  assert.ok(second.prompt.length <= 500);
  assert.equal(second.customLyrics, "第一行词\n第二行词");
});

test("global in-flight concurrency gate defers duration retry instead of bursting paid tasks", async () => {
  const h = makeHarness({ config: { globalConcurrencyLimit: 4 } as never });
  // Fill 4 other upstream-bound active jobs.
  for (let i = 0; i < 4; i++) {
    await h.store.create({
      userId: `other-${i}`,
      status: "generating",
      prompt: "占用并发",
      makeInstrumental: true,
      providerTaskId: `other-task-${i}`,
    });
  }
  const { job } = await h.service.createJob({
    userId: "u-gate",
    prompt: "门闸测试",
    makeInstrumental: true,
    clientRequestId: "req-gate-0001",
  });
  const shortUrl = "https://provider.example.test/gate-short.wav";
  h.audioByUrl.set(shortUrl, makeWav(20_000));
  h.provider.getTaskImpl = async (taskId) => ({
    taskId,
    status: "SUCCEEDED" as const,
    audioUrl: shortUrl,
    durationSeconds: 20,
  });
  await h.service.getJob("u-gate", job.id);
  assert.equal(h.provider.createInputs.length, 1, "gate full: no paid replacement submitted");
  assert.equal((await h.store.findById(job.id))?.durationRetryCount, 0);

  // Free one in-flight slot: next sync can now claim and submit the single retry.
  const otherId = [...h.store.jobs.values()].find((j) => j.providerTaskId === "other-task-0")!.id;
  await h.store.update(otherId, { status: "succeeded", completedAt: new Date() });
  await h.service.getJob("u-gate", job.id);
  assert.equal(h.provider.createInputs.length, 2);
  assert.equal((await h.store.findById(job.id))?.durationRetryCount, 1);
});
