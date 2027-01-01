import { drizzleCircuitBreakerStore } from "@/lib/db/queries/provider-circuit-breaker";
import {
  abandonGenerationJob,
  acknowledgeGenerationResults,
  cancelGenerationJob,
  claimGenerationDurationRetry,
  countProviderInFlightGenerationJobs,
  countQuotaGenerationJobs,
  createGenerationJobRecord,
  findGenerationJobByClientRequestId,
  getGenerationCostSummarySince,
  getGenerationJobById,
  listPendingGenerationResults,
  listSweepableGenerationJobs,
  reserveGenerationJob,
  updateGenerationJob,
  updateGenerationJobIfStatus,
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
  type GenerationRuntimeConfig,
  type GenerationStore,
} from "./generation-service";
import { PostgresCircuitBreaker } from "./provider-circuit-breaker";
import { createSweepThrottle, type SweepThrottle } from "./sweep-scheduler";
import { SignedUrlCache } from "./signed-url-cache";

export const drizzleGenerationStore: GenerationStore = {
  findById: getGenerationJobById,
  findByClientRequestId: findGenerationJobByClientRequestId,
  countQuotaUsage: countQuotaGenerationJobs,
  reserve: reserveGenerationJob,
  abandon: abandonGenerationJob,
  cancel: cancelGenerationJob,
  create: createGenerationJobRecord,
  update: updateGenerationJob,
  updateIfStatus: updateGenerationJobIfStatus,
  claimDurationRetry: claimGenerationDurationRetry,
  countProviderInFlight: countProviderInFlightGenerationJobs,
  listSweepable: listSweepableGenerationJobs,
  listPendingResults: listPendingGenerationResults,
  acknowledgeResults: acknowledgeGenerationResults,
  costSummarySince: getGenerationCostSummarySince,
};

let sharedCircuitBreaker: { key: string; breaker: PostgresCircuitBreaker } | null = null;
const sharedSignedUrlCache = new SignedUrlCache();

/**
 * Database-backed circuit breaker shared across all server instances connected
 * to the same DATABASE_URL (including Serverless / multi-instance deployments).
 * `getGenerationService()` creates a new service per request, so the stateless
 * breaker wrapper (backed by Postgres) lives at module scope.
 */
function getSharedProviderBreaker(config: GenerationRuntimeConfig): PostgresCircuitBreaker {
  const key = `${config.breakerFailureThreshold}:${config.breakerCooldownMs}`;
  if (!sharedCircuitBreaker || sharedCircuitBreaker.key !== key) {
    sharedCircuitBreaker = {
      key,
      breaker: new PostgresCircuitBreaker({
        store: drizzleCircuitBreakerStore,
        provider: "happyshrimp",
        failureThreshold: config.breakerFailureThreshold,
        cooldownMs: config.breakerCooldownMs,
      }),
    };
  }
  return sharedCircuitBreaker.breaker;
}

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
  const config = getGenerationRuntimeConfig(env);
  return new GenerationService({
    store: drizzleGenerationStore,
    client,
    storage: getAudioStorage(env),
    config,
    providerBreaker: getSharedProviderBreaker(config),
    signedUrlCache: sharedSignedUrlCache,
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
