import test from "node:test";
import assert from "node:assert/strict";
import { GenerationServiceError, startOfShanghaiDay } from "./generation-service";
import { makeHarness, makeWav } from "./generation-test-fixtures";
import { HAPPYSHRIMP_PROMPT_MAX_CHARS } from "./happyshrimp";
import { buildUserTimedLyrics, parseUserLyricsLines } from "./user-lyrics";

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

async function quotaUsed(h: ReturnType<typeof makeHarness>, userId: string): Promise<number> {
  return h.store.countQuotaUsage(userId, startOfShanghaiDay(h.now()));
}

test("rejects empty/section-only, overlong or instrumental custom lyrics before quota reserve or paid call", async () => {
  const h = makeHarness();

  await expectServiceError(
    () =>
      h.service.createJob({
        userId: "user-a",
        prompt: "霓虹",
        makeInstrumental: false,
        customLyrics: "  \n[副歌]\n- \n[Verse 1]",
      }),
    "custom_lyrics_empty",
    400
  );

  await expectServiceError(
    () =>
      h.service.createJob({
        userId: "user-a",
        prompt: "霓虹",
        makeInstrumental: false,
        customLyrics: "词".repeat(1001),
      }),
    "custom_lyrics_too_long",
    400
  );

  await expectServiceError(
    () =>
      h.service.createJob({
        userId: "user-a",
        prompt: "霓虹",
        makeInstrumental: false,
        customLyrics: Array.from({ length: 33 }, (_, i) => `第${i + 1}行词`).join("\n"),
      }),
    "custom_lyrics_too_many_lines",
    400
  );

  await expectServiceError(
    () =>
      h.service.createJob({
        userId: "user-a",
        prompt: "霓虹",
        makeInstrumental: true,
        customLyrics: "纯音乐不应有这句词",
      }),
    "custom_lyrics_instrumental",
    400
  );

  assert.equal(await quotaUsed(h, "user-a"), 0);
  assert.equal(h.provider.createInputs.length, 0);
  assert.equal(h.store.jobs.size, 0);
});

test("passes customLyrics via native field independently of 500-char style prompt budget", async () => {
  const h = makeHarness();
  // Style prompt 300 + lyrics 200 used to exceed shared 500 budget; now they are separate fields.
  const ok = await h.service.createJob({
    userId: "user-a",
    prompt: "雨".repeat(300),
    makeInstrumental: false,
    customLyrics: "词".repeat(200),
  });
  assert.equal(ok.job.status, "queued");
  assert.equal(h.provider.createInputs.length, 1);
  assert.equal(h.provider.createInputs[0].customLyrics, "词".repeat(200));
  assert.ok(!h.provider.createInputs[0].prompt.includes("词".repeat(20)));
  assert.ok(h.provider.createInputs[0].prompt.length <= HAPPYSHRIMP_PROMPT_MAX_CHARS);

  // Full 500-char style prompt also succeeds.
  const full = await h.service.createJob({
    userId: "user-a",
    prompt: "电".repeat(500),
    makeInstrumental: false,
    customLyrics: "夜色正浓",
  });
  assert.equal(full.job.status, "queued");
  assert.equal(h.provider.createInputs[1].customLyrics, "夜色正浓");
});

test("custom lyrics flow keeps user's exact 14 lines on completion with provider timings (no 8-line slice)", async () => {
  const h = makeHarness({ config: { dailyLimit: 5 } });
  const rawLines = [
    "• 第一句霓虹落在街角",
    "- 第二句我们哼着同一首歌",
    "[副歌]",
    ...Array.from({ length: 12 }, (_, i) => `确认歌词第${i + 3}句`),
  ];
  const inputRaw = rawLines.join("\n");
  const expectedLines = [
    "第一句霓虹落在街角",
    "第二句我们哼着同一首歌",
    ...Array.from({ length: 12 }, (_, i) => `确认歌词第${i + 3}句`),
  ];
  assert.equal(parseUserLyricsLines(inputRaw).length, 14);
  assert.equal(expectedLines.length, 14);
  const expectedText = expectedLines.join("\n");

  const { job } = await h.service.createJob({
    userId: "user-a",
    prompt: "复古合成器雨夜",
    makeInstrumental: false,
    customLyrics: inputRaw,
  });
  assert.equal(job.prompt, "复古合成器雨夜");
  assert.equal(job.customLyrics, expectedText);
  assert.equal(job.lyricSource, "user");
  assert.equal(h.provider.createInputs.length, 1);
  assert.equal(h.provider.createInputs[0].customLyrics, expectedText);
  assert.ok(h.provider.createInputs[0].prompt.includes("复古合成器雨夜"));
  assert.ok(!h.provider.createInputs[0].prompt.includes(expectedText));
  assert.ok(h.provider.createInputs[0].prompt.length <= HAPPYSHRIMP_PROMPT_MAX_CHARS);
  const pubInitial = h.service.toPublicJob(job);
  assert.equal(pubInitial.customLyrics, expectedText);
  assert.equal(pubInitial.lyricSource, "user");

  h.audioByUrl.set("https://cdn.example.test/custom.wav", makeWav(50_000));
  h.provider.getTaskImpl = async (taskId) => ({
    taskId,
    status: "SUCCEEDED",
    audioUrl: "https://cdn.example.test/custom.wav",
    durationSeconds: 50,
    lyrics: "上游自己改写的词，不应覆盖用户歌词",
    timedLyrics: expectedLines.map((_, i) => ({
      text: `上游第${i + 1}句`,
      startMs: 1500 + i * 3000,
      endMs: 4000 + i * 3000,
    })),
  });

  await h.service.getJob("user-a", job.id);
  const row = await h.store.findById(job.id);
  assert.equal(row?.status, "succeeded");
  assert.equal(row?.lyrics, expectedText);
  assert.equal(row?.lyricSource, "user");
  assert.equal(row?.timedLyrics?.length, 14);
  assert.deepEqual(
    row?.timedLyrics?.map((l) => l.text),
    expectedLines
  );
  assert.equal(row?.timedLyrics?.[0]?.startMs, 1500);
  assert.equal(row?.timedLyrics?.[0]?.endMs, 4000);
  assert.equal(row?.timedLyrics?.[1]?.startMs, 4500);
});

test("custom lyrics aligns mismatched count to provider span marked estimated, and duration when absent", async () => {
  const h = makeHarness({ config: { dailyLimit: 5 } });
  const { job } = await h.service.createJob({
    userId: "user-a",
    prompt: "午夜节拍",
    makeInstrumental: false,
    customLyrics: "第一句词\n第二句词",
  });

  h.audioByUrl.set("https://cdn.example.test/mismatch.wav", makeWav(50_000));
  h.provider.getTaskImpl = async (taskId) => ({
    taskId,
    status: "SUCCEEDED",
    audioUrl: "https://cdn.example.test/mismatch.wav",
    durationSeconds: 50,
    timedLyrics: [{ text: "只有一句", startMs: 1000, endMs: 38_000 }],
  });

  await h.service.getJob("user-a", job.id);
  const row = await h.store.findById(job.id);
  assert.equal(row?.lyrics, "第一句词\n第二句词");
  assert.equal(row?.timedLyrics?.length, 2);
  assert.equal(row?.timedLyrics?.[0].estimated, true);
  assert.ok(row!.timedLyrics![1].endMs <= 38_000 && row!.timedLyrics![1].endMs > 20_000);

  // No provider timedLyrics at all -> falls back to full-duration deterministic mapping.
  const { job: job2 } = await h.service.createJob({
    userId: "user-a",
    prompt: "午夜节拍2",
    makeInstrumental: false,
    customLyrics: "甲句\n乙句",
  });
  h.audioByUrl.set("https://cdn.example.test/notime.wav", makeWav(50_000));
  h.provider.getTaskImpl = async (taskId) => ({
    taskId,
    status: "SUCCEEDED",
    audioUrl: "https://cdn.example.test/notime.wav",
    durationSeconds: 50,
    timedLyrics: [],
  });
  await h.service.getJob("user-a", job2.id);
  const row2 = await h.store.findById(job2.id);
  assert.deepEqual(row2?.timedLyrics, buildUserTimedLyrics(["甲句", "乙句"], 50_000));
});

test("duration-retry replacement task reuses native customLyrics field", async () => {
  const h = makeHarness({ config: { dailyLimit: 5 } });
  h.provider.createOutcomes.push(
    { ok: true, result: { taskId: "task-r1", status: "RUNNING" } },
    { ok: true, result: { taskId: "task-r2", status: "RUNNING" } }
  );
  const { job } = await h.service.createJob({
    userId: "user-a",
    prompt: "雨夜合成器",
    makeInstrumental: false,
    customLyrics: "雨落在霓虹上\n我们走进光里",
  });

  h.audioByUrl.set("https://cdn.example.test/short.wav", makeWav(20_000));
  h.audioByUrl.set("https://cdn.example.test/good.wav", makeWav(50_000));
  h.provider.getTaskImpl = async (taskId) =>
    taskId === "task-r1"
      ? {
          taskId,
          status: "SUCCEEDED",
          audioUrl: "https://cdn.example.test/short.wav",
          durationSeconds: 20,
        }
      : {
          taskId,
          status: "SUCCEEDED",
          audioUrl: "https://cdn.example.test/good.wav",
          durationSeconds: 50,
          timedLyrics: [
            { text: "上游1", startMs: 2000, endMs: 6000 },
            { text: "上游2", startMs: 7000, endMs: 11000 },
          ],
        };

  await h.service.getJob("user-a", job.id);
  await h.service.getJob("user-a", job.id);
  const row = await h.store.findById(job.id);
  assert.equal(row?.durationRetryCount, 1);
  assert.equal(row?.status, "succeeded");
  assert.equal(h.provider.createInputs.length, 2);
  assert.equal(h.provider.createInputs[0].customLyrics, "雨落在霓虹上\n我们走进光里");
  assert.equal(h.provider.createInputs[1].customLyrics, "雨落在霓虹上\n我们走进光里");
  assert.equal(row?.lyrics, "雨落在霓虹上\n我们走进光里");
  assert.deepEqual(row?.timedLyrics?.map((l) => [l.text, l.startMs]), [
    ["雨落在霓虹上", 2000],
    ["我们走进光里", 7000],
  ]);
});

test("vocal without customLyrics defaults to lyricSource 'ai' and keeps provider lyrics; instrumental is null", async () => {
  const h = makeHarness({ config: { dailyLimit: 5 } });
  const vocal = await h.service.createJob({
    userId: "user-a",
    prompt: "synthwave",
    makeInstrumental: false,
  });
  assert.equal(vocal.job.customLyrics, null);
  assert.equal(vocal.job.lyricSource, "ai");

  h.audioByUrl.set("https://cdn.example.test/vocal.wav", makeWav(50_000));
  h.provider.getTaskImpl = async (taskId) => ({
    taskId,
    status: "SUCCEEDED",
    audioUrl: "https://cdn.example.test/vocal.wav",
    durationSeconds: 50,
    lyrics: "AI 写的词",
  });
  await h.service.getJob("user-a", vocal.job.id);
  const vocalDone = await h.store.findById(vocal.job.id);
  assert.equal(vocalDone?.lyrics, "AI 写的词");
  assert.equal(vocalDone?.lyricSource, "ai");
  assert.equal(h.service.toPublicJob(vocalDone!).lyricSource, "ai");

  const inst = await h.service.createJob({
    userId: "user-a",
    prompt: "纯音乐节拍",
    makeInstrumental: true,
  });
  assert.equal(inst.job.customLyrics, null);
  assert.equal(inst.job.lyricSource, null);
  assert.equal(h.service.toPublicJob(inst.job).lyricSource, null);
});

test("confirmed AI lyrics go to native input.lyrics verbatim while keeping lyricSource='ai' and read-only output", async () => {
  const h = makeHarness({ config: { dailyLimit: 5 } });
  const aiLines = Array.from({ length: 14 }, (_, i) => `春风十里第${i + 1}句`);
  const { job } = await h.service.createJob({
    userId: "user-ai",
    prompt: "欢快的国风音乐",
    makeInstrumental: false,
    customLyrics: aiLines.join("\n"),
    lyricSource: "ai",
    requireConfirmedLyrics: true,
  });
  assert.equal(job.lyricSource, "ai");
  assert.equal(job.customLyrics, aiLines.join("\n"));
  assert.equal(h.provider.createInputs.length, 1);
  assert.equal(h.provider.createInputs[0].customLyrics, aiLines.join("\n"));
  assert.equal(h.service.toPublicJob(job).lyricSource, "ai");

  h.audioByUrl.set("https://cdn.example.test/ai-confirmed.wav", makeWav(53_000));
  h.provider.getTaskImpl = async (taskId) => ({
    taskId,
    status: "SUCCEEDED",
    audioUrl: "https://cdn.example.test/ai-confirmed.wav",
    durationSeconds: 53,
    lyrics: "上游改写的歌词不应覆盖确认词",
    timedLyrics: aiLines.map((_, i) => ({
      text: aiLines[i],
      startMs: 2000 + i * 3000,
      endMs: 4500 + i * 3000,
    })),
  });
  await h.service.getJob("user-ai", job.id);
  const row = await h.store.findById(job.id);
  assert.equal(row?.status, "succeeded");
  assert.equal(row?.lyricSource, "ai");
  assert.equal(row?.lyrics, aiLines.join("\n"));
  assert.equal(row?.timedLyrics?.length, 14);
  assert.equal(h.service.toPublicJob(row!).lyricSource, "ai");
});

test("requireConfirmedLyrics rejects missing vocal lyrics before quota reservation and paid call", async () => {
  const h = makeHarness();
  await expectServiceError(
    () =>
      h.service.createJob({
        userId: "user-req",
        prompt: "欢快国风",
        makeInstrumental: false,
        lyricSource: "ai",
        requireConfirmedLyrics: true,
      }),
    "lyrics_required",
    400
  );
  await expectServiceError(
    () =>
      h.service.createJob({
        userId: "user-req",
        prompt: "欢快国风",
        makeInstrumental: false,
        customLyrics: "[副歌]\n",
        lyricSource: "user",
        requireConfirmedLyrics: true,
      }),
    "custom_lyrics_empty",
    400
  );
  assert.equal(await quotaUsed(h, "user-req"), 0);
  assert.equal(h.provider.createInputs.length, 0);
  assert.equal(h.store.jobs.size, 0);
});
