"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { auth, memory } from "@eazo/sdk";
import { useEazo } from "@eazo/sdk/react";
import { Upload, Play, Rocket, Loader2, AlertCircle, Sparkles, X } from "lucide-react";
import { fetchTracks, publishTrack } from "@/lib/api";
import {
  templateById,
  chartForTemplate,
  templateName,
  templateIdFor,
  MODE_OPTIONS,
  LANE_OPTIONS,
  STYLE_OPTIONS,
} from "@/lib/game/templates";
import type { ChartMode, NoteStyle } from "@/lib/game/chart";
import { detectBpm } from "@/lib/game/bpm";
import { hashSeed } from "@/lib/game/rng";
import { audioSession } from "@/lib/game/audio-session";
import type { Track } from "@/lib/db/schema/tracks";

interface PendingTrack {
  title: string;
  bpm: number;
  difficulty: number;
  tags: string[];
  prompt: string | null;
  sourceType: "generated" | "imported";
  coverSeed: number;
  chartSeed: number;
}

/** Draft kept across Tab switches and /play/preview round-trips. */
interface StudioDraft {
  prompt: string;
  title: string;
  importName: string | null;
  tplMode: ChartMode;
  tplLanes: number;
  tplStyle: NoteStyle;
  pending: PendingTrack | null;
}

const DRAFT_KEY = "eazo:draft";
const TITLE_MAX = 40;
const TAB_BAR_OFFSET = "calc(86px + 12px + env(safe-area-inset-bottom))";

function parseBpm(prompt: string, fallbackSeed: number): number {
  const m = prompt.match(/\b(\d{2,3})\s*bpm\b/i);
  if (m) {
    const v = Number(m[1]);
    if (v >= 70 && v <= 200) return v;
  }
  return 82 + (fallbackSeed % 88);
}

/** Preview loop duration (ms): how long a note takes to fall top→bottom in the mini chart-preview widget. */
const PREVIEW_LOOP_MS = 2600;

function estimateDifficulty(prompt: string): number {
  let d = 6;
  if (/狂飙|高速|hard|fast|intense/i.test(prompt)) d += 3;
  if (/双押|chord|切分/i.test(prompt)) d += 1;
  if (/舒缓|lo-?fi|chill|slow|雨夜|深夜/i.test(prompt)) d -= 2;
  if (/赛博|synth|电子|techno|drum/i.test(prompt)) d += 1;
  return Math.min(12, Math.max(1, d));
}

function readDraft(): StudioDraft | null {
  try {
    const raw = window.sessionStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw) as Partial<StudioDraft>;
    if (typeof d.prompt !== "string" || typeof d.title !== "string") return null;
    return {
      prompt: d.prompt,
      title: d.title,
      importName: typeof d.importName === "string" ? d.importName : null,
      tplMode: d.tplMode === "trackless" || d.tplMode === "ring" ? d.tplMode : "lane",
      tplLanes: d.tplLanes === 6 || d.tplLanes === 8 ? d.tplLanes : 4,
      tplStyle: d.tplStyle === "hold" || d.tplStyle === "mixed" ? d.tplStyle : "dot",
      pending: d.pending && typeof d.pending.bpm === "number" ? d.pending : null,
    };
  } catch {
    return null;
  }
}

function writeDraft(d: StudioDraft) {
  try {
    window.sessionStorage.setItem(DRAFT_KEY, JSON.stringify(d));
  } catch {
    /* sessionStorage unavailable (private mode / quota) — drafts degrade gracefully */
  }
}

function clearDraft() {
  try {
    window.sessionStorage.removeItem(DRAFT_KEY);
  } catch {
    /* ignore */
  }
}

/** 28px numbered dot + 12px title + step status — the three-step template stepper. */
function StepHeading({
  n,
  label,
  status,
  statusLabel,
}: {
  n: number;
  label: string;
  status: "current" | "done" | "skipped";
  statusLabel: string;
}) {
  return (
    <div className="mt-4 flex items-center gap-2">
      <span
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[12px] font-bold tabular-nums"
        style={
          status === "current"
            ? { background: "var(--grad)", color: "#fff", boxShadow: "0 6px 18px rgba(230,0,18,.28)" }
            : status === "done"
              ? { background: "rgba(255,201,64,.14)", color: "var(--accent)", border: "1px solid rgba(255,201,64,.45)" }
              : { background: "var(--chip-bg)", color: "var(--muted)", border: "1px dashed var(--line)" }
        }
        aria-hidden
      >
        {n}
      </span>
      <span className="text-[12px] font-bold text-[var(--ink)]">{label}</span>
      <span className="ml-auto text-[11px] text-[var(--muted)]">{statusLabel}</span>
    </div>
  );
}

/** 36px chips in a horizontal scroller with fade hints on both scrollable ends. */
function ChipScroller({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: true, end: false });

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const max = Math.max(0, el.scrollWidth - el.clientWidth);
    setEdges({ start: el.scrollLeft <= 2, end: max <= 2 || el.scrollLeft >= max - 2 });
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    measure();
    el.addEventListener("scroll", measure, { passive: true });
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    return () => {
      el.removeEventListener("scroll", measure);
      ro?.disconnect();
    };
  }, [measure]);

  return (
    <div className="relative mt-2">
      <div ref={ref} className="flex gap-2 overflow-x-auto pb-1 scrollbar-none">
        {children}
      </div>
      {!edges.start && (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-0 left-0 w-7"
          style={{ background: "linear-gradient(90deg, var(--card), transparent)" }}
        />
      )}
      {!edges.end && (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-0 right-0 w-7"
          style={{ background: "linear-gradient(270deg, var(--card), transparent)" }}
        />
      )}
    </div>
  );
}

function StepChip({
  active,
  onClick,
  dataEl,
  children,
}: {
  active: boolean;
  onClick: () => void;
  dataEl: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-full border px-3.5 text-[12px] font-bold transition-all duration-[260ms] ease-out active:scale-[.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
      style={
        active
          ? { background: "var(--grad)", borderColor: "transparent", color: "#fff", boxShadow: "0 8px 22px rgba(230,0,18,.28)" }
          : { background: "var(--chip-bg)", borderColor: "var(--line)", color: "var(--muted)" }
      }
      data-el={dataEl}
    >
      {children}
    </button>
  );
}

/** Half-height sheet used for the draft / sign-in decisions. */
function DecisionSheet({
  titleId,
  title,
  description,
  dismissLabel,
  onDismiss,
  children,
}: {
  titleId: string;
  title: string;
  description?: string;
  dismissLabel: string;
  onDismiss: () => void;
  children: ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    panelRef.current?.querySelector<HTMLButtonElement>("button[data-autofocus]")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onDismiss();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onDismiss]);

  return (
    <div className="absolute inset-0 z-40 flex items-end justify-center">
      <button
        type="button"
        aria-label={dismissLabel}
        onClick={onDismiss}
        className="absolute inset-0 h-full w-full cursor-default"
        style={{ background: "rgba(0,0,0,.7)" }}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative flex min-h-[38dvh] w-full flex-col rounded-t-[24px] border border-b-0 px-5 pb-[calc(20px+env(safe-area-inset-bottom))] pt-5"
        style={{ background: "var(--surface)", borderColor: "var(--line)", boxShadow: "var(--shadow)" }}
      >
        <div className="mx-auto mb-4 h-1 w-10 rounded-full" style={{ background: "var(--line)" }} aria-hidden />
        <div className="flex items-start gap-3">
          <h3 id={titleId} className="flex-1 text-[18px] font-bold leading-snug text-[var(--ink)]">
            {title}
          </h3>
          <button
            type="button"
            onClick={onDismiss}
            aria-label={dismissLabel}
            className="flex h-11 w-11 -mr-2 -mt-2 shrink-0 items-center justify-center rounded-full text-[var(--muted)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {description && <p className="mt-1.5 text-[13px] leading-snug text-[var(--muted)]">{description}</p>}
        <div className="mt-auto flex gap-2.5 pt-5">{children}</div>
      </div>
    </div>
  );
}

export function Studio() {
  const { t } = useTranslation();
  const router = useRouter();
  const searchParams = useSearchParams();
  const user = useEazo((s) => s.auth.user);

  const [prompt, setPrompt] = useState(t("create.promptDefault"));
  const [progress, setProgress] = useState(0);
  const [genState, setGenState] = useState<"idle" | "generating" | "done">("idle");
  const [pending, setPending] = useState<PendingTrack | null>(null);
  const [importName, setImportName] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [title, setTitle] = useState("");
  const [publishing, setPublishing] = useState(false);
  const [tplMode, setTplMode] = useState<ChartMode>("lane");
  const [tplLanes, setTplLanes] = useState<number>(4);
  const [tplStyle, setTplStyle] = useState<NoteStyle>("dot");
  const [remixOf, setRemixOf] = useState<Track | null>(null);
  const [importError, setImportError] = useState(false);
  const [stepAnnouncement, setStepAnnouncement] = useState("");
  const [draftExitHref, setDraftExitHref] = useState<string | null>(null);
  const [loginPanel, setLoginPanel] = useState(false);
  const [loggingIn, setLoggingIn] = useState(false);
  const genTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const hydrated = useRef(false);
  const skipSave = useRef(false);
  const pendingRef = useRef<PendingTrack | null>(null);

  const tplId = templateIdFor(tplMode, tplMode === "lane" ? tplLanes : 0, tplStyle);
  const activeTemplate = templateById(tplId);
  const lastAnnouncedTemplate = useRef(tplId);

  const draftSnapshot = useCallback(
    (): StudioDraft => ({ prompt, title, importName, tplMode, tplLanes, tplStyle, pending }),
    [prompt, title, importName, tplMode, tplLanes, tplStyle, pending]
  );

  // Restore a pending draft on mount (Tab switch or /play/preview round-trip).
  useEffect(() => {
    const draft = readDraft();
    // Read synchronously (before any autosave), apply in a microtask so the
    // restore doesn't cascade renders inside the effect body.
    queueMicrotask(() => {
      hydrated.current = true;
      if (!draft) return;
      setPrompt(draft.prompt);
      setTitle(draft.title);
      setImportName(draft.importName);
      setTplMode(draft.tplMode);
      setTplLanes(draft.tplLanes);
      setTplStyle(draft.tplStyle);
      setPending(draft.pending);
      setProgress(draft.pending ? 100 : 0);
      setGenState(draft.pending ? "done" : "idle");
      if (draft.pending) toast.info(t("create.draftRestored"));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep the draft in sessionStorage as the user types / picks / generates.
  useEffect(() => {
    if (!hydrated.current || skipSave.current) return;
    writeDraft(draftSnapshot());
  }, [draftSnapshot]);

  useEffect(() => {
    pendingRef.current = pending;
  }, [pending]);

  // Remix support: /create?remix=<trackId> preloads the original's vibe.
  useEffect(() => {
    const remixId = searchParams.get("remix");
    if (!remixId) return;
    void (async () => {
      try {
        const tracks = await fetchTracks(100);
        const src = tracks.find((tr) => tr.id === remixId);
        if (src) {
          setRemixOf(src);
          setPrompt(`Remix 再创作：${src.title}（${src.bpm} BPM，难度 ${src.difficulty}）延续原曲风格，加入新的编曲想法……`);
        }
      } catch {
        /* ignore remix preload failures */
      }
    })();
  }, [searchParams]);

  useEffect(() => () => {
    if (genTimer.current) clearInterval(genTimer.current);
  }, []);

  // Announce template changes to screen readers without announcing every note.
  useEffect(() => {
    if (lastAnnouncedTemplate.current === tplId) return;
    lastAnnouncedTemplate.current = tplId;
    const keys = activeTemplate.keyLabels.join(" ");
    const modeKey = MODE_OPTIONS.find((m) => m.mode === tplMode)?.nameKey ?? "create.tplMode.lane";
    setStepAnnouncement(
      tplMode === "lane"
        ? t("create.stepAnnounce", { n: tplLanes, keys })
        : t("create.stepAnnounceMode", { mode: t(modeKey), keys })
    );
  }, [tplId, tplMode, tplLanes, activeTemplate, t]);

  // Intercept bottom-Tab navigation while a draft is pending, so nothing is lost silently.
  useEffect(() => {
    const onCapture = (e: MouseEvent) => {
      if (!(e.target instanceof Element) || !pendingRef.current || draftExitHref) return;
      const anchor = e.target.closest("a[href]");
      if (!anchor) return;
      const href = anchor.getAttribute("href");
      if (href !== "/" && href !== "/me") return;
      e.preventDefault();
      e.stopPropagation();
      setDraftExitHref(href);
    };
    document.addEventListener("click", onCapture, true);
    return () => document.removeEventListener("click", onCapture, true);
  }, [draftExitHref]);

  const buildGenerated = useCallback(
    (text: string): PendingTrack => {
      const seed = (hashSeed(text + (remixOf ? remixOf.id : "")) >>> 0) || 1;
      const baseSeed = remixOf ? remixOf.chartSeed + 7 : seed;
      const baseCover = remixOf ? remixOf.coverSeed + 13 : seed;
      const tags = ["AI 生成"];
      if (/双押|chord/i.test(text)) tags.push("双押");
      if (/高速|hard|fast/i.test(text)) tags.push("高速");
      return {
        title: "",
        bpm: remixOf ? remixOf.bpm : parseBpm(text, seed),
        difficulty: remixOf ? remixOf.difficulty : estimateDifficulty(text),
        tags,
        prompt: text,
        sourceType: "generated",
        coverSeed: baseCover % 1_000_000,
        chartSeed: baseSeed % 1_000_000,
      };
    },
    [remixOf]
  );

  const handleGenerate = useCallback(() => {
    if (!prompt.trim()) {
      toast.info(t("create.promptPlaceholder"));
      return;
    }
    if (genTimer.current) clearInterval(genTimer.current);
    const pendingTrack = buildGenerated(prompt);
    setPending(pendingTrack);
    setGenState("generating");
    setProgress(0);
    let p = 0;
    genTimer.current = setInterval(() => {
      p = Math.min(100, p + 9 + Math.round(Math.random() * 8));
      setProgress(p);
      if (p >= 100) {
        if (genTimer.current) clearInterval(genTimer.current);
        setGenState("done");
        toast.success(t("create.done"));
      }
    }, 320);
  }, [prompt, t, buildGenerated]);

  const handleImport = useCallback(
    async (file: File) => {
      setImporting(true);
      setImportError(false);
      try {
        const arrayBuffer = await file.arrayBuffer();
        const Ctor =
          window.AudioContext ??
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new Ctor();
        const buffer = await ctx.decodeAudioData(arrayBuffer);
        void ctx.close().catch(() => {});
        const bpm = detectBpm(buffer);
        audioSession.set("imported:preview", buffer);

        const name = file.name.replace(/\.[^.]+$/, "");
        const difficulty = bpm >= 150 ? 9 : bpm >= 120 ? 7 : 5;
        const seed = (hashSeed(file.name) >>> 0) || 1;
        setPending({
          title: name,
          bpm,
          difficulty,
          tags: ["外部导入", "自动扒谱"],
          prompt: null,
          sourceType: "imported",
          coverSeed: seed,
          chartSeed: (seed + 101) % 1_000_000,
        });
        setTitle(name);
        setImportName(name);
        setGenState("done");
        setProgress(100);
        toast.success(t("create.detected", { bpm }));
      } catch {
        setImportError(true);
      } finally {
        setImporting(false);
      }
    },
    [t]
  );

  const handlePreview = useCallback(() => {
    if (!pending) return;
    const p = pending;
    const q = new URLSearchParams({
      bpm: String(p.bpm),
      difficulty: String(p.difficulty),
      coverSeed: String(p.coverSeed),
      chartSeed: String(p.chartSeed),
      sourceType: p.sourceType,
      title: p.title || "未命名作品",
      tpl: tplId,
    });
    router.push(`/play/preview?${q.toString()}&t=${Date.now()}`);
  }, [pending, router, tplId]);

  const publishNow = useCallback(async () => {
    if (!pending) return;
    const finalTitle = title.trim();
    if (!finalTitle) return;
    setPublishing(true);
    try {
      const templateTag = `${activeTemplate.glyph} ${templateName(t, activeTemplate)}`;
      const tags = [...pending.tags.filter((tag) => tag !== templateTag), templateTag].slice(0, 6);
      const track = await publishTrack({
        title: finalTitle,
        bpm: pending.bpm,
        difficulty: pending.difficulty,
        tags,
        prompt: pending.prompt,
        sourceType: pending.sourceType,
        coverSeed: pending.coverSeed,
        chartSeed: pending.chartSeed,
        templateId: tplId,
      });
      audioSession.remove("imported:preview");
      memory
        .reportAction({
          content: "用户发布了一首新作品到社区",
          event_type: "publish",
          page: "create",
          metadata: { type: "track_publish", trackId: track.id, sourceType: pending.sourceType },
        })
        .catch(() => {});
      toast.success(t("create.publishedToast"));
      clearDraft();
      skipSave.current = true;
      router.push("/");
      void track;
    } catch {
      toast.error(t("feed.loadFailed"));
    } finally {
      setPublishing(false);
    }
  }, [pending, title, t, router, tplId, activeTemplate]);

  const handlePublish = useCallback(async () => {
    if (!pending) return;
    const finalTitle = title.trim();
    if (!finalTitle) {
      toast.info(t("create.needTitle"));
      titleRef.current?.focus();
      return;
    }
    if (!user) {
      setLoginPanel(true);
      return;
    }
    await publishNow();
  }, [pending, title, user, t, publishNow]);

  // Sign in without losing the publish intent: resume the exact publish after success.
  const handleLoginContinue = useCallback(async () => {
    if (loggingIn) return;
    setLoggingIn(true);
    try {
      await auth.login();
      setLoginPanel(false);
      void publishNow();
    } catch {
      /* keep the panel open so the user can retry or choose "later" */
    } finally {
      setLoggingIn(false);
    }
  }, [loggingIn, publishNow]);

  const keepDraftAndLeave = useCallback(() => {
    const href = draftExitHref;
    setDraftExitHref(null);
    if (!href) return;
    writeDraft(draftSnapshot());
    router.push(href);
  }, [draftExitHref, draftSnapshot, router]);

  const discardDraftAndLeave = useCallback(() => {
    const href = draftExitHref;
    setDraftExitHref(null);
    if (!href) return;
    skipSave.current = true;
    clearDraft();
    router.push(href);
  }, [draftExitHref, router]);

  const chartPreview = pending ? chartForTemplate(pending, activeTemplate) : null;
  const previewNotes = chartPreview
    ? chartPreview.notes.filter((n) => n.timeMs < 6000).slice(0, 60)
    : [];
  // Column count shown in the mini chart preview per mode (lane count / trackless spokes / ring sectors, capped for legibility).
  const previewSlots = activeTemplate.mode === "lane" ? activeTemplate.lanes : activeTemplate.mode === "trackless" ? 8 : 8;
  const previewLabels =
    activeTemplate.mode === "lane"
      ? activeTemplate.keyLabels
      : Array.from({ length: previewSlots }, (_, i) => String(i + 1));

  const genStage =
    genState === "done" || progress >= 100
      ? t("create.generateStageDone")
      : progress < 45
        ? t("create.generateStageSynth")
        : t("create.generateStageChart");
  const genStateLabel =
    genState === "idle"
      ? t("create.standby")
      : genState === "done"
        ? t("create.done")
        : `${t("create.generateSimulated")} · ${genStage}`;

  return (
    <div
      className="relative flex h-full flex-col overflow-hidden"
      style={{
        background:
          "radial-gradient(circle at 62% 18%, rgba(230,0,18,.22), transparent 58%), radial-gradient(900px 520px at 14% -8%, #221014 0%, var(--bg) 68%), var(--bg)",
      }}
      data-el="create-studio"
    >
      <div className="min-h-0 flex-1 overflow-y-auto" data-scroll-container data-el="studio-scroll">
        <div className="min-h-full px-4 pb-[calc(160px+env(safe-area-inset-bottom))] pt-[max(76px,var(--eazo-safe-area-top))]">
          <h2 className="text-[38px] font-black leading-[0.94] tracking-[-1.4px] text-[var(--ink)]">
            {t("create.title").split("\n").map((line, i) => (
              <span key={i} className="block">
                {line}
              </span>
            ))}
          </h2>
          <p className="mt-3 max-w-[300px] text-[13px] leading-snug text-[var(--muted)]">
            {t("create.subtitle")}
          </p>

          {remixOf && (
            <div className="mt-4 flex items-center gap-2 rounded-full border border-[var(--line)] px-3 py-2.5 text-[12px] text-[var(--muted)]" style={{ background: "var(--panel)" }}>
              <span className="h-2 w-2 rounded-full" style={{ background: "var(--accent)", boxShadow: "0 0 12px var(--accent)" }} />
              Remix：{remixOf.title} · {remixOf.bpm} BPM
            </div>
          )}

          {/* Studio card */}
          <div className="mt-5 rounded-[var(--r-card)] border border-[var(--line)] p-4 neon-panel" style={{ boxShadow: "var(--shadow)" }} data-el="studio-card">
            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={t("create.promptPlaceholder")}
              rows={4}
              className="w-full resize-none rounded-[var(--r-input)] border border-[var(--line)] bg-black/35 p-4 text-[15px] leading-relaxed text-[var(--ink)] outline-none transition-shadow duration-[280ms] ease-out placeholder:text-[var(--muted)] focus:border-[var(--primary)] focus:shadow-[0_0_0_3px_rgba(230,0,18,.18)]"
              data-el="prompt-input"
            />
            <div className="mt-3 flex gap-2.5">
              <button
                onClick={() => fileRef.current?.click()}
                disabled={importing || genState === "generating"}
                className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-full border border-[var(--line)] bg-[var(--chip-bg)] px-4 text-[13px] font-bold text-[var(--ink)] transition-colors duration-[260ms] ease-out hover:border-[var(--primary)] disabled:opacity-50"
                data-el="import-button"
              >
                {importing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                {t("create.import")}
              </button>
              <button
                onClick={handleGenerate}
                disabled={genState === "generating"}
                className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-full px-4 text-[13px] font-black text-white transition-transform duration-[260ms] ease-out active:scale-[.96] disabled:opacity-60"
                style={{ background: "var(--grad)", boxShadow: "0 10px 28px rgba(230,0,18,.32)" }}
                data-el="generate-button"
              >
                {genState === "generating" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                {t("create.generate")}
              </button>
            </div>
            <input
              ref={fileRef}
              type="file"
              accept="audio/*,.mp3,.wav,.m4a,.ogg"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleImport(f);
                e.target.value = "";
              }}
              data-el="import-input"
            />
            {importName && (
              <p className="mt-2.5 text-[12px] text-[var(--muted)]">
                {t("create.importedName", { name: importName })} · {t("create.importHint")}
              </p>
            )}
            {importError && (
              <div
                role="alert"
                className="mt-2.5 flex items-center gap-2 rounded-[var(--r-input)] border px-3 py-1 text-[12px] leading-snug text-[var(--ink)]"
                style={{ borderColor: "rgba(230,0,18,.5)", background: "rgba(230,0,18,.10)" }}
                data-el="import-error"
              >
                <AlertCircle className="h-4 w-4 shrink-0 text-[var(--primary)]" />
                <span className="flex-1 py-2">{t("create.importFailed")}</span>
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="flex min-h-[44px] shrink-0 items-center rounded-full px-2.5 text-[12px] font-bold text-[var(--accent)]"
                >
                  {t("common.retry")}
                </button>
              </div>
            )}

            {/* Progress tubes — simulated generation, staged copy + progressbar semantics */}
            <div
              className="mt-4 flex h-[54px] items-end justify-between gap-2"
              role="progressbar"
              aria-label={t("create.generateSimulated")}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progress}
              aria-valuetext={`${progress}% · ${genStage}`}
              data-el="gen-progress"
            >
              {[0, 1, 2, 3, 4].map((i) => {
                const fill = genState === "idle" ? 6 : Math.max(6, Math.min(100, progress - i * 14));
                return (
                  <div key={i} className="relative h-full flex-1 overflow-hidden rounded-full border border-[var(--line)] bg-[var(--surface)]">
                    <div
                      className="absolute inset-x-0 bottom-0 rounded-full neon-decorative"
                      style={{
                        height: `${fill}%`,
                        background: "linear-gradient(180deg, var(--accent), var(--primary))",
                        boxShadow: "0 0 18px rgba(230,0,18,.5)",
                        transition: "height .3s ease-out",
                      }}
                    />
                  </div>
                );
              })}
            </div>
            <div className="mt-2 flex items-center justify-between gap-2 text-[12px] text-[var(--muted)]">
              <span className="flex min-w-0 items-center gap-1.5" data-el="gen-state">
                {genState === "generating" && <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" aria-hidden />}
                <span className="truncate">{genStateLabel}</span>
              </span>
              <span className="shrink-0 font-mono tabular-nums text-[var(--ink)]">{progress}%</span>
            </div>
          </div>

          {/* Chart preview */}
          {pending && chartPreview && (
            <div className="neon-decorative mt-3.5 animate-neon-rise rounded-[var(--r-card)] border border-[var(--line)] p-4 neon-panel" style={{ boxShadow: "var(--shadow)" }} data-el="chart-preview">
              <div className="flex items-center justify-between gap-2 text-[12px] text-[var(--muted)]">
                <span className="shrink-0 font-bold text-[var(--ink)]">{t("create.chartTitle")}</span>
                <span className="truncate tabular-nums">
                  {pending.bpm} BPM · 难度 {pending.difficulty} · {chartPreview.notes.length} 音符
                </span>
              </div>
              <div className="mt-3 grid h-[96px] gap-1.5" style={{ gridTemplateColumns: `repeat(${previewSlots}, 1fr)` }}>
                {previewLabels.map((k, lane) => (
                  <div key={`${k}-${lane}`} className="relative overflow-hidden rounded-xl border border-[var(--line)] bg-[var(--surface)]">
                    <div className="absolute inset-x-0 top-[6px] flex justify-center text-[9px] font-bold text-[var(--muted)]">{k}</div>
                    <div className="absolute inset-x-0 bottom-[12px] h-px bg-[var(--line)]" />
                    {previewNotes
                      .filter((n) => n.slot === lane)
                      .map((n, idx) => (
                        <span
                          key={idx}
                          className={
                            n.type === "hold"
                              ? "neon-decorative absolute left-1/2 w-2.5 -translate-x-1/2 rounded-[3px]"
                              : "neon-decorative absolute left-1/2 h-2.5 w-2.5 -translate-x-1/2 rounded-full"
                          }
                          style={{
                            height: n.type === "hold" ? `${Math.max(8, (n.durationMs / 6000) * 70 * 0.96)}%` : undefined,
                            background:
                              n.type === "hold"
                                ? "linear-gradient(180deg, rgba(255,201,64,.7), var(--primary))"
                                : "var(--grad)",
                            boxShadow: "0 0 10px rgba(230,0,18,.6)",
                            animation: `chart-note-fall ${PREVIEW_LOOP_MS}ms linear infinite`,
                            animationDelay: `${(-(n.timeMs % PREVIEW_LOOP_MS)).toFixed(0)}ms`,
                          }}
                        />
                      ))}
                  </div>
                ))}
              </div>

              {/* Title + template stepper */}
              <div className="relative mt-3">
                <input
                  ref={titleRef}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={t("create.titlePlaceholder")}
                  maxLength={TITLE_MAX}
                  aria-describedby="studio-title-count"
                  className="w-full rounded-[var(--r-input)] border border-[var(--line)] bg-black/35 py-3 pl-4 pr-16 text-[14px] text-[var(--ink)] outline-none placeholder:text-[var(--muted)] focus:border-[var(--primary)] focus:shadow-[0_0_0_3px_rgba(230,0,18,.18)]"
                  data-el="title-input"
                />
                <span
                  id="studio-title-count"
                  className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-[12px] tabular-nums text-[var(--muted)]"
                  data-el="title-count"
                >
                  {t("create.titleCount", { n: title.length })}
                </span>
              </div>
              {/* Template picker: 3 independent steps — mode → lanes (lane mode only) → note style.
                  Fixes the presentation players will see; they can't switch it after publishing. */}
              <p className="mt-4 text-[11px] tracking-[0.08em] text-[var(--muted)]">
                {t("create.templateLabel")}
              </p>
              <p className="sr-only" role="status" aria-live="polite" aria-atomic="true" data-el="step-announcement">
                {stepAnnouncement}
              </p>

              <StepHeading n={1} label={t("create.tplStepMode")} status="current" statusLabel={t("create.stepStateCurrent")} />
              <ChipScroller>
                {MODE_OPTIONS.map((opt) => (
                  <StepChip
                    key={opt.mode}
                    active={opt.mode === tplMode}
                    onClick={() => setTplMode(opt.mode)}
                    dataEl="studio-mode-chip"
                  >
                    {opt.glyph} {t(opt.nameKey)}
                  </StepChip>
                ))}
              </ChipScroller>

              <StepHeading
                n={2}
                label={t("create.tplStepLanes")}
                status={tplMode === "lane" ? "done" : "skipped"}
                statusLabel={t(tplMode === "lane" ? "create.stepStateDone" : "create.stepStateSkipped")}
              />
              {tplMode === "lane" && (
                <ChipScroller>
                  {LANE_OPTIONS.map((n) => (
                    <StepChip
                      key={n}
                      active={n === tplLanes}
                      onClick={() => setTplLanes(n)}
                      dataEl="studio-lanes-chip"
                    >
                      {t("create.tplLaneCount", { n })}
                    </StepChip>
                  ))}
                </ChipScroller>
              )}

              <StepHeading n={3} label={t("create.tplStepStyle")} status="done" statusLabel={t("create.stepStateDone")} />
              <ChipScroller>
                {STYLE_OPTIONS.map((opt) => (
                  <StepChip
                    key={opt.style}
                    active={opt.style === tplStyle}
                    onClick={() => setTplStyle(opt.style)}
                    dataEl="studio-style-chip"
                  >
                    {opt.glyph} {t(opt.nameKey)}
                  </StepChip>
                ))}
              </ChipScroller>
            </div>
          )}

          {/* Sticky action bar: pinned 12px above the bottom Tab bar, 56px tall, two 44px buttons. */}
          <div className="sticky z-20 mt-4" style={{ bottom: TAB_BAR_OFFSET }} data-el="studio-action-bar-wrap">
            {!pending && (
              <p
                id="studio-publish-hint"
                role="status"
                className="mb-1.5 text-center text-[12px] font-bold text-[var(--accent)]"
              >
                {t("create.needGenerate")}
              </p>
            )}
            <div
              className="flex h-[56px] items-center gap-2 rounded-full border px-1.5"
              style={{
                background: "rgba(28,28,31,.94)",
                borderColor: "var(--line)",
                boxShadow: "var(--shadow)",
                backdropFilter: "blur(18px)",
              }}
              data-el="studio-action-bar"
            >
              <button
                onClick={handlePreview}
                disabled={!pending}
                className="flex h-[44px] flex-1 items-center justify-center gap-2 rounded-full border border-[var(--line)] bg-[var(--chip-bg)] px-4 text-[13px] font-bold text-[var(--ink)] transition-colors duration-[260ms] ease-out disabled:opacity-50"
                data-el="preview-button"
              >
                <Play className="h-4 w-4" />
                {t("create.preview")}
              </button>
              <button
                onClick={() => void handlePublish()}
                disabled={!pending || publishing}
                aria-describedby={!pending ? "studio-publish-hint" : undefined}
                className="flex h-[44px] flex-1 items-center justify-center gap-2 rounded-full px-4 text-[13px] font-black text-white transition-transform duration-[260ms] ease-out active:scale-[.96] disabled:opacity-60"
                style={{ background: "var(--grad)", boxShadow: "0 8px 22px rgba(230,0,18,.3)" }}
                data-el="publish-button"
              >
                {publishing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Rocket className="h-4 w-4" />}
                {publishing ? t("create.publishing") : t("create.publish")}
              </button>
            </div>
          </div>
        </div>
      </div>

      {draftExitHref && (
        <DecisionSheet
          titleId="studio-draft-title"
          title={t("create.draftConfirm")}
          dismissLabel={t("common.cancel")}
          onDismiss={() => setDraftExitHref(null)}
        >
          <button
            type="button"
            onClick={discardDraftAndLeave}
            className="flex h-[44px] flex-1 items-center justify-center rounded-full border border-[var(--line)] bg-[var(--chip-bg)] px-4 text-[13px] font-bold text-[var(--muted)]"
          >
            {t("create.draftDiscard")}
          </button>
          <button
            type="button"
            onClick={keepDraftAndLeave}
            data-autofocus
            className="flex h-[44px] flex-1 items-center justify-center rounded-full px-4 text-[13px] font-black text-white"
            style={{ background: "var(--grad)" }}
          >
            {t("create.draftKeep")}
          </button>
        </DecisionSheet>
      )}

      {loginPanel && (
        <DecisionSheet
          titleId="studio-publish-login-title"
          title={t("create.publishLoginTitle")}
          description={t("create.publishLoginDesc")}
          dismissLabel={t("common.close")}
          onDismiss={() => setLoginPanel(false)}
        >
          <button
            type="button"
            onClick={() => setLoginPanel(false)}
            className="flex h-[44px] flex-1 items-center justify-center rounded-full border border-[var(--line)] bg-[var(--chip-bg)] px-4 text-[13px] font-bold text-[var(--muted)]"
          >
            {t("create.publishLoginLater")}
          </button>
          <button
            type="button"
            onClick={() => void handleLoginContinue()}
            data-autofocus
            disabled={loggingIn}
            className="flex h-[44px] flex-1 items-center justify-center gap-2 rounded-full px-4 text-[13px] font-black text-white disabled:opacity-60"
            style={{ background: "var(--grad)" }}
            data-el="publish-login-button"
          >
            {loggingIn && <Loader2 className="h-4 w-4 animate-spin" />}
            {t("common.signIn")}
          </button>
        </DecisionSheet>
      )}
    </div>
  );
}
