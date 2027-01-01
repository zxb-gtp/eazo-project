"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { auth, memory } from "@eazo/sdk";
import { useEazo } from "@eazo/sdk/react";
import {
  cancelGeneration,
  cancelGenerationByClientRequest,
  createGeneration,
  fetchGenerationQuota,
  GenerationApiError,
  type GenerationJobStatus,
  type GenerationJobView,
} from "@/lib/api";
import { publishTrack, fetchTrackById } from "@/lib/api/tracks";
import { analyzeTempo } from "@/lib/game/bpm";
import { renderDeterministicSynth } from "@/lib/game/synth-render";
import { audioSession, IMPORT_SESSION_AUDIO_KEY } from "@/lib/game/audio-session";
import {
  LYRICS_MAX_CHARS,
  LYRICS_MAX_LINES,
  buildTimedLyrics,
  completeLyricsFrom,
  generateAiLyrics,
  lyricsRawFromTrack,
  parseLyricsInput,
  splitLyricsInput,
} from "@/lib/tracks/lyrics";
import { templateIdFor } from "@/lib/game/templates";
import { deriveTitle } from "@/lib/tracks/demo-track";
import {
  buildDemoDraftTrack,
  trackToDemoTrack,
  type ChartTemplateState,
  type DemoTrack,
} from "@/lib/tracks/demo-track";
import {
  createDefaultSession,
  readStudioSession,
  writeStudioSession,
  type DraftResult,
  type LyricMode,
  type StudioMode,
  type StudioSession,
  type StudioVoice,
} from "@/lib/create/studio-session";
import { setNextFeedSort, takeRemixHandoff } from "@/lib/create/remix-handoff";
import {
  IMPORT_DONE_MS,
  IMPORT_TIMELINE,
  LOCAL_DONE_MS,
  LOCAL_TIMELINE,
  mapAiJobToProgress,
} from "@/lib/create/gen-plans";
import { showDemoToast } from "@/components/layout/demo-toast";
import { resolveGenerationErrorText } from "@/lib/create/gen-error-text";
import { StudioPromptPanel } from "./studio-prompt-panel";
import { LyricsCard } from "./lyrics-card";
import { ChartTemplatePanel } from "./chart-template-panel";
import { GenerationStatusCard, type ActiveGenerationView } from "./generation-status-card";
import { GenerationResultCard } from "./generation-result-card";
import { DecisionSheet } from "./decision-sheet";
import { useGenerationPoll } from "./use-generation-poll";

interface StudioProps {
  remixParam?: string | null;
}

function makeClientRequestId(): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return `cr-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Monotonic AI progress update; vocal jobs use the 5-step lyrics timeline label set. */
function advanceAiView(
  prev: ActiveGenerationView,
  status: GenerationJobStatus,
  elapsedMs: number,
  t: (key: string) => string
): ActiveGenerationView {
  const hasVocals = Boolean(prev.hasVocals);
  const mapped = mapAiJobToProgress(status, elapsedMs, hasVocals);
  const progress = Math.max(prev.progress, Math.min(94, mapped.progress));
  const stage = progress >= 94 ? 4 : mapped.stage;
  let labelKey = mapped.labelKey;
  if (hasVocals) {
    if (progress >= 94) labelKey = "stageVocalSave";
    else if (stage === 0) labelKey = "stageAi0";
    else if (stage === 1) labelKey = prev.lyricSource === "user" ? "stageVocalSync" : "stageVocalWrite";
    else if (stage === 2) labelKey = progress >= 68 ? "stageVocalMix" : "stageVocal2";
    else if (stage === 3) labelKey = "stageVocalCheck";
  } else if (stage === 4) {
    labelKey = "stageAi4";
  }
  return { ...prev, progress, stage, label: t(`create.${labelKey}`) };
}

let sharedDecodeCtx: AudioContext | null = null;
function getDecodeContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (sharedDecodeCtx && sharedDecodeCtx.state !== "closed") return sharedDecodeCtx;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  try {
    sharedDecodeCtx = new Ctx();
    return sharedDecodeCtx;
  } catch {
    return null;
  }
}

export function Studio({ remixParam }: StudioProps) {
  const { t } = useTranslation();
  const router = useRouter();
  const user = useEazo((s) => s.auth.user);
  const artistName = t("create.defaultArtist");

  const [session, setSession] = useState<StudioSession>(() => createDefaultSession());
  const [hydrated, setHydrated] = useState(false);
  const [genView, setGenView] = useState<ActiveGenerationView | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [loginAction, setLoginAction] = useState<"ai" | "publish" | null>(null);
  const [quota, setQuota] = useState({ remaining: 3, limit: 3 });
  const [abandonLimit, setAbandonLimit] = useState(2);
  const [resultLyricsEditing, setResultLyricsEditing] = useState(false);

  const promptRef = useRef<HTMLTextAreaElement>(null);
  const lyricsInputRef = useRef<HTMLTextAreaElement>(null);
  const lyricsEditBackupRef = useRef<{ text: string; lyricEdited: boolean } | null>(null);
  const sessionRef = useRef(session);
  const genViewRef = useRef(genView);
  sessionRef.current = session;
  genViewRef.current = genView;

  const mountedRef = useRef(true);
  const runIdRef = useRef(0);
  const timersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const handledRemixRef = useRef<string | null>(null);
  const handledTerminalJobRef = useRef<string | null>(null);
  const aiStatusRef = useRef<"queued" | "generating" | "succeeded">("queued");
  const currentClientReqRef = useRef<string | null>(null);

  const schedule = useCallback((fn: () => void, ms: number) => {
    const id = setTimeout(() => {
      timersRef.current.delete(id);
      fn();
    }, ms);
    timersRef.current.add(id);
    return id;
  }, []);

  const clearAllTimers = useCallback(() => {
    timersRef.current.forEach((id) => clearTimeout(id));
    timersRef.current.clear();
  }, []);

  const refreshQuota = useCallback(async () => {
    try {
      const res = await fetchGenerationQuota();
      if (mountedRef.current && res.quota) {
        setQuota({ remaining: res.quota.remaining, limit: res.quota.limit });
        if (typeof res.abandon?.limit === "number") setAbandonLimit(res.abandon.limit);
      }
    } catch {
      // quota endpoint may require auth or local DB; keep last known display
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const bootTimer = window.setTimeout(() => {
      const stored = readStudioSession();
      if (stored) {
        // Imported original audio lives only in memory: drop stale metadata after reload.
        if (stored.importMeta && !audioSession.has(IMPORT_SESSION_AUDIO_KEY)) {
          stored.importMeta = null;
          if (stored.draft?.audioSource === "imported" && !stored.draft.published) stored.draft = null;
        }
        setSession(stored);
      }
      setHydrated(true);
      void refreshQuota();
    }, 0);
    return () => {
      window.clearTimeout(bootTimer);
      mountedRef.current = false;
      runIdRef.current += 1;
      clearAllTimers();
    };
  }, [clearAllTimers, refreshQuota]);

  useEffect(() => {
    if (hydrated) writeStudioSession(session);
  }, [hydrated, session]);

  useEffect(() => {
    if (!user) return;
    const id = window.setTimeout(() => void refreshQuota(), 0);
    return () => window.clearTimeout(id);
  }, [user, refreshQuota]);

  const scrollToPanel = useCallback((id: string, block: ScrollLogicalPosition, delayMs: number) => {
    schedule(() => {
      const el = document.getElementById(id);
      if (el && !(el as HTMLElement).hidden) el.scrollIntoView({ behavior: "smooth", block });
    }, delayMs);
  }, [schedule]);

  const buildLabels = useCallback(() => ({
    labels: {
      importFallback: t("create.titleImportFallback"),
      localFallback: t("create.titleLocalFallback"),
      defaultFallback: t("create.titleDefaultFallback"),
      remixTag: "Remix",
    },
    tagLabels: {
      ai: t("create.tagFallbackAi"),
      local: t("create.tagFallbackLocal"),
      imported: t("create.tagFallbackImported"),
      importTag: t("create.tagImportLabel"),
    },
  }), [t]);

  function applyRemix(track: DemoTrack) {
    runIdRef.current += 1;
    clearAllTimers();
    cancelActiveAiJob(false);
    setGenView(null);
    setResultLyricsEditing(false);
    lyricsEditBackupRef.current = null;
    const modeLabel = track.mode === "lane" ? t("feed.modeLane") : track.mode === "trackless" ? t("feed.modeTrackless") : t("feed.modeRing");
    const basePrompt = track.prompt || `${track.title}，${track.bpm} BPM，${modeLabel}节奏`;
    const remixPrompt = t("create.remixPrompt", { title: track.title, prompt: basePrompt });
    setSession((s) => ({
      ...s,
      mode: "ai",
      voice: track.hasVocals ? "vocal" : "instrumental",
      lyricMode: "ai",
      customLyrics: "",
      prompt: remixPrompt.slice(0, 500),
      template: {
        mode: track.mode,
        lanes: track.mode === "lane" ? track.lanes : 4,
        noteStyle: track.noteStyle || "mixed",
        difficulty: track.difficulty || 6,
      },
      remixOf: { id: track.id, title: track.title, bpm: track.bpm, chartSeed: track.chartSeed, coverSeed: track.coverSeed },
      draft: null,
      activeJobId: null,
      clientRequestId: null,
    }));
    handledTerminalJobRef.current = null;
    showDemoToast(t("create.remixToast", { title: track.title }));
    schedule(() => {
      document.getElementById("app-body")?.scrollTo({ top: 0, behavior: "smooth" });
      promptRef.current?.focus({ preventScroll: true });
    }, 120);
  }

  useEffect(() => {
    if (!hydrated || !remixParam || handledRemixRef.current === remixParam) return;
    handledRemixRef.current = remixParam;
    let cancelled = false;
    const kickoff = window.setTimeout(() => {
      if (cancelled) return;
      const handoff = takeRemixHandoff(remixParam);
      if (handoff) {
        applyRemix(handoff);
        return;
      }
      fetchTrackById(remixParam)
        .then((row) => {
          if (!cancelled && mountedRef.current && row) applyRemix(trackToDemoTrack(row));
        })
        .catch(() => undefined);
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(kickoff);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated, remixParam]);

  function handleModeSwitch(target: StudioMode) {
    if (genView) {
      showDemoToast(t("create.modeSwitchBusy"));
      return;
    }
    if (session.draft && !session.draft.published) {
      showDemoToast(t("create.modeSwitchDraft"));
      return;
    }
    setSession((s) => ({ ...s, mode: target, draft: s.draft && s.draft.published ? null : s.draft }));
  }

  /* ---------- Local / Import timed generation (Demo 1.7s / 1.55s) ---------- */
  function startTimedGeneration(mode: "local" | "import", prompt: string, tpl: ChartTemplateState, remixOf: StudioSession["remixOf"], voice: StudioVoice) {
    runIdRef.current += 1;
    clearAllTimers();
    const runId = runIdRef.current;
    const isLocal = mode === "local";
    const timeline = isLocal ? LOCAL_TIMELINE : IMPORT_TIMELINE;
    const doneMs = isLocal ? LOCAL_DONE_MS : IMPORT_DONE_MS;
    const startedAt = Date.now();
    setGenView({
      mode,
      prompt,
      fileName: isLocal ? null : session.importMeta?.name || prompt,
      stage: 0,
      progress: 0,
      startedAt,
      label: t(isLocal ? "create.stageLocalInit" : "create.stageImportInit"),
    });
    timeline.forEach(([ms, progress, labelKey], idx) => {
      schedule(() => {
        if (!mountedRef.current || runIdRef.current !== runId) return;
        setGenView((prev) => (prev ? { ...prev, stage: idx, progress, label: t(`create.${labelKey}`) } : prev));
      }, ms);
    });
    schedule(() => {
      if (!mountedRef.current || runIdRef.current !== runId) return;
      const meta = session.importMeta;
      const draft = buildDemoDraftTrack({
        mode,
        prompt,
        tpl,
        voice,
        artist: artistName,
        fileName: meta?.name || prompt,
        fileBpm: mode === "import" ? meta?.bpm ?? 120 : undefined,
        fileDurationMs: mode === "import" ? meta?.durationMs : undefined,
        filePhaseSec: mode === "import" ? meta?.phaseSec ?? 0 : undefined,
        remixOf,
        ...buildLabels(),
      });
      setSession((s) => ({ ...s, draft: { ...draft, previewed: false }, activeJobId: null, clientRequestId: null }));
      setGenView(null);
      scrollToPanel("create-result", "start", 50);
    }, doneMs);
    scrollToPanel("generation-panel", "center", 60);
  }

  /* ---------- AI generation (real HappyShrimp pipeline + Demo card) ---------- */
  function finishAiDraft(job: GenerationJobView) {
    if (!mountedRef.current) return;
    handledTerminalJobRef.current = job.id;
    clearAllTimers();
    const s = sessionRef.current;
    const gv = genViewRef.current;
    const prompt = job.prompt || gv?.prompt || s.prompt;
    setGenView((prev) => (prev ? { ...prev, stage: 5, progress: 100, label: t("create.stageAi5") } : prev));
    schedule(() => {
      if (!mountedRef.current) return;
      const hasVocals = !job.makeInstrumental;
      const lyricSource: "user" | "ai" | null = hasVocals
        ? job.lyricSource === "user" || gv?.lyricSource === "user"
          ? "user"
          : "ai"
        : null;
      // Only real provider lyrics/timed lyrics, or the user's own typed custom lyrics — never local template lyrics.
      const userInputLines = lyricSource === "user" ? gv?.lyricLines ?? null : null;
      const lyricsText =
        job.lyrics ||
        (job.timedLyrics && job.timedLyrics.length
          ? job.timedLyrics.map((l) => l.text).join("\n")
          : userInputLines && userInputLines.length
            ? userInputLines.join("\n")
            : null);
      const built = buildDemoDraftTrack({
        mode: "ai",
        prompt,
        tpl: s.template,
        voice: hasVocals ? "vocal" : "instrumental",
        artist: artistName,
        remixOf: s.remixOf,
        aiDurationMs: job.actualDurationMs,
        aiLyrics: lyricsText,
        aiTimedLyrics: job.timedLyrics && job.timedLyrics.length ? job.timedLyrics : null,
        generationJobId: job.id,
        ...buildLabels(),
      });
      setResultLyricsEditing(false);
      lyricsEditBackupRef.current = null;
      setSession((prev) => ({
        ...prev,
        draft: { ...built, generationJobId: job.id, previewed: false, lyricSource, lyricEdited: false },
        activeJobId: null,
        clientRequestId: null,
      }));
      setGenView(null);
      currentClientReqRef.current = null;
      void refreshQuota();
      scrollToPanel("create-result", "start", 50);
    }, 500);
  }

  function handleJobUpdate(job: GenerationJobView) {
    if (!mountedRef.current || handledTerminalJobRef.current === job.id) return;
    if (job.status === "succeeded") {
      finishAiDraft(job);
      return;
    }
    if (job.status === "failed" || job.status === "uncertain") {
      handledTerminalJobRef.current = job.id;
      clearAllTimers();
      setGenView(null);
      setSession((s) => ({ ...s, activeJobId: null, clientRequestId: null }));
      currentClientReqRef.current = null;
      void refreshQuota();
      showDemoToast(
        job.errorCode
          ? resolveGenerationErrorText(t, { code: job.errorCode }, { abandonLimit })
          : t("create.genFailedToast")
      );
      return;
    }
    if (job.status === "canceled") {
      clearAllTimers();
      setGenView(null);
      setSession((s) => ({ ...s, activeJobId: null, clientRequestId: null }));
      void refreshQuota();
      return;
    }
    aiStatusRef.current = job.status;
    const startedAt = genViewRef.current?.startedAt || Date.now();
    const elapsed = Date.now() - startedAt;
    setGenView((prev) => {
      if (!prev || prev.progress >= 100) return prev;
      return advanceAiView(prev, job.status, elapsed, t);
    });
  }

  useGenerationPoll({
    activeJobId: session.activeJobId,
    enabled: Boolean(genView && genView.mode === "ai" && session.activeJobId),
    onJob: handleJobUpdate,
    onPollFailed: (error: unknown) => {
      if (!genViewRef.current || genViewRef.current.mode !== "ai") return;
      clearAllTimers();
      setGenView(null);
      setSession((s) => ({ ...s, activeJobId: null, clientRequestId: null }));
      showDemoToast(
        resolveGenerationErrorText(
          t,
          {
            code: error instanceof GenerationApiError ? error.code : "poll_failed",
            status: error instanceof GenerationApiError ? error.status : undefined,
          },
          { abandonLimit }
        )
      );
    },
  });

  const aiTickerActive = Boolean(genView && genView.mode === "ai" && session.activeJobId);
  const genStartedAt = genView?.startedAt ?? 0;
  useEffect(() => {
    if (!aiTickerActive || !genStartedAt) return;
    const iv = setInterval(() => {
      setGenView((prev) => {
        if (!prev || prev.mode !== "ai" || prev.progress >= 94) return prev;
        return advanceAiView(prev, aiStatusRef.current, Date.now() - genStartedAt, t);
      });
    }, 500);
    return () => clearInterval(iv);
  }, [aiTickerActive, genStartedAt, t]);

  async function startAiGeneration(prompt: string) {
    if (!user) {
      setLoginAction("ai");
      return;
    }
    if (quota.remaining <= 0) {
      showDemoToast(t("create.quotaExhaustedToast"));
      return;
    }
    runIdRef.current += 1;
    clearAllTimers();
    const runId = runIdRef.current;
    const clientRequestId = makeClientRequestId();
    currentClientReqRef.current = clientRequestId;
    handledTerminalJobRef.current = null;
    aiStatusRef.current = "queued";
    setSession((s) => ({ ...s, draft: null, activeJobId: null, clientRequestId }));
    const cur = sessionRef.current;
    const wantsUserLyrics = cur.voice === "vocal" && (cur.lyricMode ?? "ai") === "user";
    const userLines = wantsUserLyrics ? parseLyricsInput(cur.customLyrics ?? "") : [];
    const hasVocals = cur.voice === "vocal";
    const lyricSource: "user" | "ai" | null = hasVocals ? (wantsUserLyrics && userLines.length ? "user" : "ai") : null;
    const lyricLines = hasVocals && lyricSource === "user" ? userLines : null;
    const customLyrics = lyricSource === "user" ? userLines.join("\n") : undefined;
    setGenView({
      mode: "ai",
      prompt,
      stage: 0,
      progress: 0,
      startedAt: Date.now(),
      label: t("create.stageAi0"),
      hasVocals,
      lyricSource,
      lyricLines,
    });
    scrollToPanel("generation-panel", "center", 60);

    try {
      const { job } = await createGeneration({
        prompt,
        makeInstrumental: cur.voice === "instrumental",
        customLyrics,
        clientRequestId,
      });
      if (!mountedRef.current || runIdRef.current !== runId) {
        void cancelGenerationByClientRequest(clientRequestId, job.id).catch(() => undefined);
        return;
      }
      void refreshQuota();
      if (handledTerminalJobRef.current === job.id) return;
      setSession((s) => ({ ...s, activeJobId: job.status === "queued" || job.status === "generating" ? job.id : null }));
      handleJobUpdate(job);
    } catch (err) {
      if (!mountedRef.current || runIdRef.current !== runId) return;
      currentClientReqRef.current = null;
      setGenView(null);
      setSession((s) => ({ ...s, activeJobId: null, clientRequestId: null }));
      void refreshQuota();
      if (err instanceof GenerationApiError) {
        if (err.status === 401) {
          showDemoToast(t("create.signInFirstToast"));
          setLoginAction("ai");
          return;
        }
        showDemoToast(
          resolveGenerationErrorText(t, { code: err.code, status: err.status }, { abandonLimit })
        );
      } else {
        showDemoToast(t("create.genError.network_error"));
      }
    }
  }

  function cancelActiveAiJob(showToastOnDone: boolean) {
    const s = sessionRef.current;
    const cid = s.clientRequestId || currentClientReqRef.current;
    const jid = s.activeJobId;
    currentClientReqRef.current = null;
    if (cid) {
      void cancelGenerationByClientRequest(cid, jid || undefined)
        .then(() => void refreshQuota())
        .catch(() => void refreshQuota());
    } else if (jid) {
      void cancelGeneration(jid)
        .then(() => void refreshQuota())
        .catch(() => void refreshQuota());
    }
    if (showToastOnDone) void refreshQuota();
  }

  function handleCancelGeneration() {
    const g = genViewRef.current;
    if (!g) return;
    runIdRef.current += 1;
    clearAllTimers();
    setGenView(null);
    if (g.mode === "ai") {
      cancelActiveAiJob(true);
      setSession((s) => ({ ...s, activeJobId: null, clientRequestId: null }));
      showDemoToast(t("create.cancelledAiToast"));
    } else {
      showDemoToast(t("create.cancelledLocalToast"));
    }
  }

  function handleFallbackToLocal() {
    const g = genViewRef.current;
    if (!g) return;
    const prompt = (g.prompt || session.prompt).trim() || t("create.localDefaultPrompt");
    runIdRef.current += 1;
    clearAllTimers();
    cancelActiveAiJob(false);
    setSession((s) => ({ ...s, mode: "local", prompt, activeJobId: null, clientRequestId: null }));
    showDemoToast(t("create.fallbackToast"));
    startTimedGeneration("local", prompt, session.template, session.remixOf, "instrumental");
  }

  function handleLyricModeChange(mode: LyricMode) {
    setSession((s) => ({ ...s, lyricMode: mode }));
    if (mode === "user") {
      schedule(() => {
        const ta = lyricsInputRef.current;
        if (!ta) return;
        try {
          ta.focus({ preventScroll: true });
        } catch {
          ta.focus();
        }
      }, 0);
    }
  }

  function setLyricsValue(value: string) {
    const next = value.slice(0, LYRICS_MAX_CHARS);
    setSession((s) => ({ ...s, customLyrics: next }));
  }

  function fillExampleLyrics() {
    const promptText = session.prompt.trim() || "午夜霓虹";
    setLyricsValue(generateAiLyrics(promptText).slice(0, LYRICS_MAX_LINES).join("\n"));
    showDemoToast(t("create.lyricsExampleToast"));
  }

  function completeLyrics() {
    const promptText = session.prompt.trim() || "午夜霓虹";
    const raw = session.customLyrics ?? "";
    const existing = parseLyricsInput(raw);
    if (existing.length >= LYRICS_MAX_LINES) {
      showDemoToast(t("create.lyricsMaxToast", { max: LYRICS_MAX_LINES }));
      return;
    }
    if (!existing.length) {
      setLyricsValue(generateAiLyrics(promptText).slice(0, LYRICS_MAX_LINES).join("\n"));
      showDemoToast(t("create.lyricsGeneratedToast"));
      lyricsInputRef.current?.focus();
      return;
    }
    const additions = completeLyricsFrom(promptText, raw);
    if (!additions.length) {
      showDemoToast(t("create.lyricsNoMoreToast"));
      return;
    }
    const base = raw.replace(/\s+$/, "");
    setLyricsValue((base ? base + "\n" : "") + additions.join("\n"));
    showDemoToast(t("create.lyricsCompletedToast", { n: additions.length }));
    const ta = lyricsInputRef.current;
    if (ta) {
      ta.focus();
      const moveCaretToEnd = () => {
        try {
          ta.setSelectionRange(ta.value.length, ta.value.length);
        } catch {
          /* ignore */
        }
        ta.scrollTop = ta.scrollHeight;
      };
      requestAnimationFrame(() => {
        moveCaretToEnd();
        requestAnimationFrame(moveCaretToEnd);
      });
    }
  }

  function handleGenerate() {
    if (genView) return;
    const { mode, prompt, template } = session;
    if (mode === "ai") {
      if (quota.remaining <= 0 && user) {
        showDemoToast(t("create.quotaExhaustedToast"));
        return;
      }
      const trimmed = prompt.trim();
      if (!trimmed) {
        showDemoToast(t("create.promptEmptyToast"));
        promptRef.current?.focus();
        return;
      }
      if (session.voice === "vocal" && (session.lyricMode ?? "ai") === "user") {
        const raw = session.customLyrics ?? "";
        const lines = parseLyricsInput(raw);
        if (!lines.length) {
          showDemoToast(t("create.lyricsNeedToast"));
          lyricsInputRef.current?.focus();
          return;
        }
        if (splitLyricsInput(raw).length > LYRICS_MAX_LINES) {
          showDemoToast(t("create.lyricsTrimToast", { max: LYRICS_MAX_LINES }));
        }
      }
      void startAiGeneration(trimmed);
    } else if (mode === "local") {
      const p = prompt.trim() || t("create.localDefaultPrompt");
      startTimedGeneration("local", p, template, session.remixOf, "instrumental");
    } else {
      if (!session.importMeta) {
        showDemoToast(t("create.importMissingToast"));
        return;
      }
      startTimedGeneration("import", session.importMeta.name, template, session.remixOf, "instrumental");
    }
  }

  /* ---------- Import file ---------- */
  async function handleSelectFile(file: File) {
    const ctx = getDecodeContext();
    if (!ctx) {
      showDemoToast(t("create.fileDecodeFailedToast"));
      return;
    }
    try {
      const buf = await ctx.decodeAudioData((await file.arrayBuffer()).slice(0));
      const ana = analyzeTempo(buf);
      const bpm = ana.estimated ? 120 : Math.round(ana.bpm);
      const phaseSec = ana.estimated ? 0 : ana.phaseSec;
      const durationMs = Math.round(buf.duration * 1000);
      audioSession.set(IMPORT_SESSION_AUDIO_KEY, buf);
      setSession((s) => ({
        ...s,
        importMeta: { name: file.name, bpm, durationMs, phaseSec },
        draft: null,
      }));
      if (ana.estimated) showDemoToast(t("create.importBpmEstimatedToast"));
    } catch {
      audioSession.remove(IMPORT_SESSION_AUDIO_KEY);
      setSession((s) => ({ ...s, importMeta: null }));
      showDemoToast(t("create.fileDecodeFailedToast"));
    }
  }

  function handleUseSampleAudio() {
    const ctx = getDecodeContext();
    if (!ctx) {
      showDemoToast(t("create.fileDecodeFailedToast"));
      return;
    }
    const bpm = 128;
    const durationSec = 48;
    const pcm = renderDeterministicSynth({ bpm, seed: 128, durationSec, sampleRate: 22050 });
    const buf = ctx.createBuffer(2, pcm.left.length, pcm.sampleRate);
    buf.getChannelData(0).set(pcm.left);
    buf.getChannelData(1).set(pcm.right);
    audioSession.set(IMPORT_SESSION_AUDIO_KEY, buf);
    setSession((s) => ({
      ...s,
      importMeta: { name: "night-drive-demo.mp3", bpm, durationMs: durationSec * 1000, phaseSec: 0 },
      draft: null,
    }));
    showDemoToast(t("create.sampleAudioLoadedToast", { name: "night-drive-demo.mp3" }));
  }

  /* ---------- Result lyrics editing ---------- */
  function handleBeginLyricsEdit() {
    const d = sessionRef.current.draft;
    if (!d || d.published || !d.hasVocals) return;
    lyricsEditBackupRef.current = { text: lyricsRawFromTrack(d), lyricEdited: Boolean(d.lyricEdited) };
    setResultLyricsEditing(true);
  }

  function handleResultLyricsInput(raw: string) {
    const d = sessionRef.current.draft;
    if (!d || d.published) return;
    const lines = parseLyricsInput(raw);
    const backup = lyricsEditBackupRef.current;
    const canonical = lines.join("\n");
    const nextEdited = backup ? backup.lyricEdited || canonical !== backup.text : Boolean(d.lyricEdited);
    setSession((s) =>
      s.draft
        ? {
            ...s,
            draft: {
              ...s.draft,
              lyrics: lines.length ? buildTimedLyrics(lines, s.draft.durationMs) : [],
              lyricEdited: nextEdited,
            },
          }
        : s
    );
  }

  function handleFinishLyricsEdit(raw: string): boolean {
    const d = sessionRef.current.draft;
    if (!d) {
      setResultLyricsEditing(false);
      lyricsEditBackupRef.current = null;
      return true;
    }
    const all = splitLyricsInput(raw);
    const lines = parseLyricsInput(raw);
    if (!lines.length) {
      showDemoToast(t("create.lyricsResultEmptyToast"));
      return false;
    }
    const wasTrimmed = all.length > LYRICS_MAX_LINES;
    const backup = lyricsEditBackupRef.current;
    const canonical = lines.join("\n");
    const nextEdited = backup ? backup.lyricEdited || canonical !== backup.text : true;
    setSession((s) =>
      s.draft
        ? { ...s, draft: { ...s.draft, lyrics: buildTimedLyrics(lines, s.draft.durationMs), lyricEdited: nextEdited } }
        : s
    );
    setResultLyricsEditing(false);
    lyricsEditBackupRef.current = null;
    showDemoToast(t(wasTrimmed ? "create.lyricsTrimmedUpdatedToast" : "create.lyricsUpdatedToast", { max: LYRICS_MAX_LINES }));
    return true;
  }

  function handleCancelLyricsEdit() {
    const d = sessionRef.current.draft;
    const backup = lyricsEditBackupRef.current;
    if (d && backup) {
      setSession((s) =>
        s.draft
          ? {
              ...s,
              draft: {
                ...s.draft,
                lyrics: buildTimedLyrics(backup.text ? backup.text.split(/\r?\n/) : [], s.draft.durationMs),
                lyricEdited: backup.lyricEdited,
              },
            }
          : s
      );
    }
    setResultLyricsEditing(false);
    lyricsEditBackupRef.current = null;
  }

  /* ---------- Result card actions ---------- */
  function handlePreviewDraft() {
    const d = session.draft;
    if (!d) return;
    const sp = new URLSearchParams({
      title: d.title.slice(0, 40),
      artist: d.artist,
      bpm: String(d.bpm),
      difficulty: String(d.difficulty),
      coverSeed: String(d.coverSeed),
      chartSeed: String(d.chartSeed),
      sourceType: d.audioSource === "imported" ? "imported" : "generated",
      audioSource: d.audioSource,
      durationMs: String(d.durationMs),
      tpl: templateIdFor(d.mode, d.mode === "lane" ? d.lanes : 0, d.noteStyle),
    });
    if (d.hasVocals) {
      sp.set("hasVocals", "1");
      if (d.lyrics?.length) sp.set("lyrics", d.lyrics.map((l) => l.text).join("\n").slice(0, 500));
      if (d.lyricSource === "user" || d.lyricSource === "ai") sp.set("lyricSource", d.lyricSource);
      if (d.lyricEdited) sp.set("lyricEdited", "1");
    }
    if (d.generationJobId) sp.set("generationJobId", d.generationJobId);
    if (d.audioSource === "imported") {
      sp.set("phaseSec", String(d.phaseSec ?? session.importMeta?.phaseSec ?? 0));
    }
    setSession((s) => (s.draft ? { ...s, draft: { ...s.draft, previewed: true } } : s));
    router.push(`/play/preview?${sp.toString()}`);
  }

  async function doPublish(d: DraftResult) {
    setPublishing(true);
    try {
      const title = d.title.trim() || deriveTitle(d.prompt, d.audioSource === "ai" ? "ai" : d.audioSource === "imported" ? "import" : "local", session.importMeta?.name).slice(0, 40);
      const row = await publishTrack({
        title: title.slice(0, 40),
        bpm: d.bpm,
        difficulty: d.difficulty,
        tags: d.tags.slice(0, 6),
        prompt: d.prompt || title,
        sourceType: d.audioSource === "imported" ? "imported" : "generated",
        coverSeed: d.coverSeed,
        chartSeed: d.chartSeed,
        templateId: templateIdFor(d.mode, d.mode === "lane" ? d.lanes : 0, d.noteStyle),
        audioDurationMs: d.durationMs,
        generationJobId: d.generationJobId || undefined,
        lyrics: d.hasVocals ? (d.lyrics && d.lyrics.length ? d.lyrics.map((l) => l.text).join("\n") : null) : undefined,
        lyricEdited: d.hasVocals ? Boolean(d.lyricEdited) : undefined,
        previewConfirmed: Boolean(d.previewed),
      });
      setResultLyricsEditing(false);
      lyricsEditBackupRef.current = null;
      setSession((s) =>
        s.draft
          ? { ...s, draft: { ...s.draft, title: row.title || title, published: true, status: "visible", publishedTrackId: row.id, createdAt: Date.now() } }
          : s
      );
      showDemoToast(t(d.audioSource === "imported" ? "create.importPublishedToast" : "create.publishedToast"));
      memory
        .reportAction({
          content: "用户发布了一首新作品到社区",
          event_type: "publish",
          page: "create",
          metadata: { type: "track_publish", trackId: row.id, sourceType: d.audioSource },
        })
        .catch(() => {});
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      if (msg.includes("preview_required")) showDemoToast(t("create.errors.preview_required"));
      else if (msg.includes("lyrics_required")) showDemoToast(t("create.errors.lyrics_required"));
      else if (msg.includes("generation_not_ready")) showDemoToast(t("create.errors.generation_not_ready"));
      else if (msg.includes("generation_already_published")) showDemoToast(t("create.errors.generation_already_published"));
      else showDemoToast(t("create.publishFailedToast"));
    } finally {
      if (mountedRef.current) setPublishing(false);
    }
  }

  function handlePublishClick() {
    const d = session.draft;
    if (!d || d.published || publishing) return;
    if (d.hasVocals && !(d.lyrics && d.lyrics.length)) {
      showDemoToast(t("create.lyricsPublishEmptyToast"));
      const ta = document.getElementById("result-lyrics-input") as HTMLTextAreaElement | null;
      if (ta) ta.focus();
      return;
    }
    if (!d.previewed) {
      showDemoToast(t("create.previewRequiredToast"));
      return;
    }
    if (!user) {
      setLoginAction("publish");
      return;
    }
    void doPublish(d);
  }

  function handleNewAgain() {
    const wasPublished = Boolean(session.draft?.published);
    setResultLyricsEditing(false);
    lyricsEditBackupRef.current = null;
    setSession((s) => ({
      ...s,
      draft: null,
      remixOf: null,
      prompt: wasPublished ? "" : s.prompt,
      importMeta: wasPublished ? null : s.importMeta,
      ...(wasPublished ? { lyricMode: "ai" as const, customLyrics: "" } : {}),
    }));
    requestAnimationFrame(() => {
      document.getElementById("app-body")?.scrollTo({ top: 0, behavior: "smooth" });
      if (session.mode !== "import") promptRef.current?.focus({ preventScroll: true });
    });
  }

  const { mode, prompt, voice, template, draft, importMeta } = session;
  const lyricMode = session.lyricMode ?? "ai";
  const genLabel =
    mode === "ai" ? t("create.genLabelAi") : mode === "local" ? t("create.genLabelLocal") : t("create.genLabelImport");
  const genSub =
    mode === "ai"
      ? quota.remaining > 0
        ? t("create.genSubAi", { remaining: quota.remaining })
        : t("create.genSubAiEmpty")
      : mode === "local"
        ? t("create.genSubLocal")
        : t("create.genSubImport");
  const noteText =
    mode === "ai" ? t("create.createNoteAi") : mode === "local" ? t("create.createNoteLocal") : t("create.createNoteImport");

  return (
    <section className="view active" id="view-create" aria-label={t("create.viewAria")} data-el="create-view">
      <div className="section-head">
        <p className="eyebrow">AI MUSIC STUDIO</p>
        <h1>
          {t("create.heroLine1")}
          <br />
          {t("create.heroLine2Pre")}<em>{t("create.heroLine2Em")}</em>
        </h1>
      </div>

      <div className="mode-switch" role="tablist" aria-label={t("create.modeSwitchAria")} id="create-mode-switch">
        <button data-cmode="ai" role="tab" aria-selected={mode === "ai" ? "true" : "false"} className={mode === "ai" ? "active" : undefined} data-el="create-mode-ai" onClick={() => handleModeSwitch("ai")}>{t("create.modeAi")}</button>
        <button data-cmode="local" role="tab" aria-selected={mode === "local" ? "true" : "false"} className={mode === "local" ? "active" : undefined} data-el="create-mode-local" onClick={() => handleModeSwitch("local")}>{t("create.modeLocal")}</button>
        <button data-cmode="import" role="tab" aria-selected={mode === "import" ? "true" : "false"} className={mode === "import" ? "active" : undefined} data-el="create-mode-import" onClick={() => handleModeSwitch("import")}>{t("create.modeImport")}</button>
      </div>

      <div className="create-card" id="create-form" hidden={Boolean(genView) || Boolean(draft)} data-el="create-form">
        <StudioPromptPanel
          mode={mode}
          prompt={prompt}
          onPromptChange={(v) => setSession((s) => ({ ...s, prompt: v }))}
          promptRef={promptRef}
          importMeta={importMeta}
          onSelectFile={(file) => void handleSelectFile(file)}
          onUseSampleAudio={handleUseSampleAudio}
          onClearImport={() => {
            audioSession.remove(IMPORT_SESSION_AUDIO_KEY);
            setSession((s) => ({ ...s, importMeta: null }));
          }}
        />

        <div className="voice-row" id="voice-row" hidden={mode !== "ai"}>
          <span className="field-label">{t("create.voiceLabel")}</span>
          <div className="segmented" id="voice-switch">
            <button type="button" data-voice="instrumental" className={voice === "instrumental" ? "active" : undefined} data-el="voice-instrumental" onClick={() => setSession((s) => ({ ...s, voice: "instrumental" }))}>{t("create.voiceInstrumental")}</button>
            <button type="button" data-voice="vocal" className={voice === "vocal" ? "active" : undefined} data-el="voice-vocal" onClick={() => setSession((s) => ({ ...s, voice: "vocal" }))}>{t("create.voiceVocal")}</button>
          </div>
        </div>

        <LyricsCard
          visible={mode === "ai" && voice === "vocal"}
          lyricMode={lyricMode}
          value={session.customLyrics ?? ""}
          inputRef={lyricsInputRef}
          onModeChange={handleLyricModeChange}
          onValueChange={setLyricsValue}
          onFillExample={fillExampleLyrics}
          onComplete={completeLyrics}
        />

        <div className="quota-row" id="quota-row" hidden={mode !== "ai"}>
          <span>{t("create.quotaPre")} <b id="quota-num">{quota.remaining}</b>{" "}{t("create.quotaPost", { limit: quota.limit })}</span>
          <span className="hint">{t("create.quotaHint")}</span>
        </div>

        <div className="divider"></div>

        <ChartTemplatePanel tpl={template} onChange={(next) => setSession((s) => ({ ...s, template: next }))} />

        <button
          className="primary-btn"
          id="generate-btn"
          type="button"
          data-el="generate-button"
          disabled={mode === "ai" && user !== null && quota.remaining <= 0}
          onClick={handleGenerate}
        >
          <span id="generate-label">{genLabel}</span>
          <span className="btn-sub" id="generate-sub">{genSub}</span>
        </button>
        <p className="demo-note" id="create-demo-note">{noteText}</p>
      </div>

      {genView ? <GenerationStatusCard gen={genView} onCancel={handleCancelGeneration} onFallback={handleFallbackToLocal} /> : <div id="generation-panel" hidden></div>}

      {draft && !genView ? (
        <GenerationResultCard
          draft={draft}
          publishing={publishing}
          lyricsEditing={resultLyricsEditing}
          onTitleChange={(title) => setSession((s) => (s.draft ? { ...s, draft: { ...s.draft, title: title.slice(0, 40) } } : s))}
          onBeginLyricsEdit={handleBeginLyricsEdit}
          onResultLyricsInput={handleResultLyricsInput}
          onFinishLyricsEdit={handleFinishLyricsEdit}
          onCancelLyricsEdit={handleCancelLyricsEdit}
          onPreview={handlePreviewDraft}
          onPublish={handlePublishClick}
          onGoFeed={() => {
            setNextFeedSort("latest");
            router.push("/");
          }}
          onNew={handleNewAgain}
        />
      ) : (
        <div id="create-result" hidden></div>
      )}

      <DecisionSheet
        open={loginAction !== null}
        title={loginAction === "publish" ? t("create.loginSheetPublishTitle") : t("create.loginSheetAiTitle")}
        message={loginAction === "publish" ? t("create.loginSheetPublishMsg") : t("create.loginSheetAiMsg")}
        confirmLabel={t("common.signIn")}
        cancelLabel={t("common.cancel")}
        onCancel={() => setLoginAction(null)}
        onConfirm={() => {
          setLoginAction(null);
          void auth.login().catch(() => undefined);
        }}
      />
    </section>
  );
}
