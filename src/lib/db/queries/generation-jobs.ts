import { and, asc, desc, eq, gte, inArray, isNull, notInArray, sql } from "drizzle-orm";
import { db } from "../client";
import { generationJobs, type GenerationJob } from "../schema/generation-jobs";
import type { GenerationCostAggregate } from "@/lib/music/cost-monitor";
import type {
  AbandonGenerationOutcome,
  CancelGenerationStoreOptions,
  CancelGenerationStoreOutcome,
  ReserveGenerationOutcome,
} from "@/lib/music/generation-service";

export type NewGenerationJob = typeof generationJobs.$inferInsert;

const COMPLETED_JOB_STATUSES = ["succeeded", "failed", "canceled"] as const;
const ACTIVE_JOB_STATUSES = ["queued", "generating"] as const;

export async function createGenerationJobRecord(values: NewGenerationJob): Promise<GenerationJob> {
  const rows = await db.insert(generationJobs).values(values).returning();
  return rows[0];
}

/**
 * Atomically reserves a daily quota slot and inserts the job row before any
 * paid provider call. A per-user advisory transaction lock serializes the
 * check-then-insert so concurrent POST /api/generations cannot over-issue
 * provider tasks; other users are never blocked. Existing (user,
 * clientRequestId) pairs are returned as `reused` without inserting. After the
 * daily quota check, a user already holding `maxActivePerUser` active
 * (`queued` / `generating`) jobs is rejected with `too_many_active`.
 */
export async function reserveGenerationJob(
  values: NewGenerationJob,
  quota: { since: Date; dailyLimit: number; maxActivePerUser: number }
): Promise<ReserveGenerationOutcome> {
  const userId = values.userId;
  const clientRequestId = values.clientRequestId ?? null;
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${userId}, 0))`);
    if (clientRequestId) {
      const existing = await tx
        .select()
        .from(generationJobs)
        .where(
          and(
            eq(generationJobs.userId, userId),
            eq(generationJobs.clientRequestId, clientRequestId)
          )
        )
        .limit(1);
      if (existing[0]) return { outcome: "reused", job: existing[0] } as const;
    }
    const rows = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(generationJobs)
      .where(
        and(
          eq(generationJobs.userId, userId),
          gte(generationJobs.createdAt, quota.since),
          notInArray(generationJobs.status, ["failed", "canceled"])
        )
      );
    if ((rows[0]?.count ?? 0) >= quota.dailyLimit) {
      return { outcome: "limit_reached" } as const;
    }
    const activeRows = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(generationJobs)
      .where(
        and(
          eq(generationJobs.userId, userId),
          inArray(generationJobs.status, ACTIVE_JOB_STATUSES)
        )
      );
    if ((activeRows[0]?.count ?? 0) >= quota.maxActivePerUser) {
      return { outcome: "too_many_active" } as const;
    }
    const inserted = await tx.insert(generationJobs).values(values).returning();
    return { outcome: "reserved", job: inserted[0] } as const;
  });
}

export async function getGenerationJobById(id: string): Promise<GenerationJob | undefined> {
  const rows = await db.select().from(generationJobs).where(eq(generationJobs.id, id)).limit(1);
  return rows[0];
}

export async function findGenerationJobByClientRequestId(
  userId: string,
  clientRequestId: string
): Promise<GenerationJob | undefined> {
  const rows = await db
    .select()
    .from(generationJobs)
    .where(
      and(
        eq(generationJobs.userId, userId),
        eq(generationJobs.clientRequestId, clientRequestId)
      )
    )
    .limit(1);
  return rows[0];
}

/**
 * Abandons one owner-scoped `uncertain` job without a providerTaskId so its row
 * moves to `canceled` (which is excluded from `countQuotaGenerationJobs`) and
 * stops consuming today's quota. Uses the SAME per-user advisory transaction
 * lock as `reserveGenerationJob` so concurrent abandons and new reservations
 * serialize. The daily refund count is derived from `completedAt` (stamped with
 * the action time on transition) + `errorCode`, requiring no schema migration
 * and never changing on later acknowledges. Idempotent for already-abandoned rows.
 */
export async function abandonGenerationJob(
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
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${userId}, 0))`);
    const existing = await tx
      .select()
      .from(generationJobs)
      .where(eq(generationJobs.id, jobId))
      .limit(1);
    const job = existing[0];
    if (!job || job.userId !== userId) {
      return { outcome: "not_found" };
    }

    const countAbandons = async (): Promise<number> => {
      const rows = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(generationJobs)
        .where(
          and(
            eq(generationJobs.userId, userId),
            eq(generationJobs.status, "canceled"),
            eq(generationJobs.errorCode, options.abandonErrorCode),
            gte(generationJobs.completedAt, options.since)
          )
        );
      return rows[0]?.count ?? 0;
    };

    if (job.status === "canceled" && job.errorCode === options.abandonErrorCode) {
      const abandonsUsed = await countAbandons();
      return { outcome: "already_abandoned", job, abandonsUsed };
    }
    if (job.status !== "uncertain" || job.providerTaskId !== null) {
      return { outcome: "not_abandonable", job };
    }

    const countsToday = job.createdAt.getTime() >= options.since.getTime();
    const abandonsUsed = await countAbandons();
    if (
      countsToday &&
      (options.dailyAbandonLimit <= 0 || abandonsUsed >= options.dailyAbandonLimit)
    ) {
      return { outcome: "abandon_limit_reached", job, abandonsUsed };
    }

    const updated = await tx
      .update(generationJobs)
      .set({
        status: "canceled",
        errorCode: options.abandonErrorCode,
        errorMessage: options.message,
        completedAt: options.now,
        updatedAt: options.now,
        resultAcknowledgedAt: options.now,
      })
      .where(
        and(
          eq(generationJobs.id, jobId),
          eq(generationJobs.userId, userId),
          eq(generationJobs.status, "uncertain")
        )
      )
      .returning();
    return {
      outcome: "abandoned",
      job: updated[0] ?? job,
      abandonsUsed: abandonsUsed + (countsToday ? 1 : 0),
    };
  });
}

/**
 * Atomic conditional update guarded by current `status IN expectedStatuses`.
 * Used so an in-flight provider poll/download can never overwrite a row that
 * the owner concurrently canceled (or that otherwise reached a terminal state).
 */
/**
 * Atomically claims the duration-retry slot for a job by incrementing `durationRetryCount`
 * from `expectedRetryCount` to `expectedRetryCount + 1` in a single SQL UPDATE.
 * Postgres row-level locking guarantees only ONE concurrent caller matches the predicate
 * and receives a row back; all others get undefined and MUST NOT submit a paid task.
 * Zero schema changes required.
 */
export async function claimGenerationDurationRetry(
  id: string,
  expectedRetryCount: number,
  patch: Partial<NewGenerationJob>
): Promise<GenerationJob | undefined> {
  const rows = await db
    .update(generationJobs)
    .set({
      ...patch,
      durationRetryCount: expectedRetryCount + 1,
      updatedAt: patch.updatedAt ?? new Date(),
    })
    .where(
      and(
        eq(generationJobs.id, id),
        eq(generationJobs.durationRetryCount, expectedRetryCount),
        inArray(generationJobs.status, [...ACTIVE_JOB_STATUSES]),
        isNull(generationJobs.completedAt)
      )
    )
    .returning();
  return rows[0];
}

/** Counts active jobs currently holding an upstream provider task id (global in-flight throttle). */
export async function countProviderInFlightGenerationJobs(
  excludeJobId?: string
): Promise<number> {
  const conditions = [
    eq(generationJobs.status, "generating"),
    sql`${generationJobs.providerTaskId} is not null`,
  ];
  if (excludeJobId) conditions.push(sql`${generationJobs.id} <> ${excludeJobId}`);
  const rows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(generationJobs)
    .where(and(...conditions));
  return rows[0]?.count ?? 0;
}

export async function updateGenerationJobIfStatus(
  id: string,
  expectedStatuses: readonly GenerationJob["status"][],
  patch: Partial<NewGenerationJob>
): Promise<GenerationJob | undefined> {
  if (expectedStatuses.length === 0) return undefined;
  const rows = await db
    .update(generationJobs)
    .set({ ...patch, updatedAt: patch.updatedAt ?? new Date() })
    .where(and(eq(generationJobs.id, id), inArray(generationJobs.status, [...expectedStatuses])))
    .returning();
  return rows[0];
}

/**
 * Atomically cancels an owner-scoped active (`queued`/`generating`) job under
 * the SAME per-user advisory transaction lock as `reserveGenerationJob` and
 * `abandonGenerationJob`. Moving to `canceled` releases today's quota slot and
 * active concurrency immediately (both queries exclude `canceled`). Sets
 * `resultAcknowledgedAt = now` so cancels never surface in `/pending` banners.
 * Daily refund budget only applies to jobs created `>= since`; cancel by
 * `clientRequestId` with no existing row inserts a pre-canceled tombstone so a
 * concurrent in-flight `reserve` reuses it instead of calling paid createTask.
 */
export async function cancelGenerationJob(
  userId: string,
  target: { jobId?: string; clientRequestId?: string },
  options: CancelGenerationStoreOptions
): Promise<CancelGenerationStoreOutcome> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${userId}, 0))`);

    const countCancels = async (): Promise<number> => {
      const rows = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(generationJobs)
        .where(
          and(
            eq(generationJobs.userId, userId),
            eq(generationJobs.status, "canceled"),
            eq(generationJobs.errorCode, options.userCanceledErrorCode),
            gte(generationJobs.completedAt, options.since)
          )
        );
      return rows[0]?.count ?? 0;
    };

    let job: GenerationJob | undefined;
    if (target.jobId) {
      const rows = await tx
        .select()
        .from(generationJobs)
        .where(eq(generationJobs.id, target.jobId))
        .limit(1);
      const candidate = rows[0];
      if (
        !candidate ||
        candidate.userId !== userId ||
        (target.clientRequestId && candidate.clientRequestId !== target.clientRequestId)
      ) {
        return { outcome: "not_found" };
      }
      job = candidate;
    } else if (target.clientRequestId) {
      const rows = await tx
        .select()
        .from(generationJobs)
        .where(
          and(
            eq(generationJobs.userId, userId),
            eq(generationJobs.clientRequestId, target.clientRequestId)
          )
        )
        .limit(1);
      job = rows[0];
    }

    if (!job) {
      const inserted = await tx
        .insert(generationJobs)
        .values({
          userId,
          clientRequestId: target.clientRequestId ?? null,
          status: "canceled",
          prompt: "",
          attemptCount: 0,
          costEstimate: 0,
          errorCode: options.preCancelErrorCode,
          errorMessage: options.message,
          createdAt: options.now,
          updatedAt: options.now,
          completedAt: options.now,
          resultAcknowledgedAt: options.now,
        })
        .returning();
      return {
        outcome: "canceled",
        job: inserted[0]!,
        cancelsUsed: await countCancels(),
        preCanceled: true,
      };
    }

    const cancelsUsed = await countCancels();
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

    const updated = await tx
      .update(generationJobs)
      .set({
        status: "canceled",
        errorCode: options.userCanceledErrorCode,
        errorMessage: options.message,
        completedAt: options.now,
        updatedAt: options.now,
        resultAcknowledgedAt: options.now,
      })
      .where(
        and(
          eq(generationJobs.id, job.id),
          inArray(generationJobs.status, [...ACTIVE_JOB_STATUSES])
        )
      )
      .returning();

    return {
      outcome: "canceled",
      job: updated[0] ?? job,
      cancelsUsed: cancelsUsed + (countsToday ? 1 : 0),
      preCanceled: false,
    };
  });
}

/** Jobs that consume today's quota: failed/canceled attempts do not count. */
export async function countQuotaGenerationJobs(userId: string, since: Date): Promise<number> {
  const rows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(generationJobs)
    .where(
      and(
        eq(generationJobs.userId, userId),
        gte(generationJobs.createdAt, since),
        notInArray(generationJobs.status, ["failed", "canceled"])
      )
    );
  return rows[0]?.count ?? 0;
}

/** Estimated cost aggregate for jobs created since `since` (all users). Read-only. */
export async function getGenerationCostSummarySince(
  since: Date
): Promise<GenerationCostAggregate> {
  const rows = await db
    .select({
      totalJobs: sql<number>`count(*)::int`,
      succeeded: sql<number>`count(*) filter (where ${generationJobs.status} = 'succeeded')::int`,
      failed: sql<number>`count(*) filter (where ${generationJobs.status} = 'failed')::int`,
      canceled: sql<number>`count(*) filter (where ${generationJobs.status} = 'canceled')::int`,
      uncertain: sql<number>`count(*) filter (where ${generationJobs.status} = 'uncertain')::int`,
      active: sql<number>`count(*) filter (where ${generationJobs.status} in ('queued', 'generating'))::int`,
      estimatedCostCny: sql<number>`coalesce(sum(${generationJobs.costEstimate}), 0)::float8`,
    })
    .from(generationJobs)
    .where(gte(generationJobs.createdAt, since));
  return (
    rows[0] ?? {
      totalJobs: 0,
      succeeded: 0,
      failed: 0,
      canceled: 0,
      uncertain: 0,
      active: 0,
      estimatedCostCny: 0,
    }
  );
}

export async function updateGenerationJob(
  id: string,
  patch: Partial<NewGenerationJob>
): Promise<GenerationJob | undefined> {
  const rows = await db
    .update(generationJobs)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(generationJobs.id, id))
    .returning();
  return rows[0];
}

/** Active jobs the sweeper may advance (oldest first), bounded by `limit`. */
export async function listSweepableGenerationJobs(limit: number): Promise<GenerationJob[]> {
  return db
    .select()
    .from(generationJobs)
    .where(inArray(generationJobs.status, [...ACTIVE_JOB_STATUSES]))
    .orderBy(asc(generationJobs.createdAt))
    .limit(limit);
}

/** Completed jobs whose result the owner has not acknowledged yet. */
export async function listPendingGenerationResults(
  userId: string,
  limit: number
): Promise<GenerationJob[]> {
  return db
    .select()
    .from(generationJobs)
    .where(
      and(
        eq(generationJobs.userId, userId),
        inArray(generationJobs.status, [...COMPLETED_JOB_STATUSES]),
        isNull(generationJobs.resultAcknowledgedAt)
      )
    )
    .orderBy(desc(generationJobs.completedAt))
    .limit(limit);
}

/**
 * Marks completed jobs acknowledged for their owner. Only the owner's
 * completed, still-unacknowledged rows are updated; returns rows updated.
 */
export async function acknowledgeGenerationResults(
  userId: string,
  jobIds: string[],
  acknowledgedAt: Date
): Promise<number> {
  if (jobIds.length === 0) return 0;
  const rows = await db
    .update(generationJobs)
    .set({ resultAcknowledgedAt: acknowledgedAt, updatedAt: acknowledgedAt })
    .where(
      and(
        eq(generationJobs.userId, userId),
        inArray(generationJobs.id, jobIds),
        inArray(generationJobs.status, [...COMPLETED_JOB_STATUSES]),
        isNull(generationJobs.resultAcknowledgedAt)
      )
    )
    .returning({ id: generationJobs.id });
  return rows.length;
}
