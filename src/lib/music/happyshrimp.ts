export const HAPPYSHRIMP_MODEL = "happyshrimp-2.0";
export const HAPPYSHRIMP_REGION = "cn-beijing";
export const HAPPYSHRIMP_PROMPT_MAX_CHARS = 500;
/** Official input.lyrics max length is 5000 chars (independent of style prompt). */
export const HAPPYSHRIMP_LYRICS_MAX_CHARS = 5000;
export const HAPPYSHRIMP_TITLE_MAX_CHARS = 50;
export const HAPPYSHRIMP_DEFAULT_DURATION_MIN_MS = 45_000;
export const HAPPYSHRIMP_DEFAULT_DURATION_MAX_MS = 60_000;
export const HAPPYSHRIMP_COST_CNY_PER_SONG = 0.2;
export const HAPPYSHRIMP_COST_CNY_PER_REFERENCE_SONG = 0.4;
export const HAPPYSHRIMP_MAX_ATTEMPTS = 2;

const HAPPYSHRIMP_CREATE_PATH = "/api/v1/services/aigc/music-generation/music-synthesis";
const HAPPYSHRIMP_TASKS_PATH = "/api/v1/tasks";
const REQUEST_TIMEOUT_MS = 60_000;
const CANCEL_TASK_TIMEOUT_MS = 10_000;
const INSTRUMENTAL_DIRECTIVE = "纯音乐，全程无人声、无歌词。";

export type HappyShrimpProviderStatus =
  | "PENDING"
  | "RUNNING"
  | "SUCCEEDED"
  | "FAILED"
  | "CANCELED"
  | "UNKNOWN";

export type GenerationJobStatus =
  | "queued"
  | "generating"
  | "succeeded"
  | "failed"
  | "canceled"
  | "uncertain";

export type HappyShrimpEnv = {
  DASHSCOPE_API_KEY?: string;
  HAPPYSHRIMP_WORKSPACE_ID?: string;
  /** Optional gateway override (self-hosted proxy / local contract tests). Defaults to official Beijing MaaS endpoint. */
  HAPPYSHRIMP_BASE_URL?: string;
  HAPPYSHRIMP_ENABLED?: string;
  NODE_ENV?: string;
  EAZO_LOCAL_PREVIEW_MOCK?: string;
  HAPPYSHRIMP_ALLOW_DEV_CALLS?: string;
  [key: string]: string | undefined;
};

export type HappyShrimpConfig = {
  apiKey: string;
  workspaceId: string;
  /** Optional override; omit to use `https://<workspaceId>.cn-beijing.maas.aliyuncs.com`. */
  baseUrl?: string;
};

export type HappyShrimpCreateTaskInput = {
  prompt: string;
  makeInstrumental: boolean;
  title?: string;
  enableAigcWatermark?: boolean;
  /** Native input.lyrics passthrough (official API does not rewrite custom lyrics). Vocal only. */
  customLyrics?: string;
};

export type HappyShrimpCreateTaskResult = {
  taskId: string;
  status: HappyShrimpProviderStatus;
  requestId?: string;
};

export type HappyShrimpTimedLyric = {
  text: string;
  startMs: number;
  endMs: number;
  confidence?: number;
  estimated?: boolean;
};

export type HappyShrimpTaskResult = {
  taskId: string;
  status: HappyShrimpProviderStatus;
  code?: string;
  message?: string;
  audioUrl?: string;
  rawAudioUrl?: string;
  title?: string;
  lyrics?: string;
  timedLyrics?: HappyShrimpTimedLyric[];
  submitTime?: string;
  scheduledTime?: string;
  endTime?: string;
  durationSeconds?: number;
  songCount?: number;
  refAudioCount?: number;
  requestId?: string;
};

export type HappyShrimpClient = {
  createTask(input: HappyShrimpCreateTaskInput): Promise<HappyShrimpCreateTaskResult>;
  getTask(taskId: string): Promise<HappyShrimpTaskResult>;
  /** Best-effort upstream cancel; only PENDING tasks are cancelable on Bailian. */
  cancelTask?(taskId: string): Promise<void>;
};

export class HappyShrimpConfigError extends Error {
  readonly code: "disabled" | "not_configured";

  constructor(code: "disabled" | "not_configured", message: string) {
    super(message);
    this.name = "HappyShrimpConfigError";
    this.code = code;
  }
}

export class HappyShrimpError extends Error {
  readonly code: string;
  readonly httpStatus?: number;
  readonly providerCode?: string;
  readonly retryable: boolean;
  /** Provider request id for support/trace lookup (from `request_id` body field or `x-request-id` header). */
  readonly requestId?: string;
  /** Task id rescued from a non-2xx body (if the provider already accepted the task before failing). */
  readonly providerTaskId?: string;

  constructor(input: {
    code: string;
    message: string;
    httpStatus?: number;
    providerCode?: string;
    retryable?: boolean;
    requestId?: string;
    providerTaskId?: string;
  }) {
    super(input.message);
    this.name = "HappyShrimpError";
    this.code = input.code;
    this.httpStatus = input.httpStatus;
    this.providerCode = input.providerCode;
    this.retryable = input.retryable ?? false;
    if (input.requestId) this.requestId = input.requestId;
    if (input.providerTaskId) this.providerTaskId = input.providerTaskId;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function readNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function isTruthyFlag(value: string | undefined): boolean {
  return ["1", "true", "yes", "on"].includes((value ?? "").trim().toLowerCase());
}

export function isHappyShrimpEnabled(env: HappyShrimpEnv = process.env): boolean {
  const raw = (env.HAPPYSHRIMP_ENABLED ?? "true").trim().toLowerCase();
  return !["false", "0", "off"].includes(raw);
}

/**
 * Local development must not spend real provider money by default. When
 * NODE_ENV=development (or the local preview mock flag is on), the provider
 * config is rejected unless the developer explicitly opts in with
 * HAPPYSHRIMP_ALLOW_DEV_CALLS=1.
 */
export function isHappyShrimpDevGateBlocked(env: HappyShrimpEnv = process.env): boolean {
  const nodeEnv = (env.NODE_ENV ?? "").trim().toLowerCase();
  const localDev = nodeEnv === "development" || isTruthyFlag(env.EAZO_LOCAL_PREVIEW_MOCK);
  return localDev && !isTruthyFlag(env.HAPPYSHRIMP_ALLOW_DEV_CALLS);
}

export function getHappyShrimpConfig(env: HappyShrimpEnv = process.env): HappyShrimpConfig {
  if (!isHappyShrimpEnabled(env)) {
    throw new HappyShrimpConfigError("disabled", "HappyShrimp is disabled by HAPPYSHRIMP_ENABLED");
  }
  if (isHappyShrimpDevGateBlocked(env)) {
    throw new HappyShrimpConfigError(
      "disabled",
      "HappyShrimp paid calls are blocked in local development; set HAPPYSHRIMP_ALLOW_DEV_CALLS=1 to opt in"
    );
  }
  const apiKey = (env.DASHSCOPE_API_KEY ?? "").trim();
  const workspaceId = (env.HAPPYSHRIMP_WORKSPACE_ID ?? "").trim();
  if (!apiKey) {
    throw new HappyShrimpConfigError("not_configured", "DASHSCOPE_API_KEY is not configured");
  }
  if (!/^[a-zA-Z0-9][a-zA-Z0-9-]{0,127}$/.test(workspaceId)) {
    throw new HappyShrimpConfigError(
      "not_configured",
      "HAPPYSHRIMP_WORKSPACE_ID is missing or invalid"
    );
  }
  const baseUrlOverride = (env.HAPPYSHRIMP_BASE_URL ?? "").trim().replace(/\/+$/, "");
  return {
    apiKey,
    workspaceId,
    ...(baseUrlOverride ? { baseUrl: baseUrlOverride } : {}),
  };
}

export function happyShrimpBaseUrl(workspaceId: string): string {
  return `https://${workspaceId}.${HAPPYSHRIMP_REGION}.maas.aliyuncs.com`;
}

export function normalizeHappyShrimpStatus(status: unknown): HappyShrimpProviderStatus {
  if (typeof status !== "string") return "UNKNOWN";
  const normalized = status.trim().toUpperCase().replace("CANCELLED", "CANCELED");
  if (
    normalized === "PENDING" ||
    normalized === "RUNNING" ||
    normalized === "SUCCEEDED" ||
    normalized === "FAILED" ||
    normalized === "CANCELED" ||
    normalized === "UNKNOWN"
  ) {
    return normalized;
  }
  return "UNKNOWN";
}

export function mapProviderStatusToJobStatus(
  status: HappyShrimpProviderStatus
): GenerationJobStatus {
  switch (status) {
    case "PENDING":
      return "queued";
    case "RUNNING":
      return "generating";
    case "SUCCEEDED":
      return "succeeded";
    case "FAILED":
      return "failed";
    case "CANCELED":
      return "canceled";
    case "UNKNOWN":
    default:
      return "uncertain";
  }
}

/**
 * Builds the text actually sent as `input.prompt`. HappyShrimp has no separate
 * instrumental flag: pure music must be requested in the prompt, with no lyrics
 * and no reference audio.
 */
export function buildHappyShrimpPrompt(prompt: string, makeInstrumental: boolean): string {
  const trimmed = prompt.trim();
  if (!trimmed) {
    throw new HappyShrimpError({
      code: "invalid_prompt",
      message: "Prompt is required",
    });
  }
  if (trimmed.length > HAPPYSHRIMP_PROMPT_MAX_CHARS) {
    throw new HappyShrimpError({
      code: "prompt_too_long",
      message: `Prompt must be at most ${HAPPYSHRIMP_PROMPT_MAX_CHARS} characters`,
    });
  }
  if (!makeInstrumental) return trimmed;
  if (/(纯音乐|纯器乐|无人声|无歌词|instrumental)/i.test(trimmed)) return trimmed;

  const remaining = HAPPYSHRIMP_PROMPT_MAX_CHARS - INSTRUMENTAL_DIRECTIVE.length;
  const body = trimmed.slice(0, remaining).trimEnd();
  return `${INSTRUMENTAL_DIRECTIVE}${body}`;
}

export function durationSecondsToMs(seconds: number): number {
  return Math.round(seconds * 1000);
}

export function isDurationWithinRange(
  durationMs: number,
  minMs = HAPPYSHRIMP_DEFAULT_DURATION_MIN_MS,
  maxMs = HAPPYSHRIMP_DEFAULT_DURATION_MAX_MS
): boolean {
  return Number.isFinite(durationMs) && durationMs >= minMs && durationMs <= maxMs;
}

export function estimateHappyShrimpCostCny(referenceAudioCount = 0): number {
  return referenceAudioCount > 0
    ? HAPPYSHRIMP_COST_CNY_PER_REFERENCE_SONG
    : HAPPYSHRIMP_COST_CNY_PER_SONG;
}

function normalizeProviderErrorCode(httpStatus: number, providerCode?: string): string {
  const code = providerCode ?? "";
  if (
    code === "INSUFFICIENT_BALANCE_FOR_POSTPAY_ORDER" ||
    code.includes("Arrearage") ||
    code.includes("Balance")
  ) {
    return "insufficient_balance";
  }
  if (code === "InvalidApiKey" || code.includes("Unauthorized")) return "invalid_api_key";
  if (code.startsWith("Throttling") || httpStatus === 429) return "rate_limited";
  if (code === "InvalidParameter" || httpStatus === 400) return "invalid_request";
  if (httpStatus === 401 || httpStatus === 403 || code === "AccessDenied") {
    return "provider_forbidden";
  }
  if (httpStatus >= 500) return "provider_unavailable";
  return "provider_error";
}

const PROVIDER_TASK_ID_MAX_LEN = 128;
const PROVIDER_REQUEST_ID_MAX_LEN = 128;

function readBoundedString(value: unknown, maxLen: number): string | undefined {
  const str = readString(value)?.trim();
  if (!str || str.length > maxLen) return undefined;
  return str;
}

function buildProviderError(
  httpStatus: number,
  body: Record<string, unknown> | null,
  fallbackMessage: string,
  headerRequestId?: string | null
): HappyShrimpError {
  const providerCode = readString(body?.code);
  const providerMessage = readString(body?.message);
  const code = normalizeProviderErrorCode(httpStatus, providerCode);
  const output = isRecord(body?.output) ? body.output : null;
  const providerTaskId =
    readBoundedString(output?.task_id, PROVIDER_TASK_ID_MAX_LEN) ??
    readBoundedString(body?.task_id, PROVIDER_TASK_ID_MAX_LEN);
  const requestId =
    readBoundedString(body?.request_id, PROVIDER_REQUEST_ID_MAX_LEN) ??
    readBoundedString(headerRequestId, PROVIDER_REQUEST_ID_MAX_LEN);
  return new HappyShrimpError({
    code,
    message: providerMessage ? providerMessage.slice(0, 1000) : fallbackMessage,
    httpStatus,
    providerCode,
    retryable: code === "rate_limited" || code === "provider_unavailable",
    ...(providerTaskId ? { providerTaskId } : {}),
    ...(requestId ? { requestId } : {}),
  });
}

async function requestJson(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  fallbackMessage: string
): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetchImpl(url, init);
  } catch (error) {
    throw new HappyShrimpError({
      code: "provider_unreachable",
      message: error instanceof Error ? error.message : "HappyShrimp request failed",
      retryable: true,
    });
  }

  let raw = "";
  try {
    raw = await response.text();
  } catch {
    raw = "";
  }

  let parsed: unknown = null;
  if (raw) {
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = null;
    }
  }
  const body = isRecord(parsed) ? parsed : null;

  if (!response.ok) {
    throw buildProviderError(
      response.status,
      body,
      fallbackMessage,
      response.headers.get("x-request-id")
    );
  }
  if (!body) {
    throw new HappyShrimpError({
      code: "invalid_response",
      message: fallbackMessage,
      httpStatus: response.status,
    });
  }
  if (readString(body.code)) {
    throw buildProviderError(
      response.status,
      body,
      fallbackMessage,
      response.headers.get("x-request-id")
    );
  }
  return body;
}

function normalizeCustomLyrics(value?: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  const trimmed = String(value).trim();
  if (!trimmed) return undefined;
  if (trimmed.length > HAPPYSHRIMP_LYRICS_MAX_CHARS) {
    throw new HappyShrimpError({
      code: "custom_lyrics_too_long",
      message: `Custom lyrics must be at most ${HAPPYSHRIMP_LYRICS_MAX_CHARS} characters`,
    });
  }
  return trimmed;
}

function normalizeTitle(title?: string): string | undefined {
  if (title === undefined) return undefined;
  const trimmed = title.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > HAPPYSHRIMP_TITLE_MAX_CHARS) {
    throw new HappyShrimpError({
      code: "invalid_title",
      message: `Title must be at most ${HAPPYSHRIMP_TITLE_MAX_CHARS} characters`,
    });
  }
  return trimmed;
}

function parseTimedLyrics(value: unknown): HappyShrimpTimedLyric[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const lines: HappyShrimpTimedLyric[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    const text = readString(item.text);
    if (!text) continue;
    lines.push({
      text,
      startMs: readNumber(item.start_ms) ?? 0,
      endMs: readNumber(item.end_ms) ?? 0,
      confidence: readNumber(item.confidence),
      estimated: typeof item.estimated === "boolean" ? item.estimated : undefined,
    });
  }
  return lines;
}

export function createHappyShrimpClient(
  config: HappyShrimpConfig,
  fetchImpl: typeof fetch = fetch
): HappyShrimpClient {
  const override = config.baseUrl?.trim().replace(/\/+$/, "");
  const baseUrl = override || happyShrimpBaseUrl(config.workspaceId);
  const authHeaders = {
    Authorization: `Bearer ${config.apiKey}`,
  };

  return {
    async createTask(input: HappyShrimpCreateTaskInput): Promise<HappyShrimpCreateTaskResult> {
      const prompt = buildHappyShrimpPrompt(input.prompt, input.makeInstrumental);
      const title = normalizeTitle(input.title);
      const lyrics = normalizeCustomLyrics(input.customLyrics);
      if (input.makeInstrumental && lyrics) {
        throw new HappyShrimpError({
          code: "custom_lyrics_instrumental",
          message: "Instrumental generation cannot include custom lyrics",
        });
      }
      const payload = {
        model: HAPPYSHRIMP_MODEL,
        input: {
          prompt,
          ...(title ? { title } : {}),
          ...(lyrics ? { lyrics } : {}),
        },
        parameters: {
          enable_aigc_watermark: input.enableAigcWatermark ?? false,
        },
      };

      const body = await requestJson(
        fetchImpl,
        `${baseUrl}${HAPPYSHRIMP_CREATE_PATH}`,
        {
          method: "POST",
          headers: {
            ...authHeaders,
            "Content-Type": "application/json",
            "X-DashScope-Async": "enable",
          },
          body: JSON.stringify(payload),
          cache: "no-store",
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        },
        "HappyShrimp create task failed"
      );

      const output = isRecord(body.output) ? body.output : null;
      const taskId = readString(output?.task_id);
      if (!taskId) {
        throw new HappyShrimpError({
          code: "invalid_response",
          message: "HappyShrimp response is missing output.task_id",
        });
      }

      return {
        taskId,
        status: normalizeHappyShrimpStatus(output?.task_status),
        requestId: readString(body.request_id),
      };
    },

    async getTask(taskId: string): Promise<HappyShrimpTaskResult> {
      const normalizedTaskId = taskId.trim();
      if (!normalizedTaskId) {
        throw new HappyShrimpError({
          code: "invalid_task_id",
          message: "Task id is required",
        });
      }

      const body = await requestJson(
        fetchImpl,
        `${baseUrl}${HAPPYSHRIMP_TASKS_PATH}/${encodeURIComponent(normalizedTaskId)}`,
        {
          method: "GET",
          headers: authHeaders,
          cache: "no-store",
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        },
        "HappyShrimp task query failed"
      );

      const output = isRecord(body.output) ? body.output : null;
      if (!output) {
        throw new HappyShrimpError({
          code: "invalid_response",
          message: "HappyShrimp response is missing output",
        });
      }
      const usage = isRecord(body.usage) ? body.usage : null;

      return {
        taskId: readString(output.task_id) ?? normalizedTaskId,
        status: normalizeHappyShrimpStatus(output.task_status),
        code: readString(output.code),
        message: readString(output.message),
        audioUrl: readString(output.audio_url),
        rawAudioUrl: readString(output.raw_audio_url),
        title: readString(output.title),
        lyrics: readString(output.lyrics),
        timedLyrics: parseTimedLyrics(output.timed_lyrics),
        submitTime: readString(output.submit_time),
        scheduledTime: readString(output.scheduled_time),
        endTime: readString(output.end_time),
        durationSeconds: readNumber(usage?.output_audio_duration),
        songCount: readNumber(usage?.song_count),
        refAudioCount: readNumber(usage?.ref_audio_count),
        requestId: readString(body.request_id),
      };
    },

    async cancelTask(taskId: string): Promise<void> {
      const normalizedTaskId = taskId.trim();
      if (!normalizedTaskId) {
        throw new HappyShrimpError({
          code: "invalid_task_id",
          message: "Task id is required",
        });
      }
      await requestJson(
        fetchImpl,
        `${baseUrl}${HAPPYSHRIMP_TASKS_PATH}/${encodeURIComponent(normalizedTaskId)}/cancel`,
        {
          method: "POST",
          headers: authHeaders,
          cache: "no-store",
          signal: AbortSignal.timeout(CANCEL_TASK_TIMEOUT_MS),
        },
        "HappyShrimp task cancel failed"
      );
    },
  };
}

/** Convenience helper for server routes and scripts; reads credentials from env only. */
export function createHappyShrimpTask(
  input: HappyShrimpCreateTaskInput,
  options: { env?: HappyShrimpEnv; fetchImpl?: typeof fetch } = {}
): Promise<HappyShrimpCreateTaskResult> {
  const client = createHappyShrimpClient(
    getHappyShrimpConfig(options.env ?? process.env),
    options.fetchImpl
  );
  return client.createTask(input);
}

/** Convenience helper for server routes and scripts; reads credentials from env only. */
export function getHappyShrimpTask(
  taskId: string,
  options: { env?: HappyShrimpEnv; fetchImpl?: typeof fetch } = {}
): Promise<HappyShrimpTaskResult> {
  const client = createHappyShrimpClient(
    getHappyShrimpConfig(options.env ?? process.env),
    options.fetchImpl
  );
  return client.getTask(taskId);
}