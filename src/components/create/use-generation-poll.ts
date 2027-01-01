"use client";

import { useEffect, useRef } from "react";
import { fetchGeneration, type GenerationJobView } from "@/lib/api";
import { nextGenerationPollDelayMs } from "@/lib/music/poll-schedule";

/**
 * Polls an active AI generation job with backoff (2s → 4s → 8s → 10s) and pauses
 * while the page is hidden so background tabs / WebViews do not keep querying
 * the paid provider. After 3 consecutive failures it stops and surfaces error.
 */
export function useGenerationPoll({
  activeJobId,
  enabled,
  onJob,
  onPollFailed,
}: {
  activeJobId: string | null;
  enabled: boolean;
  onJob: (job: GenerationJobView) => void;
  onPollFailed: (error: unknown) => void;
}): void {
  const onJobRef = useRef(onJob);
  const onFailedRef = useRef(onPollFailed);
  useEffect(() => {
    onJobRef.current = onJob;
    onFailedRef.current = onPollFailed;
  }, [onJob, onPollFailed]);

  useEffect(() => {
    if (!activeJobId || !enabled) return;
    const jobId = activeJobId;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let failures = 0;
    let count = 0;

    const clearTimer = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    };
    const isHidden = () => typeof document !== "undefined" && document.hidden;
    const schedule = (delay: number) => {
      clearTimer();
      if (cancelled || isHidden()) return;
      timer = setTimeout(() => void tick(), delay);
    };

    async function tick() {
      try {
        const job = await fetchGeneration(jobId);
        if (cancelled) return;
        failures = 0;
        onJobRef.current(job);
        if (job.status === "queued" || job.status === "generating") {
          const delay = nextGenerationPollDelayMs(count);
          count += 1;
          schedule(delay);
        }
      } catch (error) {
        if (cancelled) return;
        failures += 1;
        if (failures >= 3) {
          onFailedRef.current(error);
          return;
        }
        schedule(3_000);
      }
    }

    const onVisibilityChange = () => {
      if (cancelled || isHidden()) return;
      clearTimer();
      void tick();
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    schedule(250);
    return () => {
      cancelled = true;
      clearTimer();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [activeJobId, enabled]);
}
