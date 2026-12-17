"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { RotateCcw, Flag, Share2, Rocket, Loader2, X } from "lucide-react";
import { type Chart, type ChartNote } from "@/lib/game/chart";
import { templateById, chartForTemplate, templateName, templateDesc, type GameTemplate } from "@/lib/game/templates";
import { TRAVEL_MS } from "@/lib/game/constants";
import { RhythmAudio } from "@/lib/game/audio-engine";
import { audioSession } from "@/lib/game/audio-session";
import { registerPlay } from "@/lib/api";
import { memory } from "@eazo/sdk";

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
}

type Phase = "loading" | "ready" | "starting" | "playing" | "finished";
type JudgeKind = "perfect" | "great" | "good" | "miss" | "hold";

/** [PLACEHOLDER] judgment windows — tune via playtest before shipping. */
const PERFECT_MS = 50;
const WINDOW_MS = 150;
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

function gradeFor(acc: number): string {
  if (acc >= 0.95) return "S";
  if (acc >= 0.9) return "A";
  if (acc >= 0.8) return "B";
  if (acc >= 0.65) return "C";
  return "D";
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
              style={{ background: "var(--neon-cyan)", boxShadow: "0 0 6px var(--neon-cyan)" }}
            />
            {tpl.noteStyle === "hold" ? (
              <span
                className="absolute left-1/2 top-[46%] h-[10px] w-[3px] -translate-x-1/2 rounded-[2px]"
                style={{ background: "var(--neon-yellow)", boxShadow: "0 0 6px var(--neon-yellow)" }}
              />
            ) : (
              <span
                className="absolute left-1/2 top-[52%] h-[4px] w-[4px] -translate-x-1/2 rounded-full"
                style={{ background: "var(--neon-pink)", boxShadow: "0 0 6px var(--neon-pink)" }}
              />
            )}
            {tpl.lanes >= 6 && (
              <span
                className="absolute left-1/2 top-[76%] h-[4px] w-[4px] -translate-x-1/2 rounded-full"
                style={{ background: "var(--neon-cyan)", boxShadow: "0 0 6px var(--neon-cyan)" }}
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
              background: i % 2 ? "var(--neon-pink)" : "var(--neon-cyan)",
              boxShadow: "0 0 6px var(--neon-cyan)",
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
            background: i % 2 ? "var(--neon-pink)" : "var(--neon-cyan)",
            boxShadow: "0 0 6px var(--neon-cyan)",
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

  const template = templateById(track.templateId);
  const [chart] = useState<Chart>(() =>
    chartForTemplate({ bpm: track.bpm, difficulty: track.difficulty, chartSeed: track.chartSeed }, template)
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

  const engineRef = useRef<RhythmAudio | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const elsRef = useRef<(HTMLElement | SVGGElement)[]>([]);
  const arcsRef = useRef<(SVGCircleElement | null)[]>([]);
  const rafRef = useRef(0);
  const startedRef = useRef(false);
  const startTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const phaseRef = useRef<Phase>("loading");
  const scoreRef = useRef(0);
  const comboRef = useRef(0);
  const maxComboRef = useRef(0);
  const countsRef = useRef({ perfect: 0, great: 0, good: 0, miss: 0 });
  const chartRef = useRef(chart);
  const templateRef = useRef(template);
  const lanePointersRef = useRef<Map<number, number>>(new Map());
  const ringPointersRef = useRef<Map<number, number>>(new Map());
  const judgeSeqRef = useRef(0);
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

  // ---- load audio once mounted ----
  useEffect(() => {
    const engine = new RhythmAudio();
    engineRef.current = engine;
    const importedKey = `imported:${track.id}`;
    const imported = audioSession.get(importedKey);

    void (async () => {
      try {
        if (track.sourceType === "imported" && imported) {
          engine.loadBuffer(imported);
        } else {
          await engine.loadSynth(track.bpm, track.chartSeed);
        }
        setPhase("ready");
      } catch {
        toast.error(t("feed.loadFailed"));
        setPhase("ready");
      }
    })();

    return () => {
      cancelAnimationFrame(rafRef.current);
      if (startTimerRef.current) clearTimeout(startTimerRef.current);
      engine.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track.id, track.sourceType, track.bpm, track.chartSeed]);

  // ---- player calibration: judgment offset + key sound ----
  useEffect(() => {
    keySoundRef.current = keySound;
  }, [keySound]);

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

  const restart = () => {
    cancelAnimationFrame(rafRef.current);
    if (startTimerRef.current) {
      clearTimeout(startTimerRef.current);
      startTimerRef.current = null;
    }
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
    setJudge({ text: t("play.hold"), key: judgeSeqRef.current++, kind: "hold" });
  };

  /** Release-lifted hold in matching slots → miss (unless already done). */
  const breakHoldsIn = (match: (n: ChartNote) => boolean) => {
    if (phaseRef.current !== "playing") return;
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
      el.style.opacity = "0.15";
      const arc = arcsRef.current[i];
      if (arc) {
        arc.style.opacity = "0";
        arc.setAttribute("stroke-dasharray", "0 100");
      }
      comboRef.current = 0;
      setCombo(0);
      if (keySoundRef.current) engineRef.current?.hit("miss");
      countsRef.current.miss += 1;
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
    const kind: JudgeKind = delta <= PERFECT_MS ? "perfect" : "great";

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
      if (delta <= WINDOW_MS && delta < bestDelta) {
        best = i;
        bestDelta = delta;
      }
    }
    if (best >= 0) judgeNote(best);
  };

  const startGame = () => {
    const engine = engineRef.current;
    if (!engine || startedRef.current || phaseRef.current !== "ready") return;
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

  const handleInput = (predicate: (n: ChartNote) => boolean) => {
    if (phaseRef.current === "ready") {
      startGame();
      return;
    }
    if (phaseRef.current !== "playing") return;
    tryHit(predicate);
  };

  const changeOffset = (delta: number) =>
    setOffsetMs((v) => Math.max(-OFFSET_MAX_MS, Math.min(OFFSET_MAX_MS, v + delta)));

  /** Direct-DOM press feedback; mirrors the useRef architecture, no React re-render. */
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
      el.style.background = "rgba(25,247,255,.24)";
      el.style.boxShadow = "0 0 26px rgba(25,247,255,.7), inset 0 0 22px rgba(25,247,255,.3)";
      state.timer = window.setTimeout(() => {
        el.style.transition = state.trans || "background 160ms ease-out, box-shadow 160ms ease-out";
        el.style.background = state.bg;
        el.style.boxShadow = state.shadow;
        map.delete(el);
      }, KEY_FLASH_MS);
    });
  };

  /** Hit-line pulse on a successful judgment — the feedback happens where the eye is. */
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

  // ---- per-frame note animation ----
  function frame() {
    const engine = engineRef.current;
    const stage = stageRef.current;
    if (!engine || !stage) return;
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
      if (state === "pending" && delta > WINDOW_MS) {
        el.dataset.state = "miss";
        el.style.opacity = "0";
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

  const onStagePointerDown = (e: React.PointerEvent) => {
    const tpl = templateRef.current;
    if (tpl.mode === "lane") return; // lane buttons / pads handle input
    const stage = stageRef.current;
    if (!stage) return;
    if (phaseRef.current === "ready") {
      startGame();
      return;
    }
    if (phaseRef.current !== "playing") return;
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

  const handleShare = () => {
    if (!result) return;
    const text = `我在「午夜霓虹」打出 ${result.grade} 评级 · ${result.score.toLocaleString("zh-CN")} 分 · 最大连击 ${result.maxCombo}`;
    if (preview) {
      toast.info(t("create.signInHint"));
      router.push("/create");
      return;
    }
    if (typeof navigator !== "undefined" && navigator.share) {
      void navigator
        .share({ title: track.title, text })
        .catch(() => toast.success(t("result.sharedToast")));
    } else {
      toast.success(t("result.sharedToast"));
    }
  };

  /** Stop everything and leave the game — available from any phase. */
  const exitGame = () => {
    cancelAnimationFrame(rafRef.current);
    if (startTimerRef.current) {
      clearTimeout(startTimerRef.current);
      startTimerRef.current = null;
    }
    engineRef.current?.stop();
    startedRef.current = false;
    router.push(preview ? "/create" : "/");
  };

  // ---- keyboard input (lanes / ring quadrants / earliest note) ----
  useEffect(() => {
    const quadrantOf = (slot: number) => Math.floor(((slot * 30) % 360) / 90);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      const tpl = templateRef.current;
      const keyIdx = tpl.keys.indexOf(e.key.toLowerCase());
      if (keyIdx < 0) return;
      e.preventDefault();
      flashLane(keyIdx);
      if (tpl.mode === "lane") {
        handleInput((n) => n.slot === keyIdx);
      } else if (tpl.mode === "ring") {
        handleInput((n) => quadrantOf(n.slot) === keyIdx);
      } else {
        handleInput(() => true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      const tpl = templateRef.current;
      const keyIdx = tpl.keys.indexOf(e.key.toLowerCase());
      if (keyIdx < 0) return;
      if (tpl.mode === "lane") breakHoldsIn((n) => n.slot === keyIdx);
      else if (tpl.mode === "ring") breakHoldsIn((n) => quadrantOf(n.slot) === keyIdx);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  });

  const judgeColor =
    judge?.kind === "perfect" || judge?.kind === "hold"
      ? "var(--neon-cyan)"
      : judge?.kind === "great"
        ? "var(--neon-pink)"
        : judge?.kind === "good"
          ? "var(--neon-yellow)"
          : "var(--neon-muted)";

  const isLane = template.mode === "lane";
  // Tap notes render as a falling horizontal bar rather than a square dot —
  // the wide, short shape reads clearly against the lane and gives a strong
  // "about to land" cue right before the hit line.
  const noteWidth = template.lanes >= 6 ? 30 : 42;
  const noteHeight = template.lanes >= 6 ? 10 : 13;
  const padBottom = isLane ? 136 : 24;

  return (
    <div
      ref={rootRef}
      className="relative h-full overflow-hidden"
      style={{
        background:
          "radial-gradient(circle at 50% 15%, rgba(25,247,255,.24), transparent 26%), radial-gradient(circle at 50% 72%, rgba(255,43,214,.26), transparent 34%), #030306",
      }}
      data-el="rhythm-game"
    >
      {/* HUD */}
      <div className="absolute left-3.5 right-3.5 top-[max(14px,var(--eazo-safe-area-top))] z-[5] flex items-start justify-between">
        <div className="text-[12px] text-[var(--neon-muted)]">
          SCORE
          <strong className="block font-mono text-[28px] leading-none text-[var(--neon-ink)]">
            {String(score).padStart(6, "0")}
          </strong>
        </div>
        <div className="max-w-[45%] truncate text-center text-[11px] text-[var(--neon-muted)]">
          {track.title}
          <span className="block font-mono text-[10px] opacity-70">
            {track.bpm} BPM · Lv.{track.difficulty}
          </span>
          <span className="mt-0.5 inline-block rounded-full border border-white/15 px-1.5 py-px font-mono text-[9px] text-[var(--neon-cyan)]">
            {templateName(t, template)} · {template.keyLabels.join("")}
          </span>
        </div>
        <div className="text-right text-[12px] text-[var(--neon-yellow)]">
          COMBO
          <strong className="block text-[34px] leading-none neon-glow-yellow">{combo}</strong>
        </div>
      </div>

      {/* top actions: exit on the left, restart/finish on the right */}
      <div className="absolute left-3.5 top-[calc(var(--eazo-safe-area-top)+78px)] z-[5]">
        <button
          onClick={exitGame}
          className="grid h-10 w-10 place-items-center rounded-full border border-[var(--neon-line)] bg-black/40 text-[var(--neon-muted)] backdrop-blur-xl"
          aria-label={t("play.exit")}
          data-el="exit-button"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="absolute right-3.5 top-[calc(var(--eazo-safe-area-top)+78px)] z-[5] flex gap-2">
        <button
          onClick={restart}
          className="grid h-10 w-10 place-items-center rounded-full border border-[var(--neon-line)] bg-black/40 text-[var(--neon-muted)] backdrop-blur-xl"
          aria-label={t("play.restart")}
          data-el="restart-button"
        >
          <RotateCcw className="h-4 w-4" />
        </button>
        <button
          onClick={finish}
          className="grid h-10 w-10 place-items-center rounded-full border border-[var(--neon-line)] bg-black/40 text-[var(--neon-muted)] backdrop-blur-xl"
          aria-label={t("play.finish")}
          data-el="finish-button"
        >
          <Flag className="h-4 w-4" />
        </button>
      </div>

      {/* Stage */}
      <div
        ref={stageRef}
        className="absolute inset-x-4 overflow-hidden rounded-[30px] border border-white/12"
        style={{
          top: "calc(var(--eazo-safe-area-top) + 124px)",
          bottom: `${padBottom}px`,
          background: "linear-gradient(180deg, rgba(255,255,255,.06), rgba(255,255,255,.02))",
          boxShadow: "inset 0 0 80px rgba(25,247,255,.08)",
        }}
        onPointerDown={onStagePointerDown}
        onPointerUp={onStagePointerUp}
        data-el="game-stage"
      >
        {/* lane mode: columns + hit line */}
        {isLane ? (
          <>
            <div className="absolute inset-0 grid" style={{ gridTemplateColumns: `repeat(${template.lanes}, 1fr)` }}>
              {Array.from({ length: template.lanes }).map((_, lane) => (
                <button
                  key={lane}
                  className="relative border-l border-white/8 first:border-l-0 active:bg-white/5"
                  style={{ background: "linear-gradient(180deg, transparent, transparent 60%, rgba(25,247,255,.05))" }}
                  onPointerDown={onLanePointerDown(lane)}
                  onPointerUp={onLanePointerUp(lane)}
                  onPointerCancel={onLanePointerUp(lane)}
                  aria-label={t("play.laneN", { n: lane + 1 })}
                  data-el="game-lane"
                >
                  <span className="pointer-events-none absolute left-1/2 top-2 -translate-x-1/2 text-[10px] font-bold text-white/25">
                    {template.keyLabels[lane]}
                  </span>
                </button>
              ))}
            </div>
            <div
              ref={hitLineRef}
              className="absolute inset-x-0 z-[3] h-[3px]"
              data-el="game-hit-line"
              style={{
                top: `${HIT_LINE_PCT}%`,
                background: "linear-gradient(90deg, transparent, var(--neon-cyan), var(--neon-pink), transparent)",
                boxShadow: "0 0 16px rgba(25,247,255,.7)",
              }}
              aria-hidden
            />
            {chart.notes.map((note, idx) =>
              note.type === "hold" ? (
                <div
                  key={idx}
                  data-note
                  className="absolute left-0 top-0 z-[2] rounded-[5px] opacity-0"
                  style={{
                    left: `calc(${((note.slot + 0.5) * 100) / template.lanes}%)`,
                    width: `min(60%, ${template.lanes >= 6 ? 26 : 44}px)`,
                    background: "linear-gradient(180deg, rgba(255,43,214,.55), rgba(25,247,255,.9))",
                    boxShadow: "0 0 16px rgba(25,247,255,.6)",
                    transform: "translate(-50%, 0px)",
                  }}
                >
                  <span className="absolute inset-x-0 -bottom-[1px] h-[6px] rounded-[3px]" style={{ background: "var(--neon-cyan)", boxShadow: "0 0 10px var(--neon-cyan)" }} />
                </div>
              ) : (
                <div
                  key={idx}
                  data-note
                  className="absolute left-0 top-0 z-[2] rounded-[4px] opacity-0"
                  style={{
                    left: `calc(${((note.slot + 0.5) * 100) / template.lanes}%)`,
                    width: `min(72%, ${noteWidth}px)`,
                    height: noteHeight,
                    background: "linear-gradient(90deg, var(--neon-cyan), var(--neon-pink))",
                    boxShadow: "0 0 14px rgba(25,247,255,.85)",
                    transform: "translate(-50%, 0px)",
                  }}
                />
              )
            )}
          </>
        ) : template.mode === "trackless" ? (
          <>
            {/* converging hit zone */}
            <div
              className="absolute z-[1] rounded-full border border-white/25"
              style={{
                left: "50%",
                top: "50%",
                width: 96,
                height: 96,
                transform: "translate(-50%, calc(-50% + 6px))",
                boxShadow: "inset 0 0 30px rgba(25,247,255,.25), 0 0 20px rgba(255,43,214,.2)",
              }}
              aria-hidden
            />
            {chart.notes.map((note, idx) => (
              <div
                key={idx}
                data-note
                className="absolute left-0 top-0 z-[2] h-[18px] w-[18px] rounded-full opacity-0"
                style={{
                  background: note.type === "hold" ? "var(--neon-yellow)" : "linear-gradient(135deg, var(--neon-cyan), var(--neon-pink))",
                  boxShadow: note.type === "hold" ? "0 0 16px rgba(239,197,34,.9)" : "0 0 14px rgba(25,247,255,.85)",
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
              onPointerDown={onStagePointerDown}
              onPointerUp={onStagePointerUp}
            >
              {/* hit ring */}
              <circle cx="100" cy="100" r="78" fill="none" stroke="rgba(255,255,255,.28)" strokeWidth="1.5" />
              <circle
                cx="100"
                cy="100"
                r="78"
                fill="none"
                stroke="rgba(25,247,255,.45)"
                strokeWidth="5"
                strokeDasharray="4 26"
                style={{ filter: "drop-shadow(0 0 6px rgba(25,247,255,.6))" }}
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
                    stroke="rgba(255,255,255,.14)"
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
                    stroke="var(--neon-yellow)"
                    strokeWidth="6"
                    strokeLinecap="round"
                    pathLength={100}
                    strokeDasharray="0 100"
                    transform={`rotate(${(note.slot / 12) * 360} 100 100)`}
                    opacity="0"
                    style={{ filter: "drop-shadow(0 0 8px rgba(239,197,34,.9))" }}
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
                    fill={note.type === "hold" ? "var(--neon-yellow)" : "url(#noteGrad)"}
                    style={{ filter: note.type === "hold" ? "drop-shadow(0 0 8px rgba(239,197,34,.9))" : "drop-shadow(0 0 6px rgba(25,247,255,.8))" }}
                  />
                </g>
              ))}
              <defs>
                <linearGradient id="noteGrad" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="var(--neon-cyan)" />
                  <stop offset="100%" stopColor="var(--neon-pink)" />
                </linearGradient>
              </defs>
            </svg>
          </>
        )}

        {/* judge text */}
        {judge && (
          <div
            key={judge.key}
            className={`absolute left-1/2 z-[4] -translate-x-1/2 text-[22px] font-black tracking-wide ${isLane ? "top-[76%]" : "top-[58%]"}`}
            style={{
              color: judgeColor,
              textShadow: `0 0 24px ${judgeColor}`,
              animation: `neon-judge ${JUDGE_ANIM_MS}ms ease-out both`,
            }}
            data-el="judge-text"
          >
            {judge.text}
          </div>
        )}

        {/* loading overlay */}
        {phase === "loading" && (
          <div className="absolute inset-0 z-[6] flex flex-col items-center justify-center gap-3 bg-black/55 backdrop-blur-sm">
            <Loader2 className="h-8 w-8 animate-spin text-[var(--neon-cyan)]" />
            <p className="text-[13px] text-[var(--neon-muted)]">
              {track.sourceType === "imported" ? t("play.loadingImport") : t("play.loadingSynth")}
            </p>
          </div>
        )}

        {/* ready overlay: shows the creator-assigned template, then fades into play */}
        {(phase === "ready" || phase === "starting") && (
          <div
            className="absolute inset-0 z-[6] flex flex-col justify-end bg-black/45 p-3 backdrop-blur-[2px] transition-opacity ease-out"
            style={{
              opacity: phase === "starting" ? 0 : 1,
              transitionDuration: `${START_TRANSITION_MS}ms`,
            }}
            data-el="ready-overlay"
          >
            <div className="mb-3 flex items-center gap-2.5 self-center rounded-2xl border border-[rgba(25,247,255,.35)] bg-black/45 px-3 py-2" data-el="fixed-template-badge">
              <div
                className="h-[34px] w-[34px] shrink-0 overflow-hidden rounded-lg"
                style={{ background: "linear-gradient(160deg, rgba(25,247,255,.16), rgba(255,43,214,.14))" }}
              >
                <MiniPreview tpl={template} />
              </div>
              <div className="text-left">
                <span className="block text-[11px] font-bold leading-tight text-[var(--neon-ink)]">{templateName(t, template)}</span>
                <span className="block text-[9.5px] leading-tight text-[var(--neon-muted)]">{templateDesc(t, template)}</span>
              </div>
            </div>
            <button
              onClick={startGame}
              disabled={phase === "starting"}
              className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full text-[15px] font-black text-[#020207]"
              style={{
                background: "linear-gradient(135deg, var(--neon-cyan), var(--neon-pink))",
                boxShadow: "0 0 32px rgba(25,247,255,.38)",
                animation: phase === "starting" ? "none" : "cta-breathe 2.2s ease-in-out infinite",
              }}
              data-el="tap-to-start"
            >
              {t("play.tapToStart")}
            </button>
            <p className="mt-2 text-center text-[10px] text-[var(--neon-muted)]">
              {t("play.hintKeys", { keys: template.keyLabels.join(" / ") })}
            </p>
            <div className="mt-2 flex items-center justify-center gap-2" data-el="play-calibration">
              <span className="text-[10px] text-[var(--neon-muted)]">{t("play.offsetLabel")}</span>
              <button
                onClick={() => changeOffset(-OFFSET_STEP_MS)}
                className="grid h-6 w-6 place-items-center rounded-full border border-white/20 text-[12px] text-[var(--neon-ink)]"
                data-el="offset-minus"
                aria-label="decrease judgment offset"
              >
                -
              </button>
              <span className="w-12 text-center font-mono text-[11px] text-[var(--neon-cyan)]" data-el="offset-value">
                {offsetMs > 0 ? `+${offsetMs}` : offsetMs} ms
              </span>
              <button
                onClick={() => changeOffset(OFFSET_STEP_MS)}
                className="grid h-6 w-6 place-items-center rounded-full border border-white/20 text-[12px] text-[var(--neon-ink)]"
                data-el="offset-plus"
                aria-label="increase judgment offset"
              >
                +
              </button>
              <button
                onClick={() => setKeySound((v) => !v)}
                className="rounded-full border border-white/20 px-2 py-1 text-[10px] text-[var(--neon-ink)]"
                data-el="key-sound-toggle"
              >
                {t("play.keySound")} {keySound ? "ON" : "OFF"}
              </button>
            </div>
            <p className="mt-1 text-center text-[9px] text-[var(--neon-muted)]" data-el="offset-hint">
              {t("play.offsetHint")}
            </p>
          </div>
        )}
      </div>

      {/* Bottom pads (lane mode only) */}
      {isLane && (
        <div className="absolute inset-x-4 bottom-[max(16px,env(safe-area-inset-bottom))] z-[7] grid h-[76px] gap-2.5" style={{ gridTemplateColumns: `repeat(${template.lanes}, 1fr)` }}>
          {template.keyLabels.map((label, lane) => (
            <button
              key={label}
              onPointerDown={onLanePointerDown(lane)}
              onPointerUp={onLanePointerUp(lane)}
              onPointerCancel={onLanePointerUp(lane)}
              className="rounded-2xl border border-white/15 text-[20px] font-black text-white/80 backdrop-blur-xl transition-transform active:scale-95"
              style={{
                background: "radial-gradient(circle at 50% 20%, rgba(25,247,255,.18), rgba(8,10,18,.7) 70%)",
                boxShadow: "0 0 18px rgba(25,247,255,.12), inset 0 1px rgba(255,255,255,.15)",
              }}
              aria-label={t("play.laneN", { n: lane + 1 })}
              data-el="game-pad"
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {/* Result overlay */}
      {phase === "finished" && result && (
        <div className="absolute inset-0 z-[30] flex items-center justify-center bg-black/70 p-5 backdrop-blur-md" data-el="result-overlay">
          <div className="w-full max-w-[340px] animate-neon-rise rounded-[30px] border border-[var(--neon-line)] p-6 text-center neon-panel">
            <div
              className="mx-auto grid h-24 w-24 place-items-center rounded-full text-[52px] font-black text-[#020207]"
              style={{
                background: `linear-gradient(135deg, ${
                  result.grade === "S" ? "var(--neon-yellow), var(--neon-pink)" : result.grade === "A" ? "var(--neon-cyan), var(--neon-pink)" : "var(--neon-cyan), #1b7f9e"
                })`,
                boxShadow: "0 0 40px rgba(255,43,214,.45)",
              }}
            >
              {result.grade}
            </div>
            <h2 className="mt-4 text-[22px] font-black text-[var(--neon-ink)]">
              {t(`result.grade${result.grade}`)}
            </h2>
            <p className="mx-auto mt-1.5 max-w-[240px] text-[13px] text-[var(--neon-muted)]">{t("result.desc")}</p>

            <div className="mt-5 grid grid-cols-3 gap-2.5">
              <div className="rounded-2xl border border-white/10 bg-black/35 px-2 py-3">
                <b className="block font-mono text-[16px] text-[var(--neon-ink)]">{result.score.toLocaleString("zh-CN")}</b>
                <small className="text-[10px] text-[var(--neon-muted)]">{t("result.score")}</small>
              </div>
              <div className="rounded-2xl border border-white/10 bg-black/35 px-2 py-3">
                <b className="block font-mono text-[16px] text-[var(--neon-yellow)]">{result.maxCombo}</b>
                <small className="text-[10px] text-[var(--neon-muted)]">{t("result.maxCombo")}</small>
              </div>
              <div className="rounded-2xl border border-white/10 bg-black/35 px-2 py-3">
                <b className="block font-mono text-[16px] text-[var(--neon-cyan)]">{result.accuracy}%</b>
                <small className="text-[10px] text-[var(--neon-muted)]">{t("result.accuracy")}</small>
              </div>
            </div>

            <div className="mt-5 flex gap-2.5">
              <button
                onClick={restart}
                className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-full border border-[var(--neon-line)] bg-black/40 text-[13px] font-bold text-[var(--neon-ink)]"
                data-el="result-again"
              >
                <RotateCcw className="h-4 w-4" />
                {t("result.again")}
              </button>
              <button
                onClick={handleShare}
                className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-full px-4 text-[13px] font-black text-[#020207]"
                style={{ background: "linear-gradient(135deg, var(--neon-cyan), var(--neon-pink))", boxShadow: "0 0 28px rgba(25,247,255,.32)" }}
                data-el="result-share"
              >
                {preview ? <Rocket className="h-4 w-4" /> : <Share2 className="h-4 w-4" />}
                {preview ? t("create.publish") : t("result.share")}
              </button>
            </div>
            <button
              onClick={exitGame}
              className="mx-auto mt-3 block text-[12px] text-[var(--neon-muted)] underline-offset-2 hover:underline"
              data-el="result-exit"
            >
              {t("play.exit")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
