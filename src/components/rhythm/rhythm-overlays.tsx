"use client";

import type { RefObject } from "react";
import { useTranslation } from "react-i18next";
import type { DemoResult } from "@/lib/game/demo-chart";
import { KEY_LABEL } from "@/lib/game/demo-chart";
import { formatDuration } from "@/lib/ui/demo-format";
import type { DemoTrack } from "@/lib/tracks/demo-track";
import { TrackCover, SourceBadge } from "@/components/community/track-cover";
import { modeNameFor } from "@/components/community/track-card";
import { lyricSourceLabel } from "@/lib/tracks/lyrics";

interface StartOverlayProps {
  hidden: boolean;
  track: DemoTrack;
  keyCodes: string[];
  demoSynth?: boolean;
  onStart: () => void;
}

export function StartOverlay({ hidden, track, keyCodes, demoSynth = false, onStart }: StartOverlayProps) {
  const { t } = useTranslation();
  const isLane = track.mode === "lane";
  const lanes = track.lanes || 4;
  const styleLabel = track.noteStyle === "dot" ? t("feed.styleDot") : track.noteStyle === "hold" ? t("feed.styleHold") : t("feed.styleMixed");
  const laneLabel = isLane ? t("feed.laneCountLabel", { lanes }) : track.mode === "trackless" ? t("feed.laneDirLabel") : t("feed.laneSectorLabel");

  const tipsPre = isLane
    ? t("game.tipsLanePre", { lanes })
    : track.mode === "trackless"
      ? t("game.tipsTracklessPre")
      : t("game.tipsRingPre");
  const tipsPost = isLane
    ? t("game.tipsLanePost")
    : track.mode === "trackless"
      ? t("game.tipsTracklessPost")
      : t("game.tipsRingPost");

  return (
    <div className="game-overlay" id="game-start-overlay" hidden={hidden} data-el="ready-overlay">
      <div id="game-start-content" style={{ width: "100%", display: "flex", justifyContent: "center" }}>
        <div className="game-start-card">
          <TrackCover coverSeed={track.coverSeed} chartSeed={track.chartSeed} mark={track.mark} coverUrl={track.coverUrl} className="game-start-cover" />
          <div className="badge-row" style={{ justifyContent: "center" }}>
            <SourceBadge audioSource={track.audioSource} />
            {track.hasVocals ? <span className="badge local">{t("game.vocalsBadgeSource", { source: lyricSourceLabel(t, track) })}</span> : null}
          </div>
          <h2>{track.title}</h2>
          <p className="game-start-sub">
            {t("game.startSub", { artist: track.artist, mode: modeNameFor(t, track.mode), duration: formatDuration(track.durationMs) })}
          </p>
          <div className="game-tags">
            <span>{t("feed.bpmTag", { bpm: track.bpm })}</span>
            <span>{t("feed.diffTag", { difficulty: track.difficulty })}</span>
            <span>{styleLabel}</span>
            <span>{laneLabel}</span>
          </div>
          <div className="game-tips">
            {tipsPre}{" "}<b>200ms</b>{tipsPost}
          </div>
          <div className="game-keycap-row">
            {keyCodes.map((code) => (
              <span className="game-keycap" key={code}>{KEY_LABEL[code] || ""}</span>
            ))}
          </div>
          <button
            className="primary-btn"
            id="game-start-btn"
            type="button"
            style={{ width: "100%" }}
            data-el="tap-to-start"
            onClick={onStart}
          >
            <span>{t("game.startBtn")}</span>
            <span className="btn-sub">{t(demoSynth ? "game.startSubNoteDemo" : "game.startSubNote")}</span>
          </button>
          <p className="demo-note">{t(demoSynth ? "game.startNoteDemo" : "game.startNote")}</p>
        </div>
      </div>
    </div>
  );
}

export function PauseOverlay({
  hidden,
  onResume,
  onRestart,
  onExit,
}: {
  hidden: boolean;
  onResume: () => void;
  onRestart: () => void;
  onExit: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="game-overlay" id="game-pause-overlay" hidden={hidden} data-el="pause-overlay">
      <div className="game-pause-card">
        <div className="cover cv-0" style={{ width: 46, height: 46, borderRadius: 14 }}>
          <span className="cover-mark" style={{ fontSize: 18, transform: "none" }}>Ⅱ</span>
        </div>
        <h2>{t("game.pausedTitle")}</h2>
        <p>{t("game.pausedLine1")}<br />{t("game.pausedLine2")}</p>
        <div className="pause-actions">
          <button className="primary-btn" id="pause-resume-btn" type="button" data-el="pause-resume" onClick={onResume}>
            {t("game.resumeBtn")}
          </button>
          <button className="ghost-btn" id="pause-restart-btn" type="button" data-el="pause-restart" onClick={onRestart}>
            {t("game.restartBtn")}
          </button>
          <button className="ghost-btn" id="pause-exit-btn" type="button" data-el="pause-exit" onClick={onExit}>
            {t("game.exitBtn")}
          </button>
        </div>
      </div>
    </div>
  );
}

export function CountdownOverlay({
  hidden,
  countdownRef,
}: {
  hidden: boolean;
  countdownRef: RefObject<HTMLSpanElement | null>;
}) {
  return (
    <div className="game-overlay countdown-overlay" id="game-countdown-overlay" hidden={hidden} data-el="countdown-overlay">
      <span id="countdown-num" ref={countdownRef}>3</span>
    </div>
  );
}

export function ResultOverlay({
  hidden,
  track,
  result,
  onAgain,
  onCopy,
  onExit,
}: {
  hidden: boolean;
  track: DemoTrack;
  result: DemoResult | null;
  onAgain: () => void;
  onCopy: () => void;
  onExit: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="game-overlay" id="game-result-overlay" hidden={hidden || !result} data-el="result-overlay">
      {result ? (
        <div className="game-result-card">
          <div className="result-rank" data-rank={result.rank} data-el="result-rank">{result.rank}</div>
          <h2>{t("game.resultTitle")}</h2>
          <p className="game-result-sub">{t("game.resultSub", { title: track.title, badge: sourceTextFor(t, track) })}</p>
          <div className="result-stat-grid">
            <div className="result-stat"><b>{result.score.toLocaleString("en-US")}</b><span>{t("game.scoreLabel")}</span></div>
            <div className="result-stat"><b>{result.stats.maxCombo}</b><span>{t("game.maxComboLabel")}</span></div>
            <div className="result-stat"><b>{result.accuracy.toFixed(1)}%</b><span>{t("game.accLabel")}</span></div>
          </div>
          <div className="judge-row">
            <span className="judge-pill perfect">{`Perfect ${result.stats.perfect}`}</span>
            <span className="judge-pill great">{`Great ${result.stats.great}`}</span>
            <span className="judge-pill good">{`Good ${result.stats.good}`}</span>
            <span className="judge-pill miss">{`Miss ${result.stats.miss}`}</span>
          </div>
          <div className="result-actions-row">
            <button className="primary-btn" id="result-again-btn" type="button" data-el="result-again" onClick={onAgain}>
              {t("game.playAgain")}
            </button>
            <button className="ghost-btn" id="result-copy-btn" type="button" data-el="result-copy" onClick={onCopy}>
              {t("game.copyCard")}
            </button>
          </div>
          <button className="ghost-btn result-back-btn" id="result-back-btn" type="button" data-el="result-exit" onClick={onExit}>
            {t("game.exitBtn")}
          </button>
          <p className="demo-note">{t("game.resultNote")}</p>
        </div>
      ) : null}
    </div>
  );
}

function sourceTextFor(t: (key: string, opts?: Record<string, unknown>) => string, track: DemoTrack): string {
  if (track.audioSource === "ai") return t("feed.badgeAi");
  if (track.audioSource === "local_synth") return t("feed.badgeLocal");
  return t("feed.badgeImported");
}
