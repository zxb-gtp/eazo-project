/** Pure generation timelines mirroring Demo startGeneration (lines 1315–1332). */

import type { GenerationJobStatus } from "@/lib/api";
import { clamp } from "@/lib/ui/demo-format";

export type TimelineStep = readonly [ms: number, progress: number, labelKey: string];

export const LOCAL_TIMELINE: readonly TimelineStep[] = [
  [0, 8, "stageLocal0"],
  [350, 38, "stageLocal1"],
  [900, 76, "stageLocal2"],
  [1350, 100, "stageLocal3"],
];
export const LOCAL_DONE_MS = 1700;

export const IMPORT_TIMELINE: readonly TimelineStep[] = [
  [0, 8, "stageImport0"],
  [320, 42, "stageImport1"],
  [800, 78, "stageImport2"],
  [1200, 100, "stageImport3"],
];
export const IMPORT_DONE_MS = 1550;

export interface AiProgressMapping {
  stage: number;
  progress: number;
  labelKey: string;
}

/**
 * Maps a real AI job status + elapsed milliseconds onto the Demo's AI stage
 * labels and 0–100 progress bar, staying monotonic and below 100 until succeeded.
 */
export function mapAiJobToProgress(
  status: GenerationJobStatus,
  elapsedMs: number,
  hasVocals = false
): AiProgressMapping {
  const ms = Math.max(0, elapsedMs);
  if (status === "succeeded") {
    return { stage: 5, progress: 100, labelKey: "stageAi5" };
  }
  if (status === "queued") {
    return {
      stage: 0,
      progress: clamp(6 + Math.round(ms / 180), 6, 20),
      labelKey: "stageAi0",
    };
  }
  if (status === "generating") {
    if (ms < 850) {
      return {
        stage: hasVocals ? 1 : 0,
        progress: clamp(6 + Math.round(ms / 30), 6, 24),
        labelKey: hasVocals ? "stageVocalWrite" : "stageAi1",
      };
    }
    const p = clamp(24 + Math.round(((ms - 850) / 40000) * 60), 24, 84);
    if (hasVocals) {
      if (p < 50) return { stage: 1, progress: p, labelKey: "stageVocalWrite" };
      return { stage: 2, progress: p, labelKey: "stageVocal2" };
    }
    if (p < 58) return { stage: 1, progress: p, labelKey: "stageAi1" };
    return { stage: 2, progress: p, labelKey: "stageAi2" };
  }
  return hasVocals
    ? { stage: 3, progress: 92, labelKey: "stageVocalCheck" }
    : { stage: 3, progress: 92, labelKey: "stageAi4" };
}
