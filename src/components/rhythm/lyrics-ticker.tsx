"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { findActiveLyricIndex, type TimedLyricLike } from "@/lib/music/lyrics";

const TICKER_CSS = `
.rg-lyric-line{animation:rg-lyric-in .22s ease-out 1 both}
@keyframes rg-lyric-in{from{opacity:.35;transform:translateY(3px)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.rg-lyric-line{animation:none!important}}
`;

/**
 * Shows the timed lyric line matching the engine's current song time.
 * Reads time via rAF (same clock as the notes) and only re-renders when the
 * active line changes, so it never drives per-frame React renders.
 */
export function LyricsTicker({
  lines,
  getTimeMs,
  active,
}: {
  lines: readonly TimedLyricLike[];
  getTimeMs: () => number;
  active: boolean;
}) {
  const { t } = useTranslation();
  const [index, setIndex] = useState(-1);
  const getTimeRef = useRef(getTimeMs);

  useEffect(() => {
    getTimeRef.current = getTimeMs;
  }, [getTimeMs]);

  useEffect(() => {
    if (!active || lines.length === 0) return;
    let raf = 0;
    let last = Number.NaN;
    const tick = () => {
      const next = findActiveLyricIndex(lines, getTimeRef.current());
      if (next !== last) {
        last = next;
        setIndex(next);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [active, lines]);

  if (!active || lines.length === 0) return null;
  const line = index >= 0 ? (lines[index] as TimedLyricLike & { text?: string }) : undefined;
  if (!line || typeof line.text !== "string") return null;

  return (
    <div
      className="pointer-events-none absolute left-1/2 top-[calc(var(--eazo-safe-area-top)+84px)] z-[5] w-[62%] -translate-x-1/2 text-center"
      data-el="lyrics-ticker"
      aria-label={t("play.lyricsLabel", { defaultValue: "歌词" })}
    >
      <style>{TICKER_CSS}</style>
      <p
        key={index}
        className="rg-lyric-line truncate text-[13px] font-bold leading-tight text-white"
        style={{ textShadow: "0 1px 10px rgba(0,0,0,.85)" }}
      >
        {line.text}
      </p>
    </div>
  );
}
