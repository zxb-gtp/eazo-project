/** Shared timing constants used by both chart generation and rendering. */

/** Time (ms) a note takes to travel from spawn to the hit line/ring. */
export const TRAVEL_MS = 900;

/**
 * Minimum song time (ms) before the first note may appear. Must exceed
 * TRAVEL_MS with a safety margin so no note is already mid-flight (or
 * worse, already at the hit line) the instant playback starts — otherwise
 * high-BPM charts feel like they "jump" straight into gameplay.
 */
export const CHART_LEAD_MS = TRAVEL_MS + 220;
