"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { RotateCcw, Flag, Rocket, Loader2, X, Copy, Play } from "lucide-react";
import { type Chart, type ChartNote } from "@/lib/game/chart";
import { templateById, chartForTemplate, templateName, templateDesc, type GameTemplate } from "@/lib/game/templates";
import { TRAVEL_MS } from "@/lib/game/constants";
import { RhythmAudio } from "@/lib/game/audio-engine";
import { audioSession } from "@/lib/game/audio-session";
import { fetchGeneration, fetchGenerationAudioUrl, registerPlay, type GenerationTimedLyricView } from "@/lib/api";
import { auth, memory } from "@eazo/sdk";
import { useEazo } from "@eazo/sdk/react";
import { LyricsTicker } from "@/components/rhythm/lyrics-ticker";
import { ReportTrackDialog } from "@/components/moderation/report-track-dialog";

export interface GameTrack {
  id: string;
  title: string;
  artist?: string;
  bpm: number;
  difficulty: number;
  coverSeed: number;
  chartSeed: number;
  templateId: string;
  sourceType: "generated" | "imported";
  audioSource?: "local_synth" | "ai" | "imported";
  audioDurationMs?: number | null;
  audioUrl?: string | null;
  /** Server couldn't resolve the AI audio link — play local synth instead (取链降级). */
  audioFallback?: boolean;
  generationJobId?: string | null;
  lyrics?: string | null;
  timedLyrics?: GenerationTimedLyricView[] | null;
}

type Phase = "loading" | "ready" | "starting" | "playing" | "finished";
type JudgeKind = "perfect" | "great" | "good" | "miss" | "hold";
type ConfirmKind = "exitReady" | "exitPlaying" | "finishEarly";
type PauseReason = "manual" | "background";

/* ---- Judgment / scoring constants (aligned with remote HEAD 6b50873) ---- */
/**
 * Judgment windows are tuning levers, not fixed magic numbers. Both are
 * adjustable from the ready-overlay calibration panel and persisted in
 * localStorage, so playtest tuning never needs a recompile.
 *
 * Defaults follow the Rhythm Master magnitude (Perfect ~±50ms, Great ~±150ms):
 * ±50ms sits above the ~20-30ms auditory asynchrony threshold, so Perfect vs
 * Great is distinguishable by ear; ±150ms is tighter than the old ±200ms
 * half-window that let high-density charts be hit by the wrong note.
 * Neither default is playtest-validated — see docs/游戏模块设计.md for the
 * A/B/C failure signals that decide whether they move toward casual or hardcore.
 */
const PERFECT_MS_DEFAULT = 50;
const WINDOW_MS_DEFAULT = 150;
/** Same 5ms-per-step convention as the offset calibration. */
const WINDOW_STEP_MS = 5;
const PERFECT_MIN_MS = 20;
const PERFECT_MAX_MS = 100;
const WINDOW_MIN_MS = 60;
const WINDOW_MAX_MS = 200;
const PERFECT_KEY = "eazo:judgePerfectMs";
const WINDOW_KEY = "eazo:judgeWindowMs";
/** Invariant: Perfect can never be wider than the hit window. */
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
type JudgeWindows = { perfectMs: number; windowMs: number };
const DEFAULT_WINDOWS: JudgeWindows = { perfectMs: PERFECT_MS_DEFAULT, windowMs: WINDOW_MS_DEFAULT };
const HIT_LINE_PCT = 86;
const TAP_RADIUS = 48; // touch tolerance for trackless taps
const RING_ANGLE_TOL = 36; // degrees, ring sector hit tolerance
/** Fade-out duration (ms) for the ready overlay before playback actually begins. */
const START_TRANSITION_MS = 260;
/** Feedback durations: judge text must not outstay the densest 125ms note spacing. */
const JUDGE_ANIM_MS = 160;
const KEY_FLASH_MS = 140;
/** Player-facing calibration, 5ms per step (same convention as Rhythm Master). */
const OFFSET_STEP_MS = 5;
const OFFSET_MAX_MS = 150;
const OFFSET_KEY = "eazo:judgeOffsetMs";
const KEY_SOUND_KEY = "eazo:keySound";
const COUNTDOWN_STEP_MS = 800; // 3-2-1 resume countdown

/**
 * Direction B (华为音乐深色沉浸风) tokens, mirrored from the
 * `[data-theme="b"]` block so the play stage is self-contained and never
 * falls back to shadcn's `--primary` / legacy `--neon-*` aliases.
 * No cyan / pink / yellow HEX left in this file.
 */
const B = {
  bg: "#0C0C0E",
  page: "#08080A",
  surface: "#1C1C1F",
  card: "#232326",
  primary: "#E60012",
  primarySoft: "#FF4D5E",
  accent: "#FFC940",
  grad: "linear-gradient(135deg,#E60012,#FF4D5E)",
  ink: "#FFFFFF",
  muted: "#A0A0A8",
  line: "rgba(255,255,255,.10)",
  success: "#3DD598",
  ambient: "0 0 40px rgba(230,0,18,.18)",
  good: "rgba(255,255,255,.86)",
  miss: "rgba(255,255,255,.45)",
} as const;

/** One calibration row: label + decrement + value + increment, 44px touch targets. */
function CalibrationRow({
  label,
  value,
  onMinus,
  onPlus,
  dataEl,
  minusAria,
  plusAria,
}: {
  label: string;
  value: string;
  onMinus: () => void;
  onPlus: () => void;
  dataEl: string;
  minusAria: string;
  plusAria: string;
}) {
  const btn =
    "grid h-11 w-11 place-items-center rounded-full border text-[16px] font-bold";
  const btnStyle = { borderColor: B.line, background: B.surface, color: B.ink };
  return (
    <div className="flex items-center justify-center gap-2" data-el={dataEl}>
      <span className="w-24 text-right text-[10px] font-bold" style={{ color: B.muted }}>
        {label}
      </span>
      <button
        type="button"
        onClick={onMinus}
        className={btn}
        style={btnStyle}
        aria-label={minusAria}
        data-el={`${dataEl}-minus`}
      >
        −
      </button>
      <span
        className="w-16 text-center font-mono text-[12px] font-bold"
        style={{ color: B.accent, fontVariantNumeric: "tabular-nums" }}
        role="status"
        aria-live="polite"
        data-el={`${dataEl}-value`}
      >
        {value}
      </span>
      <button
        type="button"
        onClick={onPlus}
        className={btn}
        style={btnStyle}
        aria-label={plusAria}
        data-el={`${dataEl}-plus`}
      >
        +
      </button>
    </div>
  );
}

/**
 * Stage-local keyframes. Kept here (not in globals.css) so the play page
 * owns its own motion; only decorative classes are degraded under
 * prefers-reduced-motion — note travel is JS transform in the rAF loop and
 * the judge line is a static element, so both remain fully functional.
 * Font/box-shadow changes stay under 20% brightness, no full-screen flashes.
 */
const RG_CSS = `
.rg-judge{animation:rg-judge-in ${JUDGE_ANIM_MS}ms ease-out both}
@keyframes rg-judge-in{0%{opacity:0;transform:translate(-50%,-6px) scale(.86)}30%{opacity:1;transform:translate(-50%,0) scale(1.04)}100%{opacity:0;transform:translate(-50%,-14px) scale(1.1)}}
.rg-bloom{animation:rg-bloom-out 300ms ease-out both}
@keyframes rg-bloom-out{0%{opacity:.8;transform:translate(-50%,-50%) scale(.34)}100%{opacity:0;transform:translate(-50%,-50%) scale(1.9)}}
.rg-combo-milestone{animation:rg-combo-pulse 1.1s ease-out 1 both}
@keyframes rg-combo-pulse{0%{text-shadow:0 0 0 rgba(255,201,64,0)}45%{text-shadow:0 0 16px rgba(255,201,64,.55)}100%{text-shadow:0 0 0 rgba(255,201,64,0)}}
.rg-rise{animation:rg-rise-in 300ms cubic-bezier(.22,1,.36,1) both}
@keyframes rg-rise-in{from{opacity:0;transform:translateY(12px) scale(.985)}to{opacity:1;transform:none}}
.rg-cta{animation:rg-cta-breathe 2.2s ease-in-out infinite}
@keyframes rg-cta-breathe{50%{filter:brightness(1.08)}}
.rg-pad{border:1px solid rgba(230,0,18,.45);background:rgba(8,8,10,.74);color:#FFFFFF;transition:transform .12s ease-out,background .12s ease-out}
.rg-pad:active{background:#E60012;color:#FFFFFF;transform:scale(.95)}
.rg-lane:active{background:rgba(230,0,18,.22)}
@media (prefers-reduced-motion:reduce){
  .rg-combo-milestone,.rg-cta{animation:none!important}
  .rg-bloom{display:none!important}
  .rg-rise{animation:none!important}
  .rg-judge{animation-duration:${JUDGE_ANIM_MS}ms!important}
  .rg-pad{transition:none!important}
}
`;

function gradeFor(acc: number): string {
  if (acc >= 0.95) return "S";
  if (acc >= 0.9) return "A";
  if (acc >= 0.8) return "B";
  if (acc >= 0.65) return "C";
  return "D";
}

/** Read the engine's AudioContext without touching src/lib/game/*. */
function audioContextOf(engine: RhythmAudio | null): AudioContext | null {
  return (engine as unknown as { ctx?: AudioContext | null } | null)?.ctx ?? null;
}

/** Short, non-punitive haptic tick on successful hits only. */
function hapticHit() {
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    navigator.vibrate(12);
  }
}

/**
 * Focus trap + Esc handling for every modal in this page.
 * Registered once per open dialog; the callback is held in a ref so the
 * effect never re-registers (and never steals focus again) on re-render.
 */
function useModalA11y(
  active: boolean,
  boxRef: React.RefObject<HTMLDivElement | null>,
  onEscape: () => void
) {
  const escapeRef = useRef(onEscape);
  // Keep the latest callback without re-registering the keydown listener.
  // Ref writes belong in an effect, never in the render body.
  useEffect(() => {
    escapeRef.current = onEscape;
  }, [onEscape]);
  useEffect(() => {
    if (!active) return;
    const box = boxRef.current;
    if (!box) return;
    const focusables = () =>
      Array.from(
        box.querySelectorAll<HTMLElement>(
          "button:not([disabled]), [href], input, [tabindex]:not([tabindex='-1'])"
        )
      );
    focusables()[0]?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        escapeRef.current();
        return;
      }
      if (e.key !== "Tab") return;
      const items = focusables();
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      const current = document.activeElement;
      if (e.shiftKey && (current === first || !box.contains(current))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (current === last || !box.contains(current))) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [active, boxRef]);
}

/** Centered confirm / pause dialog: Esc or mask click cancels, focus stays inside. */
function GameDialog({
  titleId,
  title,
  desc,
  onCancel,
  children,
}: {
  titleId: string;
  title: string;
  desc?: string;
  onCancel: () => void;
  children: React.ReactNode;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef(onCancel);
  useEffect(() => {
    cancelRef.current = onCancel;
  }, [onCancel]);
  useModalA11y(true, boxRef, () => cancelRef.current());
  return (
    <div
      className="absolute inset-0 z-[40] flex items-center justify-center p-5"
      // one backdrop-filter layer at a time (§4.5: at most 2 concurrent)
      style={{ background: "rgba(6,6,8,.74)", backdropFilter: "blur(10px)" }}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) cancelRef.current();
      }}
    >
      <div
        ref={boxRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={desc ? `${titleId}-desc` : undefined}
        className="rg-rise w-full max-w-[320px] rounded-[22px] border p-5 text-center"
        style={{ background: B.card, borderColor: B.line, boxShadow: B.ambient }}
      >
        <h3 id={titleId} className="text-[16px] font-bold" style={{ color: B.ink }}>
          {title}
        </h3>
        {desc && (
          <p id={`${titleId}-desc`} className="mt-2 text-[12px] leading-relaxed" style={{ color: B.muted }}>
            {desc}
          </p>
        )}
        <div className="mt-5 flex flex-col gap-2.5">{children}</div>
      </div>
    </div>
  );
}

/** 44×44 control button — solid translucent surface, no backdrop-filter. */
function CtrlButton({
  label,
  onClick,
  children,
  dataEl,
  disabled,
  hasDialog,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
  dataEl: string;
  disabled?: boolean;
  hasDialog?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      aria-haspopup={hasDialog ? "dialog" : undefined}
      className="grid h-11 w-11 place-items-center rounded-[14px] border transition-transform active:scale-95 disabled:opacity-40"
      style={{ borderColor: B.line, background: "rgba(28,28,31,.88)", color: B.ink }}
      data-el={dataEl}
    >
      {children}
    </button>
  );
}

/** Tiny CSS thumbnail badge showing this track's fixed presentation template. */
function MiniPreview({ tpl }: { tpl: GameTemplate }) {
  if (tpl.mode === "lane") {
    return (
      <div className="grid h-full w-full gap-[2px] p-[5px]" style={{ gridTemplateColumns: `repeat(${tpl.lanes}, 1fr)` }}>
        {Array.from({ length: tpl.lanes }).map((_, i) => (
          <div key={i} className="relative overflow-hidden rounded-[2px] bg-white/8">
            <span
              className="absolute left-1/2 top-[22%] h-[4px] w-[4px] -translate-x-1/2 rounded-full"
              style={{ background: B.primary }}
            />
            {tpl.noteStyle === "hold" ? (
              <span
                className="absolute left-1/2 top-[46%] h-[10px] w-[3px] -translate-x-1/2 rounded-[2px]"
                style={{ background: B.accent }}
              />
            ) : (
              <span
                className="absolute left-1/2 top-[52%] h-[4px] w-[4px] -translate-x-1/2 rounded-full"
                style={{ background: B.primarySoft }}
              />
            )}
            {tpl.lanes >= 6 && (
              <span
                className="absolute left-1/2 top-[76%] h-[4px] w-[4px] -translate-x-1/2 rounded-full"
                style={{ background: B.accent }}
              />
            )}
          </div>
        ))}
      </div>
    );
  }
  if (tpl.mode === "trackless") {
    const angles = [0, 90, 180, 270];
    return (
      <div className="relative h-full w-full">
        {angles.map((a, i) => (
          <span
            key={a}
            className="absolute left-1/2 top-1/2 h-[4px] w-[4px] rounded-full"
            style={{
              transform: `translate(-50%,-50%) rotate(${a}deg) translateY(-40%)`,
              background: i % 2 ? B.accent : B.primary,
            }}
          />
        ))}
        <span className="absolute left-1/2 top-1/2 h-[9px] w-[9px] -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/45" />
      </div>
    );
  }
  const angles = [0, 60, 120, 180, 240, 300];
  return (
    <div className="relative h-full w-full">
      <span className="absolute left-1/2 top-1/2 h-[78%] w-[78%] -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/30" />
      {angles.map((a, i) => (
        <span
          key={a}
          className="absolute left-1/2 top-1/2 h-[4px] w-[4px] rounded-full"
          style={{
            transform: `translate(-50%,-50%) rotate(${a}deg) translateY(-39%)`,
            background: i % 2 ? B.accent : B.primary,
          }}
        />
      ))}
    </div>
  );
}

export function RhythmGame({
  track,
  preview,
}: {
  track: GameTrack;
  preview?: boolean;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const user = useEazo((s) => s.auth.user);

  const template = templateById(track.templateId);
  const [chart] = useState<Chart>(() =>
    chartForTemplate(
      {
        bpm: track.bpm,
        difficulty: track.difficulty,
        chartSeed: track.chartSeed,
        audioDurationMs: track.audioDurationMs,
      },
      template
    )
  );
  const [phase, setPhase] = useState<Phase>("loading");
  const [score, setScore] = useState(0);
  const [combo, setCombo] = useState(0);
  const [judge, setJudge] = useState<{ text: string; key: number; kind: JudgeKind } | null>(null);
  const [result, setResult] = useState<{
    score: number;
    maxCombo: number;
    accuracy: number;
    grade: string;
  } | null>(null);
  const [paused, setPaused] = useState(false);
  const [pauseReason, setPauseReason] = useState<PauseReason>("manual");
  const [countdown, setCountdown] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<ConfirmKind | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [loadNonce, setLoadNonce] = useState(0);
  const [audioDegraded, setAudioDegraded] = useState(false);
  const [remoteTimedLyrics, setRemoteTimedLyrics] = useState<GenerationTimedLyricView[]>([]);
  const [announcement, setAnnouncement] = useState("");
  const [reportOpen, setReportOpen] = useState(false);
  // Lazy init reads persisted calibration on the client. The ready overlay is
  // not rendered on the server (phase starts at "loading"), so no hydration mismatch.
  const [offsetMs, setOffsetMs] = useState(() => {
    if (typeof window === "undefined") return 0;
    try {
      const saved = Number(window.localStorage.getItem(OFFSET_KEY) ?? 0);
      return Number.isFinite(saved) ? Math.max(-OFFSET_MAX_MS, Math.min(OFFSET_MAX_MS, saved)) : 0;
    } catch {
      return 0;
    }
  });
  const [keySound, setKeySound] = useState(() => {
    if (typeof window === "undefined") return true;
    try {
      return window.localStorage.getItem(KEY_SOUND_KEY) !== "off";
    } catch {
      return true;
    }
  });
  /** Runtime-tunable judgment windows; defaults only until playtest picks a value. */
  const [judgeWindows, setJudgeWindows] = useState<JudgeWindows>(() => {
    if (typeof window === "undefined") return { ...DEFAULT_WINDOWS };
    try {
      const savedWindow = Number(window.localStorage.getItem(WINDOW_KEY) ?? WINDOW_MS_DEFAULT);
      const savedPerfect = Number(window.localStorage.getItem(PERFECT_KEY) ?? PERFECT_MS_DEFAULT);
      const windowMs = Number.isFinite(savedWindow)
        ? clamp(savedWindow, WINDOW_MIN_MS, WINDOW_MAX_MS)
        : WINDOW_MS_DEFAULT;
      const perfectMs = Number.isFinite(savedPerfect)
        ? clamp(savedPerfect, PERFECT_MIN_MS, Math.min(PERFECT_MAX_MS, windowMs))
        : PERFECT_MS_DEFAULT;
      return { perfectMs, windowMs };
    } catch {
      return { ...DEFAULT_WINDOWS };
    }
  });
  /** rAF / event callbacks read this so a tuning change never rebinds listeners. */
  const judgeWindowsRef = useRef<JudgeWindows>(judgeWindows);

  const engineRef = useRef<RhythmAudio | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const elsRef = useRef<(HTMLElement | SVGGElement)[]>([]);
  const arcsRef = useRef<(SVGCircleElement | null)[]>([]);
  const rafRef = useRef(0);
  const startedRef = useRef(false);
  const startTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const countdownTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const countdownRef = useRef<number | null>(null);
  const phaseRef = useRef<Phase>("loading");
  const pausedRef = useRef(false);
  const leavingRef = useRef(false);
  const confirmRef = useRef<ConfirmKind | null>(null);
  const scoreRef = useRef(0);
  const comboRef = useRef(0);
  const maxComboRef = useRef(0);
  const countsRef = useRef({ perfect: 0, great: 0, good: 0, miss: 0 });
  const chartRef = useRef(chart);
  const templateRef = useRef(template);
  const lanePointersRef = useRef<Map<number, number>>(new Map());
  const ringPointersRef = useRef<Map<number, number>>(new Map());
  const judgeSeqRef = useRef(0);
  const resultRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const hitLineRef = useRef<HTMLDivElement>(null);
  const keySoundRef = useRef(true);
  const flashMapRef = useRef(new Map<HTMLElement, { bg: string; shadow: string; trans: string; timer: number }>());

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);
  useEffect(() => {
    chartRef.current = chart;
  }, [chart]);
  useEffect(() => {
    templateRef.current = template;
  }, [template]);

  // ---- load audio once mounted (retryable via loadNonce) ----
  useEffect(() => {
    const engine = new RhythmAudio();
    engineRef.current = engine;
    // a retried/reloaded engine must inherit the persisted calibration too
    engine.setOffset(offsetMs);
    const importedKey = `imported:${track.id}`;
    const imported = audioSession.get(importedKey);
    // This effect owns the engine lifecycle, so resetting the phase at load
    // start is the state sync for that external system. Making it derived
    // would restructure the whole load state machine for no behavior change.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPhase("loading");

    const isAiAudio = track.audioSource === "ai" || (!!preview && !!track.generationJobId);
    void (async () => {
      setAudioDegraded(false);
      try {
        if (isAiAudio) {
          if (track.audioFallback) {
            // Server already degraded the AI link (取链降级): go straight to local synth.
            await engine.loadSynth(track.bpm, track.chartSeed);
            setAudioDegraded(true);
            toast.info(t("play.localFallback"));
          } else {
            try {
              let url = track.audioUrl ?? null;
              if (!url && track.generationJobId) {
                const res = await fetchGenerationAudioUrl(track.generationJobId);
                url = res.url;
              }
              if (!url) throw new Error("audio_url_missing");
              await engine.loadAudioUrl(url);
            } catch {
              // 取链降级: an unavailable AI link must not strand the player on the error screen.
              await engine.loadSynth(track.bpm, track.chartSeed);
              setAudioDegraded(true);
              toast.info(t("play.localFallback"));
            }
          }
        } else if (track.sourceType === "imported" && imported) {
          engine.loadBuffer(imported);
        } else {
          await engine.loadSynth(track.bpm, track.chartSeed);
        }
        setLoadError(false);
        setPhase("ready");
      } catch {
        toast.error(t("feed.loadFailed"));
        setLoadError(true);
        setPhase("ready");
      }
    })();

    return () => {
      cancelAnimationFrame(rafRef.current);
      if (startTimerRef.current) clearTimeout(startTimerRef.current);
      if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
      engine.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    track.id,
    track.sourceType,
    track.audioSource,
    track.audioUrl,
    track.audioFallback,
    track.generationJobId,
    track.bpm,
    track.chartSeed,
    loadNonce,
  ]);

  // Preview drafts only carry generationJobId in the URL; fetch the job's timed
  // lyrics once so the ticker works in preview too (best-effort, never blocks play).
  useEffect(() => {
    if (!preview || !track.generationJobId) return;
    if (track.timedLyrics && track.timedLyrics.length > 0) return;
    const jobId = track.generationJobId;
    let cancelled = false;
    void (async () => {
      try {
        const job = await fetchGeneration(jobId);
        if (!cancelled && job.timedLyrics && job.timedLyrics.length > 0) {
          setRemoteTimedLyrics(job.timedLyrics);
        }
      } catch {
        /* lyrics are optional */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [preview, track.generationJobId, track.timedLyrics]);

  const timedLyricsLines =
    track.timedLyrics && track.timedLyrics.length > 0 ? track.timedLyrics : remoteTimedLyrics;

  // ---- player calibration: judgment offset + key sound + tunable windows ----
  // These effects are independent of the one-shot keyboard registration
  // below (actionsRef), so no listener is ever rebound on a setting change.
  useEffect(() => {
    keySoundRef.current = keySound;
  }, [keySound]);

  useEffect(() => {
    judgeWindowsRef.current = judgeWindows;
    try {
      window.localStorage.setItem(PERFECT_KEY, String(judgeWindows.perfectMs));
      window.localStorage.setItem(WINDOW_KEY, String(judgeWindows.windowMs));
    } catch {
      /* storage unavailable */
    }
  }, [judgeWindows]);

  useEffect(() => {
    engineRef.current?.setOffset(offsetMs);
    try {
      window.localStorage.setItem(OFFSET_KEY, String(offsetMs));
      window.localStorage.setItem(KEY_SOUND_KEY, keySound ? "on" : "off");
    } catch {
      /* storage unavailable */
    }
  }, [offsetMs, keySound]);

  // ---- register note + hold-arc elements once the chart renders ----
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    elsRef.current = Array.from(stage.querySelectorAll<HTMLElement>("[data-note]"));
    const arcs: (SVGCircleElement | null)[] = [];
    stage.querySelectorAll<SVGCircleElement>("[data-arc]").forEach((el) => {
      const idx = Number(el.dataset.idx);
      if (Number.isFinite(idx)) arcs[idx] = el;
    });
    arcsRef.current = arcs;
  }, [chart]);

  // ---- scoring / judgment ----
  const finish = () => {
    const engine = engineRef.current;
    if (!engine) return;
    cancelAnimationFrame(rafRef.current);
    if (startTimerRef.current) {
      clearTimeout(startTimerRef.current);
      startTimerRef.current = null;
    }
    if (countdownTimerRef.current) {
      clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    countdownRef.current = null;
    setCountdown(null);
    pausedRef.current = false;
    setPaused(false);
    confirmRef.current = null;
    setConfirm(null);
    engine.stop();
    startedRef.current = false;

    const c = countsRef.current;
    const judged = c.perfect + c.great + c.good + c.miss;
    const acc = judged ? (c.perfect + c.great * 0.75 + c.good * 0.5) / judged : 0;
    setResult({
      score: scoreRef.current,
      maxCombo: maxComboRef.current,
      accuracy: Math.round(acc * 100),
      grade: gradeFor(acc),
    });
    setPhase("finished");
  };

  const resetNoteElements = () => {
    const mode = templateRef.current.mode;
    elsRef.current.forEach((el, i) => {
      el.style.opacity = "0";
      delete el.dataset.state;
      if (mode === "lane") {
        (el as HTMLElement).style.transform = "translate(-50%, 0px)";
      } else if (mode === "trackless") {
        (el as HTMLElement).style.transform = "translate(0px, 0px)";
      } else {
        el.setAttribute("transform", "translate(100 100)");
      }
      const arc = arcsRef.current[i];
      if (arc) {
        arc.style.opacity = "0";
        arc.setAttribute("stroke-dasharray", "0 100");
      }
    });
  };

  /** Clear all pause / confirm / countdown state without touching score. */
  const clearPauseState = () => {
    if (countdownTimerRef.current) {
      clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    countdownRef.current = null;
    setCountdown(null);
    pausedRef.current = false;
    setPaused(false);
    confirmRef.current = null;
    setConfirm(null);
  };

  const restart = () => {
    leavingRef.current = false;
    cancelAnimationFrame(rafRef.current);
    if (startTimerRef.current) {
      clearTimeout(startTimerRef.current);
      startTimerRef.current = null;
    }
    clearPauseState();
    const suspended = audioContextOf(engineRef.current);
    if (suspended && suspended.state === "suspended") void suspended.resume().catch(() => {});
    startedRef.current = false;
    scoreRef.current = 0;
    comboRef.current = 0;
    maxComboRef.current = 0;
    countsRef.current = { perfect: 0, great: 0, good: 0, miss: 0 };
    resetNoteElements();
    setScore(0);
    setCombo(0);
    setJudge(null);
    setResult(null);
    const engine = engineRef.current;
    if (!engine) return;
    engine.stop();
    // same brief fade as the first start, so replaying never feels like a jump-cut either.
    setPhase("starting");
    startedRef.current = true;
    startTimerRef.current = setTimeout(() => {
      engine.play();
      setPhase("playing");
      if (!preview) void registerPlay(track.id);
      rafRef.current = requestAnimationFrame(frame);
    }, START_TRANSITION_MS);
  };

  const completeHold = (idx: number) => {
    const note = chartRef.current.notes[idx];
    const el = elsRef.current[idx];
    if (!el || note.type !== "hold") return;
    el.dataset.state = "hit";
    el.style.opacity = "0";
    const arc = arcsRef.current[idx];
    if (arc) {
      arc.style.opacity = "0";
      arc.setAttribute("stroke-dasharray", "0 100");
    }
    if (keySoundRef.current) engineRef.current?.hit("hold");
    scoreRef.current += 600 + comboRef.current * 5;
    setScore(scoreRef.current);
    hapticHit();
    setJudge({ text: t("play.hold"), key: judgeSeqRef.current++, kind: "hold" });
  };

  /** Release-lifted hold in matching slots → miss (unless already done). */
  const breakHoldsIn = (match: (n: ChartNote) => boolean) => {
    if (phaseRef.current !== "playing" || pausedRef.current || confirmRef.current) return;
    const st = engineRef.current?.songTime() ?? 0;
    const notes = chartRef.current.notes;
    for (let i = 0; i < notes.length; i++) {
      const n = notes[i];
      if (n.type !== "hold" || !match(n)) continue;
      const el = elsRef.current[i];
      if (!el || (el.dataset.state ?? "pending") !== "hitting") continue;
      if (st >= n.timeMs + n.durationMs - 50) {
        completeHold(i);
        continue;
      }
      el.dataset.state = "miss";
      el.style.opacity = "0.12";
      const arc = arcsRef.current[i];
      if (arc) {
        arc.style.opacity = "0";
        arc.setAttribute("stroke-dasharray", "0 100");
      }
      comboRef.current = 0;
      setCombo(0);
      if (keySoundRef.current) engineRef.current?.hit("miss");
      countsRef.current.miss += 1;
      // MISS: no vibration (non-punitive haptics), combo cleared, note 12% opacity.
      setJudge({ text: t("result.miss"), key: judgeSeqRef.current++, kind: "miss" });
    }
  };

  /** Commit a successful hit (tap or hold start). */
  const judgeNote = (idx: number) => {
    const engine = engineRef.current;
    const stage = stageRef.current;
    if (!engine) return;
    const st = engine.songTime();
    const note = chartRef.current.notes[idx];
    const el = elsRef.current[idx];
    if (!el) return;
    const delta = Math.abs(st - note.timeMs);
    const kind: JudgeKind = delta <= judgeWindowsRef.current.perfectMs ? "perfect" : "great";

    if (note.type === "hold") {
      el.dataset.state = "hitting";
      el.style.opacity = "1";
      const arc = arcsRef.current[idx];
      if (arc) {
        arc.style.opacity = "1";
        arc.setAttribute("stroke-dasharray", "0 100");
      }
    } else {
      el.dataset.state = "hit";
      el.style.opacity = "0";
      if (templateRef.current.mode === "lane") {
        el.style.transform = `translate(-50%, ${((HIT_LINE_PCT / 100) * (stage?.clientHeight ?? 0)).toFixed(1)}px) scale(0.6)`;
      }
    }

    comboRef.current += 1;
    maxComboRef.current = Math.max(maxComboRef.current, comboRef.current);
    countsRef.current[kind] += 1;
    const base = kind === "perfect" ? 1000 : kind === "great" ? 700 : 300;
    scoreRef.current += base + comboRef.current * 10;
    setScore(scoreRef.current);
    setCombo(comboRef.current);
    hapticHit(); // 10–15ms on hit only
    if (comboRef.current % 10 === 0) {
      setAnnouncement(
        `${t("play.judgeSummary", { defaultValue: "判定汇总" })}：${t("play.combo")} ${comboRef.current}，${t("result.score")} ${scoreRef.current}`
      );
    }
    setJudge({ text: t(`result.${kind}`), key: judgeSeqRef.current++, kind });
    if (keySoundRef.current) engine.hit(kind === "perfect" ? "perfect" : "great");
    flashHitLine();
  };

  /** Find the earliest unjudged note matching a predicate within the window. */
  const tryHit = (predicate: (n: ChartNote) => boolean) => {
    const engine = engineRef.current;
    if (!engine) return;
    const st = engine.songTime();
    const notes = chartRef.current.notes;
    let best = -1;
    let bestDelta = Infinity;
    for (let i = 0; i < notes.length; i++) {
      const n = notes[i];
      const el = elsRef.current[i];
      if (!el || (el.dataset.state ?? "pending") !== "pending") continue;
      if (!predicate(n)) continue;
      const delta = Math.abs(st - n.timeMs);
      if (delta <= judgeWindowsRef.current.windowMs && delta < bestDelta) {
        best = i;
        bestDelta = delta;
      }
    }
    if (best >= 0) judgeNote(best);
  };

  const startGame = () => {
    const engine = engineRef.current;
    if (!engine || startedRef.current || phaseRef.current !== "ready" || loadError) return;
    startedRef.current = true;
    // brief fade of the ready overlay before audio/notes actually begin —
    // avoids a hard jump-cut straight into gameplay.
    setPhase("starting");
    startTimerRef.current = setTimeout(() => {
      engine.play();
      setPhase("playing");
      if (!preview) {
        void registerPlay(track.id);
        memory
          .reportAction({
            content: "用户开始游玩一首作品",
            event_type: "play",
            page: "play",
            metadata: { type: "track_play", trackId: track.id },
          })
          .catch(() => {});
      }
      rafRef.current = requestAnimationFrame(frame);
    }, START_TRANSITION_MS);
  };

  /** Single input gate: only live gameplay accepts hits. Stage keys / taps
   *  during the ready overlay can no longer start the game. */
  const handleInput = (predicate: (n: ChartNote) => boolean) => {
    if (phaseRef.current !== "playing") return;
    if (pausedRef.current || confirmRef.current || countdownRef.current !== null) return;
    tryHit(predicate);
  };

  const changeOffset = (delta: number) =>
    setOffsetMs((v) => Math.max(-OFFSET_MAX_MS, Math.min(OFFSET_MAX_MS, v + delta)));

  /** Tuning levers for playtest. Narrowing the hit window also narrows Perfect
   *  so the invariant `perfectMs <= windowMs` always holds. */
  const changeWindow = (delta: number) =>
    setJudgeWindows((v) => {
      const windowMs = clamp(v.windowMs + delta, WINDOW_MIN_MS, WINDOW_MAX_MS);
      return { windowMs, perfectMs: Math.min(v.perfectMs, windowMs) };
    });
  const changePerfect = (delta: number) =>
    setJudgeWindows((v) => ({
      ...v,
      perfectMs: clamp(v.perfectMs + delta, PERFECT_MIN_MS, Math.min(PERFECT_MAX_MS, v.windowMs)),
    }));

  /** Direct-DOM press feedback (B-direction red), mirrors the useRef
   *  architecture and never enters the rAF path or triggers a React render. */
  const flashLane = (lane: number) => {
    const root = rootRef.current;
    if (!root) return;
    const laneEls = root.querySelectorAll<HTMLElement>('[data-el="game-lane"]');
    const padEls = root.querySelectorAll<HTMLElement>('[data-el="game-pad"]');
    const targets = [laneEls[lane], padEls[lane]].filter((e): e is HTMLElement => Boolean(e));
    targets.forEach((el) => {
      const map = flashMapRef.current;
      const prev = map.get(el);
      if (prev) window.clearTimeout(prev.timer);
      else map.set(el, { bg: el.style.background, shadow: el.style.boxShadow, trans: el.style.transition, timer: 0 });
      const state = map.get(el)!;
      el.style.transition = "none";
      el.style.background = "rgba(230,0,18,.24)";
      el.style.boxShadow = "0 0 26px rgba(230,0,18,.55), inset 0 0 22px rgba(230,0,18,.24)";
      state.timer = window.setTimeout(() => {
        el.style.transition = state.trans || "background 160ms ease-out, box-shadow 160ms ease-out";
        el.style.background = state.bg;
        el.style.boxShadow = state.shadow;
        map.delete(el);
      }, KEY_FLASH_MS);
    });
  };

  /** Hit-line pulse on a successful judgment — feedback where the eye is. */
  const flashHitLine = () => {
    const el = hitLineRef.current;
    if (!el) return;
    el.style.transition = "none";
    el.style.filter = "brightness(2.4)";
    window.setTimeout(() => {
      el.style.transition = "filter 180ms ease-out";
      el.style.filter = "";
    }, 80);
  };

  // ---- pause / resume / exit flow (§4.3 C) ----
  /** Freeze audio + timing by suspending the AudioContext (ctx.currentTime
   *  stops, so RhythmAudio.songTime() stops advancing) and cancelling rAF. */
  const pauseGame = (reason: PauseReason = "manual") => {
    if (leavingRef.current || phaseRef.current !== "playing" || pausedRef.current) return;
    cancelAnimationFrame(rafRef.current);
    const ctx = audioContextOf(engineRef.current);
    if (ctx && ctx.state === "running") void ctx.suspend().catch(() => {});
    pausedRef.current = true;
    setPaused(true);
    setPauseReason(reason);
    confirmRef.current = null;
    setConfirm(null);
    setAnnouncement(
      reason === "background"
        ? t("play.pausedAuto", { defaultValue: "已自动暂停，点击继续演出恢复" })
        : t("play.paused", { defaultValue: "演出已暂停" })
    );
  };

  /** Never jump straight back into playback: 3-2-1 countdown first. */
  const resumeWithCountdown = () => {
    if (!pausedRef.current || countdownRef.current !== null) return;
    confirmRef.current = null;
    setConfirm(null);
    let n = 3;
    countdownRef.current = n;
    setCountdown(n);
    countdownTimerRef.current = setInterval(() => {
      n -= 1;
      if (n <= 0) {
        if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
        countdownTimerRef.current = null;
        countdownRef.current = null;
        setCountdown(null);
        const ctx = audioContextOf(engineRef.current);
        if (ctx && ctx.state !== "running") void ctx.resume().catch(() => {});
        pausedRef.current = false;
        setPaused(false);
        setAnnouncement(t("play.resumed", { defaultValue: "演出继续" }));
        rafRef.current = requestAnimationFrame(frame);
        return;
      }
      countdownRef.current = n;
      setCountdown(n);
    }, COUNTDOWN_STEP_MS);
  };

  const openConfirm = (kind: ConfirmKind) => {
    // opening any confirm while playing freezes the song first
    if (phaseRef.current === "playing" && !pausedRef.current) pauseGame("manual");
    if (countdownRef.current !== null) {
      if (countdownTimerRef.current) clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
      countdownRef.current = null;
      setCountdown(null);
    }
    confirmRef.current = kind;
    setConfirm(kind);
  };

  const cancelConfirm = () => {
    confirmRef.current = null;
    setConfirm(null);
  };

  /** Actually leave the page — only reached after the proper confirmation
   *  (or from the finished phase, where it merely closes the result). */
  const leaveGame = () => {
    leavingRef.current = true;
    cancelAnimationFrame(rafRef.current);
    if (startTimerRef.current) {
      clearTimeout(startTimerRef.current);
      startTimerRef.current = null;
    }
    clearPauseState();
    engineRef.current?.stop();
    startedRef.current = false;
    router.push(preview ? "/create" : "/");
  };

  /** P0: playing → first press pauses, second press confirms exit. */
  const exitGame = () => {
    const ph = phaseRef.current;
    if (ph === "finished") {
      leaveGame(); // close result, never re-register the play
      return;
    }
    if (ph === "playing") {
      if (!pausedRef.current) {
        pauseGame("manual");
        return;
      }
      openConfirm("exitPlaying");
      return;
    }
    openConfirm("exitReady"); // loading / ready / starting
  };

  const confirmAction = () => {
    if (!confirm) return;
    if (confirm === "finishEarly") {
      cancelConfirm();
      finish();
      return;
    }
    leaveGame();
  };

  // ---- per-frame note animation (no material/glow layers in here) ----
  function frame() {
    const engine = engineRef.current;
    const stage = stageRef.current;
    if (!engine || !stage) return;
    // Defensive: a suspended AudioContext must never advance songTime/notes.
    const ctx = audioContextOf(engine);
    if (ctx && ctx.state !== "running") {
      rafRef.current = requestAnimationFrame(frame);
      return;
    }
    const st = engine.songTime();
    const w = stage.clientWidth;
    const h = stage.clientHeight;
    const hitLinePx = (HIT_LINE_PCT / 100) * h;
    const mode = templateRef.current.mode;
    const notes = chartRef.current.notes;

    for (let i = 0; i < notes.length; i++) {
      const note = notes[i];
      const el = elsRef.current[i];
      if (!el) continue;
      const state = el.dataset.state ?? "pending";
      const visibleAt = note.timeMs - TRAVEL_MS;
      const delta = st - note.timeMs;
      // Clamp at the hit line: a note must not keep travelling past the point
      // where it can still be judged, or "visual arrival" and "judgment" diverge.
      const progress = Math.min(1, (st - visibleAt) / TRAVEL_MS);

      if (mode === "lane") {
        if (note.type === "hold") {
          const barH = Math.max(6, (note.durationMs / TRAVEL_MS) * hitLinePx);
          if (state === "pending") {
            el.style.opacity = st >= visibleAt ? "1" : "0";
            (el as HTMLElement).style.height = `${barH}px`;
            (el as HTMLElement).style.transform = `translate(-50%, ${(progress * hitLinePx).toFixed(1)}px)`;
          } else if (state === "hitting") {
            const remain = Math.max(2, ((note.timeMs + note.durationMs - st) / TRAVEL_MS) * hitLinePx);
            (el as HTMLElement).style.height = `${remain}px`;
            (el as HTMLElement).style.transform = `translate(-50%, ${(hitLinePx - remain).toFixed(1)}px)`;
          }
        } else {
          if (state === "pending") {
            el.style.opacity = st >= visibleAt ? "1" : "0";
            (el as HTMLElement).style.transform = `translate(-50%, ${(progress * hitLinePx).toFixed(1)}px)`;
          }
        }
      } else if (mode === "trackless") {
        if (state === "pending") {
          el.style.opacity = st >= visibleAt ? "1" : "0";
          const R = Math.min(w, h) * 0.46;
          const angle = (note.slot / 8) * Math.PI * 2 - Math.PI / 2;
          const r = Math.max(0, R * (1 - progress));
          const cx = w / 2;
          const cy = h / 2 + 6;
          (el as HTMLElement).style.transform = `translate(${(cx + Math.cos(angle) * r).toFixed(1)}px, ${(cy + Math.sin(angle) * r).toFixed(1)}px)`;
        }
      } else {
        // ring mode: travel outward along the slot's spoke (viewBox 0..200)
        const Rv = 78;
        const angleDeg = (note.slot / 12) * 360;
        const rad = (angleDeg * Math.PI) / 180;
        const r = state === "hitting" ? Rv : Math.min(Rv + 4, Rv * progress);
        const tx = 100 + Math.cos(rad) * r;
        const ty = 100 + Math.sin(rad) * r;
        if (state === "pending") el.style.opacity = st >= visibleAt ? "1" : "0";
        el.setAttribute("transform", `translate(${tx.toFixed(1)} ${ty.toFixed(1)})`);
        const arc = arcsRef.current[i];
        if (arc) {
          if (state === "hitting") {
            const sweep = Math.max(0, Math.min(100, ((st - note.timeMs) / Math.max(1, note.durationMs)) * 100));
            arc.setAttribute("stroke-dasharray", `${sweep.toFixed(1)} 100`);
          }
        }
      }

      // auto-miss: note passed its window untouched
      if (state === "pending" && delta > judgeWindowsRef.current.windowMs) {
        el.dataset.state = "miss";
        el.style.opacity = "0.12";
        comboRef.current = 0;
        setCombo(0);
        if (keySoundRef.current) engineRef.current?.hit("miss");
        countsRef.current.miss += 1;
        setJudge({ text: t("result.miss"), key: judgeSeqRef.current++, kind: "miss" });
        continue;
      }

      // hold completed naturally (kept pressed to the end)
      if (state === "hitting" && st >= note.timeMs + note.durationMs - 40) {
        completeHold(i);
      }
    }

    if (st >= chartRef.current.durationMs) {
      finish();
      return;
    }
    rafRef.current = requestAnimationFrame(frame);
  }

  // ---- pointer input ----
  const onLanePointerDown = (lane: number) => (e: React.PointerEvent) => {
    e.preventDefault();
    if (pausedRef.current || confirmRef.current || countdownRef.current !== null) return;
    lanePointersRef.current.set(lane, e.pointerId);
    flashLane(lane);
    handleInput((n) => n.slot === lane);
  };
  const onLanePointerUp = (lane: number) => (e: React.PointerEvent) => {
    if (lanePointersRef.current.get(lane) === e.pointerId) {
      lanePointersRef.current.delete(lane);
      breakHoldsIn((n) => n.slot === lane);
    }
  };

  /** Single stage-level pointer handler for trackless AND ring mode.
   *  The SVG no longer binds its own onPointerDown (double-fire fix). */
  const onStagePointerDown = (e: React.PointerEvent) => {
    const tpl = templateRef.current;
    if (tpl.mode === "lane") return; // lane buttons / pads handle input
    // ready / starting / finished: Stage input disabled; only the CTA starts.
    if (phaseRef.current !== "playing") return;
    if (pausedRef.current || confirmRef.current || countdownRef.current !== null) return;
    const stage = stageRef.current;
    if (!stage) return;
    const st = engineRef.current?.songTime() ?? 0;
    const rect = stage.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;

    if (tpl.mode === "trackless") {
      const w = stage.clientWidth;
      const h = stage.clientHeight;
      const R = Math.min(w, h) * 0.46;
      const cx = w / 2;
      const cy = h / 2 + 6;
      // earliest-note priority is preserved by tryHit (bestDelta)
      tryHit((n) => {
        const progress = Math.min(1.15, (st - (n.timeMs - TRAVEL_MS)) / TRAVEL_MS);
        const angle = (n.slot / 8) * Math.PI * 2 - Math.PI / 2;
        const r = Math.max(0, R * (1 - progress));
        const x = cx + Math.cos(angle) * r;
        const y = cy + Math.sin(angle) * r;
        return Math.hypot(px - x, py - y) <= TAP_RADIUS;
      });
    } else {
      const svg = svgRef.current;
      if (!svg) return;
      const srect = svg.getBoundingClientRect();
      const scale = srect.width / 200;
      const vx = (e.clientX - srect.left) / scale;
      const vy = (e.clientY - srect.top) / scale;
      const ang = (Math.atan2(vy - 100, vx - 100) * 180) / Math.PI;
      const norm = (ang + 360) % 360;
      ringPointersRef.current.set(Math.floor(norm / 90), e.pointerId);
      tryHit((n) => {
        const na = (n.slot / 12) * 360;
        let d = Math.abs(norm - na);
        if (d > 180) d = 360 - d;
        return d <= RING_ANGLE_TOL;
      });
    }
  };

  const onStagePointerUp = (e: React.PointerEvent) => {
    const tpl = templateRef.current;
    if (tpl.mode !== "ring") return;
    let q = -1;
    ringPointersRef.current.forEach((id, key) => {
      if (id === e.pointerId) q = key;
    });
    if (q >= 0) {
      ringPointersRef.current.delete(q);
      breakHoldsIn((n) => Math.floor(((n.slot * 30) % 360) / 90) === q);
    }
  };

  /** "复制成绩卡" — real clipboard write, so the label matches the action. */
  const handleCopyCard = async () => {
    if (!result) return;
    if (preview) {
      toast.info(t("create.signInHint"));
      router.push("/create");
      return;
    }
    const text = [
      "【EAZO · 演出成绩卡】",
      track.title,
      `评级 ${result.grade} · ${result.score.toLocaleString("zh-CN")} 分 · 最大连击 ${result.maxCombo} · 准确率 ${result.accuracy}%`,
      `${track.bpm} BPM · Lv.${track.difficulty} · ${templateName(t, template)}`,
    ]
      .filter(Boolean)
      .join("\n");
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand("copy");
        document.body.removeChild(ta);
        if (!ok) throw new Error("copy rejected");
      }
      toast.success(t("result.copiedToast", { defaultValue: "成绩卡已复制到剪贴板" }));
    } catch {
      toast.error(t("result.copyFailed", { defaultValue: "复制失败，请手动选择成绩文本" }));
    }
  };

  // ---- latest-callback ref for one-time global listeners ----
  const actionsRef = useRef<{
    handleInput: (predicate: (n: ChartNote) => boolean) => void;
    breakHoldsIn: (match: (n: ChartNote) => boolean) => void;
    pauseGame: (reason?: PauseReason) => void;
    flashLane: (lane: number) => void;
    isBlocked: () => boolean;
  }>({
    handleInput,
    breakHoldsIn,
    pauseGame,
    flashLane,
    isBlocked: () => false,
  });
  // Latest callbacks for the once-registered keyboard handlers. Syncing after
  // commit is equivalent for event callbacks, but keeps ref writes out of render.
  useEffect(() => {
    actionsRef.current = {
      handleInput,
      breakHoldsIn,
      pauseGame,
      flashLane,
      isBlocked: () => pausedRef.current || confirmRef.current !== null || countdownRef.current !== null,
    };
  });

  // ---- keyboard input: registered ONCE, latest callback via ref ----
  useEffect(() => {
    const quadrantOf = (slot: number) => Math.floor(((slot * 30) % 360) / 90);
    const isTypingTarget = (target: EventTarget | null) => {
      const el = target as HTMLElement | null;
      if (!el || typeof el.tagName !== "string") return false;
      if (el.isContentEditable) return true;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return true;
      return typeof el.closest === "function" && !!el.closest("[contenteditable='true']");
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || isTypingTarget(e.target)) return;
      if (e.key === "Escape") {
        if (phaseRef.current === "playing" && !actionsRef.current.isBlocked()) {
          actionsRef.current.pauseGame("manual");
        }
        return;
      }
      if (actionsRef.current.isBlocked()) return;
      const tpl = templateRef.current;
      const keyIdx = tpl.keys.indexOf(e.key.toLowerCase());
      if (keyIdx < 0) return;
      e.preventDefault();
      actionsRef.current.flashLane(keyIdx);
      if (tpl.mode === "lane") {
        actionsRef.current.handleInput((n) => n.slot === keyIdx);
      } else if (tpl.mode === "ring") {
        actionsRef.current.handleInput((n) => quadrantOf(n.slot) === keyIdx);
      } else {
        actionsRef.current.handleInput(() => true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target) || actionsRef.current.isBlocked()) return;
      const tpl = templateRef.current;
      const keyIdx = tpl.keys.indexOf(e.key.toLowerCase());
      if (keyIdx < 0) return;
      if (tpl.mode === "lane") actionsRef.current.breakHoldsIn((n) => n.slot === keyIdx);
      else if (tpl.mode === "ring") actionsRef.current.breakHoldsIn((n) => quadrantOf(n.slot) === keyIdx);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, []);

  // ---- interruption recovery: auto-pause, never auto-resume ----
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") actionsRef.current.pauseGame("background");
    };
    const onPageHide = () => actionsRef.current.pauseGame("background");
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
    };
  }, []);

  // ---- screen-reader announcements: phase changes + judge summaries only ----
  // The live region also receives event-driven text (combo milestones, resume),
  // so it cannot be a pure derivation of phase without changing SR behavior.
  useEffect(() => {
    if (phase === "loading") {
      const isAiAudio = track.audioSource === "ai" || (!!preview && !!track.generationJobId);
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setAnnouncement(
        isAiAudio
          ? t("play.loadingAi", { defaultValue: "正在加载 AI 音轨…" })
          : track.sourceType === "imported"
            ? t("play.loadingImport", { defaultValue: "正在解码导入音频…" })
            : t("play.loadingSynth", { defaultValue: "正在合成音轨，准备演出…" })
      );
    } else if (phase === "ready") {
      setAnnouncement(t("play.readyStatus", { defaultValue: "谱面已就绪，点击开始演出进入游玩" }));
    } else if (phase === "playing") {
      setAnnouncement(t("play.playingStatus", { defaultValue: "演出开始，音符即将落下" }));
    } else if (phase === "finished" && result) {
      setAnnouncement(
        `结算：${result.grade} 评级，${result.score} 分，最大连击 ${result.maxCombo}，准确率 ${result.accuracy}%`
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, result]);

  useModalA11y(phase === "finished" && !!result, resultRef, leaveGame);

  // Direction B semantics: red = rhythm / PERFECT, gold = GREAT,
  // neutral light = GOOD, neutral grey = MISS (avoids red/red conflict).
  const judgeColor =
    judge?.kind === "perfect" || judge?.kind === "hold"
      ? B.primary
      : judge?.kind === "great"
        ? B.accent
        : judge?.kind === "good"
          ? B.good
          : B.miss;

  const isLane = template.mode === "lane";
  // Remote HEAD: lane feedback sits closer to the hit line, other modes 58%.
  const judgeTopPct = isLane ? "76%" : "58%";
  const isEightLane = isLane && template.lanes >= 8;
  // Tap notes render as a falling horizontal bar rather than a square dot —
  // the wide, short shape reads clearly against the lane and gives a strong
  // "about to land" cue right before the hit line.
  const noteWidth = template.lanes >= 6 ? 30 : 42;
  const noteHeight = template.lanes >= 6 ? 10 : 13;
  // 8 lanes: Stage-internal lane buttons are the primary targets, only a
  // non-interactive key legend remains at the bottom (360px pads were ~36px).
  const padBottom = isLane ? (isEightLane ? 64 : 136) : 24;

  const confirmCopy: Record<ConfirmKind, { title: string; desc: string; action: string }> = {
    exitReady: {
      title: t("play.exitReadyTitle", { defaultValue: "退出演出？" }),
      desc: t("play.exitTitle", { defaultValue: "退出后本次成绩不会保存" }),
      action: t("play.confirmExit", { defaultValue: "确认退出" }),
    },
    exitPlaying: {
      title: t("play.exitPlayingTitle", { defaultValue: "确认退出演出？" }),
      desc: t("play.exitDesc", { defaultValue: "退出后本次成绩不会保存，可以重新开始再挑战" }),
      action: t("play.confirmExit", { defaultValue: "确认退出" }),
    },
    finishEarly: {
      title: t("play.finishEarlyTitle", { defaultValue: "提前结算？" }),
      desc: t("play.finishEarlyDesc", { defaultValue: "当前成绩将记录并进入结算" }),
      action: t("play.confirmFinish", { defaultValue: "结算并查看成绩" }),
    },
  };

  // Compliance: AI tracks keep a persistent in-HUD 「AI 生成」 disclosure; only
  // published tracks can be reported (the preview draft has no server record).
  const showAiDisclosure = track.audioSource === "ai" || (!!preview && !!track.generationJobId);
  const canReportTrack = !preview && track.id !== "preview";
  const openReportDialog = () => {
    if (!user) {
      toast.info(t("common.signIn"));
      void auth.login().catch(() => undefined);
      return;
    }
    setReportOpen(true);
  };

  return (
    <div
      ref={rootRef}
      className="relative h-full overflow-hidden"
      style={{
        background: `radial-gradient(900px 520px at 50% 4%, rgba(230,0,18,.10), transparent 60%), ${B.bg}`,
      }}
      data-el="rhythm-game"
    >
      <style>{RG_CSS}</style>

      {/* Screen-reader phase / aggregate announcements (never per-note). */}
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>

      {/* HUD — transparent, white ink, tabular-nums, gold COMBO */}
      <div className="pointer-events-none absolute left-4 right-4 top-[max(14px,var(--eazo-safe-area-top))] z-[5] flex items-start justify-between">
        <div className="text-[10px] font-bold tracking-[.14em] text-white/55">
          {t("play.score")}
          <strong
            className="mt-1 block font-mono text-[28px] font-bold leading-none"
            style={{ color: B.ink, fontVariantNumeric: "tabular-nums" }}
          >
            {String(score).padStart(6, "0")}
          </strong>
        </div>
        <div className="max-w-[38%] truncate text-center text-[11px]" style={{ color: B.muted }}>
          {track.title}
          <span className="mt-0.5 block font-mono text-[10px] opacity-80" style={{ fontVariantNumeric: "tabular-nums" }}>
            {track.bpm} BPM · Lv.{track.difficulty}
          </span>
          <span
            className="mt-1 inline-block rounded-full border px-1.5 py-px font-mono text-[9px]"
            style={{ borderColor: B.line, color: B.muted }}
          >
            {templateName(t, template)} · {template.keyLabels.join("")}
          </span>
          {showAiDisclosure && (
            <span
              className="mt-1 ml-1 inline-block rounded-full border px-1.5 py-px text-[9px] font-bold"
              style={{
                borderColor: "rgba(255,201,64,.55)",
                background: "rgba(255,201,64,.10)",
                color: B.accent,
              }}
              data-el="ai-disclosure-badge"
            >
              {t("play.aiBadge", { defaultValue: "AI 生成" })}
            </span>
          )}
        </div>
        <div className="text-right text-[10px] font-bold tracking-[.14em] text-white/55">
          {t("play.combo")}
          <strong
            className={`mt-1 block font-mono text-[34px] font-black leading-none ${combo > 0 && combo % 25 === 0 ? "rg-combo-milestone" : ""}`}
            style={{ color: B.accent, fontVariantNumeric: "tabular-nums" }}
          >
            {combo}
          </strong>
        </div>
      </div>

      {/* timed lyrics ticker — reads engine.songTime() via rAF, shows the active line */}
      <LyricsTicker
        lines={timedLyricsLines}
        getTimeMs={() => engineRef.current?.songTime() ?? 0}
        active={phase === "playing" || phase === "starting"}
      />

      {/* top actions: exit on the left, restart / finish on the right — 44×44, 8px gap */}
      <div className="absolute left-3.5 top-[calc(var(--eazo-safe-area-top)+78px)] z-[5]">
        <CtrlButton label={t("play.exit")} onClick={exitGame} dataEl="exit-button" hasDialog>
          <X className="h-4 w-4" />
        </CtrlButton>
      </div>
      <div className="absolute right-3.5 top-[calc(var(--eazo-safe-area-top)+78px)] z-[5] flex gap-2">
        <CtrlButton label={t("play.restart")} onClick={restart} dataEl="restart-button">
          <RotateCcw className="h-4 w-4" />
        </CtrlButton>
        <CtrlButton
          label={t("play.finish")}
          onClick={() => {
            if (phaseRef.current === "playing" || pausedRef.current) openConfirm("finishEarly");
          }}
          dataEl="finish-button"
          hasDialog
        >
          <Flag className="h-4 w-4" />
        </CtrlButton>
      </div>

      {/* Stage */}
      <div
        ref={stageRef}
        className={`absolute overflow-hidden rounded-[24px] border ${isEightLane ? "inset-x-2" : "inset-x-4"}`}
        style={{
          top: "calc(var(--eazo-safe-area-top) + 124px)",
          bottom: `${padBottom}px`,
          background: `linear-gradient(180deg, ${B.surface}, #101013)`,
          borderColor: B.line,
          boxShadow: "inset 0 1px 0 rgba(255,255,255,.04)",
        }}
        onPointerDown={onStagePointerDown}
        onPointerUp={onStagePointerUp}
        onPointerCancel={onStagePointerUp}
        role="group"
        aria-label={
          isLane
            ? t("play.stageLane", { defaultValue: "轨道判定区" })
            : template.mode === "trackless"
              ? t("play.stageTrackless", { defaultValue: "无轨判定区" })
              : t("play.stageRing", { defaultValue: "圆盘判定区" })
        }
        data-el="game-stage"
      >
        {/* lane mode: columns + red fading hit line */}
        {isLane ? (
          <>
            <div className="absolute inset-0 grid" style={{ gridTemplateColumns: `repeat(${template.lanes}, 1fr)` }}>
              {Array.from({ length: template.lanes }).map((_, lane) => (
                <button
                  key={lane}
                  type="button"
                  className="rg-lane relative border-l first:border-l-0"
                  style={{
                    borderColor: "rgba(255,255,255,.06)",
                    background: "linear-gradient(180deg, transparent 0%, rgba(230,0,18,.045) 100%)",
                  }}
                  onPointerDown={onLanePointerDown(lane)}
                  onPointerUp={onLanePointerUp(lane)}
                  onPointerCancel={onLanePointerUp(lane)}
                  aria-label={t("play.laneN", { n: lane + 1 })}
                  data-el="game-lane"
                >
                  <span className="pointer-events-none absolute left-1/2 top-2 -translate-x-1/2 font-mono text-[10px] font-bold text-white/60">
                    {template.keyLabels[lane]}
                  </span>
                  {isEightLane && (
                    <span
                      className="pointer-events-none absolute inset-x-0 bottom-0 h-[14%]"
                      style={{ background: "linear-gradient(180deg, transparent, rgba(230,0,18,.12))" }}
                      aria-hidden
                    />
                  )}
                </button>
              ))}
            </div>
            <div
              ref={hitLineRef}
              className="absolute inset-x-0 z-[3] h-[3px]"
              data-el="game-hit-line"
              style={{
                top: `${HIT_LINE_PCT}%`,
                background:
                  "linear-gradient(90deg, transparent 0%, rgba(230,0,18,.18) 14%, #E60012 50%, rgba(230,0,18,.18) 86%, transparent 100%)",
                boxShadow: "0 0 12px rgba(230,0,18,.28)",
              }}
              aria-hidden
            />
            {chart.notes.map((note, idx) =>
              note.type === "hold" ? (
                <div
                  key={idx}
                  data-note
                  className="absolute left-0 top-0 z-[2] rounded-[5px] border opacity-0"
                  style={{
                    left: `calc(${((note.slot + 0.5) * 100) / template.lanes}%)`,
                    width: `min(60%, ${template.lanes >= 6 ? 26 : 44}px)`,
                    background: "linear-gradient(180deg, rgba(255,201,64,.42), rgba(255,201,64,.86))",
                    borderColor: "rgba(255,255,255,.16)",
                    transform: "translate(-50%, 0px)",
                  }}
                >
                  <span
                    className="absolute inset-x-0 -bottom-[1px] h-[6px] rounded-[3px]"
                    style={{ background: B.accent }}
                  />
                </div>
              ) : (
                <div
                  key={idx}
                  data-note
                  className="absolute left-0 top-0 z-[2] rounded-[4px] border opacity-0"
                  style={{
                    left: `calc(${((note.slot + 0.5) * 100) / template.lanes}%)`,
                    width: `min(72%, ${noteWidth}px)`,
                    height: noteHeight,
                    background: "linear-gradient(90deg, #8E0C16, #E60012)",
                    borderColor: "rgba(255,255,255,.18)",
                    transform: "translate(-50%, 0px)",
                  }}
                />
              )
            )}
          </>
        ) : template.mode === "trackless" ? (
          <>
            {/* converging 96px hit zone + 8 direction sector outlines */}
            <div
              className="absolute z-[1] rounded-full border"
              style={{
                left: "50%",
                top: "50%",
                width: 96,
                height: 96,
                transform: "translate(-50%, calc(-50% + 6px))",
                borderColor: "rgba(255,255,255,.28)",
                background: "rgba(230,0,18,.06)",
              }}
              aria-hidden
            />
            <svg
              className="pointer-events-none absolute left-1/2 top-1/2 z-[1] h-[120px] w-[120px]"
              style={{ transform: "translate(-50%, calc(-50% + 6px))" }}
              viewBox="0 0 120 120"
              aria-hidden
            >
              <circle cx="60" cy="60" r="50" fill="none" stroke="rgba(255,255,255,.18)" strokeWidth="1" />
              <circle
                cx="60"
                cy="60"
                r="50"
                fill="none"
                stroke="rgba(230,0,18,.62)"
                strokeWidth="3"
                strokeDasharray="10 29.27"
                transform="rotate(-90 60 60)"
              />
              {Array.from({ length: 8 }).map((_, s) => {
                const a = (s / 8) * Math.PI * 2 - Math.PI / 2;
                return (
                  <line
                    key={s}
                    x1={60 + Math.cos(a) * 44}
                    y1={60 + Math.sin(a) * 44}
                    x2={60 + Math.cos(a) * 54}
                    y2={60 + Math.sin(a) * 54}
                    stroke="rgba(255,255,255,.42)"
                    strokeWidth="1.5"
                  />
                );
              })}
            </svg>
            {chart.notes.map((note, idx) => (
              <div
                key={idx}
                data-note
                className="absolute left-0 top-0 z-[2] h-[18px] w-[18px] rounded-full border opacity-0"
                style={{
                  background: note.type === "hold" ? B.accent : "#C2101D",
                  borderColor: "rgba(255,255,255,.35)",
                  transform: "translate(0px, 0px)",
                }}
              />
            ))}
          </>
        ) : (
          <>
            <svg
              ref={svgRef}
              className="absolute inset-0 z-[2] h-full w-full"
              viewBox="0 0 200 200"
              preserveAspectRatio="xMidYMid meet"
              aria-hidden
            >
              {/* hit ring */}
              <circle cx="100" cy="100" r="78" fill="none" stroke="rgba(255,255,255,.28)" strokeWidth="1.5" />
              <circle
                cx="100"
                cy="100"
                r="78"
                fill="none"
                stroke="rgba(230,0,18,.55)"
                strokeWidth="5"
                strokeDasharray="4 26"
              />
              {/* sector guide */}
              {Array.from({ length: 12 }).map((_, s) => {
                const a = (s / 12) * Math.PI * 2 - Math.PI / 2;
                return (
                  <line
                    key={s}
                    x1={100 + Math.cos(a) * 74}
                    y1={100 + Math.sin(a) * 74}
                    x2={100 + Math.cos(a) * 82}
                    y2={100 + Math.sin(a) * 82}
                    stroke="rgba(255,255,255,.32)"
                    strokeWidth="1"
                  />
                );
              })}
              {/* hold arcs (hidden until a hold is struck) */}
              {chart.notes.map((note, idx) =>
                note.type === "hold" ? (
                  <circle
                    key={`arc-${idx}`}
                    data-arc
                    data-idx={idx}
                    cx="100"
                    cy="100"
                    r="78"
                    fill="none"
                    stroke={B.accent}
                    strokeWidth="6"
                    strokeLinecap="round"
                    pathLength={100}
                    strokeDasharray="0 100"
                    transform={`rotate(${(note.slot / 12) * 360} 100 100)`}
                    opacity="0"
                  />
                ) : null
              )}
              {/* traveling notes */}
              {chart.notes.map((note, idx) => (
                <g key={idx} data-note transform="translate(100 100)" opacity="0">
                  <circle
                    cx="0"
                    cy="0"
                    r={note.type === "hold" ? 6 : 4.5}
                    fill={note.type === "hold" ? B.accent : B.primary}
                    stroke="rgba(255,255,255,.45)"
                    strokeWidth="0.8"
                  />
                </g>
              ))}
            </svg>
          </>
        )}

        {/* judge text 160ms (JUDGE_ANIM_MS); lane mode 76% keeps it off the 86% hit line */}
        {judge && (
          <>
            {judge.kind === "perfect" && (
              <span
                key={`bloom-${judge.key}`}
                className="rg-bloom pointer-events-none absolute left-1/2 z-[3] h-[120px] w-[120px] rounded-full"
                style={{ top: judgeTopPct, border: "2px solid rgba(230,0,18,.85)", boxShadow: "0 0 28px rgba(230,0,18,.32)" }}
                aria-hidden
              />
            )}
            <div
              key={judge.key}
              className="rg-judge pointer-events-none absolute left-1/2 z-[4] text-[22px] font-black tracking-[.06em]"
              style={{ top: judgeTopPct, color: judgeColor }}
              data-el="judge-text"
              aria-hidden
            >
              {judge.text}
            </div>
          </>
        )}

        {/* loading overlay */}
        {phase === "loading" && (
          <div
            className="absolute inset-0 z-[6] flex flex-col items-center justify-center gap-3"
            style={{ background: "rgba(8,8,10,.78)" }}
          >
            <Loader2 className="h-8 w-8 animate-spin" style={{ color: B.primary }} aria-hidden />
            <p className="text-[13px]" style={{ color: B.muted }} role="status">
              {track.audioSource === "ai" || (!!preview && !!track.generationJobId)
                ? t("play.loadingAi")
                : track.sourceType === "imported"
                  ? t("play.loadingImport")
                  : t("play.loadingSynth")}
            </p>
          </div>
        )}

        {/* error / empty state: concrete action + an exit */}
        {phase === "ready" && loadError && (
          <div
            className="absolute inset-0 z-[7] flex flex-col items-center justify-center gap-4 p-5 text-center"
            style={{ background: "rgba(8,8,10,.9)" }}
            role="alert"
          >
            <p className="text-[13px] leading-relaxed" style={{ color: B.ink }}>
              {t("play.loadFailed", { defaultValue: "音轨加载失败，可重试或退出返回" })}
            </p>
            <div className="flex gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setLoadError(false);
                  setLoadNonce((n) => n + 1);
                }}
                className="min-h-[44px] rounded-full px-5 text-[13px] font-bold text-white"
                style={{ background: B.grad }}
                data-el="load-retry"
              >
                {t("play.retry", { defaultValue: "重试" })}
              </button>
              <button
                type="button"
                onClick={exitGame}
                className="min-h-[44px] rounded-full border px-5 text-[13px] font-bold"
                style={{ borderColor: B.line, color: B.ink, background: B.card }}
                data-el="load-exit"
              >
                {t("play.exit")}
              </button>
            </div>
          </div>
        )}

        {/* ready overlay: shows the creator-assigned template, then fades into play */}
        {(phase === "ready" || phase === "starting") && !loadError && (
          <div
            className="absolute inset-0 z-[6] flex flex-col justify-end p-3 transition-opacity ease-out"
            style={{
              background: "rgba(8,8,10,.55)",
              backdropFilter: "blur(6px)",
              opacity: phase === "starting" ? 0 : 1,
              transitionDuration: `${START_TRANSITION_MS}ms`,
            }}
            data-el="ready-overlay"
          >
            <div
              className="mb-3 flex items-center gap-2.5 self-center rounded-2xl border px-3 py-2"
              style={{ borderColor: "rgba(230,0,18,.32)", background: "rgba(28,28,31,.9)" }}
              data-el="fixed-template-badge"
            >
              <div
                className="h-[34px] w-[34px] shrink-0 overflow-hidden rounded-lg"
                style={{ background: "linear-gradient(160deg, rgba(230,0,18,.18), rgba(255,201,64,.10))" }}
              >
                <MiniPreview tpl={template} />
              </div>
              <div className="text-left">
                <span className="block text-[11px] font-bold leading-tight" style={{ color: B.ink }}>
                  {templateName(t, template)}
                </span>
                <span className="block text-[9.5px] leading-tight" style={{ color: B.muted }}>
                  {templateDesc(t, template)}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={startGame}
              disabled={phase === "starting"}
              className={`flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full text-[15px] font-bold text-white ${phase === "starting" ? "" : "rg-cta"}`}
              style={{ background: B.grad, boxShadow: "0 12px 32px rgba(230,0,18,.28)" }}
              data-el="tap-to-start"
            >
              {t("play.tapToStart")}
            </button>
            <p className="mt-2 text-center text-[10px]" style={{ color: B.muted }} role="status">
              {t("play.hintKeys", { keys: template.keyLabels.join(" / ") })}
            </p>
            {audioDegraded && (
              <p
                className="mt-1 text-center text-[10px] font-bold"
                style={{ color: B.accent }}
                role="status"
                data-el="audio-fallback-note"
              >
                {t("play.localFallback")}
              </p>
            )}
            {canReportTrack && (
              <button
                type="button"
                onClick={openReportDialog}
                className="mx-auto mt-2 inline-flex min-h-[36px] items-center gap-1 px-2 text-[10px] underline-offset-2 hover:underline"
                style={{ color: B.muted }}
                data-el="play-report"
              >
                <Flag className="h-3 w-3" aria-hidden />
                {t("report.entryTrack", { defaultValue: "举报该作品" })}
              </button>
            )}
            {/* judgement calibration (remote HEAD 6b50873), B-direction shell.
                Three tuning levers: offset, Perfect window, hit window. */}
            <div
              className="mt-2 flex flex-col gap-2 rounded-2xl border px-3 py-2"
              style={{ borderColor: B.line, background: "rgba(12,12,14,.72)" }}
              role="group"
              aria-label={t("play.offsetLabel")}
              data-el="play-calibration"
            >
              <CalibrationRow
                label={t("play.offsetLabel")}
                value={`${offsetMs > 0 ? `+${offsetMs}` : offsetMs} ms`}
                onMinus={() => changeOffset(-OFFSET_STEP_MS)}
                onPlus={() => changeOffset(OFFSET_STEP_MS)}
                dataEl="offset"
                minusAria="decrease judgment offset"
                plusAria="increase judgment offset"
              />
              <CalibrationRow
                label={t("play.perfectLabel")}
                value={`±${judgeWindows.perfectMs} ms`}
                onMinus={() => changePerfect(-WINDOW_STEP_MS)}
                onPlus={() => changePerfect(WINDOW_STEP_MS)}
                dataEl="perfect-window"
                minusAria="decrease perfect window"
                plusAria="increase perfect window"
              />
              <CalibrationRow
                label={t("play.windowLabel")}
                value={`±${judgeWindows.windowMs} ms`}
                onMinus={() => changeWindow(-WINDOW_STEP_MS)}
                onPlus={() => changeWindow(WINDOW_STEP_MS)}
                dataEl="hit-window"
                minusAria="decrease hit window"
                plusAria="increase hit window"
              />
              <div className="flex justify-center">
                <button
                  type="button"
                  onClick={() => setKeySound((v) => !v)}
                  className="flex h-11 items-center justify-center rounded-full border px-3 text-[11px] font-bold"
                  style={{
                    borderColor: keySound ? "rgba(230,0,18,.55)" : B.line,
                    background: keySound ? "rgba(230,0,18,.16)" : B.surface,
                    color: B.ink,
                  }}
                  aria-pressed={keySound}
                  data-el="key-sound-toggle"
                >
                  {t("play.keySound")} {keySound ? "ON" : "OFF"}
                </button>
              </div>
            </div>
            <p className="mt-1 text-center text-[9px]" style={{ color: B.muted }} data-el="offset-hint">
              {t("play.offsetHint")} · {t("play.windowHint")}
            </p>
          </div>
        )}
      </div>

      {/* Bottom pads: ≤6 lanes only. 8 lanes use Stage-internal lane buttons + key legend. */}
      {isLane && !isEightLane && (
        <div
          className="absolute inset-x-4 bottom-[max(16px,env(safe-area-inset-bottom))] z-[7] grid h-[76px] gap-2.5"
          style={{ gridTemplateColumns: `repeat(${template.lanes}, 1fr)` }}
        >
          {template.keyLabels.map((label, lane) => (
            <button
              key={label}
              type="button"
              onPointerDown={onLanePointerDown(lane)}
              onPointerUp={onLanePointerUp(lane)}
              onPointerCancel={onLanePointerUp(lane)}
              className="rg-pad rounded-2xl font-mono text-[20px] font-black"
              aria-label={t("play.laneN", { n: lane + 1 })}
              data-el="game-pad"
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {isEightLane && (
        <div
          className="absolute inset-x-3 bottom-[max(12px,env(safe-area-inset-bottom))] z-[7] flex h-[44px] flex-col items-center justify-center gap-1"
          aria-hidden
        >
          <div className="flex items-center justify-center gap-1.5">
            {template.keyLabels.map((label, lane) => (
              <span
                key={lane}
                className="grid h-[26px] w-[26px] place-items-center rounded-lg font-mono text-[11px] font-bold"
                style={{ border: `1px solid ${B.line}`, background: B.surface, color: B.muted }}
              >
                {label}
              </span>
            ))}
          </div>
          <span className="text-[9px]" style={{ color: B.muted }}>
            {t("play.legend", { defaultValue: "键位图例 · 点击轨道判定" })}
          </span>
        </div>
      )}

      {/* Pause overlay (Esc / mask → safe 3-2-1 resume, focus trapped) */}
      {paused && !confirm && (
        <GameDialog
          titleId="rg-pause-title"
          title={t("play.paused", { defaultValue: "演出已暂停" })}
          desc={
            pauseReason === "background"
              ? t("play.pausedAuto", { defaultValue: "已自动暂停，点击继续演出恢复" })
              : t("play.pausedDesc", { defaultValue: "音频与计时已冻结，继续前有 3-2-1 倒数" })
          }
          onCancel={resumeWithCountdown}
        >
          {countdown !== null ? (
            <p
              className="font-mono text-[40px] font-black"
              style={{ color: B.accent, fontVariantNumeric: "tabular-nums" }}
              role="status"
              aria-live="assertive"
            >
              {countdown}
            </p>
          ) : (
            <>
              <button
                type="button"
                onClick={resumeWithCountdown}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full text-[13px] font-bold text-white"
                style={{ background: B.grad }}
                data-el="pause-resume"
              >
                <Play className="h-4 w-4" />
                {t("play.resume", { defaultValue: "继续演出" })}
              </button>
              <button
                type="button"
                onClick={restart}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full border text-[13px] font-bold"
                style={{ borderColor: B.line, color: B.ink, background: B.surface }}
                data-el="pause-restart"
              >
                <RotateCcw className="h-4 w-4" />
                {t("play.restart")}
              </button>
              <button
                type="button"
                onClick={() => openConfirm("exitPlaying")}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-full border text-[13px] font-bold"
                style={{ borderColor: B.line, color: B.muted, background: "transparent" }}
                data-el="pause-exit"
              >
                <X className="h-4 w-4" />
                {t("play.exit")}
              </button>
            </>
          )}
        </GameDialog>
      )}

      {/* Confirmation dialogs (Esc / mask cancels) */}
      {confirm && (
        <GameDialog
          titleId="rg-confirm-title"
          title={confirmCopy[confirm].title}
          desc={confirmCopy[confirm].desc}
          onCancel={cancelConfirm}
        >
          <button
            type="button"
            onClick={confirmAction}
            className="flex min-h-[44px] w-full items-center justify-center rounded-full text-[13px] font-bold text-white"
            style={{ background: confirm === "finishEarly" ? B.grad : B.primary }}
            data-el="confirm-primary"
          >
            {confirmCopy[confirm].action}
          </button>
          <button
            type="button"
            onClick={cancelConfirm}
            className="flex min-h-[44px] w-full items-center justify-center rounded-full border text-[13px] font-bold"
            style={{ borderColor: B.line, color: B.ink, background: B.surface }}
            data-el="confirm-cancel"
          >
            {t("play.cancel", { defaultValue: "取消" })}
          </button>
        </GameDialog>
      )}

      {/* Result overlay */}
      {phase === "finished" && result && (
        <div
          className="absolute inset-0 z-[30] flex items-center justify-center p-5"
          style={{ background: "rgba(6,6,8,.78)", backdropFilter: "blur(10px)" }}
          onPointerDown={(e) => {
            if (e.target === e.currentTarget) leaveGame();
          }}
          data-el="result-overlay"
        >
          <div
            ref={resultRef}
            role="dialog"
            aria-modal="true"
            aria-label={`${t("play.finish")} ${result.grade}`}
            className="rg-rise w-full max-w-[340px] rounded-[24px] border p-6 text-center"
            style={{ background: B.card, borderColor: B.line, boxShadow: B.ambient }}
          >
            {/* black-vinyl concentric grooves as the grade stamp */}
            <div
              className="mx-auto grid h-24 w-24 place-items-center rounded-full border-2"
              style={{
                background: `repeating-radial-gradient(circle at 50% 50%, rgba(255,255,255,.07) 0 2px, transparent 2px 9px), radial-gradient(circle at 50% 50%, ${
                  result.grade === "S" ? "rgba(255,201,64,.20)" : "rgba(230,0,18,.20)"
                }, rgba(12,12,14,.96) 72%)`,
                borderColor: result.grade === "S" ? B.accent : result.grade === "A" ? B.primary : "rgba(255,255,255,.28)",
                boxShadow: B.ambient,
              }}
              aria-hidden
            >
              <span
                className="text-[52px] font-black"
                style={{ color: result.grade === "S" ? B.accent : result.grade === "A" ? B.primarySoft : B.ink }}
              >
                {result.grade}
              </span>
            </div>
            <h2 className="mt-4 text-[22px] font-bold" style={{ color: B.ink }} role="status">
              {t(`result.grade${result.grade}`)}
            </h2>
            <p className="mx-auto mt-1.5 max-w-[240px] text-[13px]" style={{ color: B.muted }}>
              {t("result.desc")}
            </p>

            <div className="mt-5 grid grid-cols-3 gap-2.5">
              <div className="rounded-2xl border px-2 py-3" style={{ borderColor: B.line, background: "rgba(0,0,0,.30)" }}>
                <b className="block font-mono text-[16px]" style={{ color: B.ink, fontVariantNumeric: "tabular-nums" }}>
                  {result.score.toLocaleString("zh-CN")}
                </b>
                <small className="text-[10px]" style={{ color: B.muted }}>
                  {t("result.score")}
                </small>
              </div>
              <div className="rounded-2xl border px-2 py-3" style={{ borderColor: B.line, background: "rgba(0,0,0,.30)" }}>
                <b className="block font-mono text-[16px]" style={{ color: B.accent, fontVariantNumeric: "tabular-nums" }}>
                  {result.maxCombo}
                </b>
                <small className="text-[10px]" style={{ color: B.muted }}>
                  {t("result.maxCombo")}
                </small>
              </div>
              <div className="rounded-2xl border px-2 py-3" style={{ borderColor: B.line, background: "rgba(0,0,0,.30)" }}>
                <b className="block font-mono text-[16px]" style={{ color: B.primarySoft, fontVariantNumeric: "tabular-nums" }}>
                  {result.accuracy}%
                </b>
                <small className="text-[10px]" style={{ color: B.muted }}>
                  {t("result.accuracy")}
                </small>
              </div>
            </div>

            <div className="mt-5 flex gap-2.5">
              <button
                type="button"
                onClick={restart}
                className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-full border text-[13px] font-bold"
                style={{ borderColor: B.line, color: B.ink, background: B.surface }}
                data-el="result-again"
              >
                <RotateCcw className="h-4 w-4" />
                {t("result.again")}
              </button>
              <button
                type="button"
                onClick={handleCopyCard}
                className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-full px-4 text-[13px] font-bold text-white"
                style={{ background: B.grad, boxShadow: "0 12px 28px rgba(230,0,18,.24)" }}
                data-el="result-share"
              >
                {preview ? <Rocket className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                {preview ? t("create.publish") : t("result.copyCard", { defaultValue: "复制成绩卡" })}
              </button>
            </div>
            <button
              type="button"
              onClick={leaveGame}
              className="mx-auto mt-3 block text-[12px] underline-offset-2 hover:underline"
              style={{ color: B.muted }}
              data-el="result-exit"
            >
              {t("play.back", { defaultValue: "返回" })}
            </button>
          </div>
        </div>
      )}

      {reportOpen && canReportTrack && (
        <ReportTrackDialog
          trackId={track.id}
          trackTitle={track.title}
          onClose={() => setReportOpen(false)}
        />
      )}
    </div>
  );
}
