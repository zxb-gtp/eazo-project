import test from "node:test";
import assert from "node:assert/strict";
import {
  HappyShrimpError,
  HAPPYSHRIMP_LYRICS_MAX_CHARS,
  createHappyShrimpClient,
} from "./happyshrimp";

function makeFetchMock(status = 200, body: unknown = { output: { task_id: "task-1", task_status: "PENDING" } }) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

test("createTask sends custom lyrics via native input.lyrics without modifying or concatenating into prompt", async () => {
  const { fetchImpl, calls } = makeFetchMock();
  const client = createHappyShrimpClient({ apiKey: "k", workspaceId: "ws-test1" }, fetchImpl);
  const lyrics = "霓虹落在街角\n我们哼着同一首歌\n第三句心跳对拍";
  await client.createTask({
    prompt: "复古合成器，雨夜女声",
    makeInstrumental: false,
    customLyrics: lyrics,
    enableAigcWatermark: true,
  });
  assert.equal(calls.length, 1);
  const payload = JSON.parse(String(calls[0].init?.body)) as {
    input: Record<string, unknown>;
    parameters: Record<string, unknown>;
  };
  assert.equal(payload.input.lyrics, lyrics);
  assert.equal(payload.input.prompt, "复古合成器，雨夜女声");
  assert.ok(!String(payload.input.prompt).includes(lyrics));
  assert.equal(payload.parameters.enable_aigc_watermark, true);
});

test("createTask omits input.lyrics when customLyrics is absent", async () => {
  const { fetchImpl, calls } = makeFetchMock();
  const client = createHappyShrimpClient({ apiKey: "k", workspaceId: "ws-test1" }, fetchImpl);
  await client.createTask({ prompt: "电子乐", makeInstrumental: false });
  const payload = JSON.parse(String(calls[0].init?.body)) as { input: Record<string, unknown> };
  assert.equal("lyrics" in payload.input, false);
});

test("createTask defaults enable_aigc_watermark to false unless explicitly enabled", async () => {
  const { fetchImpl, calls } = makeFetchMock();
  const client = createHappyShrimpClient({ apiKey: "k", workspaceId: "ws-test1" }, fetchImpl);
  await client.createTask({ prompt: "雨夜女声", makeInstrumental: false });
  await client.createTask({ prompt: "雨夜女声", makeInstrumental: false, enableAigcWatermark: true });
  const p0 = JSON.parse(String(calls[0].init?.body));
  const p1 = JSON.parse(String(calls[1].init?.body));
  assert.equal(p0.parameters.enable_aigc_watermark, false);
  assert.equal(p1.parameters.enable_aigc_watermark, true);
});

test("createTask rejects instrumental + customLyrics and lyrics >5000 chars before any network call", async () => {
  const { fetchImpl, calls } = makeFetchMock();
  const client = createHappyShrimpClient({ apiKey: "k", workspaceId: "ws-test1" }, fetchImpl);
  await assert.rejects(
    client.createTask({ prompt: "纯音乐", makeInstrumental: true, customLyrics: "不应出现" }),
    (e: unknown) => e instanceof HappyShrimpError
  );
  assert.equal(HAPPYSHRIMP_LYRICS_MAX_CHARS, 5000);
  await assert.rejects(
    client.createTask({
      prompt: "人声",
      makeInstrumental: false,
      customLyrics: "字".repeat(5001),
    }),
    (e: unknown) => e instanceof HappyShrimpError
  );
  assert.equal(calls.length, 0);
});
