import { mulberry32, int, pick, type Rng } from "./rng";
import { CHART_LEAD_MS } from "./constants";

export type ChartMode = "lane" | "trackless" | "ring";
export type NoteStyle = "dot" | "hold" | "mixed";
export type NoteType = "tap" | "hold";

export interface ChartNote {
  /** Abstract position slot: lane index (lane) / spoke index (trackless) / sector index (ring). */
  slot: number;
  /** Absolute song time (ms) when the note should be hit. */
  timeMs: number;
  type: NoteType;
  /** Hold length in ms; 0 for taps. */
  durationMs: number;
}

export interface Chart {
  notes: ChartNote[];
  durationMs: number;
  bpm: number;
  difficulty: number;
  mode: ChartMode;
  /** Lane count for lane mode, 0 otherwise. */
  lanes: number;
  noteStyle: NoteStyle;
}

export const DEFAULT_SONG_MS = 48_000;
/** Slot capacity per non-lane mode. */
const MODE_SLOTS: Record<Exclude<ChartMode, "lane">, number> = { trackless: 8, ring: 12 };

function clampInt(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, Math.round(v)));
}

/**
 * Deterministically generates a chart from (bpm, difficulty, seed, template).
 * The same inputs always produce the same chart, so every client replays
 * identically across all presentation modes.
 */
export function generateChart(
  bpmRaw: number,
  difficultyRaw: number,
  seed: number,
  mode: ChartMode,
  lanesRaw: number,
  noteStyle: NoteStyle,
  durationMsRaw: number = DEFAULT_SONG_MS
): Chart {
  const songMs = Number.isFinite(durationMsRaw)
    ? Math.min(600_000, Math.max(10_000, Math.round(durationMsRaw)))
    : DEFAULT_SONG_MS;
  const lanes = mode === "lane" ? clampInt(lanesRaw || 4, 4, 8) : 0;
  const capacity = mode === "lane" ? lanes : MODE_SLOTS[mode];
  const bpm = clampInt(bpmRaw, 60, 220);
  const difficulty = clampInt(difficultyRaw, 1, 12);
  const styleBits = noteStyle === "dot" ? 1 : noteStyle === "hold" ? 2 : 3;
  const modeBits = mode === "lane" ? lanes * 7919 : mode === "ring" ? 104729 : 1299709;
  const rng = mulberry32((seed * 2654435761 + bpm * 17 + difficulty * 101 + modeBits + styleBits * 131071) >>> 0);

  const beatMs = 60_000 / bpm;
  const lastBeat = Math.floor(songMs / beatMs) - 2;
  // First beat eligible for a note: keeps CHART_LEAD_MS of pure silence up
  // front so the very first note is still traveling (never at/past the hit
  // line) the instant playback begins — no jump-cut into gameplay.
  const firstBeat = Math.max(2, Math.ceil(CHART_LEAD_MS / beatMs));

  const notes: ChartNote[] = [];
  const lastAt = new Array<number>(capacity).fill(-1); // beat index of last note per slot
  const busyUntil = new Array<number>(capacity).fill(0); // ms until which a slot is occupied (holds)

  const holdProb = noteStyle === "hold" ? 0.42 : noteStyle === "mixed" ? 0.15 : 0;
  let holdsPlaced = 0;
  const holdCap = Math.max(3, Math.floor((60 + difficulty * 55) / 7));

  const placeNote = (beat: number, slot: number, type: NoteType) => {
    if (beat < firstBeat || beat > lastBeat) return;
    const timeMs = Math.round(beat * beatMs);
    if (timeMs < busyUntil[slot]) return;
    if (lastAt[slot] === beat || lastAt[slot] === beat - 1) return;
    lastAt[slot] = beat;

    if (type === "hold") {
      const beats = pick(rng, [1, 1.5, 2, 1, 0.5, 1.5]);
      const durMs = Math.round(beats * beatMs);
      busyUntil[slot] = timeMs + durMs + 150;
      notes.push({ slot, timeMs, type: "hold", durationMs: durMs });
      holdsPlaced += 1;
    } else {
      notes.push({ slot, timeMs, type: "tap", durationMs: 0 });
    }
  };

  const quarterProb = Math.min(0.88, 0.5 + difficulty * 0.035);
  const eighthProb = difficulty >= 5 ? Math.min(0.6, (difficulty - 4) * 0.07) : 0;
  const doubleProb = difficulty >= 5 ? Math.min(0.45, (difficulty - 4) * 0.045) : 0;

  const laneWeights =
    mode === "lane"
      ? difficulty >= 8 && lanes === 4
        ? [0.28, 0.24, 0.24, 0.24]
        : Array.from({ length: lanes }, (_, i) => 1 / (1 + Math.abs(i - (lanes - 1) / 2) * 0.35))
      : null;

  const pickSlot = (): number => {
    if (laneWeights) {
      const total = laneWeights.reduce((a, b) => a + b, 0);
      let roll = rng() * total;
      for (let i = 0; i < lanes; i++) {
        roll -= laneWeights[i];
        if (roll <= 0) return i;
      }
      return lanes - 1;
    }
    return int(rng, 0, capacity - 1);
  };

  for (let beat = 0; beat <= lastBeat; beat++) {
    // quiet intro until firstBeat (see CHART_LEAD_MS)
    if (beat < firstBeat) continue;

    const slot = pickSlot();
    if (rng() < quarterProb) {
      const isHold = holdProb > 0 && holdsPlaced < holdCap && rng() < holdProb;
      placeNote(beat, slot, isHold ? "hold" : "tap");
      if (mode === "lane" && rng() < doubleProb) {
        let other = pickSlot();
        let guard = 0;
        while (other === slot && guard++ < 8) other = pickSlot();
        if (other !== slot) {
          const otherHold = holdProb > 0 && holdsPlaced < holdCap && rng() < holdProb * 0.5;
          placeNote(beat, other, otherHold ? "hold" : "tap");
        }
      }
    }
    if (eighthProb > 0 && rng() < eighthProb) {
      placeNote(beat + 0.5, pickSlot(), "tap");
    }
  }

  notes.sort((a, b) => a.timeMs - b.timeMs);

  // cap total notes so extreme seeds stay playable
  const cap = 60 + difficulty * 55;
  const trimmed = notes.length > cap ? notes.slice(0, cap) : notes;
  const finalMs = trimmed.length ? Math.max(...trimmed.map((n) => n.timeMs)) + 1600 : songMs;

  return { notes: trimmed, durationMs: Math.min(songMs, finalMs), bpm, difficulty, mode, lanes, noteStyle };
}

/** Small human-readable difficulty descriptor used by the UI. */
export function difficultyLabel(d: number): string {
  if (d <= 3) return "轻快";
  if (d <= 6) return "律动";
  if (d <= 9) return "炽热";
  return "狂飙";
}

export { pick, type Rng };
