"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@/utils/utils";
import type { DraftResult } from "@/lib/create/studio-session";
import { formatDuration } from "@/lib/ui/demo-format";
import {
  LYRICS_MAX_CHARS,
  LYRICS_MAX_LINES,
  lyricSourceLabel,
  lyricsCountText,
  lyricsCountWarn,
  lyricsRawFromTrack,
  parseLyricsInput,
} from "@/lib/tracks/lyrics";
import { PlayIcon } from "@/components/community/track-icons";
import { TrackCover, SourceBadge } from "@/components/community/track-cover";
import { modeTextFor } from "@/components/community/track-card";

interface GenerationResultCardProps {
  draft: DraftResult;
  publishing: boolean;
  lyricsEditing: boolean;
  onTitleChange: (title: string) => void;
  onBeginLyricsEdit: () => void;
  onResultLyricsInput: (raw: string) => void;
  /** Commit the edited lyrics; returns false when rejected (empty) and the editor stays open. */
  onFinishLyricsEdit: (raw: string) => boolean;
  onCancelLyricsEdit: () => void;
  onPreview: () => void;
  onPublish: () => void;
  onGoFeed: () => void;
  onNew: () => void;
}

interface ResultLyricsEditorProps {
  initialRaw: string;
  onInput: (raw: string) => void;
  onCancel: () => void;
  onDone: (raw: string) => boolean;
}

/** Uncontrolled lyrics textarea (reference #result-lyrics-input) — local raw keeps whitespace as typed. */
function ResultLyricsEditor({ initialRaw, onInput, onCancel, onDone }: ResultLyricsEditorProps) {
  const { t } = useTranslation();
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const [raw, setRaw] = useState(initialRaw);

  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    const raf = requestAnimationFrame(() => {
      ta.focus({ preventScroll: true });
      try {
        ta.setSelectionRange(ta.value.length, ta.value.length);
      } catch {
        /* ignore */
      }
    });
    return () => cancelAnimationFrame(raf);
  }, []);

  const countText = lyricsCountText(t, raw, parseLyricsInput(raw).length);
  const countCls = lyricsCountWarn(raw) ? "lyrics-editor-count warn" : "lyrics-editor-count";

  return (
    <div className="lyrics-editor">
      <textarea
        ref={taRef}
        id="result-lyrics-input"
        maxLength={LYRICS_MAX_CHARS}
        rows={5}
        aria-label={t("create.lyricsEditBtn")}
        placeholder={t("create.lyricsResultPlaceholder", { max: LYRICS_MAX_LINES })}
        data-el="result-lyrics-input"
        value={raw}
        onChange={(e) => {
          const next = e.target.value.slice(0, LYRICS_MAX_CHARS);
          setRaw(next);
          onInput(next);
        }}
      ></textarea>
      <div className="lyrics-editor-foot">
        <span className={countCls} id="result-lyrics-count">{countText}</span>
        <div className="lyrics-editor-actions">
          <button className="lyrics-mini-btn" id="result-lyrics-cancel" type="button" data-el="result-lyrics-cancel" onClick={onCancel}>
            {t("common.cancel")}
          </button>
          <button
            className="lyrics-mini-btn primary"
            id="result-lyrics-done"
            type="button"
            data-el="result-lyrics-done"
            onClick={() => {
              const ok = onDone(raw);
              if (!ok) taRef.current?.focus();
            }}
          >
            {t("create.lyricsDone")}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Exact Demo renderResult DOM: real result card with the lyrics block + post-generation lyric editing. */
export function GenerationResultCard({
  draft,
  publishing,
  lyricsEditing,
  onTitleChange,
  onBeginLyricsEdit,
  onResultLyricsInput,
  onFinishLyricsEdit,
  onCancelLyricsEdit,
  onPreview,
  onPublish,
  onGoFeed,
  onNew,
}: GenerationResultCardProps) {
  const { t } = useTranslation();
  const editing = Boolean(lyricsEditing && draft.hasVocals && !draft.published);
  const lineCount = draft.lyrics ? draft.lyrics.length : 0;
  const sourceLabel = lyricSourceLabel(t, draft);

  let lyricsBody: ReactNode = null;
  if (editing) {
    lyricsBody = (
      <ResultLyricsEditor
        key={`${draft.id}-lyrics-editor`}
        initialRaw={lyricsRawFromTrack(draft)}
        onInput={onResultLyricsInput}
        onCancel={onCancelLyricsEdit}
        onDone={onFinishLyricsEdit}
      />
    );
  } else if (draft.lyrics && draft.lyrics.length) {
    lyricsBody = (
      <div className="lyrics-lines">
        {draft.lyrics.map((l, i) => (
          <span key={i}>{l.text}</span>
        ))}
      </div>
    );
  } else {
    lyricsBody = <p className="lyrics-hint">{t("create.lyricsEmptyHint")}</p>;
  }

  return (
    <div id="create-result" data-el="result-card">
      <div className="result-card">
        <div className="result-top">
          <TrackCover coverSeed={draft.coverSeed} chartSeed={draft.chartSeed} className="result-cover" />
          <div className="result-info">
            <div className="badge-row">
              <SourceBadge audioSource={draft.audioSource} />
              <span className={cn("badge", draft.published ? "local" : "imported")}>
                {draft.published ? t("create.publishedBadge") : t("create.draftBadge")}
              </span>
            </div>
            <input
              className="result-title-input"
              id="result-title-input"
              maxLength={40}
              value={draft.title}
              aria-label={t("create.titleAria")}
              data-el="title-input"
              disabled={draft.published}
              onChange={(e) => onTitleChange(e.target.value.slice(0, 40))}
            />
            <div className="result-meta">
              {`@${draft.artist} · ${formatDuration(draft.durationMs)} · BPM ${draft.bpm}`}
              <br />
              {draft.hasVocals
                ? `${t("feed.diffWord")} ${draft.difficulty} · ${modeTextFor(t, draft)}`
                : `${t("feed.diffWord")} ${draft.difficulty} · ${modeTextFor(t, draft)} · ${t("create.instrumentalMeta")}`}
              {draft.hasVocals ? (
                <>
                  <br />
                  {t("create.vocalsMeta", { source: sourceLabel })}
                </>
              ) : null}
            </div>
          </div>
        </div>
        {draft.hasVocals ? (
          <div className="result-lyrics" id="result-lyrics-block">
            <div className="lyrics-result-head">
              <span className="lyrics-result-title">
                {t("create.lyricsTitle")}{" "}
                <span>
                  {sourceLabel} · {editing ? t("create.lyricsEditingLabel") : t("create.lyricsLineCount", { n: lineCount })}
                </span>
              </span>
              {!draft.published && !editing ? (
                <button
                  className="lyrics-result-edit"
                  id="result-edit-lyrics-btn"
                  type="button"
                  data-el="result-edit-lyrics"
                  onClick={onBeginLyricsEdit}
                >
                  {t("create.lyricsEditBtn")}
                </button>
              ) : null}
            </div>
            {lyricsBody}
          </div>
        ) : null}
        <div className="result-actions">
          <button
            className="primary-btn"
            id="result-play-btn"
            type="button"
            data-el="preview-button"
            onClick={onPreview}
          >
            <PlayIcon /> {t("create.previewThis")}
          </button>
          <button
            className={cn("primary-btn", draft.published && "published")}
            id="result-publish-btn"
            type="button"
            data-el="publish-button"
            disabled={draft.published || publishing}
            onClick={onPublish}
          >
            {draft.published ? t("create.publishedCta") : t("create.publishCta")}
          </button>
        </div>
        <div className="result-more">
          <span>{draft.published ? t("create.resultNotePublished") : t("create.resultNoteDraft")}</span>
          <span style={{ display: "flex", gap: 2, alignItems: "center" }}>
            {draft.published ? (
              <button className="text-btn" id="result-go-feed" type="button" onClick={onGoFeed}>
                {t("create.goFeed")}
              </button>
            ) : null}
            <button className="text-btn" id="result-new-btn" type="button" onClick={onNew}>
              {t("create.newAgain")}
            </button>
          </span>
        </div>
        <p className="demo-note">
          {draft.audioSource === "imported"
            ? t("create.resultFootNoteImport")
            : draft.audioSource === "ai"
              ? t("create.resultFootNoteAi")
              : t("create.resultFootNoteLocal")}
        </p>
      </div>
    </div>
  );
}
