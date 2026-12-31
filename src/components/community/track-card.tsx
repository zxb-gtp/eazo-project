"use client";

import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Flag, Heart, Play, Sparkles } from "lucide-react";
import { mulberry32 } from "@/lib/game/rng";
import { CITY_SKYLINE, coverStyle } from "@/lib/game/cover";
import { templateById, templateName } from "@/lib/game/templates";
import type { TrackWithLike } from "@/lib/db/queries/tracks";

interface TrackCardProps {
  track: TrackWithLike;
  onLike: (id: string) => void;
  onPlay: (id: string) => void;
  onRemix: (id: string) => void;
  onReport: (id: string) => void;
}

const ACTION_BASE =
  "grid h-[52px] w-[52px] place-items-center rounded-[18px] border border-[rgba(230,0,18,.55)] bg-[rgba(28,28,31,.76)] backdrop-blur-xl transition-transform duration-300 active:scale-90";

export function TrackCard({ track, onLike, onPlay, onRemix, onReport }: TrackCardProps) {
  const { t } = useTranslation();
  const template = templateById(track.templateId);

  const waveBars = useMemo(() => {
    const rng = mulberry32((track.coverSeed >>> 0) * 31 + track.chartSeed);
    return Array.from({ length: 28 }, () => 8 + Math.round(rng() * 42));
  }, [track.coverSeed, track.chartSeed]);

  const tagKey =
    track.sourceType === "imported"
      ? "feed.imported"
      : track.audioSource === "local_synth"
        ? "feed.localSynth"
        : track.likesCount > 3000
          ? "feed.trending"
          : "feed.aiChartReady";

  return (
    <article
      className="relative h-full w-full snap-start overflow-hidden"
      style={{ background: "#141510" }}
      aria-label={`${track.title} · @${track.artist} · ${track.bpm} BPM · ${t("feed.difficulty", { n: track.difficulty })}`}
      data-el="track-card"
    >
      {/* Procedural cover（coverStyle 保留，叠 B 方向红色氛围层） */}
      <div className="absolute inset-0" style={coverStyle(track.coverSeed)} aria-hidden />
      <div className="absolute inset-0" style={CITY_SKYLINE} aria-hidden />
      <div
        aria-hidden
        className="absolute inset-0"
        style={{
          background: "linear-gradient(135deg, rgba(230,0,18,.42), rgba(12,12,14,.30) 60%, rgba(255,201,64,.06))",
        }}
      />
      <div
        aria-hidden
        className="absolute inset-0"
        style={{
          background:
            "linear-gradient(180deg, rgba(0,0,0,.06), rgba(0,0,0,.18) 50%, rgba(0,0,0,.88)), radial-gradient(circle at 50% 45%, transparent, rgba(0,0,0,.55) 74%)",
        }}
      />

      {/* 黑胶同心圆盘：12s / 圈，中心 seed 渐变标签复用 coverStyle */}
      <div
        aria-hidden
        className="vinyl-disc neon-decorative absolute right-[-84px] top-[92px] z-[1] h-[300px] w-[300px] rounded-full"
        style={{
          background:
            "repeating-radial-gradient(circle at 50% 50%, rgba(255,255,255,.08) 0 2px, transparent 2px 9px), radial-gradient(circle at 50% 50%, #1C1C1F 0 17%, #0C0C0E 18% 100%)",
          boxShadow: "0 0 60px rgba(230,0,18,.35)",
          opacity: 0.62,
        }}
      >
        <div
          className="absolute left-1/2 top-1/2 h-[86px] w-[86px] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-full border border-[rgba(255,255,255,.18)]"
          style={coverStyle(track.coverSeed)}
        >
          <div
            className="absolute inset-0"
            style={{ background: "linear-gradient(135deg, rgba(230,0,18,.72), rgba(255,77,94,.30))" }}
          />
          <div className="absolute left-1/2 top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#0C0C0E]" />
        </div>
      </div>

      {/* 波形 28 根：品牌红渐变 + 律动脉冲（装饰性，reduced-motion 降级） */}
      <div
        aria-hidden
        className="absolute bottom-[244px] left-[18px] right-[82px] z-[2] flex h-[58px] items-center gap-[4px] opacity-95"
      >
        {waveBars.map((h, i) => (
          <span
            key={i}
            className="neon-decorative flex-1 rounded-full"
            style={
              {
                height: `${h}px`,
                background: "var(--grad)",
                boxShadow: "0 0 10px rgba(230,0,18,.55)",
                transformOrigin: "bottom",
                animation: "neon-beat 320ms ease-in-out infinite",
                animationDelay: `${-i * 0.07}s`,
              } as React.CSSProperties
            }
          />
        ))}
      </div>

      {/* Copy */}
      <div className="relative z-[2] min-w-0 p-[72px_74px_102px_20px]">
        <span
          className="inline-flex rounded-full px-[10px] py-[7px] text-[11px] font-black tracking-[0.08em] text-[#0C0C0E]"
          style={{ background: "#FFC940", boxShadow: "0 0 24px rgba(255,201,64,.35)" }}
        >
          {t(tagKey)}
        </span>
        <h1
          className="mt-3 text-[30px] font-bold leading-[1.02] tracking-[-1px] text-[var(--neon-ink)] neon-glow-pink"
          data-el="track-title"
        >
          {track.title}
        </h1>
        <p className="mt-3 text-[13px] leading-snug text-[var(--neon-muted)]">
          @{track.artist} · {t("feed.bpm", { bpm: track.bpm })} · {t("feed.difficulty", { n: track.difficulty })}
        </p>
        <div className="mt-3.5 flex flex-wrap gap-2">
          {track.tags.map((tag) => (
            <span
              key={tag}
              className="rounded-full border border-[var(--line)] bg-[rgba(255,255,255,.06)] px-[10px] py-[7px] text-[12px] text-[var(--ink)] backdrop-blur-xl"
            >
              {tag}
            </span>
          ))}
        </div>
      </div>

      {/* Action rail：黑底红描边，播放实心红，点赞实心红心 */}
      <div className="absolute bottom-[104px] right-3 z-[4] grid gap-3">
        <button
          onClick={() => onLike(track.id)}
          className={`${ACTION_BASE} ${track.liked ? "text-[var(--like)]" : "text-[var(--ink)]"}`}
          style={{ boxShadow: track.liked ? "0 0 30px rgba(230,0,18,.4)" : "0 0 22px rgba(230,0,18,.13)" }}
          aria-pressed={track.liked}
          aria-label={`${t("feed.likes")} ${track.likesCount}`}
          data-el="track-like"
        >
          <Heart className="h-5 w-5" fill={track.liked ? "var(--like)" : "none"} aria-hidden />
          <small className="mt-0.5 block text-[10px] tabular-nums text-[var(--neon-muted)]">
            {track.likesCount >= 1000
              ? `${(track.likesCount / 1000).toFixed(1)}k`
              : String(track.likesCount)}
          </small>
        </button>
        <button
          onClick={() => onPlay(track.id)}
          className={`${ACTION_BASE} border-transparent text-white`}
          style={{ background: "#E60012", boxShadow: "0 0 30px rgba(230,0,18,.45)" }}
          aria-label={t("feed.play")}
          data-el="track-play"
        >
          <Play className="h-5 w-5 fill-current" aria-hidden />
          <small className="mt-0.5 block text-[10px] text-white/90">{t("feed.play")}</small>
        </button>
        <button
          onClick={() => onRemix(track.id)}
          className={`${ACTION_BASE} text-[var(--ink)]`}
          style={{ boxShadow: "0 0 22px rgba(230,0,18,.13)" }}
          aria-label={t("feed.remix")}
          data-el="track-remix"
        >
          <Sparkles className="h-5 w-5" aria-hidden />
          <small className="mt-0.5 block text-[10px] text-[var(--neon-muted)]">{t("feed.remix")}</small>
        </button>
        <button
          onClick={() => onReport(track.id)}
          className={`${ACTION_BASE} border-[var(--line)] text-[var(--neon-muted)]`}
          style={{ boxShadow: "none" }}
          aria-label={t("report.entry")}
          data-el="track-report"
        >
          <Flag className="h-[18px] w-[18px]" aria-hidden />
          <small className="mt-0.5 block text-[10px] text-[var(--neon-muted)]">{t("report.entry")}</small>
        </button>
      </div>

      {/* fixed template hint — 对比度提升到 --neon-muted 级 */}
      <div className="absolute bottom-[108px] left-4 z-[3] flex items-center gap-1.5" aria-hidden>
        <span className="text-[13px]">{template.glyph}</span>
        {template.mode === "lane" ? (
          template.keyLabels.map((k) => (
            <span key={k} className="rounded-md border border-[var(--line)] bg-black/30 px-1.5 py-0.5 text-[9px] font-bold text-[var(--neon-muted)]">
              {k}
            </span>
          ))
        ) : (
          <span className="rounded-md border border-[var(--line)] bg-black/30 px-1.5 py-0.5 text-[9px] font-bold text-[var(--neon-muted)]">
            {templateName(t, template)}
          </span>
        )}
      </div>
    </article>
  );
}
