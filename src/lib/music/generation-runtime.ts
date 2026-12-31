import {
  acknowledgeGenerationResults,
  countQuotaGenerationJobs,
  createGenerationJobRecord,
  findGenerationJobByClientRequestId,
  getGenerationCostSummarySince,
  getGenerationJobById,
  listPendingGenerationResults,
  listSweepableGenerationJobs,
  reserveGenerationJob,
  updateGenerationJob,
} from "@/lib/db/queries/generation-jobs";
import { getAudioStorage } from "./audio-storage";
import { createCostAlertNotifier } from "./cost-monitor";
import {
  createHappyShrimpClient,
  getHappyShrimpConfig,
  HappyShrimpConfigError,
} from "./happyshrimp";
import {
  GenerationService,
  GenerationServiceError,
  getGenerationRuntimeConfig,
  type GenerationStore,
} from "./generation-service";
import { createSweepThrottle, type SweepThrottle } from "./sweep-scheduler";

export const drizzleGenerationStore: GenerationStore = {
  findById: getGenerationJobById,
  findByClientRequestId: findGenerationJobByClientRequestId,
  countQuotaUsage: countQuotaGenerationJobs,
  reserve: reserveGenerationJob,
  create: createGenerationJobRecord,
  update: updateGenerationJob,
  listSweepable: listSweepableGenerationJobs,
  listPendingResults: listPendingGenerationResults,
  acknowledgeResults: acknowledgeGenerationResults,
  costSummarySince: getGenerationCostSummarySince,
};

/** Builds the production service; throws GenerationServiceError when provider config is missing. */
export function getGenerationService(
  env: Record<string, string | undefined> = process.env
): GenerationService {
  let client;
  try {
    client = createHappyShrimpClient(getHappyShrimpConfig(env));
  } catch (error) {
    if (error instanceof HappyShrimpConfigError) {
      throw new GenerationServiceError(
        error.code === "disabled" ? "provider_disabled" : "provider_not_configured",
        503,
        error.message
      );
    }
    throw error;
  }
  return new GenerationService({
    store: drizzleGenerationStore,
    client,
    storage: getAudioStorage(env),
    config: getGenerationRuntimeConfig(env),
    alertNotifier: createCostAlertNotifier({ webhookUrl: env.COST_ALERT_WEBHOOK_URL }),
  });
}

/**
 * Read-only service for result queries (pending list / acknowledge) that do
 * not need a configured provider; syncJob and createJob throw
 * `provider_not_configured` if ever invoked through it.
 */
export function getGenerationReadService(
  env: Record<string, string | undefined> = process.env
): GenerationService {
  return new GenerationService({
    store: drizzleGenerationStore,
    client: null,
    storage: getAudioStorage(env),
    config: getGenerationRuntimeConfig(env),
  });
}

let requestSweepThrottle: SweepThrottle | null = null;

function getRequestSweepThrottle(): SweepThrottle {
  if (!requestSweepThrottle) {
    const config = getGenerationRuntimeConfig(process.env);
    requestSweepThrottle = createSweepThrottle({
      minIntervalMs: config.sweepMinIntervalMs,
      run: () => getGenerationService().sweepActiveJobs(),
      onError: (error) => {
        const code = error instanceof GenerationServiceError ? error.code : "sweep_failed";
        console.warn("[generation-sweep] post-request sweep skipped", code);
      },
    });
  }
  return requestSweepThrottle;
}

/**
 * Post-request sweep fallback for hosts without sub-daily cron: called from
 * `after()` in generation routes, at most once per GENERATION_SWEEP_MIN_INTERVAL_MS
 * per server instance, never concurrently. Never throws.
 */
export function runThrottledGenerationSweep(): Promise<void> {
  const throttle = getRequestSweepThrottle();
  if (!throttle.maybeRun()) return Promise.resolve();
  return throttle.whenIdle();
}
