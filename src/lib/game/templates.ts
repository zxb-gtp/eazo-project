import { generateChart, type Chart, type ChartMode, type NoteStyle } from "./chart";

/**
 * Play templates: the presentation mode of a chart (lanes / trackless /
 * ring) plus its lane count and note style (dots / holds / mixed).
 * The same (bpm, difficulty, seed) yields a different but fully
 * deterministic chart per template, so any replay is reproducible.
 *
 * Templates are generated from three independent, creator-picked axes
 * (mode → lane count if applicable → note style), not hand-authored one
 * by one, so every combination is always valid and in sync.
 */
export interface GameTemplate {
  id: string;
  mode: ChartMode;
  /** Lane count for lane mode (0 otherwise). */
  lanes: number;
  noteStyle: NoteStyle;
  /** Short glyph shown on the template card / HUD badge. */
  glyph: string;
  /** Keyboard keys mapped to slots (lane index / ring quadrant). */
  keys: string[];
  keyLabels: string[];
}

/** Step 1 — presentation mode the player will see. */
export const MODE_OPTIONS: { mode: ChartMode; glyph: string; nameKey: string; descKey: string }[] = [
  { mode: "lane", glyph: "▮▮", nameKey: "create.tplMode.lane", descKey: "create.tplModeDesc.lane" },
  { mode: "trackless", glyph: "✦", nameKey: "create.tplMode.trackless", descKey: "create.tplModeDesc.trackless" },
  { mode: "ring", glyph: "◎", nameKey: "create.tplMode.ring", descKey: "create.tplModeDesc.ring" },
];

/** Step 2 — lane count, only relevant when mode === "lane". */
export const LANE_OPTIONS = [4, 6, 8] as const;

/** Step 3 — note / particle style, applies to every mode. */
export const STYLE_OPTIONS: { style: NoteStyle; glyph: string; nameKey: string; descKey: string }[] = [
  { style: "dot", glyph: "●", nameKey: "create.tplStyle.dot", descKey: "create.tplStyleDesc.dot" },
  { style: "hold", glyph: "▬", nameKey: "create.tplStyle.hold", descKey: "create.tplStyleDesc.hold" },
  { style: "mixed", glyph: "◆", nameKey: "create.tplStyle.mixed", descKey: "create.tplStyleDesc.mixed" },
];

const LANE_KEY_SETS: Record<number, { keys: string[]; labels: string[] }> = {
  4: { keys: ["d", "f", "j", "k"], labels: ["D", "F", "J", "K"] },
  6: { keys: ["s", "d", "f", "j", "k", "l"], labels: ["S", "D", "F", "J", "K", "L"] },
  8: { keys: ["a", "s", "d", "f", "j", "k", "l", ";"], labels: ["A", "S", "D", "F", "J", "K", "L", ";"] },
};

/** Deterministic id for a (mode, lanes, style) combination. */
export function templateIdFor(mode: ChartMode, lanes: number, noteStyle: NoteStyle): string {
  return mode === "lane" ? `lane${lanes}-${noteStyle}` : `${mode}-${noteStyle}`;
}

function buildTemplates(): GameTemplate[] {
  const list: GameTemplate[] = [];
  for (const { mode, glyph } of MODE_OPTIONS) {
    if (mode === "lane") {
      for (const lanes of LANE_OPTIONS) {
        for (const { style } of STYLE_OPTIONS) {
          const keySet = LANE_KEY_SETS[lanes];
          list.push({
            id: templateIdFor(mode, lanes, style),
            mode,
            lanes,
            noteStyle: style,
            glyph,
            keys: keySet.keys,
            keyLabels: keySet.labels,
          });
        }
      }
    } else {
      for (const { style } of STYLE_OPTIONS) {
        list.push({
          id: templateIdFor(mode, 0, style),
          mode,
          lanes: 0,
          noteStyle: style,
          glyph,
          keys: ["d", "f", "j", "k"],
          keyLabels: ["D", "F", "J", "K"],
        });
      }
    }
  }
  return list;
}

export const GAME_TEMPLATES: GameTemplate[] = buildTemplates();

export const DEFAULT_TEMPLATE_ID = templateIdFor("lane", 4, "dot");

/** Old flat-chip ids from before the 3-step picker, kept resolvable for tracks published earlier. */
const LEGACY_TEMPLATE_ALIASES: Record<string, string> = {
  "lane6-mix": templateIdFor("lane", 6, "mixed"),
  trackless: templateIdFor("trackless", 0, "dot"),
  ring: templateIdFor("ring", 0, "mixed"),
};

export function templateById(id: string | null | undefined): GameTemplate {
  const resolvedId = (id && LEGACY_TEMPLATE_ALIASES[id]) || id;
  return GAME_TEMPLATES.find((t) => t.id === resolvedId) ?? GAME_TEMPLATES[0];
}

/** Mode used for tracks with an unknown/missing template id (templateById fallback). */
export const FALLBACK_TEMPLATE_MODE: ChartMode = GAME_TEMPLATES[0].mode;

/**
 * Every template id (current templates + legacy aliases) that resolves to
 * `mode` through `templateById`. Used by the server-side feed `mode` filter so
 * SQL matches the client/chart lookup semantics.
 */
export function templateIdsForMode(mode: ChartMode): string[] {
  const ids = GAME_TEMPLATES.filter((t) => t.mode === mode).map((t) => t.id);
  for (const [alias, target] of Object.entries(LEGACY_TEMPLATE_ALIASES)) {
    if (templateById(target).mode === mode) ids.push(alias);
  }
  return ids;
}

export function isValidTemplateId(id: string): boolean {
  return GAME_TEMPLATES.some((t) => t.id === id) || id in LEGACY_TEMPLATE_ALIASES;
}

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** Composed display name, e.g. "4轨 · 圆点" / "无轨 · 混合". */
export function templateName(t: Translate, tpl: GameTemplate): string {
  const style = STYLE_OPTIONS.find((s) => s.style === tpl.noteStyle);
  const styleName = t(style?.nameKey ?? "create.tplStyle.dot");
  if (tpl.mode === "lane") {
    return t("create.tplLaneName", { n: tpl.lanes, style: styleName });
  }
  const modeOpt = MODE_OPTIONS.find((m) => m.mode === tpl.mode);
  const modeName = t(modeOpt?.nameKey ?? "create.tplMode.lane");
  return `${modeName} · ${styleName}`;
}

/** Composed short description for the fixed-template badge. */
export function templateDesc(t: Translate, tpl: GameTemplate): string {
  const modeOpt = MODE_OPTIONS.find((m) => m.mode === tpl.mode);
  const style = STYLE_OPTIONS.find((s) => s.style === tpl.noteStyle);
  const modeDesc = t(modeOpt?.descKey ?? "create.tplModeDesc.lane");
  const styleDesc = t(style?.descKey ?? "create.tplStyleDesc.dot");
  return `${modeDesc} · ${styleDesc}`;
}

/** Deterministic chart for a track under a given template. */
export function chartForTemplate(
  track: { bpm: number; difficulty: number; chartSeed: number; audioDurationMs?: number | null },
  tpl: GameTemplate
): Chart {
  return generateChart(
    track.bpm,
    track.difficulty,
    track.chartSeed,
    tpl.mode,
    tpl.lanes,
    tpl.noteStyle,
    track.audioDurationMs ?? undefined
  );
}
