"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { auth, memory } from "@eazo/sdk";
import { useEazo } from "@eazo/sdk/react";
import { Upload, Play, Rocket, Loader2 } from "lucide-react";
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
  const genTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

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
        toast.success(t("create.detected", { bpm }));
      } catch {
        toast.error(t("feed.loadFailed"));
      } finally {
        setImporting(false);
      }
    },
    [t]
  );

  const tplId = templateIdFor(tplMode, tplMode === "lane" ? tplLanes : 0, tplStyle);
  const activeTemplate = templateById(tplId);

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

  const handlePublish = useCallback(async () => {
    if (!pending) return;
    const finalTitle = title.trim();
    if (!finalTitle) {
      toast.info(t("create.needTitle"));
      return;
    }
    if (!user) {
      toast.info(t("create.signInHint"));
      try {
        await auth.login();
      } catch {
        return;
      }
    }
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
      router.push("/");
      void track;
    } catch {
      toast.error(t("feed.loadFailed"));
    } finally {
      setPublishing(false);
    }
  }, [pending, title, user, t, router, tplId, activeTemplate]);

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

  return (
    <div
      className="h-full overflow-y-auto"
      style={{
        background:
          "radial-gradient(circle at 80% 18%, rgba(255,43,214,.2), transparent 28%), radial-gradient(circle at 10% 50%, rgba(25,247,255,.16), transparent 30%), var(--neon-bg)",
      }}
      data-el="create-studio"
    >
      <div className="min-h-full px-4 pb-[calc(86px+env(safe-area-inset-bottom))] pt-[max(76px,var(--eazo-safe-area-top))]">
        <h2 className="text-[38px] font-black leading-[0.94] tracking-[-1.4px] text-[var(--neon-ink)]">
          {t("create.title").split("\n").map((line, i) => (
            <span key={i} className="block">
              {line}
            </span>
          ))}
        </h2>
        <p className="mt-3 max-w-[300px] text-[13px] leading-snug text-[var(--neon-muted)]">
          {t("create.subtitle")}
        </p>

        {remixOf && (
          <div className="mt-4 flex items-center gap-2 rounded-2xl border border-[var(--neon-line)] bg-white/5 px-3 py-2.5 text-[12px] text-[var(--neon-muted)]">
            <span className="h-2 w-2 rounded-full" style={{ background: "var(--neon-pink)", boxShadow: "0 0 12px var(--neon-pink)" }} />
            Remix：{remixOf.title} · {remixOf.bpm} BPM
          </div>
        )}

        {/* Neon studio card */}
        <div className="mt-5 rounded-[28px] border border-[var(--neon-line)] p-4 neon-panel" data-el="studio-card">
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={t("create.promptPlaceholder")}
            rows={4}
            className="w-full resize-none rounded-[22px] border border-[rgba(25,247,255,.24)] bg-black/45 p-4 text-[15px] text-[var(--neon-ink)] outline-none transition-shadow focus:shadow-[0_0_0_4px_rgba(25,247,255,.14),0_0_26px_rgba(25,247,255,.2)]"
            data-el="prompt-input"
          />
          <div className="mt-3 flex gap-2.5">
            <button
              onClick={() => fileRef.current?.click()}
              disabled={importing || genState === "generating"}
              className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-full border border-[var(--neon-line)] bg-black/40 px-4 text-[13px] font-bold text-[var(--neon-muted)] transition-colors hover:text-[var(--neon-ink)] disabled:opacity-50"
              data-el="import-button"
            >
              {importing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
              {t("create.import")}
            </button>
            <button
              onClick={handleGenerate}
              disabled={genState === "generating"}
              className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-full px-4 text-[13px] font-black text-[#020207] disabled:opacity-60"
              style={{
                background: "linear-gradient(135deg, var(--neon-cyan), var(--neon-pink))",
                boxShadow: "0 0 28px rgba(25,247,255,.32)",
              }}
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
            <p className="mt-2.5 text-[12px] text-[var(--neon-muted)]">
              {t("create.importedName", { name: importName })} · {t("create.importHint")}
            </p>
          )}

          {/* Neon tubes */}
          <div className="mt-4 flex h-[54px] items-end justify-between gap-2" aria-hidden>
            {[0, 1, 2, 3, 4].map((i) => {
              const fill = genState === "idle" ? 6 : Math.max(6, Math.min(100, progress - i * 14));
              return (
                <div key={i} className="relative h-full flex-1 overflow-hidden rounded-full border border-white/10 bg-black/40">
                  <div
                    className="absolute inset-x-0 bottom-0 rounded-full"
                    style={{
                      height: `${fill}%`,
                      background: "linear-gradient(180deg, var(--neon-cyan), var(--neon-pink))",
                      boxShadow: "0 0 18px rgba(25,247,255,.6)",
                      transition: "height .3s ease",
                    }}
                  />
                </div>
              );
            })}
          </div>
          <div className="mt-2 flex justify-between text-[12px] text-[var(--neon-muted)]">
            <span data-el="gen-state">
              {genState === "idle" && t("create.standby")}
              {genState === "generating" && t("create.generating")}
              {genState === "done" && t("create.done")}
            </span>
            <span className="font-mono text-[var(--neon-ink)]">{progress}%</span>
          </div>
        </div>

        {/* Chart preview */}
        {pending && chartPreview && (
          <div className="mt-3.5 animate-neon-rise rounded-[28px] border border-[var(--neon-line)] p-4 neon-panel" data-el="chart-preview">
            <div className="flex items-center justify-between text-[12px] text-[var(--neon-muted)]">
              <span className="font-bold text-[var(--neon-ink)]">{t("create.chartTitle")}</span>
              <span>
                {pending.bpm} BPM · 难度 {pending.difficulty} · {chartPreview.notes.length} 音符
              </span>
            </div>
            <div className="mt-3 grid h-[96px] gap-1.5" style={{ gridTemplateColumns: `repeat(${previewSlots}, 1fr)` }}>
              {previewLabels.map((k, lane) => (
                <div key={`${k}-${lane}`} className="relative overflow-hidden rounded-xl border border-white/10 bg-black/35">
                  <div className="absolute inset-x-0 top-[6px] flex justify-center text-[9px] font-bold text-white/30">{k}</div>
                  <div className="absolute inset-x-0 bottom-[12px] h-px bg-white/20" />
                  {previewNotes
                    .filter((n) => n.slot === lane)
                    .map((n, idx) => (
                      <span
                        key={idx}
                        className={
                          n.type === "hold"
                            ? "absolute left-1/2 w-2.5 -translate-x-1/2 rounded-[3px]"
                            : "absolute left-1/2 h-2.5 w-2.5 -translate-x-1/2 rounded-full"
                        }
                        style={{
                          height: n.type === "hold" ? `${Math.max(8, (n.durationMs / 6000) * 70 * 0.96)}%` : undefined,
                          background:
                            n.type === "hold"
                              ? "linear-gradient(180deg, rgba(255,43,214,.55), rgba(25,247,255,.9))"
                              : "linear-gradient(135deg, var(--neon-cyan), var(--neon-pink))",
                          boxShadow: "0 0 10px rgba(25,247,255,.8)",
                          animation: `chart-note-fall ${PREVIEW_LOOP_MS}ms linear infinite`,
                          animationDelay: `${(-(n.timeMs % PREVIEW_LOOP_MS)).toFixed(0)}ms`,
                        }}
                      />
                    ))}
                </div>
              ))}
            </div>

            {/* Title + actions */}
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t("create.titlePlaceholder")}
              maxLength={40}
              className="mt-3 w-full rounded-2xl border border-[var(--neon-line)] bg-black/40 px-4 py-3 text-[14px] text-[var(--neon-ink)] outline-none placeholder:text-white/30 focus:border-[rgba(25,247,255,.5)]"
              data-el="title-input"
            />
            {/* Template picker: 3 independent steps — mode → lanes (lane mode only) → note style.
                Fixes the presentation players will see; they can't switch it after publishing. */}
            <p className="mt-3 text-[10px] tracking-[0.2em] text-[var(--neon-muted)]">
              {t("create.templateLabel")}
            </p>

            <p className="mt-2.5 text-[10px] font-bold text-[var(--neon-muted)]">{t("create.tplStepMode")}</p>
            <div className="mt-1.5 flex gap-1.5 overflow-x-auto pb-1 scrollbar-none">
              {MODE_OPTIONS.map((opt) => {
                const active = opt.mode === tplMode;
                return (
                  <button
                    key={opt.mode}
                    onClick={() => setTplMode(opt.mode)}
                    className="shrink-0 rounded-full border px-2.5 py-1.5 text-[10px] font-bold transition-all"
                    style={
                      active
                        ? {
                            borderColor: "rgba(25,247,255,.7)",
                            color: "var(--neon-cyan)",
                            boxShadow: "0 0 12px rgba(25,247,255,.22)",
                            background: "rgba(25,247,255,.08)",
                          }
                        : { borderColor: "rgba(255,255,255,.14)", color: "var(--neon-muted)" }
                    }
                    data-el="studio-mode-chip"
                  >
                    {opt.glyph} {t(opt.nameKey)}
                  </button>
                );
              })}
            </div>

            {tplMode === "lane" && (
              <>
                <p className="mt-2.5 text-[10px] font-bold text-[var(--neon-muted)]">{t("create.tplStepLanes")}</p>
                <div className="mt-1.5 flex gap-1.5 overflow-x-auto pb-1 scrollbar-none">
                  {LANE_OPTIONS.map((n) => {
                    const active = n === tplLanes;
                    return (
                      <button
                        key={n}
                        onClick={() => setTplLanes(n)}
                        className="shrink-0 rounded-full border px-2.5 py-1.5 text-[10px] font-bold transition-all"
                        style={
                          active
                            ? {
                                borderColor: "rgba(25,247,255,.7)",
                                color: "var(--neon-cyan)",
                                boxShadow: "0 0 12px rgba(25,247,255,.22)",
                                background: "rgba(25,247,255,.08)",
                              }
                            : { borderColor: "rgba(255,255,255,.14)", color: "var(--neon-muted)" }
                        }
                        data-el="studio-lanes-chip"
                      >
                        {t("create.tplLaneCount", { n })}
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            <p className="mt-2.5 text-[10px] font-bold text-[var(--neon-muted)]">{t("create.tplStepStyle")}</p>
            <div className="mt-1.5 flex gap-1.5 overflow-x-auto pb-1 scrollbar-none">
              {STYLE_OPTIONS.map((opt) => {
                const active = opt.style === tplStyle;
                return (
                  <button
                    key={opt.style}
                    onClick={() => setTplStyle(opt.style)}
                    className="shrink-0 rounded-full border px-2.5 py-1.5 text-[10px] font-bold transition-all"
                    style={
                      active
                        ? {
                            borderColor: "rgba(25,247,255,.7)",
                            color: "var(--neon-cyan)",
                            boxShadow: "0 0 12px rgba(25,247,255,.22)",
                            background: "rgba(25,247,255,.08)",
                          }
                        : { borderColor: "rgba(255,255,255,.14)", color: "var(--neon-muted)" }
                    }
                    data-el="studio-style-chip"
                  >
                    {opt.glyph} {t(opt.nameKey)}
                  </button>
                );
              })}
            </div>
            <div className="mt-3 flex gap-2.5">
              <button
                onClick={handlePreview}
                className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-full border border-[var(--neon-line)] bg-black/40 px-4 text-[13px] font-bold text-[var(--neon-ink)]"
                data-el="preview-button"
              >
                <Play className="h-4 w-4" />
                {t("create.preview")}
              </button>
              <button
                onClick={() => void handlePublish()}
                disabled={publishing}
                className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-full px-4 text-[13px] font-black text-[#020207] disabled:opacity-60"
                style={{
                  background: "linear-gradient(135deg, var(--neon-yellow), var(--neon-pink))",
                  boxShadow: "0 0 28px rgba(239,197,34,.35)",
                }}
                data-el="publish-button"
              >
                {publishing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Rocket className="h-4 w-4" />}
                {publishing ? t("create.publishing") : t("create.publish")}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
