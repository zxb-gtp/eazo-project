"use client";

import type { CSSProperties, KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@/utils/utils";
import { coverVariant, waveBars } from "@/lib/ui/demo-format";
import { sourceMetaKind, type DemoAudioSource } from "@/lib/tracks/demo-track";

interface TrackCoverProps {
  coverSeed: number;
  chartSeed?: number | null;
  coverUrl?: string | null;
  mark?: string;
  className?: string;
  style?: CSSProperties;
  id?: string;
  role?: string;
  tabIndex?: number;
  ariaLabel?: string;
  title?: string;
  dataEl?: string;
  dataAction?: string;
  dataId?: string;
  onClick?: () => void;
  onKeyDown?: (e: KeyboardEvent<HTMLDivElement>) => void;
}

/**
 * Demo coverHTML markup (same DOM tags/classes). When a real coverUrl exists, paint it
 * onto the native .cover container background and hide only the occluding placeholder
 * glyphs (orb, scan, mark); no extra wrapper or UI block is introduced.
 */
export function TrackCover({
  coverSeed,
  chartSeed,
  coverUrl,
  mark: markProp,
  className,
  style,
  id,
  role,
  tabIndex,
  ariaLabel,
  title,
  dataEl,
  dataAction,
  dataId,
  onClick,
  onKeyDown,
}: TrackCoverProps) {
  const { cv, mark: defaultMark } = coverVariant(coverSeed);
  const mark = markProp || defaultMark;
  const bars = waveBars(chartSeed || cv + 1);
  const coverStyle: CSSProperties | undefined = coverUrl
    ? {
        ...style,
        backgroundImage: `url("${coverUrl}")`,
        backgroundSize: "cover",
        backgroundPosition: "center",
        backgroundRepeat: "no-repeat",
      }
    : style;
  const hiddenWhenCovered: CSSProperties | undefined = coverUrl ? { display: "none" } : undefined;
  return (
    <div
      className={cn("cover", className, `cv-${cv}`)}
      style={coverStyle}
      id={id}
      role={role}
      tabIndex={tabIndex}
      aria-label={ariaLabel}
      title={title}
      data-el={dataEl}
      data-action={dataAction}
      data-id={dataId}
      onClick={onClick}
      onKeyDown={onKeyDown}
    >
      <span className="cover-grid"></span>
      <span className="cover-orb" style={hiddenWhenCovered}></span>
      <span className="cover-scan" style={hiddenWhenCovered}></span>
      <span className="cover-mark" style={hiddenWhenCovered}>{mark}</span>
      <span className="cover-wave">
        {bars.map((h, i) => (
          <i key={i} style={{ height: `${h}%` } as CSSProperties}></i>
        ))}
      </span>
    </div>
  );
}

export function SourceBadge({
  audioSource,
  className,
  style,
  label,
}: {
  audioSource: DemoAudioSource;
  className?: string;
  style?: CSSProperties;
  label?: string;
}) {
  const { t } = useTranslation();
  const kind = sourceMetaKind(audioSource);
  const text =
    label ??
    (kind === "ai" ? t("feed.badgeAi") : kind === "local" ? t("feed.badgeLocal") : t("feed.badgeImported"));
  return (
    <span className={cn("badge", kind, className)} style={style}>
      {text}
    </span>
  );
}
