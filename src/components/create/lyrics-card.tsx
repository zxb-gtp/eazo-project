"use client";

import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import type { LyricMode } from "@/lib/create/studio-session";
import {
  LYRICS_MAX_CHARS,
  LYRICS_MAX_LINES,
  splitLyricsInput,
} from "@/lib/tracks/lyrics";

interface LyricsCardProps {
  visible: boolean;
  lyricMode: LyricMode;
  value: string;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  onModeChange: (mode: LyricMode) => void;
  onValueChange: (value: string) => void;
  onFillExample: () => void;
  onComplete: () => void;
  onAiWrite?: () => void;
  assistBusy?: "write" | "complete" | null;
  disabled?: boolean;
}

/**
 * Pre-generation confirmed lyrics card (aligned with HTML blueprint #lyrics-card):
 * - Editable draft in BOTH `ai` and `user` modes (AI writes a draft, user edits, confirms).
 * - Never truncates input: over-limit lines/chars show an explicit red status and block generate.
 */
export function LyricsCard({
  visible,
  lyricMode,
  value,
  inputRef,
  onModeChange,
  onValueChange,
  onFillExample,
  onComplete,
  onAiWrite,
  assistBusy = null,
  disabled = false,
}: LyricsCardProps) {
  const { t } = useTranslation();
  const isUser = lyricMode === "user";
  const lines = splitLyricsInput(value);
  const n = lines.length;
  const over = n > LYRICS_MAX_LINES || value.length > LYRICS_MAX_CHARS;
  const statusState = n === 0 || over ? (over ? "over" : "missing") : "ready";
  const statusText = over
    ? t("create.lyricFlow.statusOver", { maxLines: LYRICS_MAX_LINES, maxChars: LYRICS_MAX_CHARS })
    : n === 0
      ? t("create.lyricFlow.statusMissing")
      : t("create.lyricFlow.statusReady", { n });
  const busy = assistBusy !== null || Boolean(disabled);

  return (
    <div className="lyrics-card" id="lyrics-card" hidden={!visible} data-el="lyrics-card">
      <div className="lyrics-head">
        <span className="lyrics-head-label">{t("create.lyricsHeadLabel")}</span>
        <div className="segmented" id="lyric-mode-switch" role="tablist" aria-label={t("create.lyricsAria")}>
          <button
            type="button"
            data-lyric-mode="ai"
            className={lyricMode === "ai" ? "active" : undefined}
            role="tab"
            aria-selected={lyricMode === "ai" ? "true" : "false"}
            data-el="lyric-mode-ai"
            onClick={() => onModeChange("ai")}
          >
            {t("create.lyricModeAi")}
          </button>
          <button
            type="button"
            data-lyric-mode="user"
            className={lyricMode === "user" ? "active" : undefined}
            role="tab"
            aria-selected={lyricMode === "user" ? "true" : "false"}
            data-el="lyric-mode-user"
            onClick={() => onModeChange("user")}
          >
            {t("create.lyricModeUser")}
          </button>
        </div>
      </div>
      <p className="lyrics-hint" id="lyrics-ai-hint">
        {isUser ? t("create.lyricFlow.userHint") : t("create.lyricsAiHint")}
      </p>
      <div className={`lyrics-status-bar ${statusState}`} id="lyrics-status-bar" role="status">
        <span className="lyrics-status-dot" aria-hidden="true"></span>
        <span id="lyrics-status-text">{statusText}</span>
      </div>
      <div className="lyrics-editor-wrap" id="lyrics-editor-wrap">
        <textarea
          ref={inputRef}
          id="lyrics-input"
          rows={7}
          maxLength={LYRICS_MAX_CHARS}
          aria-label={t("create.lyricFlow.inputAria")}
          placeholder={t("create.lyricsPlaceholder")}
          data-el="lyrics-input"
          value={value}
          disabled={disabled}
          onChange={(e) => onValueChange(e.target.value)}
        ></textarea>
        <div className="lyrics-tools">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span
              className={over || value.length >= 900 ? "lyrics-count warn" : "lyrics-count"}
              id="lyrics-count"
            >
              {t("lyrics.count", { n, len: value.length })}
            </span>
            <span
              className="lyrics-count"
              ref={(el) => {
                if (el) el.setAttribute("style", "color:#7E969E");
              }}
            >
              {t("create.lyricFlow.countSideHint")}
            </span>
          </div>
          <div className="lyrics-tool-btns">
            {onAiWrite ? (
              <button
                type="button"
                className="lyrics-tool-btn accent"
                id="lyrics-ai-write-btn"
                data-el="lyrics-ai-write"
                disabled={busy}
                onClick={onAiWrite}
              >
                {assistBusy === "write"
                  ? t("create.lyricFlow.aiWriting")
                  : n
                    ? t("create.lyricFlow.aiRewriteBtn")
                    : t("create.lyricFlow.aiWriteBtn")}
              </button>
            ) : null}
            <button
              type="button"
              className="lyrics-tool-btn"
              id="lyrics-example-btn"
              data-el="lyrics-example"
              disabled={busy}
              onClick={onFillExample}
            >
              {t("create.lyricsExampleBtn")}
            </button>
            <button
              type="button"
              className="lyrics-tool-btn"
              id="lyrics-complete-btn"
              data-el="lyrics-complete"
              disabled={busy}
              onClick={onComplete}
            >
              {assistBusy === "complete" ? t("create.lyricFlow.completing") : t("create.lyricsCompleteBtn")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
