/**
 * Content-moderation primitives shared by the public report route, the
 * internal takedown routes and the UI. Pure functions only so they can be
 * unit-tested without a database.
 */

export const REPORT_REASONS = [
  "sexual",
  "violence",
  "hate",
  "illegal",
  "copyright",
  "privacy",
  "spam",
  "other",
] as const;

export type ReportReason = (typeof REPORT_REASONS)[number];

export const REPORT_DETAIL_MAX_LENGTH = 500;
export const MODERATION_NOTE_MAX_LENGTH = 500;

export const TRACK_STATUSES = ["visible", "hidden"] as const;
export type TrackStatus = (typeof TRACK_STATUSES)[number];

export const REPORT_STATUSES = ["open", "actioned", "dismissed"] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

export const MODERATION_ACTIONS = ["hide", "restore"] as const;
export type ModerationAction = (typeof MODERATION_ACTIONS)[number];

export const MODERATION_LOG_ACTIONS = [
  "track_hidden",
  "track_restored",
  "report_dismissed",
] as const;
export type ModerationLogAction = (typeof MODERATION_LOG_ACTIONS)[number];

export function isReportReason(value: unknown): value is ReportReason {
  return typeof value === "string" && (REPORT_REASONS as readonly string[]).includes(value);
}

export function isModerationAction(value: unknown): value is ModerationAction {
  return typeof value === "string" && (MODERATION_ACTIONS as readonly string[]).includes(value);
}

export function isReportStatus(value: unknown): value is ReportStatus {
  return typeof value === "string" && (REPORT_STATUSES as readonly string[]).includes(value);
}

export type ParsedReport = { reason: ReportReason; detail: string | null };

export type ReportParseResult =
  | { ok: true; value: ParsedReport }
  | { ok: false; error: "invalid_reason" | "invalid_detail" | "detail_too_long" };

/**
 * Validates an untrusted report payload. `detail` is optional; whitespace-only
 * text collapses to null and overly long text is rejected (never truncated
 * silently, so the reporter knows their note was not stored in full).
 */
export function parseReportInput(input: unknown): ReportParseResult {
  if (typeof input !== "object" || input === null) {
    return { ok: false, error: "invalid_reason" };
  }
  const { reason, detail } = input as { reason?: unknown; detail?: unknown };
  if (!isReportReason(reason)) return { ok: false, error: "invalid_reason" };
  if (detail === undefined || detail === null) {
    return { ok: true, value: { reason, detail: null } };
  }
  if (typeof detail !== "string") return { ok: false, error: "invalid_detail" };
  const trimmed = detail.trim();
  if (trimmed.length > REPORT_DETAIL_MAX_LENGTH) {
    return { ok: false, error: "detail_too_long" };
  }
  return { ok: true, value: { reason, detail: trimmed.length > 0 ? trimmed : null } };
}

export type TrackModerationPatch =
  | { status: "hidden"; hiddenAt: Date; hiddenReason: string | null }
  | { status: "visible"; hiddenAt: null; hiddenReason: null };

/** Trims an operator note and caps it at 500 chars; blank notes become null. */
export function normalizeModerationNote(note?: string | null): string | null {
  const trimmed = (note ?? "").trim();
  return trimmed.length > 0 ? trimmed.slice(0, MODERATION_NOTE_MAX_LENGTH) : null;
}

/**
 * Columns to write on `tracks` for an internal hide/restore action. Hiding is
 * a soft delete: the row stays (so the creator still sees it and reports /
 * moderation logs keep pointing at it) but public reads filter it out.
 */
export function moderationPatchFor(
  action: ModerationAction,
  now: Date,
  note?: string | null
): TrackModerationPatch {
  if (action === "restore") {
    return { status: "visible", hiddenAt: null, hiddenReason: null };
  }
  return {
    status: "hidden",
    hiddenAt: now,
    hiddenReason: normalizeModerationNote(note),
  };
}

/** Public listings, playback, likes and MCP reads only expose visible tracks. */
export function isPubliclyVisible(track: { status?: string | null }): boolean {
  return (track.status ?? "visible") === "visible";
}
