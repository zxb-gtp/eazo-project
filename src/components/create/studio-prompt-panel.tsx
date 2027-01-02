"use client";

import { useEffect, useState, type ReactNode, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import type { StudioMode } from "@/lib/create/studio-session";

// The reference Demo is a single page whose hidden #prompt-panel copy and #file-name/#file-detail
// text survive mode/tab switches. Keep the same "last painted" copy across route remounts;
// a hard reload starts from a fresh module and falls back to the initial values.
let lastPromptFieldMode: "ai" | "local" | null = null;
let lastImportFileText: { name: string; detail: string } | null = null;

interface StudioPromptPanelProps {
  mode: StudioMode;
  prompt: string;
  onPromptChange: (value: string) => void;
  promptRef: RefObject<HTMLTextAreaElement | null>;
  importMeta: { name: string; bpm: number } | null;
  onSelectFile: (file: File) => void;
  onUseSampleAudio: () => void;
  onClearImport: () => void;
  promptAiSlot?: ReactNode;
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
  promptAiSlot,
}: StudioPromptPanelProps) {
  const { t } = useTranslation();

  // Reference setCreateMode only rewrites the prompt label/placeholder in "ai" and "local" modes.
  // Import mode hides #prompt-panel without touching them, so the previous copy stays in the DOM.
  const [fieldMode, setFieldMode] = useState<"ai" | "local">(() =>
    mode === "local" ? "local" : mode === "ai" ? "ai" : lastPromptFieldMode ?? "ai"
  );
  useEffect(() => {
    if (mode === "ai" || mode === "local") {
      lastPromptFieldMode = mode;
      setFieldMode(mode);
    }
  }, [mode]);
  const isLocal = fieldMode === "local";
  const placeholder = isLocal ? t("create.promptPlaceholderLocal") : t("create.promptPlaceholderAi");
  // Reference updateImportUI leaves the last file name/detail text in the hidden #file-selected node.
  const fileNow = importMeta
    ? { name: importMeta.name, detail: t("create.fileDetail", { bpm: importMeta.bpm }) }
    : null;
  if (fileNow) lastImportFileText = fileNow;
  const fileShown = fileNow ?? lastImportFileText ?? { name: "—", detail: "—" };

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
            <b id="file-name">{fileShown.name}</b>
            <small id="file-detail">{fileShown.detail}</small>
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
        {promptAiSlot}
      </div>
    </>
  );
}
