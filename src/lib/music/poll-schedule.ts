/** Client-side polling schedule for active AI generation jobs. */
export const GEN_POLL_INITIAL_MS = 2_000;
export const GEN_POLL_MAX_MS = 10_000;
export const GEN_POLL_BACKOFF_STEPS = 3;

/**
 * Delay before the next status poll. Ramps 2s → 4s → 8s → 10s (cap) as a job
 * stays active, so a long generation does not keep hitting
 * `/api/generations/[id]` (and the provider task query behind it) every 2s.
 */
export function nextGenerationPollDelayMs(pollsCompleted: number): number {
  const completed = Number.isFinite(pollsCompleted) ? Math.max(0, Math.floor(pollsCompleted)) : 0;
  const steps = Math.min(GEN_POLL_BACKOFF_STEPS, completed);
  return Math.min(GEN_POLL_MAX_MS, GEN_POLL_INITIAL_MS * 2 ** steps);
}
