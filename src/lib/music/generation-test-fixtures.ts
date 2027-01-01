import { randomUUID } from "node:crypto";
import type {
  GenerationJob,
  GenerationJobStatus,
} from "../db/schema/generation-jobs";
import {
  GenerationService,
  type AbandonGenerationOutcome,
  type CancelGenerationStoreOptions,
  type CancelGenerationStoreOutcome,
  type GenerationRuntimeConfig,
  type GenerationStore,
  type NewGenerationJob,
  type ReserveGenerationOutcome,
} from "./generation-service";
import type {
  CostAlert,
  CostAlertNotifier,
  GenerationCostAggregate,
} from "./cost-monitor";
import {
  HappyShrimpError,
  type HappyShrimpClient,
  type HappyShrimpCreateTaskInput,
  type HappyShrimpCreateTaskResult,
  type HappyShrimpTaskResult,
} from "./happyshrimp";
import type { AudioStorage } from "./audio-storage";
import type { CircuitBreaker } from "./provider-circuit-breaker";
import type {
  UserNotificationPayload,
  UserNotifier,
} from "@/lib/notifications/user-notifier";

/** Test fixtures shared by the generation service / workflow test suites. */

export function makeWav(durationMs: number, sampleRate = 8000): Uint8Array {
  const bitsPerSample = 16;
  const byteRate = sampleRate * (bitsPerSample / 8);
  const dataSize = Math.round((byteRate * durationMs) / 1000);
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const ascii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) bytes[offset + i] = text.charCodeAt(i);
  };
  ascii(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, bitsPerSample, true);
  ascii(36, "data");
  view.setUint32(40, dataSize, true);
  return bytes;
}

export class MemoryStore implements GenerationStore {
  jobs = new Map<string, GenerationJob>();

  async findById(id: string): Promise<GenerationJob | undefined> {
    return this.jobs.get(id);
  }

  async findByClientRequestId(
    userId: string,
    clientRequestId: string
  ): Promise<GenerationJob | undefined> {
    return [...this.jobs.values()].find(
      (job) => job.userId === userId && job.clientRequestId === clientRequestId
    );
  }

  async countQuotaUsage(userId: string, since: Date): Promise<number> {
    return [...this.jobs.values()].filter(
      (job) =>
        job.userId === userId &&
        job.createdAt.getTime() >= since.getTime() &&
        job.status !== "failed" &&
        job.status !== "canceled"
    ).length;
  }

  async create(data: NewGenerationJob): Promise<GenerationJob> {
    const now = new Date();
    const job: GenerationJob = {
      id: randomUUID(),
      userId: data.userId!,
      clientRequestId: data.clientRequestId ?? null,
      status: data.status ?? "queued",
      provider: data.provider ?? "happyshrimp",
      model: data.model ?? "happyshrimp-2.0",
      providerRegion: data.providerRegion ?? "cn-beijing",
      providerTaskId: data.providerTaskId ?? null,
      providerStatus: data.providerStatus ?? null,
      prompt: data.prompt!,
      makeInstrumental: data.makeInstrumental ?? true,
      aigcWatermarkEnabled: data.aigcWatermarkEnabled ?? true,
      requestedDurationMinMs: data.requestedDurationMinMs ?? 45_000,
      requestedDurationMaxMs: data.requestedDurationMaxMs ?? 60_000,
      actualDurationMs: data.actualDurationMs ?? null,
      attemptCount: data.attemptCount ?? 1,
      audioStorageKey: data.audioStorageKey ?? null,
      audioFormat: data.audioFormat ?? null,
      audioSizeBytes: data.audioSizeBytes ?? null,
      lyrics: data.lyrics ?? null,
      timedLyrics: data.timedLyrics ?? null,
      customLyrics: data.customLyrics ?? null,
      lyricSource: data.lyricSource ?? null,
      durationRetryCount: data.durationRetryCount ?? 0,
      errorCode: data.errorCode ?? null,
      errorMessage: data.errorMessage ?? null,
      costEstimate: data.costEstimate ?? null,
      lastPolledAt: data.lastPolledAt ?? null,
      consecutivePollFailures: data.consecutivePollFailures ?? 0,
      resultAcknowledgedAt: data.resultAcknowledgedAt ?? null,
      createdAt: data.createdAt ?? now,
      updatedAt: data.updatedAt ?? now,
      completedAt: data.completedAt ?? null,
    };
    this.jobs.set(job.id, job);
    return job;
  }

  async reserve(
    data: NewGenerationJob,
    quota: { since: Date; dailyLimit: number; maxActivePerUser: number }
  ): Promise<ReserveGenerationOutcome> {
    // Synchronous critical section (matches the SQL advisory-lock transaction):
    // existing row lookup, quota/active checks and insert run before any await yields.
    const existing = data.clientRequestId
      ? [...this.jobs.values()].find(
          (job) => job.userId === data.userId && job.clientRequestId === data.clientRequestId
        )
      : undefined;
    if (existing) return { outcome: "reused", job: existing };
    const used = [...this.jobs.values()].filter(
      (job) =>
        job.userId === data.userId &&
        job.createdAt.getTime() >= quota.since.getTime() &&
        job.status !== "failed" &&
        job.status !== "canceled"
    ).length;
    if (used >= quota.dailyLimit) return { outcome: "limit_reached" };
    const active = [...this.jobs.values()].filter(
      (job) =>
        job.userId === data.userId &&
        (job.status === "queued" || job.status === "generating")
    ).length;
    if (active >= quota.maxActivePerUser) return { outcome: "too_many_active" };
    return { outcome: "reserved", job: await this.create(data) };
  }

  async abandon(
    userId: string,
    jobId: string,
    options: {
      since: Date;
      dailyAbandonLimit: number;
      now: Date;
      abandonErrorCode: string;
      message: string;
    }
  ): Promise<AbandonGenerationOutcome> {
    // Synchronous critical section (no await before state mutation), matching
    // the SQL advisory-lock transaction semantics.
    const job = this.jobs.get(jobId);
    if (!job || job.userId !== userId) return { outcome: "not_found" };
    const countAbandons = () =>
      [...this.jobs.values()].filter(
        (j) =>
          j.userId === userId &&
          j.status === "canceled" &&
          j.errorCode === options.abandonErrorCode &&
          j.completedAt !== null &&
          j.completedAt.getTime() >= options.since.getTime()
      ).length;
    if (job.status === "canceled" && job.errorCode === options.abandonErrorCode) {
      return { outcome: "already_abandoned", job, abandonsUsed: countAbandons() };
    }
    if (job.status !== "uncertain" || job.providerTaskId !== null) {
      return { outcome: "not_abandonable", job };
    }
    const countsToday = job.createdAt.getTime() >= options.since.getTime();
    const abandonsUsed = countAbandons();
    if (
      countsToday &&
      (options.dailyAbandonLimit <= 0 || abandonsUsed >= options.dailyAbandonLimit)
    ) {
      return { outcome: "abandon_limit_reached", job, abandonsUsed };
    }
    const next: GenerationJob = {
      ...job,
      status: "canceled",
      errorCode: options.abandonErrorCode,
      errorMessage: options.message,
      completedAt: options.now,
      updatedAt: options.now,
      resultAcknowledgedAt: options.now,
    };
    this.jobs.set(jobId, next);
    return {
      outcome: "abandoned",
      job: next,
      abandonsUsed: abandonsUsed + (countsToday ? 1 : 0),
    };
  }

  async update(id: string, patch: Partial<NewGenerationJob>): Promise<GenerationJob | undefined> {
    const current = this.jobs.get(id);
    if (!current) return undefined;
    const next = { ...current, ...patch, updatedAt: new Date() } as GenerationJob;
    this.jobs.set(id, next);
    return next;
  }

  async updateIfStatus(
    id: string,
    expectedStatuses: readonly GenerationJobStatus[],
    patch: Partial<NewGenerationJob>
  ): Promise<GenerationJob | undefined> {
    const current = this.jobs.get(id);
    if (!current || !expectedStatuses.includes(current.status as (typeof expectedStatuses)[number]))
      return undefined;
    const next = {
      ...current,
      ...patch,
      updatedAt: patch.updatedAt ?? new Date(),
    } as GenerationJob;
    this.jobs.set(id, next);
    return next;
  }

  async claimDurationRetry(
    id: string,
    expectedRetryCount: number,
    patch: Partial<NewGenerationJob>
  ): Promise<GenerationJob | undefined> {
    // Single-threaded critical section without await: atomic compare-and-swap semantics.
    const current = this.jobs.get(id);
    if (
      !current ||
      current.durationRetryCount !== expectedRetryCount ||
      !["queued", "generating"].includes(current.status) ||
      current.completedAt !== null
    ) {
      return undefined;
    }
    const next = {
      ...current,
      ...patch,
      durationRetryCount: expectedRetryCount + 1,
      updatedAt: patch.updatedAt ?? new Date(),
    } as GenerationJob;
    this.jobs.set(id, next);
    return next;
  }

  async countProviderInFlight(excludeJobId?: string): Promise<number> {
    let count = 0;
    for (const job of this.jobs.values()) {
      if (job.id === excludeJobId) continue;
      if (job.status === "generating" && job.providerTaskId) count++;
    }
    return count;
  }

  async cancel(
    userId: string,
    target: { jobId?: string; clientRequestId?: string },
    options: CancelGenerationStoreOptions
  ): Promise<CancelGenerationStoreOutcome> {
    // Synchronous critical section (no await before state mutation), matching
    // the SQL advisory-lock transaction semantics.
    const countCancels = () =>
      [...this.jobs.values()].filter(
        (j) =>
          j.userId === userId &&
          j.status === "canceled" &&
          j.errorCode === options.userCanceledErrorCode &&
          j.completedAt !== null &&
          j.completedAt.getTime() >= options.since.getTime()
      ).length;

    let job: GenerationJob | undefined;
    if (target.jobId) {
      const candidate = this.jobs.get(target.jobId);
      if (
        !candidate ||
        candidate.userId !== userId ||
        (target.clientRequestId && candidate.clientRequestId !== target.clientRequestId)
      ) {
        return { outcome: "not_found" };
      }
      job = candidate;
    } else if (target.clientRequestId) {
      job = [...this.jobs.values()].find(
        (j) => j.userId === userId && j.clientRequestId === target.clientRequestId
      );
    }

    if (!job) {
      const created: GenerationJob = {
        id: randomUUID(),
        userId,
        clientRequestId: target.clientRequestId ?? null,
        status: "canceled",
        provider: "happyshrimp",
        model: "happyshrimp-2.0",
        providerRegion: "cn-beijing",
        providerTaskId: null,
        providerStatus: null,
        prompt: "",
        makeInstrumental: true,
        aigcWatermarkEnabled: true,
        requestedDurationMinMs: 45_000,
        requestedDurationMaxMs: 60_000,
        actualDurationMs: null,
        attemptCount: 0,
        audioStorageKey: null,
        audioFormat: null,
        audioSizeBytes: null,
        lyrics: null,
        timedLyrics: null,
        customLyrics: null,
        lyricSource: null,
        durationRetryCount: 0,
        errorCode: options.preCancelErrorCode,
        errorMessage: options.message,
        costEstimate: 0,
        lastPolledAt: null,
        consecutivePollFailures: 0,
        resultAcknowledgedAt: options.now,
        createdAt: options.now,
        updatedAt: options.now,
        completedAt: options.now,
      };
      this.jobs.set(created.id, created);
      return {
        outcome: "canceled",
        job: created,
        cancelsUsed: countCancels(),
        preCanceled: true,
      };
    }

    const cancelsUsed = countCancels();
    if (job.status === "canceled") {
      return {
        outcome: "already_canceled",
        job,
        cancelsUsed,
        preCanceled: job.errorCode === options.preCancelErrorCode,
      };
    }
    if (job.status !== "queued" && job.status !== "generating") {
      return { outcome: "not_cancelable", job };
    }
    const countsToday = job.createdAt.getTime() >= options.since.getTime();
    if (
      countsToday &&
      (options.dailyCancelLimit <= 0 || cancelsUsed >= options.dailyCancelLimit)
    ) {
      return { outcome: "cancel_limit_reached", job, cancelsUsed };
    }
    const next: GenerationJob = {
      ...job,
      status: "canceled",
      errorCode: options.userCanceledErrorCode,
      errorMessage: options.message,
      completedAt: options.now,
      updatedAt: options.now,
      resultAcknowledgedAt: options.now,
    };
    this.jobs.set(job.id, next);
    return {
      outcome: "canceled",
      job: next,
      cancelsUsed: cancelsUsed + (countsToday ? 1 : 0),
      preCanceled: false,
    };
  }

  async listSweepable(limit: number): Promise<GenerationJob[]> {
    return [...this.jobs.values()]
      .filter((job) => job.status === "queued" || job.status === "generating")
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .slice(0, limit);
  }

  async listPendingResults(userId: string, limit: number): Promise<GenerationJob[]> {
    return [...this.jobs.values()]
      .filter(
        (job) =>
          job.userId === userId &&
          (job.status === "succeeded" || job.status === "failed" || job.status === "canceled") &&
          job.resultAcknowledgedAt === null
      )
      .sort((a, b) => (b.completedAt?.getTime() ?? 0) - (a.completedAt?.getTime() ?? 0))
      .slice(0, limit);
  }

  async acknowledgeResults(
    userId: string,
    jobIds: string[],
    acknowledgedAt: Date
  ): Promise<number> {
    let count = 0;
    for (const id of jobIds) {
      const job = this.jobs.get(id);
      if (
        !job ||
        job.userId !== userId ||
        job.resultAcknowledgedAt !== null ||
        (job.status !== "succeeded" && job.status !== "failed" && job.status !== "canceled")
      ) {
        continue;
      }
      this.jobs.set(id, { ...job, resultAcknowledgedAt: acknowledgedAt, updatedAt: acknowledgedAt });
      count += 1;
    }
    return count;
  }

  async costSummarySince(since: Date): Promise<GenerationCostAggregate> {
    const jobs = [...this.jobs.values()].filter(
      (job) => job.createdAt.getTime() >= since.getTime()
    );
    const countStatus = (status: GenerationJob["status"]) =>
      jobs.filter((job) => job.status === status).length;
    return {
      totalJobs: jobs.length,
      succeeded: countStatus("succeeded"),
      failed: countStatus("failed"),
      canceled: countStatus("canceled"),
      uncertain: countStatus("uncertain"),
      active: jobs.filter((job) => job.status === "queued" || job.status === "generating").length,
      estimatedCostCny: jobs.reduce((sum, job) => sum + (job.costEstimate ?? 0), 0),
    };
  }
}

export type CreateOutcome =
  | { ok: true; result: HappyShrimpCreateTaskResult }
  | { ok: false; error: Error };

export class FakeProvider implements HappyShrimpClient {
  createInputs: HappyShrimpCreateTaskInput[] = [];
  createOutcomes: CreateOutcome[] = [];
  getCalls: string[] = [];
  cancelCalls: string[] = [];
  getTaskImpl: (taskId: string) => Promise<HappyShrimpTaskResult> = async (taskId) => ({
    taskId,
    status: "RUNNING",
  });
  /** Optional interceptor for createTask (e.g. concurrency gates). */
  onCreateTask?: (input: HappyShrimpCreateTaskInput) => Promise<void>;

  async createTask(input: HappyShrimpCreateTaskInput): Promise<HappyShrimpCreateTaskResult> {
    this.createInputs.push(input);
    if (this.onCreateTask) await this.onCreateTask(input);
    const outcome = this.createOutcomes.shift();
    if (!outcome) {
      return { taskId: `task-${this.createInputs.length}`, status: "PENDING" };
    }
    if (!outcome.ok) throw outcome.error;
    return outcome.result;
  }

  async getTask(taskId: string): Promise<HappyShrimpTaskResult> {
    this.getCalls.push(taskId);
    return this.getTaskImpl(taskId);
  }

  async cancelTask(taskId: string): Promise<void> {
    this.cancelCalls.push(taskId);
  }
}

export class FakeStorage implements AudioStorage {
  objects = new Map<string, { bytes: Uint8Array; contentType: string }>();
  failPuts = 0;
  signedTtl: number[] = [];

  async putObject(key: string, bytes: Uint8Array, contentType: string): Promise<void> {
    if (this.failPuts > 0) {
      this.failPuts -= 1;
      throw new Error("storage temporarily unavailable");
    }
    this.objects.set(key, { bytes, contentType });
  }

  async getSignedUrl(key: string, ttlSec = 900): Promise<string> {
    this.signedTtl.push(ttlSec);
    return `https://storage.example.test/${key}?ttl=${ttlSec}`;
  }
}

export const BASE_TIME = new Date("2026-12-31T01:00:00Z").getTime();

export function makeAlertNotifier() {
  const alerts: CostAlert[] = [];
  const onceKeys: string[] = [];
  const notifier: CostAlertNotifier = {
    async notify(alert) {
      alerts.push(alert);
    },
    async notifyOnce(dedupeKey, alert) {
      if (onceKeys.includes(dedupeKey)) return;
      onceKeys.push(dedupeKey);
      alerts.push(alert);
    },
  };
  return { alerts, onceKeys, notifier };
}

/** Lets fire-and-forget alert side effects settle before asserting. */
export async function flushAsync() {
  await new Promise((resolve) => setImmediate(resolve));
}

export function makeHarness(
  options: {
    storage?: FakeStorage | null;
    config?: Partial<GenerationRuntimeConfig>;
    alertNotifier?: CostAlertNotifier;
    userNotifier?: UserNotifier;
    providerBreaker?: CircuitBreaker;
  } = {}
) {
  const store = new MemoryStore();
  const provider = new FakeProvider();
  const storage = options.storage === undefined ? new FakeStorage() : options.storage;
  const alertHarness = makeAlertNotifier();
  const notifications: Array<{ userId: string; payload: UserNotificationPayload }> = [];
  const userNotifier: UserNotifier = options.userNotifier ?? {
    async notifyUser(userId, payload) {
      notifications.push({ userId, payload });
    },
  };
  let nowMs = BASE_TIME;
  const sleeps: number[] = [];
  const audioByUrl = new Map<string, Uint8Array>();
  const fetchAudio = (async (input: RequestInfo | URL) => {
    const url = String(input);
    const bytes = audioByUrl.get(url);
    if (!bytes) return new Response("missing", { status: 404 });
    return new Response(bytes.slice(), { status: 200, headers: { "content-type": "audio/wav" } });
  }) as typeof fetch;
  const service = new GenerationService({
    store,
    client: provider,
    storage,
    now: () => nowMs,
    fetchAudio,
    alertNotifier: options.alertNotifier ?? alertHarness.notifier,
    userNotifier,
    providerBreaker: options.providerBreaker,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    config: {
      dailyLimit: 3,
      maxActivePerUser: 2,
      softTimeoutMs: 120_000,
      absoluteTimeoutMs: 600_000,
      pollFailureThreshold: 3,
      pollMinIntervalMs: 0,
      downloadMaxBytes: 20 * 1024 * 1024,
      finalizeMaxAttempts: 5,
      breakerFailureThreshold: 5,
      breakerCooldownMs: 300_000,
      createRetryBaseDelayMs: 500,
      submitStaleMs: 120_000,
      sweepBatchSize: 20,
      sweepMinIntervalMs: 60_000,
      dailyCancelLimit: 3,
      ...options.config,
    },
  });
  return {
    service,
    store,
    provider,
    storage,
    audioByUrl,
    alerts: alertHarness.alerts,
    onceKeys: alertHarness.onceKeys,
    notifications,
    sleeps,
    now: () => nowMs,
    setNow: (ms: number) => {
      nowMs = ms;
    },
  };
}

export function providerError(code: string, message: string, httpStatus = 400, retryable = false) {
  return new HappyShrimpError({ code, message, httpStatus, retryable });
}
