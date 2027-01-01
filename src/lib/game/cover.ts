import type { CSSProperties } from "react";

export interface CoverPalette {
  from: string;
  to: string;
  deep: string;
  glowRgb: string;
}

/** Curated Midnight Neon cover palettes — deterministic per coverSeed. */
export const COVER_PALETTES: readonly CoverPalette[] = [
  { from: "#ff3d9a", to: "#8b5cf6", deep: "#2a1048", glowRgb: "255,61,154" },
  { from: "#2de2e6", to: "#6366f1", deep: "#0c2440", glowRgb: "45,226,230" },
  { from: "#ffb547", to: "#ff3d9a", deep: "#3a122e", glowRgb: "255,159,90" },
  { from: "#8b5cf6", to: "#2de2e6", deep: "#191346", glowRgb: "139,92,246" },
  { from: "#f43f5e", to: "#8b5cf6", deep: "#310f35", glowRgb: "244,63,94" },
  { from: "#2de2e6", to: "#3b82f6", deep: "#0a213b", glowRgb: "56,189,248" },
];

export type CoverPattern = "grid" | "rings" | "bars" | "beams";

export function coverPalette(seed: number): CoverPalette {
  return COVER_PALETTES[(Math.abs(Math.trunc(seed)) >>> 0) % COVER_PALETTES.length];
}

export function coverPattern(seed: number): CoverPattern {
  const patterns: CoverPattern[] = ["grid", "rings", "bars", "beams"];
  return patterns[(Math.abs(Math.trunc(seed)) >>> 2) % patterns.length];
}

/** Ambient halo color derived from the cover palette (cover-tinted glow). */
export function coverGlow(seed: number, alpha = 0.32): string {
  return `rgba(${coverPalette(seed).glowRgb},${alpha})`;
}

/**
 * Deterministic procedural cover art: every track with the same coverSeed
 * gets the same neon gradient composition. Purely CSS — no image assets needed.
 */
export function coverStyle(seed: number): CSSProperties {
  const s = Math.abs(Math.trunc(seed)) >>> 0;
  const p = coverPalette(s);
  const cx = 22 + (s % 36);
  const cy = 16 + ((s >>> 3) % 24);
  const px = 62 + ((s >>> 5) % 26);
  const py = 56 + ((s >>> 7) % 26);
  return {
    background: `radial-gradient(circle at ${cx}% ${cy}%, rgba(255,255,255,.26), transparent 34%),
      radial-gradient(circle at ${px}% ${py}%, ${p.to}cc, transparent 58%),
      linear-gradient(135deg, ${p.from} 0%, ${p.deep} 78%, #0b081c 100%)`,
  } as CSSProperties;
}

/** City skyline silhouette layer, shared across covers. */
export const CITY_SKYLINE: CSSProperties = {
  position: "absolute",
  inset: "28% -12% 0",
  opacity: 0.72,
  background:
    "repeating-linear-gradient(90deg, transparent 0 18px, rgba(214,208,189,.16) 19px 20px, transparent 21px 50px)",
  clipPath:
    "polygon(0 100%,0 72%,7% 72%,7% 45%,15% 45%,15% 64%,22% 64%,22% 35%,32% 35%,32% 56%,41% 56%,41% 26%,54% 26%,54% 61%,63% 61%,63% 40%,74% 40%,74% 66%,85% 66%,85% 31%,95% 31%,95% 100%)",
} as CSSProperties;
