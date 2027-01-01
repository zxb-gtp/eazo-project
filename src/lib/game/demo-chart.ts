/**
 * Pure chart, key-mapping, layout and scoring logic from the reference Demo's rhythm stage.
 * Music is synthesized live via Web Audio (see demo-audio.ts) — no audio file loading delay.
 */

import { mulberry32 } from "@/lib/game/rng";
import { clamp } from "@/lib/ui/demo-format";
import type { DemoChartMode, DemoNoteStyle } from "@/lib/tracks/demo-track";

export const DEMO_DURATION = 24;
export const MAX_DELAY = 0.2;
export const WIN = { perfect: 0.055, great: 0.12, good: 0.2 } as const;

export const LANE_KEYS: Record<number, string[]> = {
  4: ["KeyD", "KeyF", "KeyJ", "KeyK"],
  6: ["KeyS", "KeyD", "KeyF", "KeyJ", "KeyK", "KeyL"],
  8: ["KeyA", "KeyS", "KeyD", "KeyF", "KeyJ", "KeyK", "KeyL", "Semicolon"],
};
export const RING_KEYS = [
  "KeyQ", "KeyW", "KeyE", "KeyR", "KeyT", "KeyY", "KeyU", "KeyI", "KeyO", "KeyP", "BracketLeft", "BracketRight",
];
export const KEY_LABEL: Record<string, string> = {
  KeyA: "A", KeyS: "S", KeyD: "D", KeyF: "F", KeyJ: "J", KeyK: "K", KeyL: "L", Semicolon: ";",
  KeyQ: "Q", KeyW: "W", KeyE: "E", KeyR: "R", KeyT: "T", KeyY: "Y", KeyU: "U", KeyI: "I", KeyO: "O", KeyP: "P",
  BracketLeft: "[", BracketRight: "]",
};
export const NOTE_COLORS = [
  "#FFC857", "#8FB6C2", "#FF7A45", "#E9E4CE", "#E8A83B", "#A8CBCF",
  "#D98B6A", "#7FA6C9", "#C9B07A", "#6FA8A0", "#FFE4A6", "#9CCBD6",
];

export interface ChartTrackLike {
  mode: DemoChartMode;
  lanes: number;
  bpm: number;
  difficulty: number;
  noteStyle: DemoNoteStyle;
  chartSeed: number;
}

export interface DemoNote {
  time: number;
  lane: number;
  hold: boolean;
  holdEnd: number;
  hit: boolean;
  missed: boolean;
  activeHold: boolean;
}

export interface DemoEffect {
  lane: number;
  t0: number;
  judge: "perfect" | "great" | "good" | "miss" | "tap";
}

export interface ActiveHold {
  note: DemoNote;
  lane: number;
  end: number;
  nextTick: number;
}

export interface DemoStats {
  score: number;
  combo: number;
  maxCombo: number;
  perfect: number;
  great: number;
  good: number;
  miss: number;
}

export interface DemoResult {
  rank: "S" | "A" | "B" | "C" | "D";
  accuracy: number;
  score: number;
  stats: DemoStats;
}

export interface LaneLayout {
  type: "lane";
  lanes: number;
  laneW: number;
  totalW: number;
  left: number;
  topY: number;
  hitY: number;
  travel: number;
}

export interface RadialLayout {
  type: "radial";
  count: number;
  cx: number;
  cy: number;
  outerR: number;
  hitR: number;
  travel: number;
}

export type DemoLayout = LaneLayout | RadialLayout;

export function emptyStats(): DemoStats {
  return { score: 0, combo: 0, maxCombo: 0, perfect: 0, great: 0, good: 0, miss: 0 };
}

export function buildDemoChart(track: ChartTrackLike): DemoNote[] {
  const rng = mulberry32(((Number(track.chartSeed) || 1) * 7919 + 13) >>> 0);
  const beat = 60 / track.bpm;
  const step = beat / 2;
  const lanes = track.mode === "lane" ? track.lanes || 4 : track.mode === "trackless" ? 8 : 12;
  const diff = track.difficulty || 6;
  const density = clamp(0.3 + diff * 0.05, 0.26, 0.86);
  const start = 2.9;
  const end = DEMO_DURATION - 1.9;
  const notes: DemoNote[] = [];
  let t = start;
  let lastLane = -1;
  while (t < end) {
    if (rng() < density) {
      const doubleChance = diff >= 7 ? 0.16 : 0.04;
      const count = rng() < doubleChance ? 2 : 1;
      for (let k = 0; k < count; k++) {
        let lane = Math.floor(rng() * lanes);
        if (lane === lastLane) lane = (lane + 1 + Math.floor(rng() * Math.max(1, lanes - 1))) % lanes;
        lastLane = lane;
        const isHold = track.noteStyle !== "dot" && rng() < (track.noteStyle === "hold" ? 0.26 : 0.14);
        const holdLen = Math.min(beat * 1.2, 1.25);
        notes.push({
          time: t + k * 0.015,
          lane,
          hold: isHold,
          holdEnd: isHold ? t + holdLen : 0,
          hit: false,
          missed: false,
          activeHold: false,
        });
      }
    }
    t += step;
  }
  if (notes.length < 16) {
    let ft = start;
    let guard = 0;
    while (notes.length < 16 && ft < end && guard < 100) {
      notes.push({ time: ft, lane: Math.floor(rng() * lanes), hold: false, holdEnd: 0, hit: false, missed: false, activeHold: false });
      ft += Math.max(beat * 0.75, 0.45);
      guard++;
    }
    notes.sort((a, b) => a.time - b.time);
  }
  return notes;
}

export function buildKeyMap(track: Pick<ChartTrackLike, "mode" | "lanes">): Record<string, number> {
  const map: Record<string, number> = {};
  let codes: string[];
  if (track.mode === "lane") codes = LANE_KEYS[track.lanes] || LANE_KEYS[4];
  else if (track.mode === "trackless") codes = LANE_KEYS[8];
  else codes = RING_KEYS;
  codes.forEach((code, i) => {
    map[code] = i;
  });
  return map;
}

export function trackKeyCodes(track: Pick<ChartTrackLike, "mode" | "lanes">): string[] {
  if (track.mode === "lane") return LANE_KEYS[track.lanes] || LANE_KEYS[4];
  if (track.mode === "trackless") return LANE_KEYS[8];
  return RING_KEYS;
}

export function computeLayout(W: number, H: number, track: ChartTrackLike): DemoLayout {
  if (track.mode === "lane") {
    const lanes = track.lanes || 4;
    const laneW = Math.min(86, (W - 20) / lanes);
    const totalW = laneW * lanes;
    const left = (W - totalW) / 2;
    const hitY = Math.round(H - 96);
    return { type: "lane", lanes, laneW, totalW, left, topY: 60, hitY, travel: 1.68 };
  }
  const count = track.mode === "trackless" ? 8 : 12;
  const cx = W / 2;
  const cy = H * 0.5 + 4;
  const outerR = Math.min(W * 0.45, H * 0.37);
  const hitR = outerR * 0.46;
  return { type: "radial", count, cx, cy, outerR, hitR, travel: 1.68 };
}

export function getAccuracy(s: DemoStats): number {
  const judged = s.perfect + s.great + s.good + s.miss;
  if (!judged) return 100;
  return clamp(((s.perfect + s.great * 0.7 + s.good * 0.3) / judged) * 100, 0, 100);
}

export function rankForAccuracy(accuracy: number): DemoResult["rank"] {
  if (accuracy >= 95) return "S";
  if (accuracy >= 88) return "A";
  if (accuracy >= 78) return "B";
  if (accuracy >= 65) return "C";
  return "D";
}
