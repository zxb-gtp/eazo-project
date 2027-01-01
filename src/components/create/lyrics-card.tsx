"use client";

import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import type { LyricMode } from "@/lib/create/studio-session";
import {
  LYRICS_MAX_CHARS,
  lyricsCountText,
  lyricsCountWarn,
  parseLyricsInput,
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
}

/** Exact Demo #lyrics-card DOM (between #voice-row and #quota-row). */
export function LyricsCard({
  visible,
  lyricMode,
  value,
  inputRef,
  onModeChange,
  onValueChange,
  onFillExample,
  onComplete,
}: LyricsCardProps) {
  const { t } = useTranslation();
  const isUser = lyricMode === "user";
  const countText = lyricsCountText(t, value, parseLyricsInput(value).length);
  const countCls = lyricsCountWarn(value) ? "lyrics-count warn" : "lyrics-count";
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
      <p className="lyrics-hint" id="lyrics-ai-hint" hidden={isUser}>{t("create.lyricsAiHint")}</p>
      <div className="lyrics-editor-wrap" id="lyrics-editor-wrap" hidden={!isUser}>
        <textarea
          ref={inputRef}
          id="lyrics-input"
          maxLength={LYRICS_MAX_CHARS}
          rows={5}
          placeholder={t("create.lyricsPlaceholder")}
          data-el="lyrics-input"
          value={value}
          onChange={(e) => onValueChange(e.target.value.slice(0, LYRICS_MAX_CHARS))}
        ></textarea>
        <div className="lyrics-tools">
          <span className={countCls} id="lyrics-count">{countText}</span>
          <div className="lyrics-tool-btns">
            <button type="button" className="lyrics-tool-btn" id="lyrics-example-btn" data-el="lyrics-example" onClick={onFillExample}>
              {t("create.lyricsExampleBtn")}
            </button>
            <button type="button" className="lyrics-tool-btn" id="lyrics-complete-btn" data-el="lyrics-complete" onClick={onComplete} hidden>
              {t("create.lyricsCompleteBtn")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
