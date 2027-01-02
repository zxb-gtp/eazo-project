"use client";

import type { KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@/utils/utils";
import { formatDuration, formatNum } from "@/lib/ui/demo-format";
import type { DemoTrack } from "@/lib/tracks/demo-track";
import { TrackCover, SourceBadge } from "./track-cover";
import { FlagIcon, HeartIcon, PlayIcon, PlaySmallIcon, RemixIcon } from "./track-icons";

export function modeTextFor(t: (key: string, opts?: Record<string, unknown>) => string, track: Pick<DemoTrack, "mode" | "lanes" | "noteStyle">): string {
  const styleLabel =
    track.noteStyle === "dot" ? t("feed.styleDot") : track.noteStyle === "hold" ? t("feed.styleHold") : t("feed.styleMixed");
  if (track.mode === "lane") return t("feed.modeTextLane", { lanes: track.lanes, style: styleLabel });
  if (track.mode === "trackless") return t("feed.modeTextTrackless", { style: styleLabel });
  return t("feed.modeTextRing", { style: styleLabel });
}

export function modeNameFor(t: (key: string, opts?: Record<string, unknown>) => string, mode: DemoTrack["mode"]): string {
  if (mode === "lane") return t("feed.modeLane");
  if (mode === "trackless") return t("feed.modeTrackless");
  return t("feed.modeRing");
}

interface TrackCardProps {
  track: DemoTrack;
  liked: boolean;
  reported: boolean;
  onLike: (track: DemoTrack) => void;
  onDetail: (track: DemoTrack) => void;
  onPlay: (track: DemoTrack) => void;
  onRemix: (track: DemoTrack) => void;
  onReport: (track: DemoTrack) => void;
}

/** Exact Demo trackCardHTML markup with stable data-el anchors. */
export function TrackCard({ track, liked, reported, onLike, onDetail, onPlay, onRemix, onReport }: TrackCardProps) {
  const { t } = useTranslation();
  const title = track.title;
  const modeText = modeTextFor(t, track);
  const hasGame = track.gameEnabled !== false;
  const onCoverKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onDetail(track);
    }
  };

  return (
    <article className="track-card" data-id={track.id} data-el="track-card">
      <TrackCover
        coverSeed={track.coverSeed}
        chartSeed={track.chartSeed}
        mark={track.mark}
        coverUrl={track.coverUrl}
        role="button"
        tabIndex={0}
        ariaLabel={t("feed.detailAria", { title })}
        title={t("feed.detailTitle")}
        dataEl="track-cover"
        dataAction="detail"
        dataId={track.id}
        onClick={() => onDetail(track)}
        onKeyDown={onCoverKeyDown}
      />
      <div className="track-main">
        <div className="track-top">
          <div className="badge-row">
            <SourceBadge audioSource={track.audioSource} />
            {track.likes >= 2000 && <span className="badge hot">HOT</span>}
          </div>
          <button
            type="button"
            className={cn("like-btn", liked && "liked")}
            data-action="like"
            data-id={track.id}
            data-el="track-like"
            aria-label={liked ? t("feed.unlikeAria", { title }) : t("feed.likeAria", { title })}
            aria-pressed={liked ? "true" : "false"}
            onClick={() => onLike(track)}
          >
            <HeartIcon />
            <span>{formatNum(track.likes + (liked ? 1 : 0))}</span>
          </button>
        </div>
        <h3 data-action="detail" data-id={track.id} data-el="track-title" onClick={() => onDetail(track)}>
          {track.title}
        </h3>
        <p className="track-artist">{`@${track.artist} · ${formatDuration(track.durationMs)}`}</p>
        <div className="tag-row">
          <span>{t("feed.bpmTag", { bpm: track.bpm })}</span>
          {hasGame ? (
            <>
              <span>{t("feed.diffTag", { difficulty: track.difficulty })}</span>
              <span>{modeText}</span>
            </>
          ) : (
            <span>{t("feed.pureTagLabel")}</span>
          )}
          {track.tags && track.tags[0] ? <span>{`#${track.tags[0]}`}</span> : null}
        </div>
        <div className="track-foot">
          <span className="plays">
            <PlaySmallIcon /> {t("feed.playsLabel", { count: formatNum(track.plays) })}
          </span>
          <div className="card-actions">
            <button
              className="mini-btn play-mini"
              data-action="play"
              data-id={track.id}
              data-el="track-play"
              type="button"
              onClick={() => onPlay(track)}
            >
              <PlayIcon /> {hasGame ? t("feed.playMini") : t("feed.listenCardMini")}
            </button>
            <button
              className="mini-btn"
              data-action="remix"
              data-id={track.id}
              data-el="track-remix"
              type="button"
              onClick={() => onRemix(track)}
            >
              <RemixIcon /> {t("feed.remixMini")}
            </button>
            <button
              className="mini-btn icon-only"
              data-action="report"
              data-id={track.id}
              data-el="track-report"
              type="button"
              disabled={reported}
              aria-label={t("feed.reportAria", { title })}
              title={reported ? t("feed.reportedFlag") : t("feed.reportFlag")}
              onClick={() => onReport(track)}
            >
              <FlagIcon />
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}
