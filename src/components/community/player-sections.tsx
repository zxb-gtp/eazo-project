"use client";

import { useTranslation } from "react-i18next";
import type { DemoTrack } from "@/lib/tracks/demo-track";
import { coverVariant, formatDuration } from "@/lib/ui/demo-format";
import { playerBrief, playerSourceShort, playerTimeAgo } from "@/lib/tracks/player-model";
import { modeTextFor } from "./track-card";
import { PlayerRecPlayIcon } from "./player-icons";

interface PlayerSectionsProps {
  track: DemoTrack;
  recommendations: readonly DemoTrack[];
  onSelectRecommend: (track: DemoTrack) => void;
}

/** Archive facts + real recommendations. Comments are outside V1 scope and never rendered. */
export function PlayerSections({
  track,
  recommendations,
  onSelectRecommend,
}: PlayerSectionsProps) {
  const { t } = useTranslation();
  const sourceLabel = playerSourceShort(t, track);
  const genreTags = (track.tags || []).filter(Boolean).slice(0, 2).join(" / ") || t("player.genreFallback");
  const vocalLabel = track.hasVocals ? t("player.vocalTag") : t("player.pureTag");

  return (
    <>
      <section className="player-section" id="player-archive" data-el="player-archive-section">
        <div className="player-section-head">
          <h3>{t("player.archiveTitle")}</h3>
          <span className="player-section-en">{t("player.archiveEn")}</span>
        </div>
        <div className="player-archive-card">
          <div className="player-archive-facts">
            <div className="player-fact"><span>{t("player.factSource")}</span><b>{sourceLabel}</b></div>
            <div className="player-fact"><span>{t("player.factDuration")}</span><b>{formatDuration(track.durationMs)}</b></div>
            <div className="player-fact"><span>{t("player.factGenre")}</span><b>{genreTags}</b></div>
            <div className="player-fact"><span>{t("player.factCreated")}</span><b>{playerTimeAgo(t, track.createdAt)}</b></div>
          </div>
          <div className="player-archive-desc">
            <span className="player-archive-label">{t("player.briefLabel")}</span>
            <p>{playerBrief(t, track)}</p>
          </div>
          <div className="player-archive-chart">
            <span className="player-archive-label">{t("player.chartLabel")}</span>
            <div className="player-archive-pills">
              <span>{modeTextFor(t, track)}</span>
              <span>{t("player.diffOf12", { difficulty: track.difficulty })}</span>
              <span>{vocalLabel}</span>
              <span>{track.audioSource === "ai" ? "HappyShrimp 2.0" : sourceLabel}</span>
            </div>
          </div>
        </div>
      </section>

      <section className="player-section" id="player-recommend-section" data-el="player-recommend-section">
        <div className="player-section-head">
          <h3>{t("player.recTitle")}</h3>
          <span className="player-section-en">{t("player.recEn")}</span>
        </div>
        <div className="player-recommend-row" id="player-recommend-row">
          {recommendations.map((item) => {
            const { cv, mark } = coverVariant(item.coverSeed);
            return (
              <button
                key={item.id}
                className="player-rec-card"
                type="button"
                data-rec-id={item.id}
                aria-label={t("player.recAria", { title: item.title })}
                onClick={() => onSelectRecommend(item)}
                data-el="player-rec-card"
              >
                <span
                  className={`player-rec-cover pcv-${cv}`}
                  style={item.coverUrl ? {
                    backgroundImage: `url("${item.coverUrl}")`,
                    backgroundSize: "cover",
                    backgroundPosition: "center",
                    backgroundRepeat: "no-repeat",
                  } : undefined}
                >
                  <span className="player-rec-mark" style={item.coverUrl ? { display: "none" } : undefined}>{mark}</span>
                  <span className="player-rec-play"><PlayerRecPlayIcon /></span>
                </span>
                <b className="player-rec-title">{item.title}</b>
                <span className="player-rec-meta">@{item.artist}</span>
                <span className="player-rec-tags">{t("player.recBpmDiff", { bpm: item.bpm, difficulty: item.difficulty })}</span>
              </button>
            );
          })}
        </div>
      </section>
      <p className="player-more-foot">{t("player.moreFoot")}</p>
    </>
  );
}
