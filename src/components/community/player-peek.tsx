"use client";

import { Fragment } from "react";
import { useTranslation } from "react-i18next";
import type { DemoTrack } from "@/lib/tracks/demo-track";
import { coverVariant, formatNum } from "@/lib/ui/demo-format";
import {
  playerCounts,
  playerCredits,
  playerSlides,
  playerSourceShort,
  type PlayerComment,
} from "@/lib/tracks/player-model";
import {
  PlayerCommentIcon,
  PlayerHeartIcon,
  PlayerShareIcon,
  PlayerThumbIcon,
} from "./player-icons";

interface PlayerPeekProps {
  track: DemoTrack;
  liked: boolean;
  comments: readonly PlayerComment[];
  commentTotal?: number;
}

/**
 * Neighbour preview rendered inside #player-peek-prev / #player-peek-next
 * (reference playerPeekHTML): read-only card, no follow/listen/more controls.
 */
export function PlayerPeek({ track, liked, comments, commentTotal }: PlayerPeekProps) {
  const { t } = useTranslation();
  const { cv, mark: defaultMark } = coverVariant(track.coverSeed);
  const mark = track.mark || defaultMark;
  const credits = playerCredits(t, track);
  const slides = playerSlides(t, track);
  const slide = slides[0] || { lines: [], hashtag: "" };
  const { likeCount, shareCount } = playerCounts(track, liked);
  const commentCount = commentTotal ?? comments.length;
  const isPrivate = track.status === "private";
  const hasGame = track.gameEnabled !== false;
  return (
    <>
      <div className="player-card">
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
            <span className="player-peek-like">
              <span>{likeCount.toLocaleString("en-US")}</span>
              <PlayerThumbIcon liked={liked} />
            </span>
          </div>
          <div className="player-card-main">
            <p className="player-quote">
              {slide.lines.map((line, i) => (
                <Fragment key={i}>
                  {i > 0 ? <br /> : null}
                  {line}
                </Fragment>
              ))}
              {slide.hashtag ? (
                <> <span className="player-hashtag">{slide.hashtag}</span></>
              ) : null}
            </p>
          </div>
          <div className="player-card-foot">
            <span className="player-peek-replies">
              {t("player.viewReplies", { count: 2 })}{" "}<span>›</span>
            </span>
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
        </div>
      </div>
      <div className="player-actions-row">
        <div className="player-stat-group">
          <span className="player-stat">{formatNum(likeCount)}<PlayerHeartIcon liked={liked} /></span>
          <span className="player-stat">{formatNum(commentCount)}<PlayerCommentIcon /></span>
          <span className="player-stat">{formatNum(shareCount)}<PlayerShareIcon /></span>
        </div>
      </div>
      <div className="player-listen-row">
        <span className="player-progress">
          <span className="player-progress-rail"><i></i></span>
        </span>
      </div>
    </>
  );
}
