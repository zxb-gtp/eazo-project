"use client";

import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import type { DemoTrack } from "@/lib/tracks/demo-track";
import { fetchTrackById, markTrackPreviewed } from "@/lib/api/tracks";
import { encodeWav16Bit, renderDeterministicSynth } from "@/lib/game/synth-render";
import { getSharedWavPreviewCache } from "@/lib/game/wav-preview-cache";
import { formatPlayerClock, type PlayerComment } from "@/lib/tracks/player-model";
import { SheetPortal } from "@/components/layout/sheet-portal";
import { showDemoToast } from "@/components/layout/demo-toast";
import { modeTextFor } from "./track-card";
import { PlayerDetailContent } from "./player-detail-content";
import { PlayerPeek } from "./player-peek";
import { PlayerCommentSheet } from "./player-comment-sheet";
import { PlayerCoinGlyph, PlayerMenuGlyph, PlayerSearchGlyph } from "./player-icons";
import { usePlayerPager } from "./use-player-pager";

interface PlayerOverlayProps {
  sessionKey: number;
  track: DemoTrack;
  autoPlay?: boolean;
  playing?: boolean;
  viewerUserId?: string | null;
  liked: boolean;
  isOpen: boolean;
  suspended: boolean;
  followed: boolean;
  demoMode?: boolean;
  comments: readonly PlayerComment[];
  commentTotal: number;
  getCommentTotal: (track: DemoTrack) => number;
  prevTrack: DemoTrack | null;
  nextTrack: DemoTrack | null;
  likedIds: ReadonlySet<string>;
  getComments: (track: DemoTrack) => readonly PlayerComment[];
  commentsOpen: boolean;
  commentsEpoch: number;
  onToggleFollow: () => void | Promise<boolean>;
  onClose: () => void;
  onOpenGame: (track: DemoTrack) => void;
  onSearch: () => void;
  onOpenReport: (track: DemoTrack) => void;
  onLikeToggle: (track: DemoTrack, nextLiked: boolean) => void;
  onPlayStateChange: (key: number, playing: boolean) => void;
  onOpenComments: () => void;
  onCloseComments: () => void;
  onSubmitComment: (text: string) => Promise<boolean>;
  onSwitchNeighbor: (dir: 1 | -1) => void;
}

function fallbackCopy(text: string): boolean {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  document.body.removeChild(ta);
  return ok;
}

async function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fall back to execCommand
    }
  }
  return fallbackCopy(text);
}

/** Exact Demo #player-layer chrome + vertical pager (prev/next peeks) + #comment-layer sibling sheet. */
export function PlayerOverlay({
  sessionKey,
  track,
  autoPlay = false,
  playing = false,
  viewerUserId = null,
  liked,
  isOpen,
  suspended,
  followed,
  demoMode = false,
  comments,
  commentTotal,
  getCommentTotal,
  prevTrack,
  nextTrack,
  likedIds,
  getComments,
  commentsOpen,
  commentsEpoch,
  onToggleFollow,
  onClose,
  onOpenGame,
  onSearch,
  onOpenReport,
  onLikeToggle,
  onPlayStateChange,
  onOpenComments,
  onCloseComments,
  onSubmitComment,
  onSwitchNeighbor,
}: PlayerOverlayProps) {
  const { t } = useTranslation();
  const [clock, setClock] = useState("--:--");

  const fillRef = useRef<HTMLElement | null>(null);
  const knobRef = useRef<HTMLSpanElement | null>(null);
  const barRef = useRef<HTMLButtonElement | null>(null);
  const pagerRef = useRef<HTMLDivElement | null>(null);
  const pagerTrackRef = useRef<HTMLDivElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const tRef = useRef(t);
  const onPlayChangeRef = useRef(onPlayStateChange);
  const sessionKeyRef = useRef(sessionKey);
  const viewerUserIdRef = useRef(viewerUserId);
  const autoPlayRef = useRef(autoPlay);

  useEffect(() => {
    tRef.current = t;
    onPlayChangeRef.current = onPlayStateChange;
    sessionKeyRef.current = sessionKey;
    viewerUserIdRef.current = viewerUserId;
    autoPlayRef.current = autoPlay;
  }, [t, onPlayStateChange, sessionKey, viewerUserId, autoPlay]);

  const updateProgressUI = useCallback((offset: number, duration: number) => {
    const dur = duration || 1;
    const pct = Math.max(0, Math.min(100, ((Number(offset) || 0) / dur) * 100));
    const text = `${pct.toFixed(2)}%`;
    if (fillRef.current) fillRef.current.style.width = text;
    if (knobRef.current) knobRef.current.style.left = text;
    if (barRef.current) barRef.current.setAttribute("aria-valuenow", String(Math.round(pct)));
  }, []);

  const pager = usePlayerPager(
    {
      isOpen: isOpen && !suspended,
      suspended,
      commentsOpen,
      hasPrev: Boolean(prevTrack),
      hasNext: Boolean(nextTrack),
      onSwitch: (dir) => onSwitchNeighbor(dir),
      onBoundary: (dir) => showDemoToast(tRef.current(dir > 0 ? "player.pagerLast" : "player.pagerFirst")),
    },
    pagerRef,
    pagerTrackRef
  );
  const { attachPager, onPointerDown, setTransform, clearWheel, shouldSuppressClick } = pager;

  // Portal content mounts a tick after the overlay; initialise the pager track inline transform
  // (same serialized state as the reference `setPagerTransform(0, false)` on open).
  const attachPagerTrack = useCallback((el: HTMLDivElement | null) => {
    pagerTrackRef.current = el;
    if (el) {
      el.style.transition = "none";
      el.style.transform = "translate3d(0,0px,0)";
    }
  }, []);

  // Real preview audio lifecycle (HTMLAudioElement, invisible — drives the native #player-progress bar only).
  // AI tracks play their real signed audioUrl; local-synth tracks & published local arrangements play their
  // real deterministic render. In Demo mode, AI tracks without a real URL fall back to the Demo's WebAudio
  // synth preview (the reference starts playback synchronously and paints the "playing" chrome immediately).
  useEffect(() => {
    let cancelled = false;
    let blobUrl: string | null = null;
    const audio = new Audio();
    audio.preload = "metadata";
    audioRef.current = audio;

    const fallbackDuration = (track.durationMs || 48000) / 1000;
    const currentDuration = () =>
      Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : fallbackDuration;

    let previewMarked = false;
    let sourceReady = false;
    let wantPlaying = Boolean(autoPlayRef.current);
    let syncFailed = false;
    const setPlayingUI = (value: boolean) => {
      if (cancelled) return;
      onPlayChangeRef.current(sessionKeyRef.current, value);
    };
    const beginPlay = () => {
      if (cancelled || !audio.src) return;
      wantPlaying = true;
      setPlayingUI(true);
      const started = audio.play();
      if (started && typeof started.catch === "function") {
        started.catch(() => {
          if (cancelled || !wantPlaying) return;
          wantPlaying = false;
          setPlayingUI(false);
          showDemoToast(tRef.current("player.errStart"));
        });
      }
    };
    const failPendingPlayback = () => {
      if (syncFailed) return;
      syncFailed = true;
      wantPlaying = false;
      setPlayingUI(false);
      showDemoToast(tRef.current("player.noRealAudioToast"));
    };
    if (wantPlaying) setPlayingUI(true);

    const onTime = () => updateProgressUI(audio.currentTime, currentDuration());
    const onPlay = () => {
      wantPlaying = true;
      setPlayingUI(true);
      if (!previewMarked) {
        previewMarked = true;
        const viewerId = viewerUserIdRef.current;
        if (viewerId && track.userId && viewerId === track.userId) {
          void markTrackPreviewed(track.id).catch(() => undefined);
        }
      }
    };
    const onPause = () => {
      if (wantPlaying) return;
      setPlayingUI(false);
    };
    const onEnded = () => {
      wantPlaying = false;
      setPlayingUI(false);
    };

    audio.addEventListener("timeupdate", onTime);
    audio.addEventListener("loadedmetadata", onTime);
    audio.addEventListener("durationchange", onTime);
    audio.addEventListener("play", onPlay);
    audio.addEventListener("pause", onPause);
    audio.addEventListener("ended", onEnded);

    const toggleAudio = () => {
      if (cancelled) return;
      if (wantPlaying) {
        wantPlaying = false;
        setPlayingUI(false);
        audio.pause();
        return;
      }
      if (audio.src) {
        syncFailed = false;
        beginPlay();
        return;
      }
      wantPlaying = true;
      setPlayingUI(true);
      if (sourceReady) failPendingPlayback();
    };
    const stopAudio = () => {
      wantPlaying = false;
      setPlayingUI(false);
      audio.pause();
    };
    window.addEventListener("mn:player-toggle-preview", toggleAudio);
    window.addEventListener("mn:player-stop-preview", stopAudio);

    const loadTimer = window.setTimeout(() => {
      void (async () => {
        // Prefer a real audio URL whenever one exists (AI signed URL or bundled/external track audio).
        // Outside Demo, never substitute synth audio for an AI track that has no real audio URL.
        if (track.audioSource === "ai" || track.audioUrl) {
          let url = track.audioUrl || null;
          if (!url) {
            try {
              const full = await fetchTrackById(track.id);
              url = full?.audioUrl || null;
            } catch {
              url = null;
            }
          }
          if (cancelled) return;
          if (url) {
            sourceReady = true;
            audio.src = url;
            audio.load();
            if (wantPlaying) beginPlay();
            return;
          }
          if (track.audioSource === "ai" && !demoMode) {
            sourceReady = true;
            if (wantPlaying) failPendingPlayback();
            return;
          }
        }
        try {
          const durationSec = Math.min(90, Math.max(10, fallbackDuration));
          const wav = getSharedWavPreviewCache().getOrRender(
            {
              bpm: track.bpm,
              seed: track.chartSeed || 1,
              durationSec,
              sampleRate: 22050,
            },
            () => {
              const pcm = renderDeterministicSynth({
                bpm: track.bpm,
                seed: track.chartSeed || 1,
                durationSec,
                sampleRate: 22050,
              });
              return encodeWav16Bit(pcm.left, pcm.right, pcm.sampleRate);
            },
          );
          const objectUrl = URL.createObjectURL(new Blob([wav as unknown as BlobPart], { type: "audio/wav" }));
          if (cancelled) {
            URL.revokeObjectURL(objectUrl);
            return;
          }
          blobUrl = objectUrl;
          sourceReady = true;
          audio.src = objectUrl;
          audio.load();
          if (wantPlaying) beginPlay();
        } catch {
          if (!cancelled) {
            if (wantPlaying) {
              wantPlaying = false;
              setPlayingUI(false);
            }
            showDemoToast(tRef.current("player.errStart"));
          }
        }
      })();
    }, 0);

    return () => {
      cancelled = true;
      window.clearTimeout(loadTimer);
      window.removeEventListener("mn:player-toggle-preview", toggleAudio);
      window.removeEventListener("mn:player-stop-preview", stopAudio);
      audio.removeEventListener("timeupdate", onTime);
      audio.removeEventListener("loadedmetadata", onTime);
      audio.removeEventListener("durationchange", onTime);
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("pause", onPause);
      audio.removeEventListener("ended", onEnded);
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      if (blobUrl) URL.revokeObjectURL(blobUrl);
      if (audioRef.current === audio) audioRef.current = null;
      onPlayChangeRef.current(sessionKeyRef.current, false);
    };
  }, [sessionKey, track.id, track.audioSource, track.audioUrl, track.bpm, track.durationMs, track.chartSeed, demoMode, updateProgressUI]);

  // New current track (open / switchPlayerToIndex): reset pager transform & wheel accumulators, progress to 0.
  useEffect(() => {
    setTransform(0, false);
    clearWheel();
    updateProgressUI(0, track.durationMs / 1000);
  }, [track.id, track.durationMs, setTransform, clearWheel, updateProgressUI]);

  // Clock in player status bar (Demo updateClock writes #player-status-time too).
  useEffect(() => {
    const update = () => setClock(formatPlayerClock());
    const id = window.setTimeout(update, 0);
    const interval = window.setInterval(update, 30000);
    return () => {
      window.clearTimeout(id);
      window.clearInterval(interval);
    };
  }, []);

  // Esc priority (Demo handleKeydown): report -> filter -> comment sheet -> game (no-op) -> player.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (document.getElementById("report-layer")) return;
      if (document.getElementById("filter-layer")) return;
      if (!isOpen || suspended) return;
      e.preventDefault();
      onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [isOpen, suspended, onClose]);

  function handleToggleFollow() {
    if (!track.artist) return;
    const next = !followed;
    void Promise.resolve(onToggleFollow()).then((ok) => {
      if (ok === false) return;
      showDemoToast(t(next ? "player.followToast" : "player.unfollowToast", { artist: track.artist }));
    });
  }

  async function handleShare() {
    if (track.status === "private") {
      showDemoToast(t("player.privateShareToast"));
      return;
    }
    const text = t("player.shareText", {
      title: track.title,
      artist: track.artist,
      bpm: track.bpm,
      mode: modeTextFor(t, track),
    });
    const ok = await copyText(text);
    showDemoToast(t(ok ? "player.shareCopied" : "player.copyFail"));
  }

  function handleSeek(e: MouseEvent<HTMLButtonElement>) {
    const audio = audioRef.current;
    if (!audio || !audio.src || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, rect.width ? (e.clientX - rect.left) / rect.width : 0));
    audio.currentTime = ratio * audio.duration;
    updateProgressUI(audio.currentTime, audio.duration);
  }

  function handleClickCapture(e: MouseEvent<HTMLDivElement>) {
    if (shouldSuppressClick()) {
      e.preventDefault();
      e.stopPropagation();
    }
  }

  return (
    <SheetPortal>
      <>
        <div
          className={isOpen ? "player-layer entering" : "player-layer closing"}
          id="player-layer"
          role="dialog"
          aria-modal="true"
          aria-label={t("player.ariaLabel")}
          data-el="player-layer"
          onClickCapture={handleClickCapture}
        >
          <div className="player-status">
            <span id="player-status-time">{clock}</span>
            <div className="status-icons">
              <span className="signal"><i></i><i></i><i></i><i></i></span>
              <span style={{ fontSize: 9, letterSpacing: ".04em" }}>5G</span>
              <span className="battery"><i></i></span>
            </div>
          </div>
          <div className="player-top">
            <button
              className="player-menu"
              id="player-back"
              type="button"
              aria-label={t("player.backAria")}
              data-el="player-back"
              onClick={onClose}
            >
              <PlayerMenuGlyph />
            </button>
            <h2 id="player-top-title">{t("player.topTitle")}</h2>
            <div className="player-top-actions">
              <button
                className="player-coin"
                id="player-coin"
                type="button"
                aria-label={t("player.coinAria")}
                title={t("player.coinAria")}
                onClick={() => showDemoToast(t("player.coinToast"))}
              >
                <PlayerCoinGlyph />
              </button>
              <button
                className="player-search"
                id="player-search"
                type="button"
                aria-label={t("player.searchAria")}
                onClick={onSearch}
              >
                <PlayerSearchGlyph />
              </button>
            </div>
          </div>

          <div
            className="player-pager"
            id="player-pager"
            ref={attachPager}
            onPointerDown={onPointerDown}
          >
            <div className="player-pager-track" id="player-pager-track" ref={attachPagerTrack}>
              <div className="player-peek" id="player-peek-prev" aria-hidden="true">
                {prevTrack ? (
                  <PlayerPeek
                    key={prevTrack.id}
                    track={prevTrack}
                    liked={likedIds.has(prevTrack.id)}
                    comments={getComments(prevTrack)}
                    commentTotal={getCommentTotal(prevTrack)}
                  />
                ) : null}
              </div>
              <section className="player-page" id="player-page-current" aria-label={t("player.currentPageAria")}>
                <div id="player-content">
                  <PlayerDetailContent
                    key={track.id}
                    track={track}
                    playing={playing}
                    liked={liked}
                    followed={followed}
                    demoMode={demoMode}
                    comments={comments}
                    commentTotal={commentTotal}
                    fillRef={fillRef}
                    knobRef={knobRef}
                    barRef={barRef}
                    onToggleLike={(nextLiked) => onLikeToggle(track, nextLiked)}
                    onToggleFollow={handleToggleFollow}
                    onOpenComments={onOpenComments}
                    onShare={() => void handleShare()}
                    onListen={() => {
                      if (track.gameEnabled === false) {
                        window.dispatchEvent(new CustomEvent("mn:player-toggle-preview"));
                        return;
                      }
                      onOpenGame(track);
                    }}
                    onMore={() => onOpenReport(track)}
                    onSeek={handleSeek}
                  />
                </div>
              </section>
              <div className="player-peek" id="player-peek-next" aria-hidden="true">
                {nextTrack ? (
                  <PlayerPeek
                    key={nextTrack.id}
                    track={nextTrack}
                    liked={likedIds.has(nextTrack.id)}
                    comments={getComments(nextTrack)}
                    commentTotal={getCommentTotal(nextTrack)}
                  />
                ) : null}
              </div>
            </div>
          </div>
        </div>
        <PlayerCommentSheet
          open={commentsOpen}
          openEpoch={commentsEpoch}
          comments={comments}
          commentCount={commentTotal}
          demoMode={demoMode}
          isPrivate={track.status === "private"}
          onClose={onCloseComments}
          onSubmit={onSubmitComment}
        />
      </>
    </SheetPortal>
  );
}
