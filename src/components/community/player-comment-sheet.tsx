"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { formatNum } from "@/lib/ui/demo-format";
import { commentAvatarText, type PlayerComment } from "@/lib/tracks/player-model";
import { PlayerHeartIcon } from "./player-icons";

interface PlayerCommentSheetProps {
  open: boolean;
  openEpoch: number;
  comments: readonly PlayerComment[];
  commentCount: number;
  demoMode?: boolean;
  isPrivate?: boolean;
  onClose: () => void;
  onSubmit: (text: string) => Promise<boolean>;
}

/** Exact Demo #comment-layer half-screen bottom sheet (lines 889-904 + 1517-1574). */
export function PlayerCommentSheet({ open, openEpoch, comments, commentCount, demoMode = false, isPrivate = false, onClose, onSubmit }: PlayerCommentSheetProps) {
  const { t } = useTranslation();
  // Derived reset: each openComments increments openEpoch, so draft reads as '' until user types again.
  const draftKey = open ? `open-${openEpoch}` : "closed";
  const [inputState, setInputState] = useState({ key: draftKey, value: "" });
  const [submitting, setSubmitting] = useState(false);
  const draft = inputState.key === draftKey ? inputState.value : "";
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  // Demo openComments and submitComment both reset #comment-list scrollTop to 0.
  useEffect(() => {
    if (open && listRef.current) listRef.current.scrollTop = 0;
  }, [open, comments]);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const text = draft.trim();
    if (!text) {
      inputRef.current?.focus();
      return;
    }
    if (submitting) return;
    setSubmitting(true);
    try {
      const ok = await onSubmit(text.slice(0, 200));
      if (ok) setInputState({ key: draftKey, value: "" });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="comment-layer"
      id="comment-layer"
      hidden={!open}
      role="dialog"
      aria-modal="true"
      aria-label={t("player.commentSheetAria")}
      data-el="comment-layer"
    >
      <div className="comment-backdrop" data-close-comments="" onClick={onClose}></div>
      <section className="comment-sheet" id="comment-sheet">
        <div className="comment-handle" aria-hidden="true"></div>
        <div className="comment-head">
          <h2>{t("player.commentsTitle")}{" "}<span id="comment-total">{open ? formatNum(commentCount) : 0}</span></h2>
          <button className="comment-close" type="button" data-close-comments="" aria-label={t("player.closeCommentsAria")} onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="comment-list" id="comment-list" ref={listRef}>
          {open ? (
            <>
              {comments.map((c, i) => (
                <div key={`${c.user}-${i}`} className={c.mine ? "comment-item mine" : "comment-item"}>
                  <span className="comment-avatar">{commentAvatarText(c.user)}</span>
                  <div className="comment-body">
                    <div className="comment-name-row">
                      <b>{c.user}</b>
                      {c.mine ? <em className="mine-tag">{t("player.mineBadge")}</em> : null}
                      <time>{c.time || ""}</time>
                    </div>
                    <p>{c.text}</p>
                    <span className="comment-item-foot"><PlayerHeartIcon liked={false} /> {Number(c.likes) || 0}</span>
                  </div>
                </div>
              ))}
              <p className="comment-list-note">
                {demoMode
                  ? isPrivate
                    ? t("player.commentFootNotePrivate")
                    : t("player.commentFootNoteDemo")
                  : t("player.commentFootNote")}
              </p>
            </>
          ) : null}
        </div>
        <form className="comment-form" id="comment-form" autoComplete="off" onSubmit={handleSubmit}>
          <input
            ref={inputRef}
            id="comment-input"
            type="text"
            maxLength={200}
            placeholder={t("player.commentPlaceholder")}
            aria-label={t("player.commentInputAria")}
            value={draft}
            onChange={(e) => setInputState({ key: draftKey, value: e.target.value })}
          />
          <button type="submit" id="comment-send" disabled={!draft.trim() || submitting}>
            {t("player.sendComment")}
          </button>
        </form>
      </section>
    </div>
  );
}
