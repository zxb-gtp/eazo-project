import { randomUUID } from "node:crypto";
import type {
  GenerationJob,
  GenerationJobStatus,
  GenerationTimedLyric,
} from "@/lib/db/schema/generation-jobs";
import type { generationJobs } from "@/lib/db/schema/generation-jobs";
import {
  HAPPYSHRIMP_DEFAULT_DURATION_MAX_MS,
  HAPPYSHRIMP_DEFAULT_DURATION_MIN_MS,
  HAPPYSHRIMP_MAX_ATTEMPTS,
  HAPPYSHRIMP_MODEL,
  HAPPYSHRIMP_PROMPT_MAX_CHARS,
  HAPPYSHRIMP_REGION,
  HappyShrimpError,
  estimateHappyShrimpCostCny,
  isDurationWithinRange,
  mapProviderStatusToJobStatus,
  type HappyShrimpClient,
  type HappyShrimpProviderStatus,
  type HappyShrimpTaskResult,
} from "./happyshrimp";
import {
  DEFAULT_SIGNED_URL_TTL_SEC,
  storageKeyForGeneration,
  type AudioStorage,
} from "./audio-storage";
import { parseAudioDurationMs, type AudioFormat } from "./audio-duration";
import { sanitizeLyrics, sanitizeTimedLyrics } from "./lyrics";
import {
  CUSTOM_LYRICS_MAX_INPUT_CHARS,
  USER_LYRICS_MAX_LINES,
  resolveCustomLyricResult,
  validateConfirmedLyrics,
} from "./user-lyrics";
import { buildDurationRetryPrompt, buildInitialDurationPrompt } from "./duration-prompt";
import { SignedUrlCache } from "./signed-url-cache";
import { ProviderCircuitBreaker, type CircuitBreaker } from "./provider-circuit-breaker";
import {
  createCostAlertNotifier,
  evaluateDailyCostAlert,
  shanghaiDateKey,
  type CostAlertNotifier,
  type GenerationCostAggregate,
} from "./cost-monitor";
import {
  createUserNotifier,
  type FinishedGenerationStatus,
  type UserNotifier,
} from "@/lib/notifications/user-notifier";

export type NewGenerationJob = typeof generationJobs.$inferInsert;

export type ReserveGenerationOutcome =
  | { outcome: "reserved"; job: GenerationJob }
  | { outcome: "reused"; job: GenerationJob }
  | { outcome: "limit_reached" }
  | { outcome: "too_many_active" };

/**
 * Error code stamped on `canceled` jobs after the owner explicitly abandons an
 * unconfirmed submission to reclaim today's quota slot. Doubles as the audit
 * marker for counting daily abandon refunds (via `completedAt`) without a schema change.
 */
export const ABANDONED_UNCERTAIN_ERROR_CODE = "USER_ABANDONED_UNCERTAIN";

/**
 * Error codes stamped on `canceled` jobs for user-initiated cancellation:
 * - `USER_CANCELED`: cancels an active (`queued`/`generating`) row and refunds
 *   today's quota (counted for `GENERATION_DAILY_CANCEL_LIMIT` via `completedAt`).
 * - `USER_CANCELED_PRE_SUBMIT`: pre-reservation tombstone inserted when cancel
 *   by `clientRequestId` arrives before the create reservation commits; blocks
 *   the later `reserve` from calling the paid provider and never held quota.
 */
export const USER_CANCELED_ERROR_CODE = "USER_CANCELED";
export const PRE_CANCELED_ERROR_CODE = "USER_CANCELED_PRE_SUBMIT";

export type AbandonGenerationOutcome =
  | { outcome: "abandoned"; job: GenerationJob; abandonsUsed: number }
  | { outcome: "already_abandoned"; job: GenerationJob; abandonsUsed: number }
  | { outcome: "abandon_limit_reached"; job: GenerationJob; abandonsUsed: number }
  | { outcome: "not_abandonable"; job: GenerationJob }
  | { outcome: "not_found" };

export interface CancelGenerationStoreOptions {
  since: Date;
  dailyCancelLimit: number;
  now: Date;
  userCanceledErrorCode: string;
  preCancelErrorCode: string;
  message: string;
}

export type CancelGenerationStoreOutcome =
  | {
      outcome: "canceled";
      job: GenerationJob;
      cancelsUsed: number;
      preCanceled: boolean;
    }
  | {
      outcome: "already_canceled";
      job: GenerationJob;
      cancelsUsed: number;
      preCanceled: boolean;
    }
  | { outcome: "cancel_limit_reached"; job: GenerationJob; cancelsUsed: number }
  | { outcome: "not_cancelable"; job: GenerationJob }
  | { outcome: "not_found" };

export interface GenerationStore {
  findById(id: string): Promise<GenerationJob | undefined>;
  findByClientRequestId(
    userId: string,
    clientRequestId: string
  ): Promise<GenerationJob | undefined>;
  countQuotaUsage(userId: string, since: Date): Promise<number>;
  /**
   * Atomically checks today's quota, the per-user active-job cap and inserts
   * the job row that reserves the quota slot. Must serialize per user (e.g.
   * advisory lock) so concurrent requests cannot both pass the check; returns
   * `reused` when the (user, clientRequestId) pair already exists.
   */
  reserve(
    data: NewGenerationJob,
    quota: { since: Date; dailyLimit: number; maxActivePerUser: number }
  ): Promise<ReserveGenerationOutcome>;
  /**
   * Atomically abandons one owner-scoped `uncertain` job that has no
   * `providerTaskId`, releasing its daily quota by moving it to `canceled`
   * (errorCode = `abandonErrorCode`, `completedAt`/`resultAcknowledgedAt` = `now`).
   * Must use the SAME per-user serialization lock as `reserve` so concurrent
   * abandons and new reservations cannot over-issue quota or over-refund the
   * daily abandon cap. Jobs created before `since` do not consume today's quota
   * and therefore do not spend today's abandon-refund allowance.
   */
  abandon(
    userId: string,
    jobId: string,
    options: {
      since: Date;
      dailyAbandonLimit: number;
      now: Date;
      abandonErrorCode: string;
      message: string;
    }
  ): Promise<AbandonGenerationOutcome>;
  create(data: NewGenerationJob): Promise<GenerationJob>;
  update(id: string, patch: Partial<NewGenerationJob>): Promise<GenerationJob | undefined>;
  /**
   * Atomic conditional update: only writes `patch` when the current row status
   * is in `expectedStatuses`. Returns undefined when the row was concurrently
   * moved out of those statuses (e.g. owner canceled mid-poll) so callers never
   * overwrite a terminal state.
   */
  updateIfStatus(
    id: string,
    expectedStatuses: readonly GenerationJobStatus[],
    patch: Partial<NewGenerationJob>
  ): Promise<GenerationJob | undefined>;
  /**
   * Atomically cancels an owner-scoped active (`queued`/`generating`) job under
   * the SAME per-user serialization lock as `reserve` and `abandon`, moving it
   * to `canceled` (releasing quota and active concurrency). Only jobs created
   * since `since` consume the daily cancel-refund budget. When only
   * `clientRequestId` is given and no row exists yet, inserts a pre-canceled
   * tombstone (`preCancelErrorCode`) so a subsequent `reserve` with that key
   * reuses it without calling the paid provider. Already-`canceled` rows are
   * idempotent and never spend refund budget.
   */
  cancel(
    userId: string,
    target: { jobId?: string; clientRequestId?: string },
    options: CancelGenerationStoreOptions
  ): Promise<CancelGenerationStoreOutcome>;
  /** Active jobs (`queued` / `generating`) the sweeper may advance, oldest first. */
  listSweepable(limit: number): Promise<GenerationJob[]>;
  /** Completed (succeeded/failed/canceled) jobs whose result the owner has not acknowledged. */
  listPendingResults(userId: string, limit: number): Promise<GenerationJob[]>;
  /** Marks completed jobs acknowledged for their owner; returns rows updated. */
  acknowledgeResults(userId: string, jobIds: string[], acknowledgedAt: Date): Promise<number>;
  /** Optional: aggregate jobs created since `since` for daily cost alerting. */
  costSummarySince?(since: Date): Promise<GenerationCostAggregate>;
  /**
   * Atomic CAS that increments `durationRetryCount` from `expectedRetryCount` to `+1`
   * only while the job is still active (`queued`/`generating`, not completed).
   * Ensures concurrent polls can never submit duplicate paid duration-retry tasks.
   */
  claimDurationRetry?(
    id: string,
    expectedRetryCount: number,
    patch: Partial<NewGenerationJob>
  ): Promise<GenerationJob | undefined>;
  /** Counts active upstream-bound jobs (excluding `excludeJobId`) for global concurrency throttling. */
  countProviderInFlight?(excludeJobId?: string): Promise<number>;
}

export class GenerationServiceError extends Error {
  readonly code: string;
  readonly httpStatus: number;

  constructor(code: string, httpStatus: number, message: string) {
    super(message);
    this.name = "GenerationServiceError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export interface GenerationRuntimeConfig {
  dailyLimit: number;
  /** Maximum queued/generating jobs a single user may have at once. */
  maxActivePerUser: number;
  softTimeoutMs: number;
  absoluteTimeoutMs: number;
  pollFailureThreshold: number;
  pollMinIntervalMs: number;
  downloadMaxBytes: number;
  /** Alert-only daily cost reference (CNY); never blocks requests. */
  dailyBudgetCny: number;
  costAlertRatio: number;
  finalizeRetryAlertThreshold: number;
  /** After this many consecutive finalize failures the job fails instead of retrying forever. */
  finalizeMaxAttempts: number;
  /** Consecutive provider-level create failures that open the circuit breaker. */
  breakerFailureThreshold: number;
  /** How long the create circuit stays open before a single half-open probe. */
  breakerCooldownMs: number;
  /** Base delay for exponential backoff between retryable create attempts (0 disables). */
  createRetryBaseDelayMs: number;
  /** A reserved job still without a provider task id after this delay becomes uncertain. */
  submitStaleMs: number;
  /** Maximum active jobs advanced by one sweeper run. */
  sweepBatchSize: number;
  /** Minimum gap between two post-request sweeps on one server instance. */
  sweepMinIntervalMs: number;
  /** Max number of today's `uncertain` submissions a user may abandon to refund quota per day (0 disables). */
  dailyAbandonLimit: number;
  /**
   * Max number of today's active jobs a user may cancel to refund quota per day
   * (default 3, 0 disables cancel-refund). Bounds paid create volume to at most
   * `dailyLimit + dailyCancelLimit` per day even under create→cancel loops.
   */
  dailyCancelLimit?: number;
  /** Max automatic paid duration re-submissions per job (default 1 per PRD US-1; 0 disables). */
  maxDurationRetries?: number;
  /** Max other upstream-bound jobs allowed before deferring a duration retry (default 4, below official limit 5). */
  globalConcurrencyLimit?: number;
  /** Append 45–60s target duration guidance to style prompt (default true). */
  durationPromptEnabled?: boolean;
  /** Append audible spoken AIGC watermark tail ("当前内容由AI生成") via provider param (default false). */
  aigcWatermarkEnabled?: boolean;
}

function readPositiveInt(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number
): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.round(parsed)));
}

function readPositiveFloat(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number
): number {
  if ((raw ?? "").trim() === "") return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

export function getGenerationRuntimeConfig(
  env: Record<string, string | undefined> = process.env
): GenerationRuntimeConfig {
  return {
    dailyLimit: readPositiveInt(env.GENERATION_DAILY_LIMIT, 3, 1, 100),
    maxActivePerUser: readPositiveInt(env.GENERATION_MAX_ACTIVE_PER_USER, 2, 1, 100),
    softTimeoutMs: readPositiveInt(env.GENERATION_SOFT_TIMEOUT_MS, 120_000, 1_000, 3_600_000),
    absoluteTimeoutMs: readPositiveInt(
      env.GENERATION_ABSOLUTE_TIMEOUT_MS,
      600_000,
      5_000,
      86_400_000
    ),
    pollFailureThreshold: readPositiveInt(env.GENERATION_POLL_FAILURE_THRESHOLD, 3, 1, 20),
    pollMinIntervalMs: readPositiveInt(env.GENERATION_POLL_MIN_INTERVAL_MS, 1_500, 0, 60_000),
    downloadMaxBytes: readPositiveInt(
      env.GENERATION_AUDIO_MAX_BYTES,
      20 * 1024 * 1024,
      100_000,
      100 * 1024 * 1024
    ),
    dailyBudgetCny: readPositiveFloat(env.GENERATION_DAILY_BUDGET_CNY, 50, 0.01, 1_000_000),
    costAlertRatio: readPositiveFloat(env.GENERATION_COST_ALERT_RATIO, 0.8, 0.05, 1),
    finalizeRetryAlertThreshold: readPositiveInt(
      env.GENERATION_FINALIZE_RETRY_ALERT_THRESHOLD,
      3,
      1,
      100
    ),
    finalizeMaxAttempts: readPositiveInt(env.GENERATION_FINALIZE_MAX_ATTEMPTS, 5, 1, 100),
    breakerFailureThreshold: readPositiveInt(
      env.GENERATION_BREAKER_FAILURE_THRESHOLD,
      5,
      1,
      100
    ),
    breakerCooldownMs: readPositiveInt(
      env.GENERATION_BREAKER_COOLDOWN_MS,
      300_000,
      1_000,
      3_600_000
    ),
    createRetryBaseDelayMs: readPositiveInt(
      env.GENERATION_CREATE_RETRY_BASE_DELAY_MS,
      500,
      0,
      10_000
    ),
    submitStaleMs: readPositiveInt(env.GENERATION_SUBMIT_STALE_MS, 120_000, 1_000, 3_600_000),
    sweepBatchSize: readPositiveInt(env.GENERATION_SWEEP_BATCH_SIZE, 20, 1, 100),
    sweepMinIntervalMs: readPositiveInt(
      env.GENERATION_SWEEP_MIN_INTERVAL_MS,
      60_000,
      1_000,
      3_600_000
    ),
    dailyAbandonLimit: readPositiveInt(env.GENERATION_DAILY_ABANDON_LIMIT, 2, 0, 50),
    dailyCancelLimit: readPositiveInt(env.GENERATION_DAILY_CANCEL_LIMIT, 3, 0, 50),
    maxDurationRetries: readPositiveInt(env.GENERATION_DURATION_RETRY_MAX, 1, 0, 2),
    globalConcurrencyLimit: readPositiveInt(env.GENERATION_GLOBAL_CONCURRENCY_LIMIT, 4, 1, 4),
    durationPromptEnabled: env.GENERATION_DURATION_PROMPT_ENABLED !== "0",
    aigcWatermarkEnabled: env.GENERATION_AIGC_WATERMARK === "1",
  };
}

/** Start of the current calendar day in Asia/Shanghai (UTC+8, no DST). */
export function startOfShanghaiDay(nowMs: number): Date {
  const shifted = new Date(nowMs + 8 * 3_600_000);
  const start = Date.UTC(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth(),
    shifted.getUTCDate()
  );
  return new Date(start - 8 * 3_600_000);
}

function truncate(value: string | null | undefined, max: number): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.length > max ? trimmed.slice(0, max) : trimmed;
}

function normalizeTaskFailureCode(code?: string, message?: string): string {
  const combined = `${code ?? ""} ${message ?? ""}`;
  if (/INSUFFICIENT_BALANCE|Arrearage|Balance/i.test(combined)) return "insufficient_balance";
  if (/Throttling|rate.?limit/i.test(combined)) return "rate_limited";
  if (/InvalidApiKey|Unauthorized/i.test(combined)) return "invalid_api_key";
  return "provider_failed";
}

function isUncertainCreateError(error: HappyShrimpError): boolean {
  // HTTP 5xx is uncertain too: the provider may have accepted the task before
  // returning 5xx, so we never auto-retry and risk duplicate provider charges.
  return (
    error.code === "provider_unreachable" ||
    error.code === "invalid_response" ||
    error.code === "provider_unavailable"
  );
}

function isRetryableCreateError(error: HappyShrimpError): boolean {
  // Only explicit rate-limit responses auto-retry (with backoff). HTTP 5xx and
  // network/parse failures are uncertain and never auto-retry.
  return error.retryable && error.code === "rate_limited";
}

/** Provider-level failures that count toward opening the create circuit breaker. */
function isProviderCircuitFailure(error: HappyShrimpError): boolean {
  return (
    error.code === "provider_unavailable" ||
    error.code === "provider_unreachable" ||
    error.code === "rate_limited"
  );
}

/**
 * Persists the provider `request_id` at the FRONT of errorMessage so both DB
 * forensics and `toPublicJob`'s 240-char preview keep the support trace id even
 * when the upstream error message is very long.
 */
function formatCreateErrorMessage(error: HappyShrimpError): string | null {
  const prefix = error.requestId ? `[request_id: ${error.requestId}] ` : "";
  return truncate(`${prefix}${error.message}`, 1000);
}

/**
 * Exponential backoff before the next create retry. `attempt` is the number of
 * the attempt that just failed (1-based); a zero base disables waiting.
 */
export function createRetryDelayMs(attempt: number, baseDelayMs: number): number {
  if (baseDelayMs <= 0 || attempt < 1) return 0;
  return Math.min(baseDelayMs * 2 ** Math.max(0, attempt - 1), 60_000);
}

const ACTIVE_JOB_STATUSES: ReadonlySet<string> = new Set(["queued", "generating"]);
const TERMINAL_JOB_STATUSES: ReadonlySet<string> = new Set([
  "succeeded",
  "failed",
  "canceled",
]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface PublicGenerationJob {
  id: string;
  status: GenerationJobStatus;
  prompt: string;
  makeInstrumental: boolean;
  aigcWatermarkEnabled: boolean;
  requestedDurationMinMs: number;
  requestedDurationMaxMs: number;
  actualDurationMs: number | null;
  attemptCount: number;
  errorCode: string | null;
  errorMessage: string | null;
  lyrics: string | null;
  timedLyrics: GenerationTimedLyric[] | null;
  customLyrics: string | null;
  lyricSource: "user" | "ai" | null;
  elapsedMs: number;
  softTimeoutReached: boolean;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface GenerationQuota {
  limit: number;
  used: number;
  remaining: number;
}

export interface SweepSummary {
  scanned: number;
  succeeded: number;
  failed: number;
  canceled: number;
  uncertain: number;
  active: number;
  errors: number;
}

export interface GenerationDeps {
  store: GenerationStore;
  /** Null for read-only paths (pending results / acknowledge) that never call the provider. */
  client: HappyShrimpClient | null;
  storage: AudioStorage | null;
  now?: () => number;
  fetchAudio?: typeof fetch;
  config?: Partial<GenerationRuntimeConfig>;
  alertNotifier?: CostAlertNotifier;
  userNotifier?: UserNotifier;
  signedUrlCache?: SignedUrlCache;
  /** Shared across service instances on one server process to actually trip the circuit. */
  providerBreaker?: CircuitBreaker;
  /** Injectable retry delay for tests; defaults to setTimeout. */
  sleep?: (ms: number) => Promise<void>;
}

type SubmitCreateTaskResult =
  | { ok: true; taskId: string; status: HappyShrimpProviderStatus; attempts: number }
  | { ok: false; error: HappyShrimpError; attempts: number };

interface InvalidAudioCheck {
  code: string;
  message: string;
  actualDurationMs: number | null;
}

export class GenerationService {
  private readonly store: GenerationStore;
  private readonly client: HappyShrimpClient | null;
  private readonly storage: AudioStorage | null;
  private readonly now: () => number;
  private readonly fetchAudio: typeof fetch;
  private readonly config: GenerationRuntimeConfig;
  private readonly alertNotifier: CostAlertNotifier;
  private readonly userNotifier: UserNotifier;
  private readonly signedUrlCache: SignedUrlCache;
  private readonly providerBreaker: CircuitBreaker;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(deps: GenerationDeps) {
    this.store = deps.store;
    this.client = deps.client;
    this.storage = deps.storage;
    this.now = deps.now ?? (() => Date.now());
    this.fetchAudio = deps.fetchAudio ?? fetch;
    this.config = { ...getGenerationRuntimeConfig(process.env), ...deps.config };
    this.alertNotifier = deps.alertNotifier ?? createCostAlertNotifier();
    this.userNotifier = deps.userNotifier ?? createUserNotifier();
    this.signedUrlCache = deps.signedUrlCache ?? new SignedUrlCache({ now: this.now });
    this.providerBreaker =
      deps.providerBreaker ??
      new ProviderCircuitBreaker({
        failureThreshold: this.config.breakerFailureThreshold,
        cooldownMs: this.config.breakerCooldownMs,
      });
    this.sleep =
      deps.sleep ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  }

  async getQuota(userId: string): Promise<GenerationQuota> {
    const used = await this.store.countQuotaUsage(userId, startOfShanghaiDay(this.now()));
    return {
      limit: this.config.dailyLimit,
      used,
      remaining: Math.max(0, this.config.dailyLimit - used),
    };
  }

  async createJob(input: {
    userId: string;
    prompt: string;
    makeInstrumental: boolean;
    customLyrics?: string | null;
    lyricSource?: "user" | "ai" | null;
    requireConfirmedLyrics?: boolean;
    clientRequestId?: string | null;
  }): Promise<{ job: GenerationJob; reused: boolean }> {
    const prompt = input.prompt.trim();
    if (!prompt) {
      throw new GenerationServiceError("invalid_prompt", 400, "Prompt is required");
    }
    if (prompt.length > HAPPYSHRIMP_PROMPT_MAX_CHARS) {
      throw new GenerationServiceError(
        "prompt_too_long",
        400,
        `Prompt must be at most ${HAPPYSHRIMP_PROMPT_MAX_CHARS} characters`
      );
    }
    const rawRequestId = input.clientRequestId?.trim() ?? "";
    if (rawRequestId.length > 128) {
      throw new GenerationServiceError(
        "invalid_client_request_id",
        400,
        "clientRequestId must be at most 128 characters"
      );
    }
    // Validate custom lyrics BEFORE reserving quota or calling the paid provider.
    // Lyrics are sent via HappyShrimp native `input.lyrics` (independent of the 500-char style prompt budget).
    let customLyricsText: string | null = null;
    const providerPrompt = (this.config.durationPromptEnabled ?? true)
      ? buildInitialDurationPrompt(prompt, HAPPYSHRIMP_DEFAULT_DURATION_MIN_MS, HAPPYSHRIMP_DEFAULT_DURATION_MAX_MS)
      : prompt;
    if (input.customLyrics !== undefined && input.customLyrics !== null) {
      if (input.makeInstrumental) {
        throw new GenerationServiceError(
          "custom_lyrics_instrumental",
          400,
          "Instrumental generation cannot include custom lyrics"
        );
      }
      const validated = validateConfirmedLyrics(input.customLyrics);
      if (!validated.ok) {
        const message =
          validated.error === "custom_lyrics_too_long"
            ? `Confirmed lyrics must be at most ${CUSTOM_LYRICS_MAX_INPUT_CHARS} characters`
            : validated.error === "custom_lyrics_too_many_lines"
              ? `Confirmed lyrics must have at most ${USER_LYRICS_MAX_LINES} lines (never auto-truncated)`
              : "Confirmed lyrics must contain at least one non-empty lyric line";
        throw new GenerationServiceError(validated.error, 400, message);
      }
      customLyricsText = validated.text;
    }
    if (!input.makeInstrumental && input.requireConfirmedLyrics && !customLyricsText) {
      throw new GenerationServiceError(
        "lyrics_required",
        400,
        "Vocal generation requires confirmed non-empty lyrics"
      );
    }
    const lyricSource = input.makeInstrumental
      ? null
      : input.lyricSource === "user" || input.lyricSource === "ai"
        ? input.lyricSource
        : customLyricsText
          ? "user"
          : "ai";
    if (!this.storage) {
      throw new GenerationServiceError(
        "storage_not_configured",
        503,
        "Private audio storage is not configured"
      );
    }
    this.requireClient();
    const clientRequestId = rawRequestId || `srv-${randomUUID()}`;

    const nowMs = this.now();
    const nowDate = new Date(nowMs);
    // Atomic quota reservation: the job row exists (and counts toward today's
    // quota) before any paid provider call, so concurrent requests cannot
    // over-issue provider tasks.
    const reserved = await this.store.reserve(
      {
        userId: input.userId,
        clientRequestId,
        status: "queued",
        provider: "happyshrimp",
        model: HAPPYSHRIMP_MODEL,
        providerRegion: HAPPYSHRIMP_REGION,
        providerTaskId: null,
        providerStatus: null,
        prompt,
        makeInstrumental: input.makeInstrumental,
        customLyrics: customLyricsText,
        lyricSource,
        aigcWatermarkEnabled: this.config.aigcWatermarkEnabled ?? false,
        requestedDurationMinMs: HAPPYSHRIMP_DEFAULT_DURATION_MIN_MS,
        requestedDurationMaxMs: HAPPYSHRIMP_DEFAULT_DURATION_MAX_MS,
        attemptCount: 0,
        costEstimate: 0,
        consecutivePollFailures: 0,
        durationRetryCount: 0,
        createdAt: nowDate,
        updatedAt: nowDate,
        completedAt: null,
      },
      {
        since: startOfShanghaiDay(nowMs),
        dailyLimit: this.config.dailyLimit,
        maxActivePerUser: this.config.maxActivePerUser,
      }
    );
    if (reserved.outcome === "reused") return { job: reserved.job, reused: true };
    if (reserved.outcome === "limit_reached") {
      throw new GenerationServiceError(
        "daily_limit_reached",
        429,
        "Daily generation limit reached"
      );
    }
    if (reserved.outcome === "too_many_active") {
      throw new GenerationServiceError(
        "too_many_active_jobs",
        429,
        "Too many generations in progress for this user"
      );
    }
    const job = reserved.job;

    const submitted = await this.submitCreateTask(
      providerPrompt,
      input.makeInstrumental,
      customLyricsText,
      job.aigcWatermarkEnabled
    );
    if (submitted.ok) {
      const providerStatus = submitted.status;
      const mapped = mapProviderStatusToJobStatus(providerStatus);
      // `succeeded` is only persisted after audio is downloaded, validated and stored.
      const status: GenerationJobStatus = mapped === "succeeded" ? "generating" : mapped;
      const updated = await this.updateJob(
        job,
        {
          status,
          providerTaskId: submitted.taskId,
          providerStatus,
          attemptCount: submitted.attempts,
          costEstimate: estimateHappyShrimpCostCny(0),
          completedAt: status === "failed" || status === "canceled" ? nowDate : null,
        },
        { notify: false }
      );
      void this.maybeNotifyDailyCostThreshold(nowMs);
      if (updated.status === "canceled" && status !== "canceled") {
        // Owner canceled while createTask was in flight: keep canceled state,
        // record task id for audit and best-effort cancel the orphan task.
        const withAudit = await this.recordOrphanProviderTaskAudit(job.id, {
          providerTaskId: submitted.taskId,
          providerStatus,
          attemptCount: submitted.attempts,
        });
        return { job: withAudit ?? updated, reused: false };
      }
      return { job: updated, reused: false };
    }

    const error = submitted.error;
    const uncertain = isUncertainCreateError(error);
    const status: GenerationJobStatus = uncertain ? "uncertain" : "failed";
    const failedJob = await this.updateJob(
      job,
      {
        status,
        providerStatus: uncertain ? "UNKNOWN" : "FAILED",
        attemptCount: submitted.attempts,
        errorCode: uncertain ? "PROVIDER_CREATE_UNCERTAIN" : error.code,
        errorMessage: formatCreateErrorMessage(error),
        completedAt: uncertain ? null : nowDate,
      },
      { notify: false }
    );
    if (error.code === "insufficient_balance") {
      this.notifyInsufficientBalanceOnce(input.userId, "create", failedJob.id, error.message);
    }
    return { job: failedJob, reused: false };
  }

  private requireClient(): HappyShrimpClient {
    if (!this.client) {
      throw new GenerationServiceError(
        "provider_not_configured",
        503,
        "AI generation provider is not configured"
      );
    }
    return this.client;
  }

  private async submitCreateTask(
    prompt: string,
    makeInstrumental: boolean,
    customLyrics?: string | null,
    enableAigcWatermark = false
  ): Promise<SubmitCreateTaskResult> {
    const client = this.requireClient();
    const acquiredAt = this.now();
    if (!(await this.providerBreaker.tryAcquire(acquiredAt))) {
      return {
        ok: false,
        error: new HappyShrimpError({
          code: "provider_circuit_open",
          message:
            "AI provider is temporarily unavailable after repeated failures; try again later",
        }),
        attempts: 0,
      };
    }
    let attempts = 0;
    let lastError: unknown = null;
    while (attempts < HAPPYSHRIMP_MAX_ATTEMPTS) {
      attempts += 1;
      try {
        const result = await client.createTask({
          prompt,
          makeInstrumental,
          enableAigcWatermark,
          ...(customLyrics ? { customLyrics } : {}),
        });
        await this.providerBreaker.recordSuccess(this.now());
        return { ok: true, taskId: result.taskId, status: result.status, attempts };
      } catch (error) {
        lastError = error;
        if (
          error instanceof HappyShrimpError &&
          error.providerTaskId &&
          isUncertainCreateError(error)
        ) {
          // Non-2xx (e.g. HTTP 5xx) response still carried a usable task_id: the
          // provider already accepted the task. Attach to it and poll via getTask
          // instead of marking uncertain or re-submitting a second paid task.
          await this.providerBreaker.recordSuccess(this.now());
          return { ok: true, taskId: error.providerTaskId, status: "PENDING", attempts };
        }
        if (error instanceof HappyShrimpError && isProviderCircuitFailure(error)) {
          await this.providerBreaker.recordFailure(this.now());
        } else {
          // Provider answered (request-level error) or failed in a non-circuit way.
          await this.providerBreaker.recordSuccess(this.now());
        }
        if (
          attempts < HAPPYSHRIMP_MAX_ATTEMPTS &&
          error instanceof HappyShrimpError &&
          isRetryableCreateError(error) &&
          !(await this.providerBreaker.isBlocked(this.now()))
        ) {
          const delayMs = createRetryDelayMs(attempts, this.config.createRetryBaseDelayMs);
          if (delayMs > 0) await this.sleep(delayMs);
          continue;
        }
        break;
      }
    }
    const error =
      lastError instanceof HappyShrimpError
        ? lastError
        : new HappyShrimpError({
            code: "provider_error",
            message: lastError instanceof Error ? lastError.message : "Generation failed",
          });
    return { ok: false, error, attempts };
  }

  async getJob(
    userId: string,
    jobId: string,
    options: { resume?: boolean } = {}
  ): Promise<GenerationJob> {
    const job = await this.store.findById(jobId);
    if (!job || job.userId !== userId) {
      throw new GenerationServiceError("not_found", 404, "Generation job not found");
    }
    if (
      job.status === "uncertain" &&
      options.resume &&
      job.providerTaskId &&
      job.errorCode !== "PROVIDER_CREATE_UNCERTAIN"
    ) {
      const resumed = await this.store.updateIfStatus(job.id, ["uncertain"], {
        status: "generating",
        errorCode: null,
        errorMessage: null,
      });
      const next = resumed ?? (await this.store.findById(job.id));
      return next ? this.syncJob(next) : job;
    }
    return this.syncJob(job);
  }

  async getAudioUrl(
    userId: string,
    jobId: string
  ): Promise<{ url: string; expiresInSec: number }> {
    const job = await this.store.findById(jobId);
    if (!job || job.userId !== userId) {
      throw new GenerationServiceError("not_found", 404, "Generation job not found");
    }
    if (job.status !== "succeeded" || !job.audioStorageKey) {
      throw new GenerationServiceError("audio_not_ready", 409, "Generated audio is not ready");
    }
    if (!this.storage) {
      throw new GenerationServiceError(
        "storage_not_configured",
        503,
        "Private audio storage is not configured"
      );
    }
    const storage = this.storage;
    const storageKey = job.audioStorageKey;
    const expiresInSec = DEFAULT_SIGNED_URL_TTL_SEC;
    const signed = await this.signedUrlCache.getOrCreate(storageKey, expiresInSec, () =>
      storage.getSignedUrl(storageKey, expiresInSec)
    );
    return { url: signed.url, expiresInSec: signed.expiresInSec };
  }

  /**
   * Advances active jobs without a client request (cron / post-request sweep).
   * Jobs run sequentially so a sweep never bursts the provider's concurrency
   * limit; one failing job does not stop the rest of the batch.
   */
  async sweepActiveJobs(options: { limit?: number } = {}): Promise<SweepSummary> {
    const requested = options.limit ?? this.config.sweepBatchSize;
    const limit = Math.min(100, Math.max(1, Math.round(requested)));
    const jobs = await this.store.listSweepable(limit);
    const summary: SweepSummary = {
      scanned: jobs.length,
      succeeded: 0,
      failed: 0,
      canceled: 0,
      uncertain: 0,
      active: 0,
      errors: 0,
    };
    for (const job of jobs) {
      try {
        const updated = await this.syncJob(job);
        switch (updated.status) {
          case "succeeded":
            summary.succeeded += 1;
            break;
          case "failed":
            summary.failed += 1;
            break;
          case "canceled":
            summary.canceled += 1;
            break;
          case "uncertain":
            summary.uncertain += 1;
            break;
          default:
            summary.active += 1;
        }
      } catch (error) {
        summary.errors += 1;
        console.error("[generation-sweep] job sync failed", job.id, error);
      }
    }
    return summary;
  }

  async listPendingResults(
    userId: string,
    options: { limit?: number } = {}
  ): Promise<GenerationJob[]> {
    const limit = Math.min(50, Math.max(1, Math.round(options.limit ?? 20)));
    return this.store.listPendingResults(userId, limit);
  }

  async acknowledgeResults(
    userId: string,
    jobIds: string[]
  ): Promise<{ acknowledged: number }> {
    const unique = [...new Set(jobIds.map((id) => id.trim()))]
      .filter((id) => UUID_RE.test(id))
      .slice(0, 50);
    if (unique.length === 0) return { acknowledged: 0 };
    const acknowledged = await this.store.acknowledgeResults(
      userId,
      unique,
      new Date(this.now())
    );
    return { acknowledged };
  }

  /**
   * User-initiated "abandon & refund today's slot" for an unconfirmed submission
   * (`uncertain` without a providerTaskId). Local accounting only: never calls
   * the provider cancel API (unsupported for RUNNING tasks and impossible
   * without a taskId) and never triggers a new task. Enforces the per-user daily
   * refund cap (`GENERATION_DAILY_ABANDON_LIMIT`, Beijing-midnight reset).
   */
  async abandonUncertainJob(
    userId: string,
    jobId: string
  ): Promise<{
    job: GenerationJob;
    alreadyAbandoned: boolean;
    abandonLimit: number;
    abandonRemaining: number;
  }> {
    if (!UUID_RE.test(jobId)) {
      throw new GenerationServiceError("not_found", 404, "Generation job not found");
    }
    const nowDate = new Date(this.now());
    const result = await this.store.abandon(userId, jobId, {
      since: startOfShanghaiDay(this.now()),
      dailyAbandonLimit: this.config.dailyAbandonLimit,
      now: nowDate,
      abandonErrorCode: ABANDONED_UNCERTAIN_ERROR_CODE,
      message: "Abandoned by owner; local daily quota released (provider task status unknown)",
    });
    if (result.outcome === "not_found") {
      throw new GenerationServiceError("not_found", 404, "Generation job not found");
    }
    if (result.outcome === "not_abandonable") {
      throw new GenerationServiceError(
        "job_not_abandonable",
        409,
        "Only an uncertain submission without a provider task id can be abandoned"
      );
    }
    if (result.outcome === "abandon_limit_reached") {
      throw new GenerationServiceError(
        "abandon_limit_reached",
        429,
        "Daily abandon-refund limit reached"
      );
    }
    return {
      job: result.job,
      alreadyAbandoned: result.outcome === "already_abandoned",
      abandonLimit: this.config.dailyAbandonLimit,
      abandonRemaining: Math.max(0, this.config.dailyAbandonLimit - result.abandonsUsed),
    };
  }

  /**
   * User-initiated cancel for active (`queued`/`generating`) jobs. Local state
   * transition first (stops polling/sweeps and releases daily quota + active
   * concurrency slot), then best-effort upstream cancel when a task id is known.
   * Enforces `GENERATION_DAILY_CANCEL_LIMIT` refund budget for today's jobs so
   * create→cancel loops cannot generate unbounded paid upstream tasks.
   * Supports lookup by `jobId` and/or `clientRequestId` (the latter enables
   * canceling before the create response/job id has reached the browser, or
   * pre-canceling a not-yet-reserved clientRequestId via a tombstone).
   */
  async cancelJob(
    userId: string,
    target: { jobId?: string; clientRequestId?: string }
  ): Promise<{
    job: GenerationJob;
    alreadyCanceled: boolean;
    preCanceled: boolean;
    cancelLimit: number;
    cancelRemaining: number;
  }> {
    const jobId = target.jobId?.trim() ?? "";
    if (jobId && !UUID_RE.test(jobId)) {
      throw new GenerationServiceError("not_found", 404, "Generation job not found");
    }
    const clientRequestId = target.clientRequestId?.trim() ?? "";
    if (!jobId && !clientRequestId) {
      throw new GenerationServiceError(
        "invalid_input",
        400,
        "Either jobId or clientRequestId is required"
      );
    }
    if (clientRequestId && (clientRequestId.length < 8 || clientRequestId.length > 128)) {
      throw new GenerationServiceError(
        "invalid_client_request_id",
        400,
        "clientRequestId must be between 8 and 128 characters"
      );
    }

    const nowMs = this.now();
    const nowDate = new Date(nowMs);
    const dailyCancelLimit = this.config.dailyCancelLimit ?? this.config.dailyLimit;
    const result = await this.store.cancel(
      userId,
      {
        ...(jobId ? { jobId } : {}),
        ...(clientRequestId ? { clientRequestId } : {}),
      },
      {
        since: startOfShanghaiDay(nowMs),
        dailyCancelLimit,
        now: nowDate,
        userCanceledErrorCode: USER_CANCELED_ERROR_CODE,
        preCancelErrorCode: PRE_CANCELED_ERROR_CODE,
        message: "Canceled by owner; local daily quota released",
      }
    );

    if (result.outcome === "not_found") {
      throw new GenerationServiceError("not_found", 404, "Generation job not found");
    }
    if (result.outcome === "not_cancelable") {
      throw new GenerationServiceError(
        "job_not_cancelable",
        409,
        "Only queued or generating jobs can be canceled"
      );
    }
    if (result.outcome === "cancel_limit_reached") {
      throw new GenerationServiceError(
        "cancel_limit_reached",
        429,
        "Daily cancel-refund limit reached"
      );
    }

    if (
      result.outcome === "canceled" &&
      !result.preCanceled &&
      result.job.providerTaskId
    ) {
      this.cancelOrphanProviderTask(result.job.providerTaskId);
    }

    return {
      job: result.job,
      alreadyCanceled: result.outcome === "already_canceled",
      preCanceled: result.preCanceled,
      cancelLimit: dailyCancelLimit,
      cancelRemaining: Math.max(0, dailyCancelLimit - result.cancelsUsed),
    };
  }

  private cancelOrphanProviderTask(providerTaskId: string): void {
    const client = this.client;
    if (!client?.cancelTask) return;
    void client.cancelTask(providerTaskId).catch(() => {
      // Best effort only: Bailian cancel is supported solely for PENDING tasks
      // (RUNNING returns 400 UnsupportedOperation). Local cancel already stopped
      // polling, so an uncancellable upstream task simply finishes unobserved.
    });
  }

  private async recordOrphanProviderTaskAudit(
    jobId: string,
    patch: {
      providerTaskId: string;
      providerStatus: HappyShrimpProviderStatus;
      attemptCount: number;
    }
  ): Promise<GenerationJob | undefined> {
    const updated = await this.store.updateIfStatus(jobId, ["canceled"], patch);
    this.cancelOrphanProviderTask(patch.providerTaskId);
    return updated;
  }

  private async syncJob(job: GenerationJob): Promise<GenerationJob> {
    if (!ACTIVE_JOB_STATUSES.has(job.status)) {
      return job;
    }

    const nowMs = this.now();
    const nowDate = new Date(nowMs);
    if (job.providerStatus === "RETRYING") {
      // A duration replacement task has been claimed and is being submitted right now.
      // Never poll/download the OLD providerTaskId from concurrent requests while submission is in flight.
      const sinceClaim = nowMs - (job.lastPolledAt ?? job.updatedAt).getTime();
      if (sinceClaim < this.config.submitStaleMs) {
        return job;
      }
      // Process crashed mid-retry after claim: go uncertain without re-submitting paid work.
      return this.updateJob(job, {
        status: "uncertain",
        providerStatus: "UNKNOWN",
        errorCode: "PROVIDER_SUBMIT_INTERRUPTED",
        errorMessage: "Duration replacement submission did not record a provider task id in time",
        lastPolledAt: nowDate,
      });
    }
    if (nowMs - job.createdAt.getTime() >= this.config.absoluteTimeoutMs) {
      return this.updateJob(job, {
        status: "failed",
        errorCode: "WAIT_TIMEOUT",
        errorMessage: "Generation exceeded the absolute wait limit",
        completedAt: nowDate,
        lastPolledAt: nowDate,
      });
    }

    if (!job.providerTaskId) {
      // Reserved quota slot whose submission never recorded a provider task
      // (e.g. process crash mid-request). Treat as uncertain so quota stays
      // consumed and no automatic replacement task is created.
      if (nowMs - job.createdAt.getTime() >= this.config.submitStaleMs) {
        return this.updateJob(job, {
          status: "uncertain",
          providerStatus: "UNKNOWN",
          errorCode: "PROVIDER_SUBMIT_INTERRUPTED",
          errorMessage: "Generation submission did not record a provider task id",
          lastPolledAt: nowDate,
        });
      }
      return job;
    }
    if (
      job.lastPolledAt &&
      nowMs - job.lastPolledAt.getTime() < this.config.pollMinIntervalMs
    ) {
      return job;
    }

    let result: HappyShrimpTaskResult;
    try {
      result = await this.requireClient().getTask(job.providerTaskId);
    } catch (error) {
      if (error instanceof GenerationServiceError) throw error;
      const failures = job.consecutivePollFailures + 1;
      const message =
        error instanceof Error ? truncate(error.message, 1000) : "Provider query failed";
      if (failures >= this.config.pollFailureThreshold) {
        if (failures === this.config.pollFailureThreshold) {
          void this.alertNotifier
            .notify({
              type: "poll_failure_spike",
              severity: "warning",
              message: `Generation job ${job.id} reached ${failures} consecutive provider query failures and became uncertain`,
              data: {
                jobId: job.id,
                consecutiveFailures: failures,
                providerTaskId: job.providerTaskId,
                errorCode: "PROVIDER_QUERY_FAILED",
              },
            })
            .catch(() => {});
        }
        return this.updateJob(job, {
          status: "uncertain",
          providerStatus: "UNKNOWN",
          consecutivePollFailures: failures,
          errorCode: "PROVIDER_QUERY_FAILED",
          errorMessage: message,
          lastPolledAt: nowDate,
        });
      }
      return this.updateJob(job, {
        consecutivePollFailures: failures,
        lastPolledAt: nowDate,
      });
    }

    switch (result.status) {
      case "PENDING":
      case "RUNNING": {
        return this.updateJob(job, {
          status: mapProviderStatusToJobStatus(result.status),
          providerStatus: result.status,
          consecutivePollFailures: 0,
          lastPolledAt: nowDate,
        });
      }
      case "FAILED":
      case "CANCELED": {
        const message = truncate(
          [result.code, result.message].filter(Boolean).join(": "),
          1000
        );
        const errorCode =
          result.status === "CANCELED"
            ? "provider_canceled"
            : normalizeTaskFailureCode(result.code, result.message);
        if (errorCode === "insufficient_balance") {
          this.notifyInsufficientBalanceOnce(job.userId, "poll", job.id, message ?? "");
        }
        return this.updateJob(job, {
          status: result.status === "CANCELED" ? "canceled" : "failed",
          providerStatus: result.status,
          consecutivePollFailures: 0,
          errorCode,
          errorMessage: message,
          lastPolledAt: nowDate,
          completedAt: nowDate,
        });
      }
      case "UNKNOWN": {
        return this.updateJob(job, {
          status: "uncertain",
          providerStatus: "UNKNOWN",
          consecutivePollFailures: 0,
          errorCode: "PROVIDER_STATUS_UNKNOWN",
          errorMessage: truncate(result.message, 1000),
          lastPolledAt: nowDate,
        });
      }
      case "SUCCEEDED":
        return this.finalizeSucceeded(job, result, nowDate);
    }
  }

  private async finalizeSucceeded(
    job: GenerationJob,
    result: HappyShrimpTaskResult,
    nowDate: Date
  ): Promise<GenerationJob> {
    if (!result.audioUrl) {
      return this.updateJob(job, {
        status: "failed",
        providerStatus: "SUCCEEDED",
        errorCode: "AUDIO_MISSING",
        errorMessage: "Provider reported success without an audio URL",
        lastPolledAt: nowDate,
        completedAt: nowDate,
      });
    }

    let bytes: Uint8Array;
    try {
      const response = await this.fetchAudio(result.audioUrl, {
        method: "GET",
        cache: "no-store",
        signal: AbortSignal.timeout(60_000),
      });
      if (!response.ok) {
        return this.recordTransientAudioFailure(
          job,
          "AUDIO_DOWNLOAD_FAILED",
          `Audio download returned HTTP ${response.status}`,
          nowDate
        );
      }
      const contentLength = Number(response.headers.get("content-length") ?? "");
      if (Number.isFinite(contentLength) && contentLength > this.config.downloadMaxBytes) {
        return this.updateJob(job, {
          status: "failed",
          providerStatus: "SUCCEEDED",
          errorCode: "AUDIO_TOO_LARGE",
          errorMessage: "Generated audio exceeds the size limit",
          lastPolledAt: nowDate,
          completedAt: nowDate,
        });
      }
      const buffer = await response.arrayBuffer();
      bytes = new Uint8Array(buffer);
    } catch (error) {
      return this.recordTransientAudioFailure(
        job,
        "AUDIO_DOWNLOAD_FAILED",
        error instanceof Error ? error.message : "Audio download failed",
        nowDate
      );
    }

    if (bytes.length === 0 || bytes.length > this.config.downloadMaxBytes) {
      return this.updateJob(job, {
        status: "failed",
        providerStatus: "SUCCEEDED",
        errorCode: bytes.length === 0 ? "AUDIO_INVALID" : "AUDIO_TOO_LARGE",
        errorMessage: "Generated audio size is invalid",
        lastPolledAt: nowDate,
        completedAt: nowDate,
      });
    }

    const parsed = parseAudioDurationMs(bytes, result.audioUrl);
    const providerDurationMs =
      typeof result.durationSeconds === "number" &&
      Number.isFinite(result.durationSeconds) &&
      result.durationSeconds > 0
        ? Math.round(result.durationSeconds * 1000)
        : null;
    // HappyShrimp appends an audible AIGC watermark tail (~2.3s) after the song.
    // Validate against provider content duration when present so a 58-59s song
    // is not retried (and billed again) solely because of the appended tail.
    const durationCheckMs = providerDurationMs ?? parsed.durationMs;
    const format: AudioFormat =
      parsed.format ?? (result.audioUrl.toLowerCase().includes(".wav") ? "wav" : "mp3");

    if (!parsed.format) {
      return this.handleInvalidAudio(job, nowDate, {
        code: "AUDIO_FORMAT_UNSUPPORTED",
        message: "Generated audio format could not be identified",
        actualDurationMs: null,
      });
    }
    if (durationCheckMs === null || durationCheckMs <= 0) {
      return this.handleInvalidAudio(job, nowDate, {
        code: "AUDIO_INVALID",
        message: "Generated audio duration could not be determined",
        actualDurationMs: null,
      });
    }
    if (
      !isDurationWithinRange(
        durationCheckMs,
        job.requestedDurationMinMs,
        job.requestedDurationMaxMs
      )
    ) {
      const fileDurationMs = parsed.durationMs;
      return this.handleInvalidAudio(job, nowDate, {
        code: "AUDIO_DURATION_OUT_OF_RANGE",
        message:
          fileDurationMs !== null && fileDurationMs !== durationCheckMs
            ? `Audio duration ${durationCheckMs}ms content (${fileDurationMs}ms file) is outside the accepted range`
            : `Audio duration ${durationCheckMs}ms is outside the accepted range`,
        actualDurationMs: durationCheckMs,
      });
    }
    const playbackDurationMs =
      parsed.durationMs !== null && parsed.durationMs > 0 ? parsed.durationMs : durationCheckMs;

    const storage = this.storage;
    if (!storage) {
      return this.recordTransientAudioFailure(
        job,
        "AUDIO_STORAGE_FAILED",
        "Private audio storage is not configured",
        nowDate
      );
    }
    const storageKey = storageKeyForGeneration(job.id, format);
    try {
      await storage.putObject(
        storageKey,
        bytes,
        format === "wav" ? "audio/wav" : "audio/mpeg"
      );
    } catch (error) {
      return this.recordTransientAudioFailure(
        job,
        "AUDIO_STORAGE_FAILED",
        error instanceof Error ? error.message : "Audio storage upload failed",
        nowDate
      );
    }

    const providerTimedLyrics = sanitizeTimedLyrics(result.timedLyrics);
    const lyricResult = job.customLyrics
      ? resolveCustomLyricResult({
          customLyrics: job.customLyrics,
          providerLyrics: result.lyrics,
          providerTimedLyrics,
          durationMs: playbackDurationMs,
        })
      : { lyrics: sanitizeLyrics(result.lyrics), timedLyrics: providerTimedLyrics };

    return this.updateJob(job, {
      status: "succeeded",
      providerStatus: "SUCCEEDED",
      audioStorageKey: storageKey,
      audioFormat: format,
      audioSizeBytes: bytes.length,
      actualDurationMs: playbackDurationMs,
      lyrics: lyricResult.lyrics,
      timedLyrics: lyricResult.timedLyrics,
      consecutivePollFailures: 0,
      errorCode: null,
      errorMessage: null,
      lastPolledAt: nowDate,
      completedAt: nowDate,
    });
  }

  /**
   * PRD US-1: when the generated audio fails validation (unidentifiable
   * format, unknown duration, or outside 45-60s), automatically submit ONE
   * replacement provider task within the same job before falling back to
   * `failed`. The failed validation attempt's `actualDurationMs` is kept for
   * diagnostics; the replacement task's extra cost is added to costEstimate.
   */
  private async handleInvalidAudio(
    job: GenerationJob,
    nowDate: Date,
    failure: InvalidAudioCheck
  ): Promise<GenerationJob> {
    const maxRetries = this.config.maxDurationRetries ?? 1;
    const nextRetryCount = job.durationRetryCount + 1;
    if (job.durationRetryCount >= maxRetries || maxRetries <= 0) {
      return this.updateJob(job, {
        status: "failed",
        providerStatus: "SUCCEEDED",
        actualDurationMs: failure.actualDurationMs,
        errorCode: failure.code,
        errorMessage: failure.message,
        lastPolledAt: nowDate,
        completedAt: nowDate,
      });
    }

    const latestBeforeRetry = await this.store.findById(job.id);
    if (latestBeforeRetry && !ACTIVE_JOB_STATUSES.has(latestBeforeRetry.status)) {
      // Job was canceled (or otherwise terminated) while downloading/validating
      // audio: never submit another paid replacement task.
      return latestBeforeRetry;
    }
    if (latestBeforeRetry?.providerStatus === "RETRYING") {
      // Another request already claimed the retry for this job; never double-submit.
      return latestBeforeRetry;
    }

    // Global in-flight gate: defer retry (without spending retry count or failing job) when upstream
    // already holds too many running tasks. HappyShrimp account limit is 5 concurrent tasks.
    if (this.store.countProviderInFlight) {
      const inFlightOthers = await this.store.countProviderInFlight(job.id);
      const limit = this.config.globalConcurrencyLimit ?? 4;
      if (inFlightOthers >= limit) {
        const latest = (await this.store.findById(job.id)) ?? job;
        return latest;
      }
    }

    // Atomic CAS claim BEFORE paid provider call: increments durationRetryCount and sets RETRYING marker.
    const claimPatch: Partial<NewGenerationJob> = {
      status: "generating",
      providerStatus: "RETRYING",
      lastPolledAt: nowDate,
      updatedAt: nowDate,
    };
    const claimed = this.store.claimDurationRetry
      ? await this.store.claimDurationRetry(job.id, job.durationRetryCount, claimPatch)
      : await this.store.updateIfStatus(job.id, ["queued", "generating"], {
          ...claimPatch,
          durationRetryCount: nextRetryCount,
        });
    if (!claimed) {
      // Lost the race to a concurrent poll -> it is submitting the single retry; do NOT call createTask.
      return (await this.store.findById(job.id)) ?? job;
    }

    // Directional prompt correction based on actual duration vs target range; native customLyrics re-sent.
    const providerPrompt = buildDurationRetryPrompt(
      job.prompt,
      failure.actualDurationMs,
      job.requestedDurationMinMs,
      job.requestedDurationMaxMs
    );
    const submitted = await this.submitCreateTask(
      providerPrompt,
      job.makeInstrumental,
      job.customLyrics,
      job.aigcWatermarkEnabled
    );
    if (submitted.ok) {
      const mapped = mapProviderStatusToJobStatus(submitted.status);
      const status: GenerationJobStatus = mapped === "succeeded" ? "generating" : mapped;
      const terminal = status === "failed" || status === "canceled";
      const updated = await this.updateJob(job, {
        status,
        providerStatus: submitted.status,
        providerTaskId: submitted.taskId,
        attemptCount: job.attemptCount + submitted.attempts,
        durationRetryCount: nextRetryCount,
        actualDurationMs: failure.actualDurationMs,
        costEstimate: (job.costEstimate ?? 0) + estimateHappyShrimpCostCny(0),
        errorCode: status === "failed" ? "provider_failed" : status === "canceled" ? "provider_canceled" : null,
        errorMessage: null,
        consecutivePollFailures: 0,
        lastPolledAt: new Date(this.now()),
        completedAt: terminal ? nowDate : null,
      });
      // The replacement task is another paid submission; include it in daily cost alerting.
      void this.maybeNotifyDailyCostThreshold(nowDate.getTime());
      if (updated.status === "canceled" && status !== "canceled") {
        // Job was canceled while createTask was in flight: cancel the orphan provider task immediately.
        this.cancelOrphanProviderTask(submitted.taskId);
        const withAudit = await this.recordOrphanProviderTaskAudit(job.id, {
          providerTaskId: submitted.taskId,
          providerStatus: submitted.status,
          attemptCount: job.attemptCount + submitted.attempts,
        });
        return withAudit ?? updated;
      }
      return updated;
    }

    const error = submitted.error;
    const uncertain = isUncertainCreateError(error);
    if (error.code === "insufficient_balance") {
      this.notifyInsufficientBalanceOnce(job.userId, "poll", job.id, error.message);
    }
    return this.updateJob(job, {
      status: uncertain ? "uncertain" : "failed",
      providerStatus: uncertain ? "UNKNOWN" : "FAILED",
      // Clear the previous duration-rejected task id: resume must never poll
      // the old task or download its rejected audio after a failed replacement.
      providerTaskId: uncertain ? null : job.providerTaskId,
      attemptCount: job.attemptCount + submitted.attempts,
      durationRetryCount: nextRetryCount,
      actualDurationMs: failure.actualDurationMs,
      errorCode: uncertain ? "PROVIDER_CREATE_UNCERTAIN" : error.code,
      errorMessage: formatCreateErrorMessage(error),
      lastPolledAt: new Date(this.now()),
      completedAt: uncertain ? null : nowDate,
    });
  }

  private async recordTransientAudioFailure(
    job: GenerationJob,
    code: string,
    message: string,
    nowDate: Date
  ): Promise<GenerationJob> {
    // Only consecutive finalize failures count toward the cap; poll failures
    // from before the provider reported SUCCEEDED must not shorten it.
    const priorFinalizeFailures =
      job.providerStatus === "SUCCEEDED" ? job.consecutivePollFailures : 0;
    const failures = priorFinalizeFailures + 1;
    const exhausted = failures >= this.config.finalizeMaxAttempts;
    const updated = await this.updateJob(job, {
      // Provider already succeeded; keep polling while retries remain so a
      // transient download/storage failure can recover without a second paid task.
      // Once the retry cap is reached, fail the job (releasing quota) instead
      // of retrying until the absolute timeout.
      status: exhausted ? "failed" : "generating",
      providerStatus: "SUCCEEDED",
      consecutivePollFailures: failures,
      errorCode: exhausted ? `${code}_EXHAUSTED` : code,
      errorMessage: truncate(message, 1000),
      lastPolledAt: nowDate,
      ...(exhausted ? { completedAt: nowDate } : {}),
    });
    if (failures === this.config.finalizeRetryAlertThreshold) {
      void this.alertNotifier
        .notify({
          type: "finalize_retry_spike",
          severity: "warning",
          message: `Generation job ${job.id} failed to finalize ${failures} times in a row (${code}); the paid audio is still not stored`,
          data: {
            jobId: job.id,
            errorCode: code,
            consecutiveFailures: failures,
            costEstimateCny: job.costEstimate,
            currency: "CNY",
          },
        })
        .catch(() => {});
    }
    return updated;
  }

  /**
   * Conditionally updates an active job (only while still `queued`/`generating`)
   * and, when it reaches a terminal status on this write, fires the best-effort
   * per-user notification port exactly on that transition. When the row left
   * active statuses concurrently (e.g. user canceled mid-request), the write is
   * skipped and the fresh persisted row is returned without notifications.
   */
  private async updateJob(
    job: GenerationJob,
    patch: Partial<NewGenerationJob>,
    options: { notify?: boolean } = {}
  ): Promise<GenerationJob> {
    const updated = await this.store.updateIfStatus(job.id, ["queued", "generating"], {
      ...patch,
      updatedAt: new Date(this.now()),
    });
    if (!updated) {
      return (await this.store.findById(job.id)) ?? job;
    }
    if (options.notify !== false) {
      if (ACTIVE_JOB_STATUSES.has(job.status) && TERMINAL_JOB_STATUSES.has(updated.status)) {
        this.notifyGenerationFinished(updated);
      }
    }
    return updated;
  }

  private notifyGenerationFinished(job: GenerationJob): void {
    if (!TERMINAL_JOB_STATUSES.has(job.status)) return;
    const status = job.status as FinishedGenerationStatus;
    void this.userNotifier
      .notifyUser(job.userId, {
        type: "generation_finished",
        jobId: job.id,
        status,
        errorCode: job.errorCode,
      })
      .catch(() => {});
  }

  private notifyInsufficientBalanceOnce(
    userId: string,
    stage: "create" | "poll",
    jobId: string,
    message: string
  ): void {
    const data: Record<string, unknown> = {
      stage,
      jobId,
      userId,
      providerCode: "insufficient_balance",
      detail: truncate(message, 240),
    };
    void this.alertNotifier
      .notifyOnce(`provider_insufficient_balance:${shanghaiDateKey(this.now())}`, {
        type: "provider_insufficient_balance",
        severity: "critical",
        message: `HappyShrimp rejected a request for insufficient balance (${stage}); top up the Bailian account or disable generation`,
        data,
      })
      .catch(() => {});
  }

  /** Alert-only daily cost check; never throws into the generation flow. */
  private async maybeNotifyDailyCostThreshold(nowMs: number): Promise<void> {
    const summarize = this.store.costSummarySince;
    if (!summarize) return;
    try {
      const dayStart = startOfShanghaiDay(nowMs);
      const aggregate = await summarize.call(this.store, dayStart);
      const alert = evaluateDailyCostAlert(aggregate, {
        dailyBudgetCny: this.config.dailyBudgetCny,
        alertRatio: this.config.costAlertRatio,
      });
      if (!alert) return;
      await this.alertNotifier.notifyOnce(`daily_cost_threshold:${shanghaiDateKey(nowMs)}`, alert);
    } catch {
      // Cost alerting is best-effort and must never break job creation.
    }
  }

  toPublicJob(job: GenerationJob, nowMs = this.now()): PublicGenerationJob {
    const elapsedMs = Math.max(0, nowMs - job.createdAt.getTime());
    const active = job.status === "queued" || job.status === "generating";
    return {
      id: job.id,
      status: job.status as GenerationJobStatus,
      prompt: job.prompt,
      makeInstrumental: job.makeInstrumental,
      aigcWatermarkEnabled: job.aigcWatermarkEnabled,
      requestedDurationMinMs: job.requestedDurationMinMs,
      requestedDurationMaxMs: job.requestedDurationMaxMs,
      actualDurationMs: job.actualDurationMs,
      attemptCount: job.attemptCount,
      errorCode: job.errorCode,
      errorMessage: truncate(job.errorMessage, 240),
      lyrics: job.lyrics ?? null,
      timedLyrics: job.timedLyrics ?? null,
      customLyrics: job.customLyrics ?? null,
      lyricSource: job.lyricSource === "user" || job.lyricSource === "ai" ? job.lyricSource : null,
      elapsedMs,
      softTimeoutReached: active && elapsedMs >= this.config.softTimeoutMs,
      createdAt: job.createdAt.toISOString(),
      updatedAt: job.updatedAt.toISOString(),
      completedAt: job.completedAt?.toISOString() ?? null,
    };
  }
}
