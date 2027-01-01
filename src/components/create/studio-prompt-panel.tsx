"use client";

import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import type { StudioMode } from "@/lib/create/studio-session";

interface StudioPromptPanelProps {
  mode: StudioMode;
  prompt: string;
  onPromptChange: (value: string) => void;
  promptRef: RefObject<HTMLTextAreaElement | null>;
  importMeta: { name: string; bpm: number } | null;
  onSelectFile: (file: File) => void;
  onUseSampleAudio: () => void;
  onClearImport: () => void;
}

export function StudioPromptPanel({
  mode,
  prompt,
  onPromptChange,
  promptRef,
  importMeta,
  onSelectFile,
  onUseSampleAudio,
  onClearImport,
}: StudioPromptPanelProps) {
  const { t } = useTranslation();

  const examples = [
    { label: t("create.chip1Label"), prompt: t("create.chip1Prompt") },
    { label: t("create.chip2Label"), prompt: t("create.chip2Prompt") },
    { label: t("create.chip3Label"), prompt: t("create.chip3Prompt") },
    { label: t("create.chip4Label"), prompt: t("create.chip4Prompt") },
  ];

  // Reference setCreateMode keeps the "local" prompt copy whenever mode leaves "ai"
  // (import hides #prompt-panel, so the label/placeholder simply stay on the local copy).
  const isLocal = mode !== "ai";
  const placeholder = isLocal ? t("create.promptPlaceholderLocal") : t("create.promptPlaceholderAi");

  return (
    <>
      <div className="import-panel" id="import-panel" hidden={mode !== "import"} data-el="import-panel">
        <label className="file-drop">
          <input
            type="file"
            id="audio-file"
            accept="audio/*"
            data-el="import-file-input"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onSelectFile(file);
            }}
          />
          <div className="file-drop-icon">🎧</div>
          <b>{t("create.importPickTitle")}</b>
          <span>{t("create.importPickLine1")}<br />{t("create.importPickLine2")}</span>
        </label>
        <button
          className="ghost-btn"
          id="use-demo-audio"
          type="button"
          data-el="use-demo-audio"
          onClick={onUseSampleAudio}
        >
          {t("create.useSampleAudio")}
        </button>
        <div className="file-selected" id="file-selected" hidden={!importMeta}>
          <div>
            <b id="file-name">{importMeta ? importMeta.name : "—"}</b>
            <small id="file-detail">
              {importMeta ? t("create.fileDetail", { bpm: importMeta.bpm }) : "—"}
            </small>
          </div>
          <button className="text-btn" id="clear-file" type="button" onClick={onClearImport}>
            {t("create.removeFile")}
          </button>
        </div>
      </div>

      <div id="prompt-panel" hidden={mode === "import"}>
        <div className="field-head">
          <label htmlFor="prompt-input" id="prompt-label">
            {isLocal ? t("create.promptLabelLocal") : t("create.promptLabelAi")}
          </label>
          <span id="prompt-count" className={prompt.length >= 450 ? "warn" : undefined}>
            {prompt.length} / 500
          </span>
        </div>
        <textarea
          ref={promptRef}
          id="prompt-input"
          maxLength={500}
          rows={4}
          placeholder={placeholder}
          data-el="prompt-input"
          value={prompt}
          onChange={(e) => onPromptChange(e.target.value.slice(0, 500))}
        ></textarea>
        <div className="example-chips" id="example-chips">
          {examples.map((ex, i) => (
            <button
              key={i}
              type="button"
              data-prompt={ex.prompt}
              data-el={`prompt-example-${i + 1}`}
              onClick={() => {
                onPromptChange(ex.prompt);
                requestAnimationFrame(() => promptRef.current?.focus());
              }}
            >
              {ex.label}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}
