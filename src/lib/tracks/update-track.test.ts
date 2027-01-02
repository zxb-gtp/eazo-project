import test from "node:test";
import assert from "node:assert/strict";
import { evaluateTrackUpdate, updateTrackSchema } from "./update-track";

test("updateTrackSchema accepts title (1..40) and/or visibility private|visible; rejects empty/unknown/41+ chars", () => {
  assert.equal(updateTrackSchema.safeParse({ title: "新歌名" }).success, true);
  assert.equal(updateTrackSchema.safeParse({ visibility: "private" }).success, true);
  assert.equal(updateTrackSchema.safeParse({ visibility: "visible" }).success, true);
  assert.equal(
    updateTrackSchema.safeParse({ title: "标题", visibility: "visible" }).success,
    true
  );

  assert.equal(updateTrackSchema.safeParse({}).success, false);
  assert.equal(updateTrackSchema.safeParse({ title: "" }).success, false);
  assert.equal(updateTrackSchema.safeParse({ title: "   " }).success, false);
  assert.equal(updateTrackSchema.safeParse({ title: "a".repeat(41) }).success, false);
  assert.equal(updateTrackSchema.safeParse({ visibility: "hidden" }).success, false);
  // Never accept raw status column or client-supplied userId/ownership fields.
  assert.equal(updateTrackSchema.safeParse({ status: "visible" }).success, false);
  assert.equal(updateTrackSchema.safeParse({ userId: "x", visibility: "private" }).success, false);
});

test("non-owner updates always resolve to 404 without leaking private existence", () => {
  const track = { userId: "owner", status: "private", previewedAt: null };
  assert.deepEqual(evaluateTrackUpdate(track, "other", { title: "x" }), {
    ok: false, status: 404, error: "track_not_found",
  });
  assert.deepEqual(evaluateTrackUpdate(track, "other", { visibility: "visible" }), {
    ok: false, status: 404, error: "track_not_found",
  });
});

test("moderation-hidden tracks cannot change status via PATCH (403 track_moderated)", () => {
  const hidden = { userId: "owner", status: "hidden", previewedAt: new Date() };
  for (const v of ["private", "visible"] as const) {
    assert.deepEqual(evaluateTrackUpdate(hidden, "owner", { visibility: v }), {
      ok: false, status: 403, error: "track_moderated",
    });
  }
});

test("publishing to visible requires persisted previewedAt; private never requires preview", () => {
  const unpreviewedPriv = { userId: "owner", status: "private", previewedAt: null };
  assert.deepEqual(evaluateTrackUpdate(unpreviewedPriv, "owner", { visibility: "visible" }), {
    ok: false, status: 409, error: "preview_required",
  });
  assert.deepEqual(evaluateTrackUpdate(unpreviewedPriv, "owner", { visibility: "private" }), {
    ok: true, status: "private",
  });

  const previewed = {
    userId: "owner",
    status: "private",
    previewedAt: new Date("2027-01-02T10:00:00Z"),
  };
  assert.deepEqual(evaluateTrackUpdate(previewed, "owner", { visibility: "visible" }), {
    ok: true, status: "visible",
  });

  // Already-visible legacy track (previewedAt NULL after migration) can stay visible or rename.
  const legacyVisible = { userId: "owner", status: "visible", previewedAt: null };
  assert.deepEqual(evaluateTrackUpdate(legacyVisible, "owner", { title: "改名" }), {
    ok: true, status: "visible",
  });
  assert.deepEqual(evaluateTrackUpdate(legacyVisible, "owner", { visibility: "visible" }), {
    ok: true, status: "visible",
  });
  assert.deepEqual(evaluateTrackUpdate(legacyVisible, "owner", { visibility: "private" }), {
    ok: true, status: "private",
  });
});
