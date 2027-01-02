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
import { fetchMyTracksWithStats, fetchTrackById, markTrackPreviewed, publishTrack, savePrivateGeneratedTrack, updateTrack } from "@/lib/api/tracks";
import { analyzeTempo } from "@/lib/game/bpm";
import { renderDeterministicSynth } from "@/lib/game/synth-render";
import { audioSession, IMPORT_SESSION_AUDIO_KEY } from "@/lib/game/audio-session";
import { LYRICS_MAX_CHARS, LYRICS_MAX_LINES, LYRIC_EXTRA_LINES, generateAiLyrics, splitLyricsInput } from "@/lib/tracks/lyrics";
import { templateIdFor } from "@/lib/game/templates";
import {
  buildDemoDraftTrack,
  trackToDemoTrack,
  type ChartTemplateState,
  type DemoTrack,
} from "@/lib/tracks/demo-track";
import {
  clearStudioSession,
  createDefaultSession,
  readStudioSession,
  writeStudioSession,
  type DraftResult,
  type LyricMode,
  type StudioMode,
  type StudioSession,
  type StudioVoice,
} from "@/lib/create/studio-session";
import { buildDemoStudioTrack } from "@/lib/create/demo-track-builder";
import {
  applyDemoOverride,
  getCustomTrack,
  listCustomTracks,
  patchCustomTrack,
  upsertCustomTrack,
} from "@/lib/create/preview-demo-store";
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
import { usePlayerLayer } from "@/components/community/player-context";
import { assistLyricsDraft } from "@/lib/api/text-assist";
import { GameToggleRow } from "./game-toggle-row";
import { PromptAiSection } from "./prompt-ai-section";
import {
  buildRelightSession,
  describeGenerateButton,
  evaluateDraftPublish,
  evaluateGenerateGate,
  relightLineCount,
  textAssistErrorCode,
} from "@/lib/create/lyrics-flow";

interface StudioProps {
  remixParam?: string | null;
  demoMode?: boolean;
}

type DemoGenStep = {
  at: number;
  progress: number;
  key: string;
  stage: number;
  vars?: Record<string, string | number>;
};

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

export function Studio({ remixParam, demoMode = false }: StudioProps) {
  const { t } = useTranslation();
  const router = useRouter();
  const { openPlayer } = usePlayerLayer();
  const user = useEazo((s) => s.auth.user);
  const artistName = t("create.defaultArtist");
  const signedIn = demoMode || Boolean(user);

  const [session, setSession] = useState<StudioSession>(() => createDefaultSession());
  const [hydrated, setHydrated] = useState(false);
  const [genView, setGenView] = useState<ActiveGenerationView | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [loginAction, setLoginAction] = useState<"ai" | "publish" | null>(null);
  const [quota, setQuota] = useState({ remaining: 3, limit: 3 });
  // Reference Demo updates #voice-switch active classes only via syncVoiceButtons(); the fresh-vocal
  // auto-draft branch skips that call, so the previously highlighted button stays active until the
  // next sync (create-mode switch, tab switch/remount, adopt-with-lyrics, or normal voice click).
  const [voiceBtnOverride, setVoiceBtnOverride] = useState<StudioVoice | null>(null);
  const [abandonLimit, setAbandonLimit] = useState(2);
  const [lyricAssistBusy, setLyricAssistBusy] = useState<"write" | "complete" | null>(null);
  const [savingPrivate, setSavingPrivate] = useState(false);

  const promptRef = useRef<HTMLTextAreaElement>(null);
  const lyricsInputRef = useRef<HTMLTextAreaElement>(null);
  const lyricAssistSeqRef = useRef(0);
  const lyricVariantRef = useRef(0);
  const inflightPrivateSavesRef = useRef<Map<string, Promise<string | null>>>(new Map());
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
      // Reference Demo is a single-page app: a hard page load resets the create session,
      // while client-side tab navigation keeps the unpublished result.
      let hardReload = false;
      if (demoMode) {
        const w = window as unknown as { __mnDemoBooted?: boolean };
        if (!w.__mnDemoBooted) {
          w.__mnDemoBooted = true;
          hardReload = true;
          clearStudioSession();
        }
      }
      const stored = hardReload ? null : readStudioSession();
      if (stored) {
        // Imported original audio lives only in memory: drop stale metadata after reload.
        if (stored.importMeta && !audioSession.has(IMPORT_SESSION_AUDIO_KEY)) {
          stored.importMeta = null;
          if (stored.draft?.audioSource === "imported" && !stored.draft.published) stored.draft = null;
        }
        setSession(stored);
        if (demoMode && typeof stored.demoQuotaRemaining === "number") {
          setQuota((q) => ({ ...q, remaining: stored.demoQuotaRemaining as number }));
        }
      }
      setHydrated(true);
      if (!demoMode) void refreshQuota();
    }, 0);
    return () => {
      window.clearTimeout(bootTimer);
      mountedRef.current = false;
      runIdRef.current += 1;
      clearAllTimers();
    };
  }, [clearAllTimers, refreshQuota, demoMode]);

  useEffect(() => {
    if (hydrated) writeStudioSession(session);
  }, [hydrated, session]);

  // Demo quota persists across client-side route remounts (same single-page tab session) and resets on hard reload.
  useEffect(() => {
    if (!demoMode || !hydrated) return;
    setSession((s) =>
      s.demoQuotaRemaining === quota.remaining ? s : { ...s, demoQuotaRemaining: quota.remaining }
    );
  }, [demoMode, hydrated, quota.remaining]);

  useEffect(() => {
    if (!user || demoMode) return;
    const id = window.setTimeout(() => void refreshQuota(), 0);
    return () => window.clearTimeout(id);
  }, [user, refreshQuota, demoMode]);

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
    lyricAssistSeqRef.current += 1;
    setLyricAssistBusy(null);
    const modeLabel = track.mode === "lane" ? t("feed.modeLane") : track.mode === "trackless" ? t("feed.modeTrackless") : t("feed.modeRing");
    const basePrompt = track.prompt || `${track.title}，${track.bpm} BPM，${modeLabel}节奏`;
    const remixPrompt = t("create.remixPrompt", { title: track.title, prompt: basePrompt });
    setSession((s) => ({
      ...s,
      mode: "ai",
      voice: track.hasVocals ? "vocal" : "instrumental",
      withGame: track.gameEnabled !== false,
      lyricMode: "ai",
      customLyrics: track.hasVocals && track.lyrics?.length ? track.lyrics.map((l) => l.text).join("\n") : "",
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
    // Reference: switching mode while a result card is shown clears the draft result and returns to the form.
    if (session.draft) {
      setSession((s) => ({ ...s, draft: null }));
      setVoiceBtnOverride(null);
      if (target === session.mode) return;
    }
    setVoiceBtnOverride(null);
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
    const withGame = sessionRef.current.withGame !== false;
    setGenView({
      mode,
      prompt,
      fileName: isLocal ? null : session.importMeta?.name || prompt,
      stage: 0,
      progress: 0,
      startedAt,
      label: t(isLocal ? "create.stageLocalInit" : "create.stageImportInit"),
      gameEnabled: withGame,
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
      if (demoMode) {
        const nextDraft = buildDemoStudioTrack({
          mode,
          prompt,
          tpl,
          voice,
          lyricSource: null,
          lyricLines: null,
          withGame,
          remixOf,
          fileName: mode === "import" ? meta?.name || prompt : null,
          fileBpm: mode === "import" ? meta?.bpm ?? 120 : null,
          artist: artistName,
        });
        upsertCustomTrack(nextDraft);
        setSession((s) => ({ ...s, draft: nextDraft, remixOf: null, activeJobId: null, clientRequestId: null }));
        setGenView(null);
        scrollToPanel("create-result", "start", 50);
        return;
      }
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
      const nextDraft: DraftResult = {
        ...draft,
        previewed: false,
        status: "private",
        gameEnabled: withGame,
      };
      setSession((s) => ({ ...s, draft: nextDraft, activeJobId: null, clientRequestId: null }));
      if (user) void ensurePrivateTrackId(nextDraft, nextDraft.gameEnabled !== false);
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
        gameEnabled: s.withGame !== false,
        ...buildLabels(),
      });
      const nextDraft: DraftResult = {
        ...built,
        status: "private",
        generationJobId: job.id,
        previewed: false,
        lyricSource,
        lyricEdited: false,
        lyricConfirmed: Boolean(hasVocals && lyricsText),
        gameEnabled: s.withGame !== false,
      };
      setSession((prev) => ({
        ...prev,
        draft: nextDraft,
        activeJobId: null,
        clientRequestId: null,
      }));
      setGenView(null);
      currentClientReqRef.current = null;
      if (user) void ensurePrivateTrackId(nextDraft, nextDraft.gameEnabled !== false);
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

  /* ---------- Demo AI generation (browser-only reference timeline) ---------- */
  function startDemoAiGeneration(prompt: string, lyricText: string | undefined, lyricSource: "user" | "ai" | null) {
    if (quota.remaining <= 0) {
      showDemoToast(t("create.quotaExhaustedToast"));
      return;
    }
    runIdRef.current += 1;
    clearAllTimers();
    const runId = runIdRef.current;
    const cur = sessionRef.current;
    const hasVocals = cur.voice === "vocal";
    const withGame = cur.withGame !== false;
    const tpl = cur.template;
    const remixOf = cur.remixOf;
    const lyricLines = hasVocals && lyricText ? splitLyricsInput(lyricText) : null;
    const lineCount = lyricLines?.length ?? 0;
    const startedAt = Date.now();
    setSession((s) => ({ ...s, draft: null, activeJobId: null, clientRequestId: null }));
    setGenView({
      mode: "ai",
      prompt,
      stage: 0,
      progress: 0,
      startedAt,
      label: t("create.stageAi0"),
      hasVocals,
      lyricSource,
      lyricLines,
      gameEnabled: withGame,
    });
    scrollToPanel("generation-panel", "center", 60);

    const finishMs = hasVocals ? 5800 : 5350;
    const steps: DemoGenStep[] = hasVocals
      ? [
          { at: 0, progress: 6, key: "stageAi0", stage: 0 },
          { at: 850, progress: 22, key: "stageVocalLocked", stage: 1, vars: { n: lineCount } },
          { at: 2050, progress: 50, key: "stageVocalCompose", stage: 2 },
          { at: 3250, progress: 80, key: "stageVocalMix", stage: 2 },
          { at: 4200, progress: 92, key: "stageVocalCheck", stage: 3 },
          { at: 4900, progress: 96, key: "stageVocalSave", stage: 4 },
          { at: 5400, progress: 100, key: "stageVocalReady", stage: 4 },
        ]
      : [
          { at: 0, progress: 6, key: "stageAi0", stage: 0 },
          { at: 850, progress: 24, key: "stageAi1", stage: 1 },
          { at: 2100, progress: 58, key: "stageAi2", stage: 1 },
          { at: 3300, progress: 84, key: "stageAi3", stage: 2 },
          { at: 4350, progress: 94, key: "stageAi4", stage: 3 },
          { at: 4950, progress: 100, key: "stageAi5", stage: 3 },
        ];
    steps.forEach((step) => {
      schedule(() => {
        if (!mountedRef.current || runIdRef.current !== runId) return;
        setGenView((prev) =>
          prev
            ? { ...prev, stage: step.stage, progress: step.progress, label: t(`create.${step.key}`, step.vars) }
            : prev
        );
      }, step.at);
    });
    schedule(() => {
      if (!mountedRef.current || runIdRef.current !== runId) return;
      const nextDraft = buildDemoStudioTrack({
        mode: "ai",
        prompt,
        voice: hasVocals ? "vocal" : "instrumental",
        lyricSource: hasVocals ? lyricSource ?? "ai" : null,
        lyricLines,
        tpl,
        withGame,
        remixOf,
        artist: artistName,
      });
      upsertCustomTrack(nextDraft);
      setSession((s) => ({ ...s, draft: nextDraft, remixOf: null, activeJobId: null, clientRequestId: null }));
      setGenView(null);
      setQuota((q) => ({ ...q, remaining: Math.max(0, q.remaining - 1) }));
      scrollToPanel("create-result", "start", 50);
    }, finishMs);
  }

  async function startAiGeneration(
    prompt: string,
    confirmedCustomLyrics?: string,
    confirmedLyricSource?: "user" | "ai" | null
  ) {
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
    const hasVocals = cur.voice === "vocal";
    const customLyrics = hasVocals && confirmedCustomLyrics ? confirmedCustomLyrics : undefined;
    const lyricSource: "user" | "ai" | null = hasVocals
      ? confirmedLyricSource ?? "ai"
      : null;
    const lyricLines = customLyrics ? splitLyricsInput(customLyrics) : null;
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
        lyricSource: lyricSource ?? undefined,
        requireConfirmedLyrics: hasVocals,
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
    if (demoMode) return;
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
    const prompt = (g.prompt || session.prompt).trim() || (demoMode ? "午夜漫游，霓虹灯下的合成器" : t("create.localDefaultPrompt"));
    runIdRef.current += 1;
    clearAllTimers();
    cancelActiveAiJob(false);
    setSession((s) => ({ ...s, prompt, activeJobId: null, clientRequestId: null }));
    showDemoToast(t("create.fallbackToast"));
    startTimedGeneration("local", prompt, session.template, session.remixOf, "instrumental");
  }

  function writeAiLyricsDraft(
    isRewrite: boolean,
    opts?: { promptText?: string; silent?: boolean; variant?: number }
  ): number {
    const cur = sessionRef.current;
    const promptText = (opts?.promptText ?? cur.prompt).trim() || "午夜霓虹";
    if (isRewrite) lyricVariantRef.current += 1;
    else if (opts?.variant !== undefined) lyricVariantRef.current = opts.variant;
    const lines = generateAiLyrics(promptText, lyricVariantRef.current || 0);
    setSession((s) => ({ ...s, lyricMode: "ai", customLyrics: lines.join("\n") }));
    if (!opts?.silent) {
      showDemoToast(
        t(isRewrite ? "create.lyricFlow.rewroteToast" : "create.lyricFlow.wroteToast", { n: lines.length })
      );
    }
    return lines.length;
  }

  function handleVoiceChange(next: StudioVoice) {
    const cur = sessionRef.current;
    const enteredVocalFresh =
      next === "vocal" && cur.voice !== "vocal" && splitLyricsInput(cur.customLyrics ?? "").length === 0;
    if (enteredVocalFresh && (cur.lyricMode ?? "ai") === "ai") {
      setSession((s) => ({ ...s, voice: next }));
      setVoiceBtnOverride((prev) => prev ?? cur.voice);
      lyricAssistSeqRef.current += 1;
      setLyricAssistBusy(null);
      writeAiLyricsDraft(false, { silent: true, promptText: cur.prompt });
      showDemoToast(t("create.lyricFlow.voiceDraftToast"));
      return;
    }
    setVoiceBtnOverride(null);
    setSession((s) => ({ ...s, voice: next }));
  }

  function handleLyricModeChange(mode: LyricMode) {
    const cur = sessionRef.current;
    const changed = mode !== (cur.lyricMode ?? "ai");
    setSession((s) => ({ ...s, lyricMode: mode }));
    if (mode === "ai" && changed) {
      lyricAssistSeqRef.current += 1;
      setLyricAssistBusy(null);
      writeAiLyricsDraft(false, { silent: true, promptText: cur.prompt });
      showDemoToast(t("create.lyricFlow.aiDraftToast"));
      return;
    }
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
    // Never slice user text here — over-limit input stays visible with an explicit warning.
    setSession((s) => ({ ...s, customLyrics: value }));
  }

  function focusLyricsEnd() {
    const ta = lyricsInputRef.current;
    if (!ta) return;
    // preventScroll keeps an in-flight scrollIntoView({behavior:'smooth'}) alive (reference uses it too).
    try {
      ta.focus({ preventScroll: true });
    } catch {
      ta.focus();
    }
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

  function fillExampleLyrics() {
    const promptText = session.prompt.trim() || "午夜霓虹";
    setLyricsValue(generateAiLyrics(promptText).join("\n"));
    showDemoToast(t("create.lyricsExampleToast"));
  }

  async function runAiWriteLyrics(opts?: { promptText?: string }): Promise<number | null> {
    if (lyricAssistBusy || sessionRef.current.voice !== "vocal") return null;
    const seq = ++lyricAssistSeqRef.current;
    const cur = sessionRef.current;
    const hadLyrics = splitLyricsInput(cur.customLyrics ?? "").length > 0;
    if (demoMode) {
      return writeAiLyricsDraft(hadLyrics, { promptText: opts?.promptText ?? cur.prompt });
    }
    lyricVariantRef.current += 1;
    setLyricAssistBusy("write");
    try {
      const res = await assistLyricsDraft({
        action: "write",
        prompt: (opts?.promptText ?? cur.prompt).trim(),
        ...(hadLyrics ? { variant: lyricVariantRef.current } : {}),
      });
      if (!mountedRef.current || seq !== lyricAssistSeqRef.current) return null;
      setSession((s) => ({ ...s, lyricMode: "ai", customLyrics: res.lyrics }));
      showDemoToast(
        t(hadLyrics ? "create.lyricFlow.rewroteToast" : "create.lyricFlow.wroteToast", { n: res.lines.length })
      );
      focusLyricsEnd();
      return res.lines.length;
    } catch (err) {
      if (mountedRef.current && seq === lyricAssistSeqRef.current) {
        showDemoToast(resolveGenerationErrorText(t, { code: textAssistErrorCode(err) }, { abandonLimit }));
      }
      return null;
    } finally {
      if (mountedRef.current && seq === lyricAssistSeqRef.current) setLyricAssistBusy(null);
    }
  }

  function handleAiWriteLyrics() {
    void runAiWriteLyrics();
  }

  async function completeLyrics() {
    if (lyricAssistBusy) return;
    const cur = sessionRef.current;
    const raw = cur.customLyrics ?? "";
    const existingCount = splitLyricsInput(raw).length;
    if (existingCount >= LYRICS_MAX_LINES) {
      showDemoToast(t("create.lyricsMaxToast", { max: LYRICS_MAX_LINES }));
      return;
    }
    if (demoMode) {
      const promptText = cur.prompt.trim() || "午夜霓虹";
      if (existingCount === 0) {
        const lines = generateAiLyrics(promptText);
        setLyricsValue(lines.join("\n"));
        showDemoToast(t("create.lyricFlow.draftReadyToast", { n: lines.length }));
        focusLyricsEnd();
        return;
      }
      const all = splitLyricsInput(raw);
      const existingSet = new Set(all);
      const pool = [...generateAiLyrics(promptText), ...LYRIC_EXTRA_LINES].filter((line) => !existingSet.has(line));
      const additions = pool.slice(0, Math.min(2, LYRICS_MAX_LINES - all.length));
      if (!additions.length) {
        showDemoToast(t("create.lyricsNoMoreToast"));
        return;
      }
      const base = raw.replace(/\s+$/, "");
      const next = (base ? base + "\n" : "") + additions.join("\n");
      if (next.length > LYRICS_MAX_CHARS) {
        showDemoToast(t("create.lyricFlow.tooManyCharsToast", { max: LYRICS_MAX_CHARS }));
        return;
      }
      setLyricsValue(next);
      showDemoToast(t("create.lyricFlow.addedToast", { n: additions.length }));
      focusLyricsEnd();
      return;
    }
    const seq = ++lyricAssistSeqRef.current;
    setLyricAssistBusy("complete");
    try {
      const res = await assistLyricsDraft({
        action: "complete",
        prompt: cur.prompt.trim(),
        existingLyrics: raw,
      });
      if (!mountedRef.current || seq !== lyricAssistSeqRef.current) return;
      setSession((s) => ({ ...s, customLyrics: res.lyrics }));
      const addedCount = res.addedLines ? res.addedLines.length : res.lines.length - existingCount;
      if (existingCount === 0) {
        showDemoToast(t("create.lyricFlow.draftReadyToast", { n: res.lines.length }));
      } else if (addedCount > 0) {
        showDemoToast(t("create.lyricFlow.addedToast", { n: addedCount }));
      } else {
        showDemoToast(t("create.lyricsNoMoreToast"));
      }
      focusLyricsEnd();
    } catch (err) {
      if (mountedRef.current && seq === lyricAssistSeqRef.current) {
        showDemoToast(resolveGenerationErrorText(t, { code: textAssistErrorCode(err) }, { abandonLimit }));
      }
    } finally {
      if (mountedRef.current && seq === lyricAssistSeqRef.current) setLyricAssistBusy(null);
    }
  }

  function handleAdoptWithLyrics(appliedText: string): Promise<void> {
    return (async () => {
      const cur = sessionRef.current;
      setVoiceBtnOverride(null);
      const userOwnLyrics = (cur.lyricMode ?? "ai") === "user" && Boolean((cur.customLyrics ?? "").trim());
      if (userOwnLyrics) {
        setSession((s) => ({ ...s, voice: "vocal" }));
        showDemoToast(t("create.lyricFlow.adoptKeepUserLyricsToast"));
        schedule(() => {
          document.getElementById("lyrics-card")?.scrollIntoView({ behavior: "smooth", block: "center" });
          focusLyricsEnd();
        }, 80);
        return;
      }
      setSession((s) => ({ ...s, voice: "vocal", lyricMode: "ai" }));
      schedule(() => {
        document.getElementById("lyrics-card")?.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 80);
      if (demoMode) {
        lyricAssistSeqRef.current += 1;
        setLyricAssistBusy(null);
        const promptText = appliedText.trim() || "午夜霓虹";
        const lines = generateAiLyrics(promptText, 0);
        setSession((s) => ({ ...s, voice: "vocal", lyricMode: "ai", customLyrics: lines.join("\n") }));
        showDemoToast(t("create.lyricFlow.adoptLyricsDoneToast", { n: lines.length }));
        schedule(() => {
          document.getElementById("lyrics-card")?.scrollIntoView({ behavior: "smooth", block: "center" });
          focusLyricsEnd();
        }, 80);
        return;
      }
      await runAiWriteLyrics({ promptText: appliedText });
    })();
  }

  /** Idempotently persist the current result draft into "我的" as `private` and return its track id. */
  function ensurePrivateTrackId(d: DraftResult, withGame: boolean): Promise<string | null> {
    if (demoMode) {
      const trackId = d.privateTrackId || d.id;
      const existing = getCustomTrack(trackId);
      const target: DemoTrack = {
        ...(existing || d),
        id: trackId,
        status: existing?.status === "visible" ? "visible" : "private",
        previewed: Boolean(existing?.previewed ?? d.previewed),
        gameEnabled: existing?.gameEnabled ?? withGame,
      };
      upsertCustomTrack(target);
      setSession((prev) => {
        const cur = prev.draft;
        if (!cur) return prev;
        const matches = (d.generationJobId && cur.generationJobId === d.generationJobId) || cur.id === d.id;
        if (!matches) return prev;
        return { ...prev, draft: { ...cur, privateTrackId: trackId, status: cur.published ? "visible" : "private", gameEnabled: withGame } };
      });
      return Promise.resolve(trackId);
    }
    if (d.privateTrackId) return Promise.resolve(d.privateTrackId);
    if (!user) return Promise.resolve(null);
    const key = d.generationJobId || d.id;
    const existing = inflightPrivateSavesRef.current.get(key);
    if (existing) return existing;
    const task = (async () => {
      if (mountedRef.current) setSavingPrivate(true);
      try {
        const title = (d.title || d.prompt || artistName).trim().slice(0, 40) || "午夜霓虹";
        const common = {
          title,
          bpm: Math.min(220, Math.max(60, Math.round(d.bpm || 120))),
          difficulty: Math.min(12, Math.max(1, Math.round(d.difficulty || 6))),
          tags: (d.tags || []).slice(0, 6),
          prompt: (d.prompt || title).slice(0, 500),
          coverSeed: d.coverSeed,
          chartSeed: d.chartSeed,
          templateId: templateIdFor(d.mode, d.mode === "lane" ? d.lanes : 0, d.noteStyle),
          audioDurationMs: Math.max(1_000, Math.round(d.durationMs || 48_000)),
          gameEnabled: withGame,
        };
        const row = d.generationJobId
          ? await savePrivateGeneratedTrack({ jobId: d.generationJobId, ...common })
          : await publishTrack({
              ...common,
              sourceType: d.audioSource === "imported" ? "imported" : "generated",
              visibility: "private",
            });
        const trackId = row.id;
        setSession((prev) => {
          const cur = prev.draft;
          if (!cur) return prev;
          const matches = (d.generationJobId && cur.generationJobId === d.generationJobId) || cur.id === d.id;
          if (!matches || cur.privateTrackId) return prev;
          return { ...prev, draft: { ...cur, privateTrackId: trackId, status: "private", gameEnabled: withGame } };
        });
        return trackId;
      } catch {
        return null;
      } finally {
        inflightPrivateSavesRef.current.delete(key);
        if (mountedRef.current) setSavingPrivate(inflightPrivateSavesRef.current.size > 0);
      }
    })();
    inflightPrivateSavesRef.current.set(key, task);
    return task;
  }

  function handleGenerate() {
    if (genView || lyricAssistBusy) return;
    const { mode, prompt, template } = session;
    if (mode === "ai") {
      const gate = evaluateGenerateGate({
        mode,
        prompt,
        voice: session.voice,
        lyricMode: session.lyricMode ?? "ai",
        customLyrics: session.customLyrics ?? "",
        withGame: session.withGame !== false,
        quotaRemaining: quota.remaining,
        isLoggedIn: signedIn,
      });
      if (!gate.ok) {
        if (gate.reason === "quota") showDemoToast(t("create.quotaExhaustedToast"));
        else if (gate.reason === "prompt_empty") {
          showDemoToast(t("create.promptEmptyToast"));
          promptRef.current?.focus();
        } else if (gate.reason === "lyrics_empty") {
          showDemoToast(t("create.lyricFlow.needLyricsToast"));
          lyricsInputRef.current?.focus();
        } else {
          showDemoToast(t("create.lyricFlow.overLyricsToast"));
          lyricsInputRef.current?.focus();
        }
        return;
      }
      if (demoMode) {
        startDemoAiGeneration(prompt.trim(), gate.customLyrics, gate.lyricSource ?? null);
        return;
      }
      void startAiGeneration(
        prompt.trim(),
        gate.customLyrics,
        gate.lyricSource ?? null
      );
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

  /* ---------- Result card actions ---------- */
  function resolveDraftTitle(d: DraftResult, rawTitle: string, importName?: string | null): string {
    let clean = rawTitle.trim().slice(0, 40);
    if (!clean) {
      if (d.audioSource === "imported" && (importName || session.importMeta?.name)) {
        clean = (importName || session.importMeta?.name || "").replace(/\.[^.]+$/, "").slice(0, 24) || t("create.titleImportFallback");
      } else {
        let first = (d.prompt || "").trim().split(/[，,。.\n；;!?！？]/)[0]?.trim() || "";
        first = first.replace(/^(生成|来一首|做一首|一首)/, "").trim();
        if (first.length > 16) first = first.slice(0, 16).replace(/[的了和与跟及或]+$/g, "");
        clean = first || (d.audioSource === "local_synth" ? t("create.titleLocalFallback") : t("create.titleDefaultFallback"));
      }
      clean = clean.slice(0, 40);
    }
    return clean;
  }

  // Reference result-title-input `input` handler: draftResult.title updates immediately and
  // "我的"/广场 re-render with the new title; blur does not trim or fall back (only publish syncs).
  function handleTitleChange(rawTitle: string) {
    const clean = rawTitle.slice(0, 40);
    setSession((s) => (s.draft ? { ...s, draft: { ...s.draft, title: clean } } : s));
    if (demoMode) {
      const d = sessionRef.current.draft;
      const trackId = d?.privateTrackId || d?.publishedTrackId || d?.id || null;
      if (d && trackId) patchCustomTrack(trackId, { title: clean });
    }
  }

  function handleTitleCommit(rawTitle: string) {
    const d = sessionRef.current.draft;
    if (!d || demoMode) return;
    const clean = resolveDraftTitle(d, rawTitle, session.importMeta?.name);
    const trackId = d.privateTrackId || d.publishedTrackId || null;
    if (!trackId || !user) return;
    void updateTrack(trackId, { title: clean })
      .then((row) => {
        setSession((s) =>
          s.draft && (s.draft.privateTrackId === trackId || s.draft.publishedTrackId === trackId)
            ? { ...s, draft: { ...s.draft, title: row.title || clean } }
            : s
        );
      })
      .catch(() => {
        if (mountedRef.current) showDemoToast(t("create.lyricFlow.titleSyncFailedToast"));
      });
  }

  function handleRelightLyrics() {
    const d = session.draft;
    if (!d) return;
    const n = relightLineCount(d);
    const next = buildRelightSession(session, d);
    // Reference startRelightLyrics ends with setCreateMode('ai') -> syncVoiceButtons().
    setVoiceBtnOverride(null);
    lyricAssistSeqRef.current += 1;
    setLyricAssistBusy(null);
    setSession(next);
    showDemoToast(t("create.lyricFlow.relightToast", { n }));
    schedule(() => {
      document.getElementById("lyrics-card")?.scrollIntoView({ behavior: "smooth", block: "center" });
      focusLyricsEnd();
    }, 80);
  }

  function handlePreviewDraft() {
    const d = session.draft;
    if (!d) return;
    if (d.gameEnabled !== false) {
      void ensurePrivateTrackId(d, true).then((trackId) => {
        if (!trackId) return;
        if (demoMode) patchCustomTrack(trackId, { previewed: true });
        else void markTrackPreviewed(trackId).catch(() => undefined);
      });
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
        if (d.lyrics?.length) sp.set("lyrics", d.lyrics.map((l) => l.text).join("\n"));
        if (d.lyricSource === "user" || d.lyricSource === "ai") sp.set("lyricSource", d.lyricSource);
        if (d.lyricEdited) sp.set("lyricEdited", "1");
      }
      if (d.generationJobId) sp.set("generationJobId", d.generationJobId);
      if (d.audioSource === "imported") {
        sp.set("phaseSec", String(d.phaseSec ?? session.importMeta?.phaseSec ?? 0));
      }
      setSession((s) =>
        s.draft ? { ...s, draft: { ...s.draft, previewed: true, summaryStaleAfterGame: true } } : s
      );
      if (demoMode && d.privateTrackId) patchCustomTrack(d.privateTrackId, { previewed: true });
      router.push(`/play/preview?${sp.toString()}`);
      return;
    }

    // Pure-listen (game disabled): save privately first so the player streams the real track audio.
    if (!signedIn) {
      setLoginAction("ai");
      return;
    }
    void (async () => {
      const trackId = await ensurePrivateTrackId(d, false);
      if (!trackId) {
        showDemoToast(t("create.publishFailedToast"));
        return;
      }
      if (demoMode) patchCustomTrack(trackId, { previewed: true, gameEnabled: false });
      else void markTrackPreviewed(trackId).catch(() => undefined);
      setSession((s) =>
        s.draft
          ? { ...s, draft: { ...s.draft, privateTrackId: trackId, status: "private", previewed: true } }
          : s
      );
      const stored = demoMode ? getCustomTrack(trackId) : null;
      const target: DemoTrack = stored ?? {
        ...d,
        id: trackId,
        userId: user?.id ?? "preview-demo-user",
        status: "private",
        previewed: true,
        gameEnabled: false,
      };
      // Reference openPlayer(track, { source: 'me', autoplay: true }) queues all non-hidden "我的" tracks.
      let queue: DemoTrack[] = [target];
      if (demoMode) {
        try {
          const { tracks: rows } = await fetchMyTracksWithStats();
          const base = rows.map(trackToDemoTrack).map((t) => applyDemoOverride(t));
          const known = new Set(base.map((t) => t.id));
          const merged = [...listCustomTracks().filter((t) => !known.has(t.id)), ...base]
            .filter((t) => t.status !== "hidden")
            .map((t) => (t.id === target.id ? { ...t, ...target, previewed: true } : t));
          if (!merged.some((t) => t.id === target.id)) merged.push(target);
          merged.sort((a, b) => b.createdAt - a.createdAt);
          queue = merged;
        } catch {
          queue = [target];
        }
      }
      openPlayer(target, false, { source: "me", pool: queue, autoplay: true });
    })();
  }

  async function handleToggleVisibility() {
    const d = session.draft;
    if (!d || publishing) return;

    // Reference publishDraft() starts with syncDraftTitleFromInput(): trim or derive fallback title,
    // write it back to the result input and the saved track before toggling visibility.
    const syncedTitle = resolveDraftTitle(d, d.title, session.importMeta?.name);
    if (syncedTitle !== d.title) {
      setSession((s) => (s.draft ? { ...s, draft: { ...s.draft, title: syncedTitle } } : s));
      if (demoMode) {
        const syncId = d.privateTrackId || d.publishedTrackId || d.id;
        if (syncId) patchCustomTrack(syncId, { title: syncedTitle });
      }
    }
    const syncedDraft = { ...d, title: syncedTitle };

    if (syncedDraft.published) {
      const trackId = syncedDraft.publishedTrackId || syncedDraft.privateTrackId;
      if (!trackId) return;
      setPublishing(true);
      try {
        if (demoMode) patchCustomTrack(trackId, { status: "private", title: syncedTitle });
        else await updateTrack(trackId, { visibility: "private", title: syncedTitle });
        setSession((s) =>
          s.draft
            ? { ...s, draft: { ...s.draft, privateTrackId: trackId, published: false, status: "private", summaryStaleAfterGame: false } }
            : s
        );
        showDemoToast(t("create.lyricFlow.setPrivateToast"));
      } catch {
        showDemoToast(t("create.publishFailedToast"));
      } finally {
        if (mountedRef.current) setPublishing(false);
      }
      return;
    }

    if (!signedIn) {
      setLoginAction("publish");
      return;
    }
    const gate = evaluateDraftPublish(syncedDraft);
    if (!gate.ok) {
      showDemoToast(t("create.lyricFlow.previewFirstToast", { action: t(gate.actionLabelKey) }));
      return;
    }
    setPublishing(true);
    try {
      const trackId = await ensurePrivateTrackId(syncedDraft, syncedDraft.gameEnabled !== false);
      if (!trackId) throw new Error("publish_failed");
      const title = syncedTitle;
      if (demoMode) {
        patchCustomTrack(trackId, { title, status: "visible", previewed: true });
      } else {
        await markTrackPreviewed(trackId).catch(() => undefined);
        await updateTrack(trackId, { title, visibility: "visible" });
      }
      setSession((s) =>
        s.draft
          ? {
              ...s,
              draft: {
                ...s.draft,
                title,
                privateTrackId: trackId,
                publishedTrackId: trackId,
                published: true,
                status: "visible",
                summaryStaleAfterGame: false,
              },
            }
          : s
      );
      showDemoToast(t("create.lyricFlow.publishedToast"));
      memory
        .reportAction({
          content: "用户公开了一首作品到广场",
          event_type: "publish",
          page: "create",
          metadata: { type: "track_publish", trackId, sourceType: d.audioSource },
        })
        .catch(() => {});
    } catch (err) {
      const code = err instanceof Error ? err.message : "";
      if (code === "preview_required") {
        showDemoToast(
          t("create.lyricFlow.previewFirstToast", {
            action: t(d.gameEnabled === false ? "create.lyricFlow.actionListen" : "create.lyricFlow.actionPlay"),
          })
        );
      } else {
        showDemoToast(t("create.publishFailedToast"));
      }
    } finally {
      if (mountedRef.current) setPublishing(false);
    }
  }

  function handleNewAgain() {
    lyricAssistSeqRef.current += 1;
    setLyricAssistBusy(null);
    setVoiceBtnOverride(null);
    setSession((s) => ({
      ...s,
      draft: null,
      remixOf: null,
      prompt: "",
      importMeta: null,
      lyricMode: "ai",
      customLyrics: "",
      activeJobId: null,
      clientRequestId: null,
    }));
    requestAnimationFrame(() => {
      document.getElementById("app-body")?.scrollTo({ top: 0, behavior: "smooth" });
      if (session.mode !== "import") promptRef.current?.focus({ preventScroll: true });
    });
  }

  const { mode, prompt, voice, template, draft, importMeta } = session;
  const lyricMode = session.lyricMode ?? "ai";
  const voiceBtn = voiceBtnOverride ?? voice;
  const genButton = describeGenerateButton({
    mode,
    prompt,
    voice,
    lyricMode,
    customLyrics: session.customLyrics ?? "",
    withGame: session.withGame !== false,
    quotaRemaining: quota.remaining,
    isLoggedIn: signedIn,
  });
  const genLabel = t(genButton.labelKey);
  const genSub = t(genButton.subKey, genButton.subOpts);
  const noteText =
    mode === "ai" ? t("create.createNoteAi") : mode === "local" ? t("create.createNoteLocal") : t("create.createNoteImport");

  return (
    <section
      className={draft && !genView ? "view active showing-result" : "view active"}
      id="view-create"
      aria-label={t("create.viewAria")}
      data-el="create-view"
    >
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
          promptAiSlot={
            <PromptAiSection
              prompt={prompt}
              voice={voice}
              demoMode={demoMode}
              disabled={Boolean(genView) || lyricAssistBusy !== null}
              promptRef={promptRef}
              onApplyPrompt={(v) => setSession((s) => ({ ...s, prompt: v }))}
              onAdoptWithLyrics={handleAdoptWithLyrics}
            />
          }
        />

        <div className="voice-row" id="voice-row" hidden={mode !== "ai"}>
          <span className="field-label">{t("create.voiceLabel")}</span>
          <div className="segmented" id="voice-switch">
            <button type="button" data-voice="instrumental" className={voiceBtn === "instrumental" ? "active" : undefined} data-el="voice-instrumental" onClick={() => handleVoiceChange("instrumental")}>{t("create.voiceInstrumental")}</button>
            <button type="button" data-voice="vocal" className={voiceBtn === "vocal" ? "active" : undefined} data-el="voice-vocal" onClick={() => handleVoiceChange("vocal")}>{t("create.voiceVocal")}</button>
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
          onComplete={() => void completeLyrics()}
          onAiWrite={handleAiWriteLyrics}
          assistBusy={lyricAssistBusy}
        />

        <div className="quota-row" id="quota-row" hidden={mode !== "ai"}>
          <span>{t("create.quotaPre")} <b id="quota-num">{quota.remaining}</b>{" "}{t("create.quotaPost", { limit: quota.limit })}</span>
          <span className="hint">{t("create.quotaHint")}</span>
        </div>

        <div className="divider"></div>

        <GameToggleRow
          value={session.withGame !== false}
          onChange={(next) => setSession((s) => ({ ...s, withGame: next }))}
          disabled={Boolean(genView)}
        />
        <ChartTemplatePanel
          tpl={template}
          hidden={session.withGame === false}
          onChange={(next) => setSession((s) => ({ ...s, template: next }))}
        />

        <button
          className="primary-btn"
          id="generate-btn"
          type="button"
          data-el="generate-button"
          disabled={genButton.disabled || lyricAssistBusy !== null}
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
          savingPrivate={savingPrivate}
          onTitleChange={handleTitleChange}
          onTitleCommit={handleTitleCommit}
          onPreview={handlePreviewDraft}
          onToggleVisibility={() => void handleToggleVisibility()}
          onRelightLyrics={handleRelightLyrics}
          onGoMe={() => router.push("/me")}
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
