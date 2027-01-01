/** Formatting, cover palette and small pure helpers matching the reference Demo. */

import { mulberry32 } from "@/lib/game/rng";

export const COVER_MARKS = ["N", "M", "X", "Z", "K", "V"] as const;

export function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

/** 10000 -> 1万, 1000 -> 1k (exact Demo formatNum). */
export function formatNum(n: number): string {
  const value = Number.isFinite(n) ? n : 0;
  if (value >= 10000) return (value / 10000).toFixed(1).replace(/\.0$/, "") + "万";
  if (value >= 1000) return (value / 1000).toFixed(1).replace(/\.0$/, "") + "k";
  return String(Math.round(value));
}

export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.round((ms || 0) / 1000));
  return String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
}

export function formatClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
}

export function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function coverVariant(coverSeed: number): { cv: number; mark: string } {
  const cv = (((Number(coverSeed) || 0) % 6) + 6) % 6;
  return { cv, mark: COVER_MARKS[cv] };
}

/** 13 waveform bar heights (percent) — exact Demo waveBars(seed). */
export function waveBars(seed: number): number[] {
  const rng = mulberry32(((Number(seed) || 1) * 9973 + 17) | 0);
  const bars: number[] = [];
  for (let i = 0; i < 13; i++) bars.push(18 + Math.round(rng() * 82));
  return bars;
}

export function diffBucket(d: number): "low" | "mid" | "high" {
  return d <= 4 ? "low" : d <= 8 ? "mid" : "high";
}

export function bpmBucket(b: number): "low" | "mid" | "high" {
  return b <= 105 ? "low" : b <= 125 ? "mid" : "high";
}
