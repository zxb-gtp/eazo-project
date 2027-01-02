import { and, desc, eq } from "drizzle-orm";
import { db } from "../client";
import { moderationLogs, type ModerationLog } from "../schema/moderation-logs";
import { trackReports, type TrackReport } from "../schema/track-reports";
import { tracks, type Track } from "../schema/tracks";
import {
  moderationPatchFor,
  normalizeModerationNote,
  type ModerationAction,
  type ModerationLogAction,
  type ReportReason,
  type ReportStatus,
} from "@/lib/moderation/moderation";

export interface TrackReportRow extends TrackReport {
  track: {
    id: string;
    title: string | null;
    artist: string | null;
    status: string | null;
    hiddenReason: string | null;
  };
}

/**
 * Records a user report for a track. Idempotent per (reporter, track) thanks
 * to the unique index; a duplicate submission returns the existing row with
 * `duplicate: true` instead of failing.
 */
export async function createTrackReport(input: {
  trackId: string;
  reporterId: string;
  reason: ReportReason;
  detail: string | null;
}): Promise<{ report: TrackReport; duplicate: boolean }> {
  // Defense-in-depth: reports are only accepted for publicly visible tracks.
  // Never allow inserting report rows against private or moderated-hidden tracks.
  const [visibleTrack] = await db
    .select({ id: tracks.id })
    .from(tracks)
    .where(and(eq(tracks.id, input.trackId), eq(tracks.status, "visible")))
    .limit(1);
  if (!visibleTrack) throw new Error("track_not_found");

  const inserted = await db
    .insert(trackReports)
    .values({
      trackId: input.trackId,
      reporterId: input.reporterId,
      reason: input.reason,
      detail: input.detail,
    })
    .onConflictDoNothing({ target: [trackReports.reporterId, trackReports.trackId] })
    .returning();
  if (inserted[0]) return { report: inserted[0], duplicate: false };

  const existing = await db
    .select()
    .from(trackReports)
    .where(
      and(eq(trackReports.reporterId, input.reporterId), eq(trackReports.trackId, input.trackId))
    )
    .limit(1);
  if (!existing[0]) throw new Error("report_conflict_without_row");
  return { report: existing[0], duplicate: true };
}

/** Internal moderation inbox, newest first. */
export async function listTrackReports(opts: {
  status?: ReportStatus | "all";
  limit?: number;
} = {}): Promise<TrackReportRow[]> {
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 100);
  const where =
    opts.status && opts.status !== "all" ? eq(trackReports.status, opts.status) : undefined;
  const rows = await db
    .select({
      report: trackReports,
      trackTitle: tracks.title,
      trackArtist: tracks.artist,
      trackStatus: tracks.status,
      trackHiddenReason: tracks.hiddenReason,
    })
    .from(trackReports)
    .leftJoin(tracks, eq(trackReports.trackId, tracks.id))
    .where(where)
    .orderBy(desc(trackReports.createdAt))
    .limit(limit);

  return rows.map((row) => ({
    ...row.report,
    track: {
      id: row.report.trackId,
      title: row.trackTitle,
      artist: row.trackArtist,
      status: row.trackStatus,
      hiddenReason: row.trackHiddenReason ?? null,
    },
  }));
}

/**
 * Soft-deletes (hides) or restores a track inside one transaction and appends
 * an audit row to moderation_logs. Hiding also marks every open report on the
 * track as `actioned` so the moderation inbox reflects what was handled.
 */
export async function applyTrackModeration(input: {
  trackId: string;
  action: ModerationAction;
  actorId: string;
  note?: string | null;
}): Promise<{ track: Track; log: ModerationLog; updatedReports: number } | null> {
  return db.transaction(async (tx) => {
    const found = await tx.select().from(tracks).where(eq(tracks.id, input.trackId)).limit(1);
    if (!found[0]) return null;

    const now = new Date();
    const patch = moderationPatchFor(input.action, now, input.note ?? null);
    const updated = await tx
      .update(tracks)
      .set(patch)
      .where(eq(tracks.id, input.trackId))
      .returning();

    let updatedReports = 0;
    if (input.action === "hide") {
      const rows = await tx
        .update(trackReports)
        .set({ status: "actioned", handledAt: now, handledBy: input.actorId })
        .where(and(eq(trackReports.trackId, input.trackId), eq(trackReports.status, "open")))
        .returning({ id: trackReports.id });
      updatedReports = rows.length;
    }

    const logAction: ModerationLogAction =
      input.action === "hide" ? "track_hidden" : "track_restored";
    const logs = await tx
      .insert(moderationLogs)
      .values({
        trackId: input.trackId,
        action: logAction,
        actorId: input.actorId,
        note: normalizeModerationNote(input.note ?? null),
      })
      .returning();

    return { track: updated[0], log: logs[0], updatedReports };
  });
}

/** Internal audit trail (处置记录), newest first. Retention is ≥ 60 days. */
export async function listModerationLogs(opts: {
  trackId?: string;
  limit?: number;
} = {}): Promise<ModerationLog[]> {
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 100);
  return db
    .select()
    .from(moderationLogs)
    .where(opts.trackId ? eq(moderationLogs.trackId, opts.trackId) : undefined)
    .orderBy(desc(moderationLogs.createdAt))
    .limit(limit);
}
