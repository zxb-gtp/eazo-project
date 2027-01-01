import type { DemoChartMode, DemoNoteStyle } from "@/lib/tracks/demo-track";
import { type DemoNote } from "@/lib/game/demo-chart";
import { mulberry32 } from "@/lib/game/rng";

export interface SyncedChartInput {
  bpm: number;
  /** Seconds of a beat grid anchor inside the ORIGINAL song (not necessarily 0). */
  phaseSec: number;
  /** Original-song second where this playable window starts. */
  windowStartSec: number;
  /** Playable window duration in seconds. */
  durationSec: number;
  mode: DemoChartMode;
  lanes: number;
  difficulty: number;
  noteStyle: DemoNoteStyle;
  chartSeed: number;
}

export interface SyncedChartResult {
  notes: DemoNote[];
  bpm: number;
  phaseSec: number;
  windowStartSec: number;
  durationSec: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Generates a deterministic chart whose notes align with the REAL beat grid of the source song.
 * Every note's original-song timestamp `windowStartSec + note.time` lies on the phase-locked 8th-note grid
 * (`phaseSec + k * beat / 2`), so playing the real track produces true beat-synchronized notes.
 */
export function generateSyncedChart(input: SyncedChartInput): SyncedChartResult {
  const bpm = clamp(Number(input.bpm) || 120, 60, 200);
  const durationSec = Math.max(3, Number(input.durationSec) || 24);
  const phaseSec = Number.isFinite(input.phaseSec) ? input.phaseSec : 0;
  const windowStartSec = Math.max(0, Number(input.windowStartSec) || 0);
  const beat = 60 / bpm;
  const eighth = beat / 2;
  const lanes = input.mode === "lane" ? input.lanes || 4 : input.mode === "trackless" ? 8 : 12;
  const diff = clamp(Number(input.difficulty) || 6, 1, 10);
  const density = clamp(0.3 + diff * 0.05, 0.28, 0.85);
  const seedNum = (Number(input.chartSeed) || 1) >>> 0;
  const rng = mulberry32((seedNum * 7919 + Math.round(bpm * 100) + 13) >>> 0);

  const startRel = Math.min(2.4, Math.max(0.8, durationSec * 0.1));
  const endRel = Math.max(startRel + 1, durationSec - Math.min(1.6, durationSec * 0.08));

  // First eighth-grid index k such that windowStartSec + phase-adjusted grid time >= windowStartSec + startRel.
  const firstK = Math.ceil((windowStartSec + startRel - phaseSec) / eighth);
  const lastK = Math.floor((windowStartSec + endRel - phaseSec) / eighth);

  const notes: DemoNote[] = [];
  let lastLane = -1;
  const pushNote = (k: number) => {
    const songT = phaseSec + k * eighth;
    const t = Math.round((songT - windowStartSec) * 1000) / 1000;
    if (t < 0.3 || t > durationSec - 0.4) return;
    const doubleChance = diff >= 7 ? 0.14 : 0.03;
    const count = rng() < doubleChance && lanes >= 4 ? 2 : 1;
    const usedLanes = new Set<number>();
    for (let j = 0; j < count; j++) {
      let lane = Math.floor(rng() * lanes);
      let guard = 0;
      while ((lane === lastLane || usedLanes.has(lane)) && guard < 8) {
        lane = (lane + 1 + Math.floor(rng() * Math.max(1, lanes - 1))) % lanes;
        guard++;
      }
      usedLanes.add(lane);
      lastLane = lane;
      const isHold = input.noteStyle !== "dot" && j === 0 && rng() < (input.noteStyle === "hold" ? 0.24 : 0.12);
      const holdLen = Math.min(beat * 1.2, 1.25, Math.max(0.2, durationSec - 0.3 - t));
      notes.push({
        time: t,
        lane,
        hold: isHold,
        holdEnd: isHold ? Math.round((t + holdLen) * 1000) / 1000 : 0,
        hit: false,
        missed: false,
        activeHold: false,
      });
    }
  };

  for (let k = firstK; k <= lastK; k++) {
    if (rng() < density) pushNote(k);
  }

  // Ensure sparse/short tracks still have a playable minimum note count on exact grid slots.
  const minNotes = Math.min(16, Math.max(8, Math.floor((endRel - startRel) / Math.max(0.25, beat))));
  if (notes.length < minNotes) {
    const totalSlots = Math.max(1, lastK - firstK + 1);
    const stride = Math.max(1, Math.floor(totalSlots / (minNotes - notes.length + 1)));
    for (let k = firstK + Math.floor(stride / 2); k <= lastK && notes.length < minNotes; k += stride) {
      if (notes.some((n) => Math.abs(n.time - (phaseSec + k * eighth - windowStartSec)) < 0.01)) continue;
      const t = Math.round((phaseSec + k * eighth - windowStartSec) * 1000) / 1000;
      if (t < 0.3 || t > durationSec - 0.4) continue;
      const lane = Math.floor(rng() * lanes);
      notes.push({ time: t, lane, hold: false, holdEnd: 0, hit: false, missed: false, activeHold: false });
    }
  }

  notes.sort((a, b) => a.time - b.time || a.lane - b.lane);
  return { notes, bpm, phaseSec, windowStartSec, durationSec };
}
