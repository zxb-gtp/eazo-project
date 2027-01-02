"use client";

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@/utils/utils";
import { formatClock } from "@/lib/ui/demo-format";
import type { StudioMode } from "@/lib/create/studio-session";

export interface ActiveGenerationView {
  mode: StudioMode;
  prompt: string;
  fileName?: string | null;
  stage: number;
  progress: number;
  startedAt: number;
  label: string;
  /** AI vocal generations use the 5-step lyrics timeline (reference renderGenerationPanel). */
  hasVocals?: boolean;
  lyricSource?: "user" | "ai" | null;
  lyricLines?: string[] | null;
  gameEnabled?: boolean;
}

interface GenerationStatusCardProps {
  gen: ActiveGenerationView;
  onCancel: () => void;
  onFallback: () => void;
}

export function GenerationStatusCard({ gen, onCancel, onFallback }: GenerationStatusCardProps) {
  const { t } = useTranslation();
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const kickoff = setTimeout(() => setNowMs(Date.now()), 0);
    const timer = setInterval(() => setNowMs(Date.now()), 200);
    return () => {
      clearTimeout(kickoff);
      clearInterval(timer);
    };
  }, [gen.startedAt]);

  const isAi = gen.mode === "ai";
  const isLocal = gen.mode === "local";
  const withLyrics = isAi && Boolean(gen.hasVocals);
  const hasGame = gen.gameEnabled !== false;
  const lineCount = gen.lyricLines?.length ?? 0;
  const stepLabels = isAi
    ? withLyrics
      ? [
          t("create.genStepsVocal1"),
          t("create.genStepsVocal2User", { n: lineCount }),
          t("create.genStepsVocal3"),
          t("create.genStepsVocal4"),
          t(hasGame ? "create.genStepsVocal5" : "create.genStepsVocal5Pure"),
        ]
      : [
          t("create.genStepsAi1"),
          t("create.genStepsAi2"),
          t("create.genStepsAi3"),
          t(hasGame ? "create.genStepsAi4" : "create.genStepsAi4Pure"),
        ]
    : isLocal
      ? [
          t("create.genStepsLocal1"),
          t("create.genStepsLocal2"),
          t(hasGame ? "create.genStepsLocal3" : "create.genStepsLocal3Pure"),
          t("create.genStepsLocal4"),
        ]
      : [
          t("create.genStepsImport1"),
          t("create.genStepsImport2"),
          t(hasGame ? "create.genStepsImport3" : "create.genStepsImport3Pure"),
          t("create.genStepsImport4"),
        ];

  const titleText = isAi
    ? withLyrics
      ? t("create.genTitleAiVocal")
      : t("create.genTitleAi")
    : isLocal
      ? t("create.genTitleLocal")
      : t("create.genTitleImport");
  const noteText = isAi
    ? withLyrics
      ? t("create.genNoteVocalUser", { n: lineCount })
      : t("create.genNoteAi")
    : t("create.genNoteOther");
  const promptLine = isImport(gen.mode) ? gen.fileName || gen.prompt : gen.prompt;

  return (
    <div id="generation-panel" data-el="generation-panel">
      <div className="gen-card">
        <div className="gen-head">
          <div className="gen-eq" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></div>
          <div className="gen-title">
            <strong>{titleText}</strong>
            <p>{promptLine || t("create.genNoPrompt")}</p>
          </div>
          <span className="gen-stage" id="gen-elapsed">{formatClock(nowMs - gen.startedAt)}</span>
        </div>
        <div className="gen-stage" id="gen-stage-label">{gen.label}</div>
        <div className="progress-track">
          <div className="progress-fill" id="gen-progress" style={{ width: `${gen.progress}%` }}></div>
        </div>
        <div className="gen-steps" id="gen-steps">
          {stepLabels.map((label, i) => (
            <div
              key={i}
              className={cn("gen-step", i < gen.stage && "done", i === gen.stage && "active")}
              data-step={i}
            >
              <i>{i < gen.stage ? "✓" : String(i + 1)}</i>
              <span>{label}</span>
            </div>
          ))}
        </div>
        <div className="gen-actions">
          {isAi && (
            <button className="ghost-btn" id="gen-fallback" type="button" data-el="gen-fallback" onClick={onFallback}>
              {t("create.genFallback")}
            </button>
          )}
          <button className="ghost-btn" id="gen-cancel" type="button" data-el="gen-cancel" onClick={onCancel}>
            {t("create.genCancel")}
          </button>
        </div>
        <p className="demo-note">{noteText}</p>
      </div>
    </div>
  );
}

function isImport(mode: StudioMode): boolean {
  return mode === "import";
}
