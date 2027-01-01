import { countQuotaGenerationJobs } from "@/lib/db/queries/generation-jobs";
import {
  getGenerationReadService,
  getGenerationService,
} from "./generation-runtime";
import {
  GenerationServiceError,
  type GenerationService,
  getGenerationRuntimeConfig,
  startOfShanghaiDay,
} from "./generation-service";

export interface CancelGenerationHttpResult {
  status: number;
  body: Record<string, unknown>;
}

function getCancelService(): GenerationService {
  try {
    return getGenerationService();
  } catch (error) {
    // Local cancellation must still succeed even if provider credentials or
    // storage config are absent; only the best-effort upstream cancel is skipped.
    if (
      error instanceof GenerationServiceError &&
      (error.code === "provider_not_configured" || error.code === "provider_disabled")
    ) {
      return getGenerationReadService();
    }
    throw error;
  }
}

/** Shared response mapping for `POST /api/generations/[id]/cancel` and `POST /api/generations/cancel`. */
export async function executeGenerationCancel(
  userId: string,
  target: { jobId?: string; clientRequestId?: string }
): Promise<CancelGenerationHttpResult> {
  try {
    const service = getCancelService();
    const result = await service.cancelJob(userId, target);
    const config = getGenerationRuntimeConfig(process.env);
    const used = await countQuotaGenerationJobs(userId, startOfShanghaiDay(Date.now()));
    return {
      status: 200,
      body: {
        ok: true,
        job: service.toPublicJob(result.job),
        alreadyCanceled: result.alreadyCanceled,
        preCanceled: result.preCanceled,
        cancel: { limit: result.cancelLimit, remaining: result.cancelRemaining },
        quota: {
          limit: config.dailyLimit,
          used,
          remaining: Math.max(0, config.dailyLimit - used),
        },
      },
    };
  } catch (error) {
    if (error instanceof GenerationServiceError) {
      return {
        status: error.httpStatus,
        body: { ok: false, error: error.code, message: error.message },
      };
    }
    console.error("[generations/cancel] failed", error);
    return {
      status: 500,
      body: { ok: false, error: "cancel_failed", message: "Could not cancel generation job" },
    };
  }
}
