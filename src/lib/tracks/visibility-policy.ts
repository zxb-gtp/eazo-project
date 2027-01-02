/**
 * Pure visibility & permission rules for track status lifecycle:
 * - `visible`: public plaza feed, playable by anyone, public comments/reports/likes.
 * - `private`: unlisted ("未公开"), owner-only detail/comments-read/likes/preview;
 *   never appears in public feed or MCP tools; never accepts public comments.
 * - `hidden`: moderation takedown; owner may inspect in detail but cannot toggle status back;
 *   no likes/comments/reports.
 */

export interface TrackStatusSubject {
  status: string;
  userId: string;
}

export function isTrackOwner(
  track: Pick<TrackStatusSubject, "userId">,
  viewerId?: string | null
): boolean {
  return Boolean(viewerId && track.userId === viewerId);
}

export function canReadTrackDetail(
  track: TrackStatusSubject,
  viewerId?: string | null
): boolean {
  if (track.status === "visible") return true;
  return isTrackOwner(track, viewerId);
}

export function canLikeTrack(
  track: TrackStatusSubject,
  viewerId?: string | null
): boolean {
  if (!viewerId) return false;
  if (track.status === "visible") return true;
  if (track.status === "private") return isTrackOwner(track, viewerId);
  return false;
}

export function canPreviewTrack(
  track: TrackStatusSubject,
  viewerId?: string | null
): boolean {
  return track.status !== "hidden" && isTrackOwner(track, viewerId);
}

export function canReadTrackComments(
  track: TrackStatusSubject,
  viewerId?: string | null
): boolean {
  if (track.status === "visible") return true;
  if (track.status === "private") return isTrackOwner(track, viewerId);
  return false;
}

export type CreateCommentPermission =
  | { ok: true }
  | { ok: false; code: string; httpStatus: number };

export function createCommentPermission(
  track: TrackStatusSubject,
  viewerId: string
): CreateCommentPermission {
  if (track.status === "visible") return { ok: true };
  if (track.status === "private" && isTrackOwner(track, viewerId)) {
    return { ok: false, code: "track_private", httpStatus: 403 };
  }
  return { ok: false, code: "track_not_found", httpStatus: 404 };
}

export function canReportTrack(track: Pick<TrackStatusSubject, "status">): boolean {
  return track.status === "visible";
}
