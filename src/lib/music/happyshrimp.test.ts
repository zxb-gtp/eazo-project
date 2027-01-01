import { expect, test } from "bun:test";
import {
  HappyShrimpConfigError,
  HappyShrimpError,
  buildHappyShrimpPrompt,
  createHappyShrimpClient,
  createHappyShrimpTask,
  durationSecondsToMs,
  estimateHappyShrimpCostCny,
  getHappyShrimpConfig,
  getHappyShrimpTask,
  happyShrimpBaseUrl,
  isDurationWithinRange,
  isHappyShrimpEnabled,
  mapProviderStatusToJobStatus,
  normalizeHappyShrimpStatus,
  type HappyShrimpEnv,
} from "./happyshrimp";

type MockResponse = { body: unknown; status?: number } | Error;
type RecordedCall = { url: string; init?: RequestInit };

function makeFetch(responses: MockResponse[]) {
  const queue = [...responses];
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({
      url:
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url,
      init,
    });
    const next = queue.shift();
    if (!next) throw new Error("No mocked response left");
    if (next instanceof Error) throw next;
    return new Response(JSON.stringify(next.body), {
      status: next.status ?? 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

const config = { apiKey: "test-key", workspaceId: "ws-test123" };
const baseUrl = "https://ws-test123.cn-beijing.maas.aliyuncs.com";

test("builds prompt for vocal and instrumental modes", () => {
  expect(buildHappyShrimpPrompt("  霓虹雨夜电子乐  ", false)).toBe("霓虹雨夜电子乐");
  expect(buildHappyShrimpPrompt("纯音乐，无人声，雨夜电子乐", true)).toBe(
    "纯音乐，无人声，雨夜电子乐"
  );
  expect(buildHappyShrimpPrompt("雨夜电子乐", true)).toBe("纯音乐，全程无人声、无歌词。雨夜电子乐");
});

test("caps augmented prompt at the 500 character product limit", () => {
  const prompt = "a".repeat(500);
  const result = buildHappyShrimpPrompt(prompt, true);
  expect(result.length).toBe(500);
  expect(result.startsWith("纯音乐，全程无人声、无歌词。")).toBe(true);
});

test("rejects empty and overlong prompts before calling the provider", () => {
  expect(() => buildHappyShrimpPrompt("   ", false)).toThrow(HappyShrimpError);
  expect(() => buildHappyShrimpPrompt("a".repeat(501), false)).toThrow("at most 500");
});

test("validates environment configuration", () => {
  const valid: HappyShrimpEnv = {
    DASHSCOPE_API_KEY: "test-key",
    HAPPYSHRIMP_WORKSPACE_ID: "ws-test123",
  };
  expect(getHappyShrimpConfig(valid)).toEqual(config);
  expect(isHappyShrimpEnabled(valid)).toBe(true);

  try {
    getHappyShrimpConfig({ ...valid, DASHSCOPE_API_KEY: "" });
    throw new Error("expected config error");
  } catch (error) {
    expect(error).toBeInstanceOf(HappyShrimpConfigError);
    expect((error as HappyShrimpConfigError).code).toBe("not_configured");
  }

  try {
    getHappyShrimpConfig({ ...valid, HAPPYSHRIMP_WORKSPACE_ID: "bad host" });
    throw new Error("expected config error");
  } catch (error) {
    expect(error).toBeInstanceOf(HappyShrimpConfigError);
    expect((error as HappyShrimpConfigError).code).toBe("not_configured");
  }

  try {
    getHappyShrimpConfig({ ...valid, HAPPYSHRIMP_ENABLED: "false" });
    throw new Error("expected disabled error");
  } catch (error) {
    expect(error).toBeInstanceOf(HappyShrimpConfigError);
    expect((error as HappyShrimpConfigError).code).toBe("disabled");
  }
});

test("uses the workspace-specific Beijing domain", () => {
  expect(happyShrimpBaseUrl("ws-test123")).toBe(baseUrl);
});

test("creates a task with the required async headers, prompt, title and watermark", async () => {
  const { fetchImpl, calls } = makeFetch([
    {
      body: {
        request_id: "req-1",
        output: { task_id: "task-1", task_status: "PENDING" },
      },
    },
  ]);
  const client = createHappyShrimpClient(config, fetchImpl);

  const created = await client.createTask({
    prompt: "雨夜电子乐，稳定 120 BPM",
    makeInstrumental: true,
    title: "雨夜霓虹",
  });

  expect(created).toEqual({ taskId: "task-1", status: "PENDING", requestId: "req-1" });
  expect(calls).toHaveLength(1);
  expect(calls[0].url).toBe(
    `${baseUrl}/api/v1/services/aigc/music-generation/music-synthesis`
  );
  expect(calls[0].init?.method).toBe("POST");
  const headers = calls[0].init?.headers as Record<string, string>;
  expect(headers.Authorization).toBe("Bearer test-key");
  expect(headers["X-DashScope-Async"]).toBe("enable");
  expect(headers["Content-Type"]).toBe("application/json");

  const body = JSON.parse(String(calls[0].init?.body));
  expect(body).toEqual({
    model: "happyshrimp-2.0",
    input: {
      prompt: "纯音乐，全程无人声、无歌词。雨夜电子乐，稳定 120 BPM",
      title: "雨夜霓虹",
    },
    parameters: { enable_aigc_watermark: false },
  });
});

test("keeps vocal prompt unchanged and passes watermark false when explicitly disabled", async () => {
  const { fetchImpl, calls } = makeFetch([
    { body: { output: { task_id: "task-2", task_status: "PENDING" } } },
  ]);
  const client = createHappyShrimpClient(config, fetchImpl);

  await client.createTask({
    prompt: "女声流行，雨夜告白",
    makeInstrumental: false,
    enableAigcWatermark: false,
  });

  const body = JSON.parse(String(calls[0].init?.body));
  expect(body.input).toEqual({ prompt: "女声流行，雨夜告白" });
  expect(body.parameters).toEqual({ enable_aigc_watermark: false });
});

test("surfaces insufficient balance as a non-retryable provider error", async () => {
  const { fetchImpl } = makeFetch([
    {
      status: 400,
      body: {
        request_id: "req-balance",
        code: "INSUFFICIENT_BALANCE_FOR_POSTPAY_ORDER",
        message: "The available amount of your account is insufficient, please top up and try again.",
      },
    },
  ]);
  const client = createHappyShrimpClient(config, fetchImpl);

  const error = await client
    .createTask({ prompt: "雨夜电子乐", makeInstrumental: true })
    .catch((caught: unknown) => caught);

  expect(error).toBeInstanceOf(HappyShrimpError);
  const providerError = error as HappyShrimpError;
  expect(providerError.code).toBe("insufficient_balance");
  expect(providerError.providerCode).toBe("INSUFFICIENT_BALANCE_FOR_POSTPAY_ORDER");
  expect(providerError.httpStatus).toBe(400);
  expect(providerError.retryable).toBe(false);
});

test("queries a succeeded task and parses audio metadata", async () => {
  const { fetchImpl, calls } = makeFetch([
    {
      body: {
        request_id: "req-2",
        output: {
          task_id: "task-3",
          task_status: "SUCCEEDED",
          audio_url: "https://example.test/audio.mp3",
          raw_audio_url: "https://example.test/audio.wav",
          title: "雨夜霓虹",
          lyrics: "霓虹落进雨里",
          timed_lyrics: [
            { text: "霓虹落进雨里", start_ms: 1200, end_ms: 3400, confidence: 0.92, estimated: false },
          ],
          submit_time: "2026-12-29 16:40:00.000",
          end_time: "2026-12-29 16:44:00.000",
        },
        usage: { song_count: 1, output_audio_duration: 52.4, ref_audio_count: 0 },
      },
    },
  ]);
  const client = createHappyShrimpClient(config, fetchImpl);

  const task = await client.getTask("task/with spaces");

  expect(calls[0].url).toBe(`${baseUrl}/api/v1/tasks/task%2Fwith%20spaces`);
  expect(calls[0].init?.method).toBe("GET");
  expect((calls[0].init?.headers as Record<string, string>).Authorization).toBe("Bearer test-key");
  expect(task).toEqual({
    taskId: "task-3",
    status: "SUCCEEDED",
    code: undefined,
    message: undefined,
    audioUrl: "https://example.test/audio.mp3",
    rawAudioUrl: "https://example.test/audio.wav",
    title: "雨夜霓虹",
    lyrics: "霓虹落进雨里",
    timedLyrics: [
      { text: "霓虹落进雨里", startMs: 1200, endMs: 3400, confidence: 0.92, estimated: false },
    ],
    submitTime: "2026-12-29 16:40:00.000",
    scheduledTime: undefined,
    endTime: "2026-12-29 16:44:00.000",
    durationSeconds: 52.4,
    songCount: 1,
    refAudioCount: 0,
    requestId: "req-2",
  });
});

test("normalizes provider statuses and maps them to internal job statuses", async () => {
  expect(normalizeHappyShrimpStatus("pending")).toBe("PENDING");
  expect(normalizeHappyShrimpStatus("running")).toBe("RUNNING");
  expect(normalizeHappyShrimpStatus("CANCELLED")).toBe("CANCELED");
  expect(normalizeHappyShrimpStatus("something-new")).toBe("UNKNOWN");

  expect(mapProviderStatusToJobStatus("PENDING")).toBe("queued");
  expect(mapProviderStatusToJobStatus("RUNNING")).toBe("generating");
  expect(mapProviderStatusToJobStatus("SUCCEEDED")).toBe("succeeded");
  expect(mapProviderStatusToJobStatus("FAILED")).toBe("failed");
  expect(mapProviderStatusToJobStatus("CANCELED")).toBe("canceled");
  expect(mapProviderStatusToJobStatus("UNKNOWN")).toBe("uncertain");

  for (const [providerStatus, expected] of [
    ["PENDING", "PENDING"],
    ["RUNNING", "RUNNING"],
    ["FAILED", "FAILED"],
    ["CANCELED", "CANCELED"],
    ["UNKNOWN", "UNKNOWN"],
  ] as const) {
    const { fetchImpl } = makeFetch([
      { body: { output: { task_id: "task-x", task_status: providerStatus } } },
    ]);
    const task = await createHappyShrimpClient(config, fetchImpl).getTask("task-x");
    expect(task.status).toBe(expected);
  }
});

test("wraps network failures and retryable provider errors", async () => {
  const networkClient = createHappyShrimpClient(config, makeFetch([new Error("socket closed")]).fetchImpl);
  const networkError = await networkClient.getTask("task-1").catch((error: unknown) => error);
  expect(networkError).toBeInstanceOf(HappyShrimpError);
  expect((networkError as HappyShrimpError).code).toBe("provider_unreachable");
  expect((networkError as HappyShrimpError).retryable).toBe(true);

  const throttleClient = createHappyShrimpClient(
    config,
    makeFetch([
      {
        status: 429,
        body: { code: "Throttling.RateQuota", message: "Requests rate limit exceeded." },
      },
    ]).fetchImpl
  );
  const throttleError = await throttleClient.getTask("task-1").catch((error: unknown) => error);
  expect(throttleError).toBeInstanceOf(HappyShrimpError);
  expect((throttleError as HappyShrimpError).code).toBe("rate_limited");
  expect((throttleError as HappyShrimpError).retryable).toBe(true);
});

test("validates duration, cost and env-based helper paths", async () => {
  expect(durationSecondsToMs(45)).toBe(45_000);
  expect(isDurationWithinRange(45_000)).toBe(true);
  expect(isDurationWithinRange(60_000)).toBe(true);
  expect(isDurationWithinRange(44_999)).toBe(false);
  expect(isDurationWithinRange(60_001)).toBe(false);
  expect(estimateHappyShrimpCostCny()).toBe(0.2);
  expect(estimateHappyShrimpCostCny(1)).toBe(0.4);

  const env: HappyShrimpEnv = {
    DASHSCOPE_API_KEY: "test-key",
    HAPPYSHRIMP_WORKSPACE_ID: "ws-test123",
  };
  const { fetchImpl, calls } = makeFetch([
    { body: { output: { task_id: "task-env", task_status: "PENDING" } } },
  ]);
  const created = await createHappyShrimpTask(
    { prompt: "雨夜电子乐", makeInstrumental: true },
    { env, fetchImpl }
  );
  expect(created.taskId).toBe("task-env");
  expect(calls[0].url.startsWith(baseUrl)).toBe(true);

  const query = await getHappyShrimpTask("task-env", {
    env,
    fetchImpl: makeFetch([{ body: { output: { task_id: "task-env", task_status: "RUNNING" } } }])
      .fetchImpl,
  });
  expect(query.status).toBe("RUNNING");
});