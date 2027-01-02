/**
 * Localized user-facing copy for AI generation errors (`create.genError.*`).
 *
 * Rules:
 * - Never surface raw backend/provider English `message` strings to users.
 * - Match by machine `code` first (never lump all HTTP 429s together: concurrent
 *   inflight cap `too_many_active_jobs` and daily quota `daily_limit_reached` are
 *   both HTTP 429 with distinct user actions).
 * - Job-level failures (`job.status === 'failed' | 'uncertain'`, delivered inside
 *   HTTP 200/201 `{ job }` or later polls) pass `job.errorCode` here too.
 */

export type GenErrorTranslate = (
  key: string,
  options?: Record<string, unknown>
) => string;

export const GEN_ERROR_LOCALE_KEYS: readonly string[] = [
  "generic",
  "insufficient_balance",
  "daily_limit_reached",
  "too_many_active_jobs",
  "provider_circuit_open",
  "rate_limited",
  "invalid_prompt",
  "prompt_too_long",
  "provider_not_configured",
  "provider_disabled",
  "storage_not_configured",
  "provider_unreachable",
  "provider_unavailable",
  "provider_forbidden",
  "PROVIDER_CREATE_UNCERTAIN",
  "PROVIDER_SUBMIT_INTERRUPTED",
  "USER_ABANDONED_UNCERTAIN",
  "abandon_limit_reached",
  "job_not_abandonable",
  "custom_lyrics_instrumental",
  "custom_lyrics_empty",
  "custom_lyrics_too_long",
  "custom_lyrics_too_many_lines",
  "text_ai_unavailable",
  "text_ai_invalid_output",
  "text_ai_rate_limited",
  "custom_lyrics_prompt_too_long",
  "lyrics_required",
  "PROVIDER_QUERY_FAILED",
  "PROVIDER_STATUS_UNKNOWN",
  "WAIT_TIMEOUT",
  "AUDIO_MISSING",
  "AUDIO_DOWNLOAD_FAILED",
  "AUDIO_DOWNLOAD_FAILED_EXHAUSTED",
  "AUDIO_INVALID",
  "AUDIO_DURATION_OUT_OF_RANGE",
  "AUDIO_FORMAT_UNSUPPORTED",
  "AUDIO_STORAGE_FAILED",
  "AUDIO_STORAGE_FAILED_EXHAUSTED",
  "AUDIO_TOO_LARGE",
  "invalid_api_key",
  "provider_canceled",
  "USER_CANCELED",
  "USER_CANCELED_PRE_SUBMIT",
  "cancel_limit_reached",
  "job_not_cancelable",
  "provider_failed",
  "poll_failed",
  "network_error",
] as const;

const GEN_ERROR_KEY_SET: ReadonlySet<string> = new Set(GEN_ERROR_LOCALE_KEYS);

/** Backend/upstream codes that share a clearer existing `create.genError` key. */
const GEN_ERROR_CODE_ALIAS: Record<string, string> = {
  quota_exceeded: "daily_limit_reached",
  provider_error: "provider_failed",
  invalid_request: "provider_failed",
  invalid_response: "provider_unavailable",
  invalid_task_id: "provider_unavailable",
};

export const DEFAULT_ABANDON_LIMIT = 2;
export const DEFAULT_CANCEL_LIMIT = 3;

export function resolveGenerationErrorText(
  t: GenErrorTranslate,
  input: { code?: string | null; status?: number },
  opts: { abandonLimit?: number; cancelLimit?: number } = {}
): string {
  const abandonLimit = opts.abandonLimit ?? DEFAULT_ABANDON_LIMIT;
  const cancelLimit = opts.cancelLimit ?? DEFAULT_CANCEL_LIMIT;
  const rawCode = typeof input.code === "string" && input.code.trim() ? input.code.trim() : null;
  const code = rawCode ? (GEN_ERROR_CODE_ALIAS[rawCode] ?? rawCode) : null;

  if (code && GEN_ERROR_KEY_SET.has(code)) {
    return t(`create.genError.${code}`, { abandonLimit, cancelLimit });
  }

  // Legacy code fallback only when a specific code was not recognized above.
  if (input.status === 429) return t("create.genError.rate_limited");
  if (input.status === 401) return t("create.signInFirstToast");
  if (input.status === 503) return t("create.genError.provider_unavailable");
  return t("create.genFailedToast");
}
