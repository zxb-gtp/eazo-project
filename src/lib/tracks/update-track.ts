import { z } from "zod";

export const TRACK_TITLE_MAX_CHARS = 40;

export const updateTrackSchema = z
  .object({
    title: z.string().trim().min(1).max(TRACK_TITLE_MAX_CHARS).optional(),
    visibility: z.enum(["private", "visible"]).optional(),
  })
  .strict()
  .refine((d) => d.title !== undefined || d.visibility !== undefined);

export type UpdateTrackInput = z.infer<typeof updateTrackSchema>;

export interface TrackForUpdateCheck {
  userId: string;
  status: string;
  previewedAt: Date | string | null;
}

export type TrackUpdateDecision =
  | { ok: true; status: string }
  | { ok: false; status: number; error: string };

/**
 * Pure authorization & state-machine decision for PATCH /api/tracks/[id].
 * SQL writes repeat these guards atomically in their WHERE clause to survive races.
 */
export function evaluateTrackUpdate(
  track: TrackForUpdateCheck,
  viewerId: string,
  input: UpdateTrackInput
): TrackUpdateDecision {
  if (track.userId !== viewerId) {
    return { ok: false, status: 404, error: "track_not_found" };
  }

  const nextStatus = input.visibility ?? track.status;
  if (input.visibility !== undefined) {
    if (track.status === "hidden") {
      return { ok: false, status: 403, error: "track_moderated" };
    }
    if (
      input.visibility === "visible" &&
      track.status !== "visible" &&
      !track.previewedAt
    ) {
      return { ok: false, status: 409, error: "preview_required" };
    }
  }

  return { ok: true, status: nextStatus };
}
