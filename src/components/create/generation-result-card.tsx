"use client";

import { useTranslation } from "react-i18next";
import { cn } from "@/utils/utils";
import type { DraftResult } from "@/lib/create/studio-session";
import { formatDuration } from "@/lib/ui/demo-format";
import { lyricSourceLabel } from "@/lib/tracks/lyrics";
import { PlayIcon } from "@/components/community/track-icons";
import { TrackCover, SourceBadge } from "@/components/community/track-cover";
import { modeTextFor } from "@/components/community/track-card";

interface GenerationResultCardProps {
  draft: DraftResult;
  publishing: boolean;
  savingPrivate?: boolean;
  onTitleChange: (title: string) => void;
  onTitleCommit?: (title: string) => void;
  onPreview: () => void;
  onToggleVisibility: () => void;
  onRelightLyrics?: () => void;
  onGoMe: () => void;
  onGoFeed: () => void;
  onNew: () => void;
}

/**
 * Post-generation result card (aligned with reference renderResult):
 * - Track is already saved privately to "我的" (badge shows 未公开 · 已存到我的).
 * - Confirmed lyrics are READ-ONLY; changing words goes through "改词重唱" (new job).
 * - Primary button plays game or opens pure-listen player; secondary publishes / makes private.
 */
export function GenerationResultCard({
  draft,
  publishing,
  savingPrivate = false,
  onTitleChange,
  onTitleCommit,
  onPreview,
  onToggleVisibility,
  onRelightLyrics,
  onGoMe,
  onGoFeed,
  onNew,
}: GenerationResultCardProps) {
  const { t } = useTranslation();
  const hasGame = draft.gameEnabled !== false;
  const isPublic = Boolean(draft.published);
  const lineCount = draft.lyrics ? draft.lyrics.length : 0;
  const sourceLabel = lyricSourceLabel(t, draft);

  let statusBadgeText = t("create.lyricFlow.badgePrivateSaved");
  if (isPublic) statusBadgeText = t("create.lyricFlow.badgePublic");
  else if (savingPrivate && !draft.privateTrackId) statusBadgeText = t("create.lyricFlow.badgeSaving");

  const moreNote = isPublic
    ? t("create.resultMorePublic")
    : draft.previewed && !draft.summaryStaleAfterGame
      ? t("create.resultMorePreviewed")
      : t("create.resultMorePrivate");

  return (
    <div id="create-result" data-el="result-card">
      <div className="result-head-bar">
        <b>{t("create.resultHeadDone")}</b>
        <span>{isPublic ? t("create.resultHeadPublic") : t("create.resultHeadSaved")}</span>
      </div>
      <div className="result-card" data-status={isPublic ? "visible" : "private"} data-game={hasGame ? "1" : "0"}>
        <div className="result-top">
          <TrackCover coverSeed={draft.coverSeed} chartSeed={draft.chartSeed} mark={draft.mark} className="result-cover" />
          <div className="result-info">
            <div className="badge-row">
              <SourceBadge audioSource={draft.audioSource} />
              <span className={cn("badge", isPublic ? "local" : "private-badge")}>
                {statusBadgeText}
              </span>
              {!hasGame ? <span className="badge imported">{t("create.lyricFlow.badgePure")}</span> : null}
            </div>
            <input
              className="result-title-input"
              id="result-title-input"
              maxLength={40}
              value={draft.title}
              aria-label={t("create.titleAria")}
              data-el="title-input"
              onChange={(e) => onTitleChange(e.target.value.slice(0, 40))}
              onBlur={(e) => onTitleCommit?.(e.target.value.trim().slice(0, 40))}
            />
            <div className="result-meta">
              {`@${draft.artist} · ${formatDuration(draft.durationMs)} · BPM ${draft.bpm}`}
              <br />
              {hasGame
                ? `${t("feed.diffWord")} ${draft.difficulty} · ${modeTextFor(t, draft)}`
                : t("create.resultMetaPureGame")}
              <br />
              {draft.hasVocals
                ? t("create.resultMetaVocal", { source: sourceLabel })
                : t("create.resultMetaInstrumental")}
            </div>
          </div>
        </div>

        {draft.hasVocals ? (
          <div className="result-lyrics" id="result-lyrics-block">
            <div className="lyrics-result-head">
              <span className="lyrics-result-title">
                {t("create.lyricsTitle")}{" "}
                <span>
                  {sourceLabel} · {t("create.lyricsLineCount", { n: lineCount })}
                </span>
              </span>
              {onRelightLyrics ? (
                <button
                  className="lyrics-result-edit"
                  id="result-relyric-btn"
                  type="button"
                  data-el="result-relyric-btn"
                  onClick={onRelightLyrics}
                >
                  {t("create.lyricFlow.relightBtn")}
                </button>
              ) : null}
            </div>
            {draft.lyrics && draft.lyrics.length ? (
              <div className="lyrics-lines">
                {draft.lyrics.map((l, i) => (
                  <span key={i}>{l.text}</span>
                ))}
              </div>
            ) : (
              <p className="lyrics-hint">{t("create.lyricsEmptyHint")}</p>
            )}
            <p className="lyrics-locked-note">{t("create.lyricFlow.readonlyNote")}</p>
          </div>
        ) : null}

        <div className="result-actions">
          <button
            className="primary-btn"
            id="result-play-btn"
            type="button"
            data-el="result-primary-action"
            onClick={onPreview}
          >
            <PlayIcon /> {hasGame ? t("create.previewThis") : t("create.lyricFlow.listenThisBtn")}
          </button>
          <button
            className="ghost-btn"
            id="result-publish-btn"
            type="button"
            data-el={isPublic ? "result-unpublish-btn" : "result-publish-btn"}
            disabled={publishing}
            onClick={onToggleVisibility}
          >
            {publishing
              ? t("common.loading")
              : isPublic
                ? t("create.lyricFlow.makePrivateBtn")
                : t("create.lyricFlow.publishBtn")}
          </button>
        </div>

        <div className="result-more">
          <span>{moreNote}</span>
          <div className="result-more-links">
            <span style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
              <button className="text-btn" id="result-go-me" type="button" data-el="result-go-me" onClick={onGoMe}>
                {t("create.lyricFlow.goMe")}
              </button>
              {isPublic ? (
                <button className="text-btn" id="result-go-feed" type="button" onClick={onGoFeed}>
                  {t("create.goFeed")}
                </button>
              ) : null}
            </span>
            <button className="text-btn" id="result-new-btn" type="button" onClick={onNew}>
              {t("create.newAgain")}
            </button>
          </div>
        </div>

        <p className="demo-note">{t("create.resultDemoNote")}</p>
      </div>
    </div>
  );
}
