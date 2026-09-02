"use client";

import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Heart, Play, Sparkles } from "lucide-react";
import { mulberry32 } from "@/lib/game/rng";
import { CITY_SKYLINE, coverStyle } from "@/lib/game/cover";
import { templateById, templateName } from "@/lib/game/templates";
import type { TrackWithLike } from "@/lib/db/queries/tracks";

interface TrackCardProps {
  track: TrackWithLike;
  onLike: (id: string) => void;
  onPlay: (id: string) => void;
  onRemix: (id: string) => void;
}

export function TrackCard({ track, onLike, onPlay, onRemix }: TrackCardProps) {
  const { t } = useTranslation();
  const template = templateById(track.templateId);

  const waveBars = useMemo(() => {
    const rng = mulberry32((track.coverSeed >>> 0) * 31 + track.chartSeed);
    return Array.from({ length: 28 }, () => 8 + Math.round(rng() * 42));
  }, [track.coverSeed, track.chartSeed]);

  const tagKey =
    track.sourceType === "imported"
      ? "feed.imported"
      : track.likesCount > 3000
        ? "feed.trending"
        : "feed.aiChartReady";

  return (
    <article
      className="relative h-full w-full snap-start overflow-hidden"
      style={{ background: "#141510" }}
      data-el="track-card"
    >
      {/* Procedural neon cover */}
      <div className="absolute inset-0" style={coverStyle(track.coverSeed)} aria-hidden />
      <div className="absolute inset-0" style={CITY_SKYLINE} aria-hidden />
      <div
        aria-hidden
        className="absolute inset-0"
        style={{
          background:
            "linear-gradient(180deg, rgba(0,0,0,.06), rgba(0,0,0,.18) 50%, rgba(0,0,0,.88)), radial-gradient(circle at 50% 45%, transparent, rgba(0,0,0,.55) 74%)",
        }}
      />

      {/* Waveform */}
      <div
        aria-hidden
        className="absolute bottom-[244px] left-[18px] right-[82px] flex h-[58px] items-center gap-[4px] opacity-85"
      >
        {waveBars.map((h, i) => (
          <span
            key={i}
            className="flex-1 rounded-full"
            style={
              {
                height: `${h}px`,
                background: "linear-gradient(var(--neon-cyan), var(--neon-pink))",
                boxShadow: "0 0 12px rgba(25,247,255,.8)",
                animation: `neon-beat .75s ease-in-out infinite`,
                animationDelay: `${-i * 0.07}s`,
                ["--h" as string]: h,
              } as React.CSSProperties
            }
          />
        ))}
      </div>

      {/* Copy */}
      <div className="relative z-[2] min-w-0 p-[72px_74px_102px_20px]">
        <span
          className="inline-flex rounded-full px-[10px] py-[7px] text-[11px] font-black tracking-[0.08em] text-[#050509]"
          style={{ background: "var(--neon-yellow)", boxShadow: "0 0 24px rgba(239,197,34,.45)" }}
        >
          {t(tagKey)}
        </span>
        <h1
          className="mt-3 text-[35px] font-black leading-[0.96] tracking-[-1.4px] text-[var(--neon-ink)] neon-glow-pink"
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
              className="rounded-full border border-white/20 bg-black/35 px-[10px] py-[7px] text-[12px] backdrop-blur-xl"
            >
              {tag}
            </span>
          ))}
        </div>
      </div>

      {/* Action rail */}
      <div className="absolute bottom-[104px] right-3 z-[4] grid gap-3">
        <button
          onClick={() => onLike(track.id)}
          className="grid h-[52px] w-[52px] place-items-center rounded-[18px] border border-white/15 bg-[rgba(8,10,18,.54)] text-[var(--neon-ink)] backdrop-blur-xl transition-transform active:scale-90"
          style={
            track.liked
              ? { background: "linear-gradient(160deg, rgba(255,43,214,.7), rgba(25,247,255,.35))", boxShadow: "0 0 30px rgba(255,43,214,.4)" }
              : { boxShadow: "0 0 22px rgba(25,247,255,.13)" }
          }
          aria-pressed={track.liked}
          data-el="track-like"
        >
          <Heart className="h-5 w-5" fill={track.liked ? "currentColor" : "none"} aria-hidden />
          <small className="mt-0.5 block text-[10px] text-[var(--neon-muted)]">
            {(track.likesCount / 1000).toFixed(1)}k
          </small>
        </button>
        <button
          onClick={() => onPlay(track.id)}
          className="grid h-[52px] w-[52px] place-items-center rounded-[18px] border border-white/15 text-[#fff] backdrop-blur-xl transition-transform active:scale-90"
          style={{
            background: "linear-gradient(160deg, rgba(255,43,214,.7), rgba(25,247,255,.35))",
            boxShadow: "0 0 30px rgba(255,43,214,.4)",
          }}
          data-el="track-play"
        >
          <Play className="h-5 w-5 fill-current" aria-hidden />
          <small className="mt-0.5 block text-[10px] text-[var(--neon-muted)]">{t("feed.play")}</small>
        </button>
        <button
          onClick={() => onRemix(track.id)}
          className="grid h-[52px] w-[52px] place-items-center rounded-[18px] border border-white/15 bg-[rgba(8,10,18,.54)] text-[var(--neon-ink)] backdrop-blur-xl transition-transform active:scale-90"
          style={{ boxShadow: "0 0 22px rgba(25,247,255,.13)" }}
          data-el="track-remix"
        >
          <Sparkles className="h-5 w-5" aria-hidden />
          <small className="mt-0.5 block text-[10px] text-[var(--neon-muted)]">{t("feed.remix")}</small>
        </button>
      </div>

      {/* fixed template hint — matches this track's assigned presentation */}
      <div className="absolute bottom-[108px] left-4 flex items-center gap-1.5" aria-hidden>
        <span className="text-[13px]">{template.glyph}</span>
        {template.mode === "lane" ? (
          template.keyLabels.map((k) => (
            <span key={k} className="rounded-md border border-white/10 bg-black/30 px-1.5 py-0.5 text-[9px] font-bold text-white/40">
              {k}
            </span>
          ))
        ) : (
          <span className="rounded-md border border-white/10 bg-black/30 px-1.5 py-0.5 text-[9px] font-bold text-white/40">
            {templateName(t, template)}
          </span>
        )}
      </div>
    </article>
  );
}
