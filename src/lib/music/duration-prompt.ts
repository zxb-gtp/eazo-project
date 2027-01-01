import { HAPPYSHRIMP_PROMPT_MAX_CHARS } from "./happyshrimp";

/**
 * Injects target duration guidance into prompt (official input.prompt supports describing expected duration,
 * though actual duration may still vary). Always keeps final prompt <= 500-char product budget.
 */
export function buildInitialDurationPrompt(prompt: string, minMs: number, maxMs: number): string {
  const targetSec = Math.round((minMs + maxMs) / 2000);
  const minSec = Math.round(minMs / 1000);
  const maxSec = Math.round(maxMs / 1000);
  const hint = `（全曲总时长约${targetSec}秒，控制在${minSec}到${maxSec}秒内，前奏尾奏简短紧凑）`;
  return fitPromptWithHint(prompt, hint);
}

/**
 * Directional prompt for duration retry: explicitly tells the model which way to adjust duration.
 */
export function buildDurationRetryPrompt(
  prompt: string,
  actualDurationMs: number | null,
  minMs: number,
  maxMs: number
): string {
  const targetSec = Math.round((minMs + maxMs) / 2000);
  let hint: string;
  if (actualDurationMs !== null && actualDurationMs < minMs) {
    hint = `（上次生成只有约${Math.round(actualDurationMs / 1000)}秒，偏短！这次请大幅加长歌曲，延展主歌与副歌段落，目标完整时长${targetSec}秒）`;
  } else if (actualDurationMs !== null && actualDurationMs > maxMs) {
    hint = `（上次生成约${Math.round(actualDurationMs / 1000)}秒，偏长！这次请精简编曲段落，删减多余前奏尾奏，目标完整时长${targetSec}秒）`;
  } else {
    hint = `（请控制全曲时长在${targetSec}秒左右，结构紧凑完整）`;
  }
  return fitPromptWithHint(prompt, hint);
}

function fitPromptWithHint(prompt: string, hint: string): string {
  const clean = prompt.trim();
  const maxBase = Math.max(0, HAPPYSHRIMP_PROMPT_MAX_CHARS - hint.length - 1);
  const base = clean.length > maxBase ? clean.slice(0, maxBase) : clean;
  return `${base} ${hint}`.trim().slice(0, HAPPYSHRIMP_PROMPT_MAX_CHARS);
}
