"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { memory } from "@eazo/sdk";
import { registerPlay } from "@/lib/api/tracks";
import { templateById } from "@/lib/game/templates";
import { TrackBufferPlayer } from "@/lib/game/track-buffer-player";
import { DemoSynthAudio } from "@/lib/game/demo-audio";
import { drawDemoScene, laneFromPoint } from "@/lib/game/demo-canvas";
import { analyzeTempo } from "@/lib/game/bpm";
import { renderDeterministicSynth } from "@/lib/game/synth-render";
import { generateSyncedChart } from "@/lib/game/chart-generator";
import { audioSession, IMPORT_SESSION_AUDIO_KEY } from "@/lib/game/audio-session";
import { fetchGeneration, fetchGenerationAudioUrl } from "@/lib/api/generations";
import {
  DEMO_DURATION,
  MAX_DELAY,
  WIN,
  buildDemoChart,
  buildKeyMap,
  computeLayout,
  emptyStats,
  getAccuracy,
  rankForAccuracy,
  trackKeyCodes,
  type ActiveHold,
  type DemoEffect,
  type DemoLayout,
  type DemoNote,
  type DemoResult,
  type DemoStats,
} from "@/lib/game/demo-chart";
import { linesToFullSongLyrics, timedLyricsToDemoLines, type DemoLyricLine, type DemoTrack } from "@/lib/tracks/demo-track";
import { showDemoToast } from "@/components/layout/demo-toast";
import { StartOverlay, PauseOverlay, CountdownOverlay, ResultOverlay } from "./rhythm-overlays";

export interface GameTrack {
  id: string;
  title: string;
  artist?: string | null;
  bpm: number;
  difficulty: number;
  coverSeed: number;
  chartSeed: number;
  templateId: string;
  sourceType: "generated" | "imported";
  audioSource?: string | null;
  audioDurationMs?: number | null;
  generationJobId?: string | null;
  audioUrl?: string | null;
  coverUrl?: string | null;
  audioFallback?: boolean;
  lyrics?: string | null;
  timedLyrics?: { text: string; startMs: number; endMs: number }[] | null;
  hasVocals?: boolean;
  lyricSource?: string | null;
  lyricEdited?: boolean;
  phaseSec?: number | null;
}

type GameAudioPlayer = TrackBufferPlayer | DemoSynthAudio;

interface EngineState {
  running: boolean;
  paused: boolean;
  counting: boolean;
  finished: boolean;
  notes: DemoNote[];
  totalNotes: number;
  stats: DemoStats;
  effects: DemoEffect[];
  holds: ActiveHold[];
  held: Record<number, boolean>;
  pressed: Record<number, number>;
  pointerLanes: Map<number, number>;
  lyricIndex: number;
  lastJudge: string;
  keyMap: Record<string, number>;
  layout: DemoLayout | null;
  cssW: number;
  cssH: number;
  dpr: number;
  raf: number;
}

type OverlayName = "start" | "pause" | "countdown" | "result" | "none";

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function toGameDemoTrack(track: GameTrack, fallbackArtist: string): DemoTrack {
  const tpl = templateById(track.templateId);
  const mode = tpl.mode;
  const lanes = mode === "lane" ? tpl.lanes : mode === "trackless" ? 8 : 12;
  const audioSource =
    track.audioSource === "ai" ? "ai" : track.audioSource === "imported" ? "imported" : "local_synth";
  const hasVocals = Boolean(track.hasVocals) && audioSource === "ai";
  const durationMs = track.audioDurationMs && track.audioDurationMs > 0 ? track.audioDurationMs : 48000;
  let lyrics: DemoLyricLine[] | null = null;
  if (hasVocals) {
    if (track.timedLyrics && track.timedLyrics.length) {
      lyrics = timedLyricsToDemoLines(track.timedLyrics, durationMs);
    } else {
      const lines = (track.lyrics || "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      lyrics = lines.length ? linesToFullSongLyrics(lines, durationMs) : null;
    }
  }
  return {
    id: track.id,
    title: track.title,
    artist: track.artist || fallbackArtist,
    bpm: track.bpm,
    difficulty: track.difficulty,
    mode,
    lanes,
    noteStyle: tpl.noteStyle || "mixed",
    tags: [],
    audioSource,
    durationMs: track.audioDurationMs && track.audioDurationMs > 0 ? track.audioDurationMs : 48000,
    likes: 0,
    plays: 0,
    coverSeed: track.coverSeed || 0,
    chartSeed: track.chartSeed || 1,
    createdAt: 0,
    status: "visible",
    prompt: "",
    hasVocals,
    lyrics,
    lyricSource: track.lyricSource ?? (hasVocals ? "ai" : null),
    lyricEdited: Boolean(track.lyricEdited),
    audioUrl: track.audioUrl ?? null,
    ...(track.coverUrl ? { coverUrl: track.coverUrl } : {}),
  };
}

export function RhythmGame({ track, preview = false, demoSynth = false }: { track: GameTrack; preview?: boolean; demoSynth?: boolean }) {
  const { t } = useTranslation();
  const router = useRouter();

  const demoTrack = useMemo(
    () => toGameDemoTrack(track, t("create.defaultArtist")),
    [track, t]
  );
  // Stable visual track identity: mount effect depends on chartTrack, so bpm updates
  // from live tempo analysis go through runtimeRef and never rebuild the audio graph.
  const chartTrack = useMemo(
    () => ({
      mode: demoTrack.mode,
      lanes: demoTrack.lanes,
      bpm: track.bpm,
      difficulty: demoTrack.difficulty,
      noteStyle: demoTrack.noteStyle,
      chartSeed: demoTrack.chartSeed,
    }),
    [demoTrack.mode, demoTrack.lanes, track.bpm, demoTrack.difficulty, demoTrack.noteStyle, demoTrack.chartSeed]
  );
  const keyCodes = useMemo(() => trackKeyCodes(demoTrack), [demoTrack]);
  const initialLyric = track.audioSource === "imported" && (preview || Boolean(track.audioUrl))
    ? t("game.lyricOriginalImport")
    : track.hasVocals
      ? t("game.lyricUpcoming")
      : t("game.lyricInstrumental");

  const [overlay, setOverlay] = useState<OverlayName>("start");
  const [pausedIcon, setPausedIcon] = useState(false);
  const [result, setResult] = useState<DemoResult | null>(null);
  const [liveBpm, setLiveBpm] = useState(track.bpm);

  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const lyricRef = useRef<HTMLDivElement>(null);
  const countdownRef = useRef<HTMLSpanElement>(null);
  const scoreRef = useRef<HTMLSpanElement>(null);
  const comboRef = useRef<HTMLSpanElement>(null);
  const accRef = useRef<HTMLSpanElement>(null);
  const timeRef = useRef<HTMLSpanElement>(null);
  const judgeRef = useRef<HTMLSpanElement>(null);

  const audioRef = useRef<GameAudioPlayer | null>(null);
  const trackRef = useRef(track);
  const effectiveDemoSynth = demoSynth && !track.audioUrl;
  const runtimeRef = useRef({
    bpm: track.bpm,
    phaseSec: track.phaseSec ?? 0,
    durationSec: effectiveDemoSynth ? DEMO_DURATION : Math.max(10, (track.audioDurationMs || 48000) / 1000),
    buffer: null as AudioBuffer | null,
    lyrics: null as DemoLyricLine[] | null,
    hasVocals: Boolean(track.hasVocals),
    ready: false,
  });
  const loadPromiseRef = useRef<Promise<boolean> | null>(null);
  const pauseGameRef = useRef<() => void>(() => {});
  const finishGameRef = useRef<() => void>(() => {});
  const mountedRef = useRef(true);
  const timersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const countdownTokenRef = useRef(0);
  const playReportedRef = useRef(false);
  const resultRef = useRef<DemoResult | null>(null);

  const G = useRef<EngineState>({
    running: false, paused: false, counting: false, finished: false,
    notes: [], totalNotes: 0, stats: emptyStats(), effects: [], holds: [],
    held: {}, pressed: {}, pointerLanes: new Map(), lyricIndex: -2, lastJudge: "",
    keyMap: buildKeyMap(demoTrack), layout: null, cssW: 0, cssH: 0, dpr: 1, raf: 0,
  });

  const schedule = useCallback((fn: () => void, ms: number) => {
    const id = setTimeout(() => {
      timersRef.current.delete(id);
      fn();
    }, ms);
    timersRef.current.add(id);
  }, []);

  const clearTimers = useCallback(() => {
    timersRef.current.forEach((id) => clearTimeout(id));
    timersRef.current.clear();
  }, []);

  useEffect(() => {
    trackRef.current = track;
  }, [track]);

  const setOverlaySafe = useCallback((name: OverlayName) => {
    setOverlay(name);
  }, []);

  const setPausedIconSafe = useCallback((paused: boolean) => {
    setPausedIcon(paused);
  }, []);

  const resetHUD = useCallback(() => {
    G.current.lastJudge = "";
    const dur = runtimeRef.current.durationSec;
    if (scoreRef.current) scoreRef.current.textContent = "0";
    if (comboRef.current) comboRef.current.textContent = "0";
    if (accRef.current) accRef.current.textContent = "100.0%";
    if (timeRef.current) timeRef.current.textContent = `0:00 / ${formatClock(dur)}`;
    if (judgeRef.current) judgeRef.current.textContent = "READY";
  }, []);

  const resizeCanvas = useCallback(() => {
    const stage = stageRef.current;
    const canvas = canvasRef.current;
    if (!stage || !canvas) return;
    const rect = stage.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    G.current.cssW = w;
    G.current.cssH = h;
    G.current.dpr = dpr;
    const pw = Math.round(w * dpr);
    const ph = Math.round(h * dpr);
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    const ctx = canvas.getContext("2d");
    if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    G.current.layout = computeLayout(w, h, chartTrack);
  }, [chartTrack]);

  const drawFrame = useCallback((time: number) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!ctx) return;
    const w = G.current.cssW || stageRef.current?.clientWidth || 0;
    const h = G.current.cssH || stageRef.current?.clientHeight || 0;
    if (!w || !h) return;
    const liveTrack = { ...chartTrack, bpm: runtimeRef.current.bpm };
    const L = drawDemoScene(ctx, w, h, G.current.dpr || 1, time, liveTrack, {
      track: liveTrack,
      notes: G.current.notes,
      effects: G.current.effects,
      pressed: G.current.pressed,
      holds: G.current.holds,
    });
    if (L) G.current.layout = L;
  }, [chartTrack]);

  const updateHUD = useCallback(() => {
    const s = G.current.stats;
    const dur = runtimeRef.current.durationSec;
    if (scoreRef.current) scoreRef.current.textContent = Math.round(s.score).toLocaleString("en-US");
    if (comboRef.current) comboRef.current.textContent = String(s.combo);
    if (accRef.current) accRef.current.textContent = `${getAccuracy(s).toFixed(1)}%`;
    const songT = audioRef.current ? audioRef.current.songTime() : 0;
    const cur = Math.max(0, Math.min(dur, G.current.running ? songT : G.current.finished ? dur : 0));
    if (timeRef.current) {
      timeRef.current.textContent = `${formatClock(cur)} / ${formatClock(dur)}`;
    }
    if (judgeRef.current) judgeRef.current.textContent = G.current.lastJudge || "READY";
  }, []);

  const updateLyric = useCallback((time: number) => {
    const lines = runtimeRef.current.lyrics;
    if (!runtimeRef.current.hasVocals || !lines || !lines.length) {
      if (G.current.lyricIndex !== -99) {
        G.current.lyricIndex = -99;
        if (lyricRef.current) {
          lyricRef.current.textContent =
            trackRef.current.audioSource === "imported"
              ? t("game.lyricOriginalImport")
              : t("game.lyricInstrumental");
        }
      }
      return;
    }
    const ms = time * 1000;
    let idx = -1;
    for (let i = 0; i < lines.length; i++) {
      if (ms >= lines[i].startMs && ms < lines[i].endMs) {
        idx = i;
        break;
      }
    }
    if (idx !== G.current.lyricIndex) {
      G.current.lyricIndex = idx;
      if (lyricRef.current) {
        lyricRef.current.textContent =
          idx >= 0 ? `♪ ${lines[idx].text}` : ms < lines[0].startMs ? t("game.lyricUpcoming") : "♪ · · ·";
      }
    }
  }, [t]);

  const finishGame = useCallback(() => {
    const g = G.current;
    if (!g.running || g.finished) return;
    g.finished = true;
    g.running = false;
    g.paused = false;
    if (g.raf) {
      cancelAnimationFrame(g.raf);
      g.raf = 0;
    }
    g.held = {};
    g.pressed = {};
    g.pointerLanes.clear();
    g.holds = [];
    audioRef.current?.finishAudio();
    audioRef.current = null;
    for (const n of g.notes) {
      if (!n.hit && !n.missed) {
        // eslint-disable-next-line react-hooks/immutability -- mutable canvas chart model by design
        n.missed = true;
        g.stats.miss++;
      }
    }
    const total = g.totalNotes || g.notes.length || 1;
    const accuracy = ((g.stats.perfect + g.stats.great * 0.7 + g.stats.good * 0.3) / total) * 100;
    const rank = rankForAccuracy(accuracy);
    const nextResult: DemoResult = { rank, accuracy, score: Math.round(g.stats.score), stats: { ...g.stats } };
    resultRef.current = nextResult;
    setResult(nextResult);
    setOverlaySafe("result");
    setPausedIconSafe(false);
    drawFrame(runtimeRef.current.durationSec);
    updateHUD();
  }, [drawFrame, setOverlaySafe, setPausedIconSafe, updateHUD]);

  useEffect(() => {
    finishGameRef.current = finishGame;
  }, [finishGame]);

  const updateGame = useCallback((time: number) => {
    const g = G.current;
    for (let i = g.holds.length - 1; i >= 0; i--) {
      const h = g.holds[i];
      if (time >= h.end || !g.held[h.lane]) {
        h.note.activeHold = false;
        g.holds.splice(i, 1);
        continue;
      }
      let guard = 0;
      while (time >= h.nextTick && guard < 10) {
        if (h.nextTick <= h.end) g.stats.score += 20;
        h.nextTick += 0.2;
        guard++;
      }
    }
    for (const n of g.notes) {
      if (n.hit || n.missed) continue;
      if (n.time + MAX_DELAY < time) {
        // eslint-disable-next-line react-hooks/immutability -- mutable canvas chart model by design
        n.missed = true;
        g.stats.miss++;
        g.stats.combo = 0;
        g.lastJudge = "MISS";
        g.effects.push({ lane: n.lane, t0: time, judge: "miss" });
      } else if (n.time > time + 1.2) {
        break;
      }
    }
    if (g.effects.length) g.effects = g.effects.filter((e) => e.t0 <= time + 0.02 && time - e.t0 < 0.7);
    updateLyric(time);
  }, [updateLyric]);

  const loopRef = useRef<() => void>(() => {});
  useEffect(() => {
    loopRef.current = () => {
      const g = G.current;
      if (!g.running || g.paused || g.finished) return;
      if (!audioRef.current) return;
      const time = audioRef.current.songTime();
      updateGame(time);
      drawFrame(time);
      updateHUD();
      if (time >= runtimeRef.current.durationSec + 0.15) {
        finishGame();
        return;
      }
      g.raf = requestAnimationFrame(() => loopRef.current());
    };
  });

  const getOrCreatePlayer = useCallback((): GameAudioPlayer => {
    if (!audioRef.current) {
      if (effectiveDemoSynth) {
        audioRef.current = new DemoSynthAudio();
      } else {
        const p = new TrackBufferPlayer();
        p.onAutoPause = () => pauseGameRef.current();
        audioRef.current = p;
      }
    }
    audioRef.current.prepare();
    return audioRef.current;
  }, [effectiveDemoSynth]);

  const ensureSongLoaded = useCallback((): Promise<boolean> => {
    if (effectiveDemoSynth) {
      runtimeRef.current = {
        bpm: demoTrack.bpm,
        phaseSec: 0,
        durationSec: DEMO_DURATION,
        buffer: null,
        lyrics: demoTrack.lyrics,
        hasVocals: demoTrack.hasVocals,
        ready: true,
      };
      return Promise.resolve(true);
    }
    if (runtimeRef.current.ready && runtimeRef.current.buffer) return Promise.resolve(true);
    if (loadPromiseRef.current) return loadPromiseRef.current;
    const cur = trackRef.current;
    const task = (async (): Promise<boolean> => {
      try {
        const player = getOrCreatePlayer() as TrackBufferPlayer;
        if (cur.audioSource === "imported" && !cur.audioUrl) {
          const buf = audioSession.get(IMPORT_SESSION_AUDIO_KEY) || audioSession.get(cur.id);
          if (!buf) return false;
          const ana = analyzeTempo(buf);
          runtimeRef.current = {
            bpm: ana.estimated ? cur.bpm : ana.bpm,
            phaseSec: cur.phaseSec ?? ana.phaseSec,
            durationSec: buf.duration,
            buffer: buf,
            lyrics: null,
            hasVocals: false,
            ready: true,
          };
          setLiveBpm(Math.round(runtimeRef.current.bpm));
          return true;
        }
        if (cur.audioSource === "ai" || cur.audioUrl) {
          let audioUrl = cur.audioUrl || null;
          let timed = cur.timedLyrics || null;
          let textLyrics = cur.lyrics || null;
          let hasVocals = cur.hasVocals !== undefined ? Boolean(cur.hasVocals) : true;
          const jobId = cur.generationJobId || null;
          if (jobId && (preview || !audioUrl)) {
            const job = await fetchGeneration(jobId);
            if (!preview && job.status !== "succeeded") return false;
            if (preview && job.status !== "succeeded") return false;
            textLyrics = job.lyrics || textLyrics;
            timed = job.timedLyrics?.length ? job.timedLyrics : timed;
            hasVocals = !job.makeInstrumental;
            const signed = await fetchGenerationAudioUrl(jobId);
            audioUrl = signed.url || audioUrl;
          }
          if (!audioUrl) return false;
          const res = await fetch(audioUrl);
          if (!res.ok) return false;
          const buf = await player.decode(await res.arrayBuffer());
          if (!mountedRef.current) return false;
          const ana = analyzeTempo(buf);
          const durationSec = buf.duration;
          const lyrics = hasVocals
            ? timed?.length
              ? timedLyricsToDemoLines(timed, durationSec * 1000)
              : textLyrics
                ? linesToFullSongLyrics(textLyrics.split(/\r?\n/), durationSec * 1000)
                : null
            : null;
          runtimeRef.current = {
            bpm: ana.estimated ? cur.bpm : ana.bpm,
            phaseSec: ana.estimated ? (cur.phaseSec ?? 0) : ana.phaseSec,
            durationSec,
            buffer: buf,
            lyrics,
            hasVocals,
            ready: true,
          };
          setLiveBpm(Math.round(runtimeRef.current.bpm));
          return true;
        }
        // local_synth (and published import arrangements): deterministic render at recorded BPM.
        const durationSec = Math.min(90, Math.max(10, (cur.audioDurationMs || 48000) / 1000));
        const pcm = renderDeterministicSynth({
          bpm: cur.bpm,
          seed: cur.chartSeed || 1,
          durationSec,
          templateId: cur.templateId,
          sampleRate: 22050,
        });
        const buf = player.createStereoBuffer(pcm.left, pcm.right, pcm.sampleRate);
        runtimeRef.current = {
          bpm: cur.bpm,
          phaseSec: 0,
          durationSec,
          buffer: buf,
          lyrics: null,
          hasVocals: false,
          ready: true,
        };
        setLiveBpm(cur.bpm);
        return true;
      } catch {
        runtimeRef.current.ready = false;
        return false;
      } finally {
        loadPromiseRef.current = null;
      }
    })();
    loadPromiseRef.current = task;
    return task;
  }, [effectiveDemoSynth, demoTrack, getOrCreatePlayer, preview]);

  const displayDemoTrack = useMemo(() => ({ ...demoTrack, bpm: liveBpm }), [demoTrack, liveBpm]);

  const enterRunning = useCallback((notes: DemoNote[]) => {
    const g = G.current;
    g.running = true;
    g.paused = false;
    g.counting = false;
    g.finished = false;
    g.notes = notes;
    g.totalNotes = notes.length;
    g.stats = emptyStats();
    g.effects = [];
    g.holds = [];
    g.held = {};
    g.pressed = {};
    g.pointerLanes.clear();
    g.lyricIndex = -2;
    g.lastJudge = "";
    resultRef.current = null;
    setResult(null);
    g.keyMap = buildKeyMap(demoTrack);
    setOverlaySafe("none");
    setPausedIconSafe(false);
    resetHUD();
    if (lyricRef.current) lyricRef.current.textContent = initialLyric;
    if (!preview && !playReportedRef.current) {
      playReportedRef.current = true;
      void registerPlay(demoTrack.id);
      memory
        .reportAction({
          content: "用户开始试玩一首作品",
          event_type: "play",
          page: "rhythm",
          metadata: { type: "track_play", trackId: demoTrack.id },
        })
        .catch(() => {});
    }
    if (g.raf) cancelAnimationFrame(g.raf);
    g.raf = requestAnimationFrame(() => loopRef.current());
  }, [demoTrack, initialLyric, preview, resetHUD, setOverlaySafe, setPausedIconSafe]);

  const beginPlayback = useCallback(async () => {
    if (!mountedRef.current) return;
    if (effectiveDemoSynth) {
      await ensureSongLoaded();
      if (!mountedRef.current) return;
      const audio = getOrCreatePlayer() as DemoSynthAudio;
      audioRef.current = audio;
      const ok = await audio.begin(demoTrack.bpm, demoTrack.chartSeed, DEMO_DURATION);
      if (!mountedRef.current) {
        audio.dispose();
        if (audioRef.current === audio) audioRef.current = null;
        return;
      }
      if (!ok) {
        showDemoToast(t("game.audioStartFail"));
        setOverlaySafe("start");
        setPausedIconSafe(false);
        return;
      }
      enterRunning(buildDemoChart({
        mode: demoTrack.mode,
        lanes: demoTrack.lanes,
        bpm: demoTrack.bpm,
        difficulty: demoTrack.difficulty,
        noteStyle: demoTrack.noteStyle,
        chartSeed: demoTrack.chartSeed,
      }));
      return;
    }
    const loaded = await ensureSongLoaded();
    if (!mountedRef.current) return;
    const rt = runtimeRef.current;
    if (!loaded || !rt.buffer) {
      showDemoToast(t(trackRef.current.audioSource === "imported" && !trackRef.current.audioUrl ? "game.importSessionMissingToast" : "game.audioStartFail"));
      setOverlaySafe("start");
      setPausedIconSafe(false);
      return;
    }
    const audio = getOrCreatePlayer() as TrackBufferPlayer;
    audio.loadBuffer(rt.buffer, rt.durationSec);
    audio.onNaturalEnd = () => {
      if (G.current.running && !G.current.paused && !G.current.finished) finishGameRef.current();
    };
    audioRef.current = audio;
    const ok = await audio.begin();
    if (!mountedRef.current) {
      audio.dispose();
      if (audioRef.current === audio) audioRef.current = null;
      return;
    }
    if (!ok) {
      showDemoToast(t("game.audioStartFail"));
      setOverlaySafe("start");
      setPausedIconSafe(false);
      return;
    }
    enterRunning(generateSyncedChart({
      bpm: rt.bpm,
      phaseSec: rt.phaseSec,
      windowStartSec: 0,
      durationSec: rt.durationSec,
      mode: demoTrack.mode,
      lanes: demoTrack.lanes,
      difficulty: demoTrack.difficulty,
      noteStyle: demoTrack.noteStyle,
      chartSeed: demoTrack.chartSeed,
    }).notes);
  }, [effectiveDemoSynth, demoTrack, ensureSongLoaded, enterRunning, getOrCreatePlayer, setOverlaySafe, setPausedIconSafe, t]);

  const runCountdown = useCallback((cb: () => void) => {
    G.current.counting = true;
    const token = ++countdownTokenRef.current;
    setOverlaySafe("countdown");
    const seq = ["3", "2", "1", "GO"];
    let i = 0;
    const step = () => {
      if (token !== countdownTokenRef.current || !mountedRef.current) return;
      const el = countdownRef.current;
      if (i >= seq.length) {
        G.current.counting = false;
        cb();
        return;
      }
      if (el) {
        el.textContent = seq[i];
        el.style.animation = "none";
        void el.offsetWidth;
        el.style.animation = "countPop .48s ease both";
      }
      i++;
      schedule(step, i === seq.length ? 420 : 560);
    };
    step();
  }, [schedule, setOverlaySafe]);

  const startFromStartScreen = useCallback(() => {
    if (G.current.running || G.current.counting) return;
    const audio = getOrCreatePlayer();
    if (!audio.prepare()) {
      showDemoToast(t("game.noWebAudio"));
      return;
    }
    // Prefetch/decode in parallel with the 3-2-1 countdown.
    void ensureSongLoaded();
    G.current.paused = false;
    G.current.finished = false;
    runCountdown(() => {
      if (mountedRef.current && !G.current.running) void beginPlayback();
    });
  }, [beginPlayback, ensureSongLoaded, getOrCreatePlayer, runCountdown, t]);

  const pauseGame = useCallback(() => {
    const g = G.current;
    if (!g.running || g.paused || g.counting) return;
    g.paused = true;
    if (g.raf) {
      cancelAnimationFrame(g.raf);
      g.raf = 0;
    }
    g.held = {};
    g.pressed = {};
    g.pointerLanes.clear();
    g.holds.forEach((h) => {
      h.note.activeHold = false;
    });
    g.holds = [];
    void audioRef.current?.pause();
    setOverlaySafe("pause");
    setPausedIconSafe(true);
  }, [setOverlaySafe, setPausedIconSafe]);

  const resumeGame = useCallback(() => {
    const g = G.current;
    if (!g.running || !g.paused || g.counting) return;
    runCountdown(() => {
      if (!mountedRef.current || !g.running || !g.paused) return;
      const finish = () => {
        if (!mountedRef.current || !g.running || !g.paused) return;
        g.paused = false;
        g.counting = false;
        setOverlaySafe("none");
        setPausedIconSafe(false);
        if (g.raf) cancelAnimationFrame(g.raf);
        g.raf = requestAnimationFrame(() => loopRef.current());
      };
      const audio = audioRef.current;
      if (!audio) {
        setOverlaySafe("pause");
        return;
      }
      void audio.resume().then((ok) => {
        if (ok) finish();
        else {
          setOverlaySafe("pause");
          setPausedIconSafe(true);
          showDemoToast(t("game.audioResumeFail"));
        }
      });
    });
  }, [runCountdown, setOverlaySafe, setPausedIconSafe, t]);

  useEffect(() => {
    pauseGameRef.current = pauseGame;
  }, [pauseGame]);

  const restartGame = useCallback(() => {
    audioRef.current?.dispose();
    audioRef.current = null;
    countdownTokenRef.current += 1;
    G.current.running = false;
    G.current.paused = false;
    G.current.finished = false;
    G.current.notes = [];
    G.current.holds = [];
    G.current.effects = [];
    setOverlaySafe("none");
    resetHUD();
    runCountdown(() => {
      if (mountedRef.current && !G.current.running) void beginPlayback();
    });
  }, [beginPlayback, resetHUD, runCountdown, setOverlaySafe]);

  const closeGame = useCallback(() => {
    countdownTokenRef.current += 1;
    G.current.running = false;
    G.current.paused = false;
    G.current.finished = false;
    if (G.current.raf) cancelAnimationFrame(G.current.raf);
    clearTimers();
    audioRef.current?.dispose();
    audioRef.current = null;
    try {
      const origin = sessionStorage.getItem("mn_last_route");
      router.push(origin || "/");
    } catch {
      router.push("/");
    }
  }, [clearTimers, router]);

  const engageLane = useCallback((lane: number) => {
    const g = G.current;
    if (!g.running || g.paused || g.counting || g.finished) return;
    g.pressed[lane] = performance.now();
    const time = audioRef.current ? audioRef.current.songTime() : 0;
    if (time < 0) return;
    let best: DemoNote | null = null;
    let bestDelta = Infinity;
    for (const n of g.notes) {
      if (n.hit || n.missed || n.lane !== lane) continue;
      const d = Math.abs(n.time - time);
      if (d <= MAX_DELAY && d < bestDelta) {
        best = n;
        bestDelta = d;
      }
    }
    if (best) {
      const n = best;
      // eslint-disable-next-line react-hooks/immutability -- mutable canvas chart model by design
      n.hit = true;
      const d = Math.abs(n.time - time);
      const judge = d <= WIN.perfect ? "perfect" : d <= WIN.great ? "great" : "good";
      const base = judge === "perfect" ? 1000 : judge === "great" ? 700 : 300;
      g.stats.combo++;
      if (g.stats.combo > g.stats.maxCombo) g.stats.maxCombo = g.stats.combo;
      g.stats.score += base + g.stats.combo * 10;
      g.stats[judge]++;
      g.lastJudge = judge.toUpperCase();
      if (n.hold && n.holdEnd > n.time + 0.25) {
        n.activeHold = true;
        g.holds.push({ note: n, lane: n.lane, end: n.holdEnd, nextTick: n.time + 0.18 });
      }
      g.effects.push({ lane: n.lane, t0: time, judge });
    } else {
      g.effects.push({ lane, t0: time, judge: "tap" });
    }
  }, []);

  // Mount lifecycle, observers, keyboard and pointer input.
  useEffect(() => {
    mountedRef.current = true;
    const stageEl = stageRef.current;
    const canvasEl = canvasRef.current;

    const rafId = requestAnimationFrame(() => {
      resizeCanvas();
      drawFrame(-1);
    });
    schedule(() => resizeCanvas(), 120);

    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => resizeCanvas()) : null;
    if (ro && stageEl) ro.observe(stageEl);
    window.addEventListener("resize", resizeCanvas);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (G.current.running && !G.current.paused && !G.current.counting) pauseGame();
        else if (G.current.running && G.current.paused && !G.current.counting) resumeGame();
        return;
      }
      if (!G.current.running || G.current.paused || G.current.counting || G.current.finished) return;
      const idx = G.current.keyMap[e.code];
      if (idx === undefined) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName || "";
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      e.preventDefault();
      if (e.repeat) return;
      G.current.held[idx] = true;
      engageLane(idx);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      const idx = G.current.keyMap[e.code];
      if (idx !== undefined) G.current.held[idx] = false;
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("keyup", onKeyUp);

    const pointFromEvent = (e: PointerEvent) => {
      const rect = canvasEl?.getBoundingClientRect();
      const width = rect?.width || 1;
      const height = rect?.height || 1;
      const sx = G.current.cssW / width;
      const sy = G.current.cssH / height;
      return { x: ((e.clientX - (rect?.left || 0)) * sx), y: ((e.clientY - (rect?.top || 0)) * sy) };
    };
    const onPointerDown = (e: PointerEvent) => {
      if (!G.current.running || G.current.paused || G.current.counting || G.current.finished || !canvasEl) return;
      e.preventDefault();
      const p = pointFromEvent(e);
      const lane = laneFromPoint(p.x, p.y, G.current.layout || computeLayout(G.current.cssW, G.current.cssH, chartTrack), G.current.cssH);
      if (lane < 0) return;
      try {
        canvasEl.setPointerCapture(e.pointerId);
      } catch {
        // ignore pointer capture errors
      }
      G.current.pointerLanes.set(e.pointerId, lane);
      G.current.held[lane] = true;
      engageLane(lane);
    };
    const releasePointer = (e: PointerEvent) => {
      const lane = G.current.pointerLanes.get(e.pointerId);
      if (lane !== undefined) {
        G.current.pointerLanes.delete(e.pointerId);
        G.current.held[lane] = false;
      }
    };
    canvasEl?.addEventListener("pointerdown", onPointerDown);
    canvasEl?.addEventListener("pointerup", releasePointer);
    canvasEl?.addEventListener("pointercancel", releasePointer);
    canvasEl?.addEventListener("lostpointercapture", releasePointer);

    return () => {
      mountedRef.current = false;
      cancelAnimationFrame(rafId);
      countdownTokenRef.current += 1;
      clearTimers();
      // eslint-disable-next-line react-hooks/exhaustive-deps -- cancel latest game raf id from simulation ref
      if (G.current.raf) cancelAnimationFrame(G.current.raf);
      audioRef.current?.dispose();
      audioRef.current = null;
      ro?.disconnect();
      window.removeEventListener("resize", resizeCanvas);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("keyup", onKeyUp);
      canvasEl?.removeEventListener("pointerdown", onPointerDown);
      canvasEl?.removeEventListener("pointerup", releasePointer);
      canvasEl?.removeEventListener("pointercancel", releasePointer);
      canvasEl?.removeEventListener("lostpointercapture", releasePointer);
    };
  }, [chartTrack, clearTimers, engageLane, pauseGame, resizeCanvas, resumeGame, schedule, drawFrame]);

  return (
    <div className="game-layer" id="game-layer" data-el="game-layer">
      <div className="game-head">
        <button
          className="game-icon-btn"
          id="game-back"
          type="button"
          aria-label={t("game.backAria")}
          onClick={() => {
            if (G.current.running && !G.current.paused && !G.current.counting) pauseGame();
            else closeGame();
          }}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M15 18l-6-6 6-6" />
          </svg>
        </button>
        <div className="game-title-wrap">
          <strong id="game-title">{displayDemoTrack.title}</strong>
          <span className={displayDemoTrack.audioSource === "ai" ? "badge ai" : displayDemoTrack.audioSource === "local_synth" ? "badge local" : "badge imported"} id="game-source-badge">
            {displayDemoTrack.audioSource === "ai" ? t("feed.badgeAi") : displayDemoTrack.audioSource === "local_synth" ? t("feed.badgeLocal") : preview ? t("game.badgeImportSession") : t("feed.badgeImported")}
          </span>
        </div>
        <button
          className="game-icon-btn"
          id="game-pause"
          type="button"
          aria-label={pausedIcon ? t("game.resumeBtn") : t("game.pauseAria")}
          onClick={() => {
            if (G.current.counting) return;
            if (G.current.running && !G.current.paused) pauseGame();
            else if (G.current.running && G.current.paused) resumeGame();
          }}
        >
          {pausedIcon ? (
            <svg viewBox="0 0 24 24" fill="currentColor">
              <path d="M8 5v14l11-7Z" />
            </svg>
          ) : (
            <span style={{ fontFamily: "'Space Grotesk',sans-serif", fontSize: 14, lineHeight: 1 }}>Ⅱ</span>
          )}
        </button>
      </div>

      <div className="lyric-ticker" id="game-lyric" ref={lyricRef} data-el="lyric-ticker">{initialLyric}</div>

      <div className="game-stage" id="game-stage" ref={stageRef} data-el="game-stage">
        <canvas id="game-canvas" ref={canvasRef} aria-label={t("game.canvasAria")} data-el="game-canvas"></canvas>
        <div className="game-hud" id="game-hud" data-el="game-hud">
          <div className="hud-block"><span className="hud-label">SCORE</span><span className="hud-value" id="hud-score" ref={scoreRef}>0</span></div>
          <div className="hud-block center"><span className="hud-label">COMBO</span><span className="hud-value" id="hud-combo" ref={comboRef}>0</span><span className="hud-sub" id="hud-judge" ref={judgeRef}>READY</span></div>
          <div className="hud-block right"><span className="hud-label">ACCURACY</span><span className="hud-value" id="hud-acc" ref={accRef}>100.0%</span><span className="hud-sub" id="hud-time" ref={timeRef}>{`0:00 / ${formatClock(effectiveDemoSynth ? DEMO_DURATION : demoTrack.durationMs / 1000)}`}</span></div>
        </div>

        <StartOverlay hidden={overlay !== "start"} track={displayDemoTrack} keyCodes={keyCodes} demoSynth={effectiveDemoSynth} onStart={startFromStartScreen} />
        <PauseOverlay hidden={overlay !== "pause"} onResume={resumeGame} onRestart={restartGame} onExit={closeGame} />
        <CountdownOverlay hidden={overlay !== "countdown"} countdownRef={countdownRef} />
        <ResultOverlay
          hidden={overlay !== "result"}
          track={displayDemoTrack}
          result={result}
          onAgain={restartGame}
          onCopy={() => {
            const r = resultRef.current;
            if (!r) return;
            const st = r.stats;
            const text = `《${displayDemoTrack.title}》演出成绩\n评级：${r.rank} ｜ 得分：${r.score.toLocaleString("en-US")} ｜ 最大连击：${st.maxCombo} ｜ 准确率：${r.accuracy.toFixed(1)}%\nPerfect ${st.perfect} · Great ${st.great} · Good ${st.good} · Miss ${st.miss}\n—— 午夜霓虹 Midnight Neon`;
            const fallback = () => {
              try {
                const ta = document.createElement("textarea");
                ta.value = text;
                ta.style.position = "fixed";
                ta.style.opacity = "0";
                document.body.appendChild(ta);
                ta.select();
                document.execCommand("copy");
                document.body.removeChild(ta);
                showDemoToast(t("game.copySuccess"));
              } catch {
                showDemoToast(t("game.copyFail"));
              }
            };
            if (navigator.clipboard && navigator.clipboard.writeText) {
              navigator.clipboard.writeText(text).then(() => showDemoToast(t("game.copySuccess"))).catch(fallback);
            } else fallback();
          }}
          onExit={closeGame}
        />
      </div>
    </div>
  );
}
