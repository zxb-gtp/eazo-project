"use client";

import { Fragment, useState, type MouseEvent, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { useEazo } from "@eazo/sdk/react";
import type { DemoTrack } from "@/lib/tracks/demo-track";
import { showDemoToast } from "@/components/layout/demo-toast";
import { coverVariant, formatNum } from "@/lib/ui/demo-format";
import {
  commentAvatarText,
  playerCounts,
  playerCredits,
  playerReplies,
  playerSlides,
  playerSourceShort,
  PLAYER_DEMO_USER,
  type PlayerComment,
} from "@/lib/tracks/player-model";
import {
  PlayerCommentIcon,
  PlayerHeartIcon,
  PlayerShareIcon,
  PlayerThumbIcon,
} from "./player-icons";

interface PlayerDetailContentProps {
  track: DemoTrack;
  playing?: boolean;
  liked: boolean;
  followed: boolean;
  demoMode?: boolean;
  comments: readonly PlayerComment[];
  commentTotal?: number;
  fillRef: RefObject<HTMLElement | null>;
  knobRef: RefObject<HTMLSpanElement | null>;
  barRef: RefObject<HTMLButtonElement | null>;
  onToggleLike: (nextLiked: boolean) => void;
  onToggleFollow: () => void;
  onOpenComments: () => void;
  onShare: () => void;
  onListen: () => void;
  onMore: () => void;
  onSeek: (e: MouseEvent<HTMLButtonElement>) => void;
}

/** Exact Demo renderPlayer() body inside #player-content (remounted per track.id like Demo innerHTML render). */
// Stable reference keeps React from clobbering rAF-updated aria-valuenow on re-renders.
const PROGRESS_BAR_ARIA = { "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": 0 } as const;

export function PlayerDetailContent({
  track,
  playing = false,
  liked,
  followed,
  demoMode = false,
  comments,
  commentTotal,
  fillRef,
  knobRef,
  barRef,
  onToggleLike,
  onToggleFollow,
  onOpenComments,
  onShare,
  onListen,
  onMore,
  onSeek,
}: PlayerDetailContentProps) {
  const { t } = useTranslation();
  const user = useEazo((s) => s.auth.user);
  const [slide, setSlide] = useState(0);
  const [repliesOpen, setRepliesOpen] = useState(false);
  const { cv, mark: defaultMark } = coverVariant(track.coverSeed);
  const mark = track.mark || defaultMark;
  const slides = playerSlides(t, track);
  const replies = playerReplies(comments);
  const credits = playerCredits(t, track);
  const { likeCount, shareCount } = playerCounts(track, liked);
  const commentCount = commentTotal ?? comments.length;
  const isSelf = demoMode
    ? track.artist === PLAYER_DEMO_USER
    : Boolean(user?.id && track.userId && user.id === track.userId);
  const isPrivate = track.status === "private";
  const hasGame = track.gameEnabled !== false;
  const followBtnActive = isSelf || followed;
  const currentSlide = slides[Math.min(slide, slides.length - 1)] || { lines: [], hashtag: "" };

  const followLabel = isSelf
    ? t("player.followSelf")
    : followed
      ? t("player.followed")
      : t("player.follow");

  function toggleLike() {
    onToggleLike(!liked);
  }

  return (
    <>
      <div className="player-card" id="player-card" data-el="player-card">
        <div
          className={`player-card-bg cv-${cv}`}
          style={track.coverUrl ? {
            backgroundImage: `url("${track.coverUrl}")`,
            backgroundSize: "cover",
            backgroundPosition: "center",
            backgroundRepeat: "no-repeat",
          } : undefined}
        >
          <span className="player-card-grid"></span>
          <span className="player-card-mark">{mark}</span>
        </div>
        <div className="player-card-inner">
          <div className="player-card-head">
            <div className="player-author">
              <span className={`player-avatar cv-${cv}`}><span>{mark}</span></span>
              <b>{track.artist}</b>
            </div>
            <button
              className={liked ? "player-card-like liked" : "player-card-like"}
              id="player-card-like"
              type="button"
              aria-pressed={liked ? "true" : "false"}
              aria-label={liked ? t("player.unlikeAria") : t("player.likeAria")}
              onClick={toggleLike}
            >
              <span id="player-card-like-count">{likeCount.toLocaleString("en-US")}</span>
              <PlayerThumbIcon liked={liked} />
            </button>
          </div>
          <div className="player-card-main" id="player-card-main">
            {repliesOpen ? (
              <div className="player-replies-panel">
                {replies.map((r, i) => (
                  <button key={`${r.user}-${i}`} className="player-reply" type="button" data-open-comments="" onClick={onOpenComments}>
                    <span className="player-reply-avatar">{commentAvatarText(r.user)}</span>
                    <span className="player-reply-body"><b>{r.user}</b><span>{r.text}</span></span>
                  </button>
                ))}
                <button className="player-replies-more" type="button" data-open-comments="" onClick={onOpenComments}>
                  {t("player.viewAllCommentsCount", { count: formatNum(commentCount) })}{" "}<span>›</span>
                </button>
              </div>
            ) : (
              <p className="player-quote">
                {currentSlide.lines.map((line, i) => (
                  <Fragment key={i}>
                    {i > 0 ? <br /> : null}
                    {line}
                  </Fragment>
                ))}
                {currentSlide.hashtag ? (
                  <> <span className="player-hashtag">{currentSlide.hashtag}</span></>
                ) : null}
              </p>
            )}
          </div>
          <div className="player-card-foot">
            <button
              className="player-replies-btn"
              id="player-replies-btn"
              type="button"
              data-el="player-replies-btn"
              onClick={() => {
                if (isPrivate) {
                  showDemoToast(t("player.privateReplyToast"));
                  return;
                }
                setRepliesOpen((v) => !v);
              }}
            >
              {isPrivate
                ? t("player.privateRepliesLabel")
                : repliesOpen
                  ? t("player.backToLyrics")
                  : t("player.viewReplies", { count: replies.length })}
              {!isPrivate ? (
                <>
                  {" "}
                  <span>›</span>
                </>
              ) : null}
            </button>
            <div className="player-dots" id="player-dots" role="tablist" aria-label={t("player.cardDotsAria")}>
              {slides.map((_, i) => (
                <button
                  key={i}
                  className={!repliesOpen && i === slide ? "player-dot active" : "player-dot"}
                  data-player-dot={i}
                  type="button"
                  role="tab"
                  aria-label={t("player.dotAria", { n: i + 1 })}
                  aria-selected={!repliesOpen && i === slide ? "true" : "false"}
                  onClick={() => {
                    setSlide(i);
                    setRepliesOpen(false);
                  }}
                ></button>
              ))}
            </div>
          </div>
        </div>
        <span className="player-sticker" aria-hidden="true">♪</span>
      </div>

      <div className="player-credits">
        <p>{t("player.writerLabel", { name: credits.writer })}</p>
        <p>{t("player.composerLabel", { name: credits.composer })}</p>
      </div>

      <div className="player-title-block">
        <div className="player-title-row">
          <h2>{track.title}</h2>
          <div className="player-chips">
            <span className="player-chip">{playerSourceShort(t, track)}</span>
            <span className="player-chip">{t("player.bpmChip", { bpm: track.bpm })}</span>
            <span className="player-chip">
              {!hasGame
                ? t("player.pureChip")
                : isPrivate
                  ? t("player.privateChip")
                  : t("player.diffChip", { difficulty: track.difficulty })}
            </span>
          </div>
        </div>
        <div className="player-artist-row">
          <span className="player-artist-name">@{track.artist}</span>
          <button
            className={followBtnActive ? "player-follow-btn followed" : "player-follow-btn"}
            id="player-follow-btn"
            type="button"
            disabled={isSelf}
            onClick={onToggleFollow}
          >
            {followLabel}
          </button>
        </div>
      </div>

      <div className="player-actions-row">
        <div className="player-stat-group">
          <button
            className={liked ? "player-stat liked" : "player-stat"}
            id="player-like-stat"
            type="button"
            aria-label={liked ? t("player.unlikeAria") : t("player.likeAria")}
            onClick={toggleLike}
          >
            <span id="player-like-count">{formatNum(likeCount)}</span>
            <PlayerHeartIcon liked={liked} />
          </button>
          <button
            className="player-stat"
            id="player-comment-stat"
            type="button"
            aria-label={t("player.commentAria")}
            onClick={onOpenComments}
          >
            <span id="player-comment-count">{formatNum(commentCount)}</span>
            <PlayerCommentIcon />
          </button>
          <button
            className="player-stat"
            id="player-share-stat"
            type="button"
            aria-label={t("player.shareAria")}
            onClick={onShare}
          >
            <span>{formatNum(shareCount)}</span>
            <PlayerShareIcon />
          </button>
        </div>
        <div className="player-action-btns">
          <button className="player-listen-btn" id="player-listen-btn" type="button" data-el="player-listen-btn" onClick={onListen}>
            {!hasGame
              ? playing
                ? t("player.pauseAction")
                : t("player.listenAction")
              : t("player.listenFree")}
          </button>
          <button
            className="player-more-btn"
            id="player-more-btn"
            type="button"
            aria-label={t("player.moreAria")}
            title={t("player.moreTitle")}
            onClick={onMore}
          >
            ⋮
          </button>
        </div>
      </div>

      <div className="player-listen-row">
        <button
          ref={barRef}
          className="player-progress"
          id="player-progress"
          type="button"
          aria-label={t("player.progressAria")}
          {...PROGRESS_BAR_ARIA}
          onClick={onSeek}
        >
          <span className="player-progress-rail"><i id="player-progress-fill" ref={fillRef}></i></span>
          <span className="player-progress-knob" id="player-progress-knob" ref={knobRef}></span>
        </button>
        <button className="player-listen-link" id="player-listen-link" type="button" data-el="player-listen-link" onClick={onListen}>
          {!hasGame
            ? playing
              ? t("player.listenLinkPlayingPure")
              : t("player.listenLinkPure")
            : t("player.listenLink")}
        </button>
      </div>
    </>
  );
}
