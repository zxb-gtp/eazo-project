import test from "node:test";
import assert from "node:assert/strict";
import {
  canLikeTrack,
  canPreviewTrack,
  canReadTrackComments,
  canReadTrackDetail,
  canReportTrack,
  createCommentPermission,
} from "./visibility-policy";

test("private tracks are readable only by owner; visible by all; hidden by owner only in detail", () => {
  const priv = { status: "private", userId: "owner" };
  assert.equal(canReadTrackDetail(priv, "owner"), true);
  assert.equal(canReadTrackDetail(priv, "other"), false);
  assert.equal(canReadTrackDetail(priv, null), false);

  const pub = { status: "visible", userId: "owner" };
  assert.equal(canReadTrackDetail(pub, "other"), true);
  assert.equal(canReadTrackDetail(pub, null), true);

  const hidden = { status: "hidden", userId: "owner" };
  assert.equal(canReadTrackDetail(hidden, "owner"), true);
  assert.equal(canReadTrackDetail(hidden, "other"), false);
});

test("likes on private tracks are owner-only; hidden tracks cannot be liked", () => {
  const priv = { status: "private", userId: "owner" };
  assert.equal(canLikeTrack(priv, "owner"), true);
  assert.equal(canLikeTrack(priv, "other"), false);
  assert.equal(canLikeTrack(priv, null), false);
  assert.equal(canLikeTrack({ status: "visible", userId: "owner" }, "other"), true);
  assert.equal(canLikeTrack({ status: "hidden", userId: "owner" }, "owner"), false);
});

test("preview marker is owner-only and never allowed on hidden tracks", () => {
  assert.equal(canPreviewTrack({ status: "private", userId: "owner" }, "owner"), true);
  assert.equal(canPreviewTrack({ status: "visible", userId: "owner" }, "owner"), true);
  assert.equal(canPreviewTrack({ status: "private", userId: "owner" }, "other"), false);
  assert.equal(canPreviewTrack({ status: "hidden", userId: "owner" }, "owner"), false);
});

test("comments: private readable only by owner (non-owner 404); writes rejected on non-visible", () => {
  const priv = { status: "private", userId: "owner" };
  assert.equal(canReadTrackComments(priv, "owner"), true);
  assert.equal(canReadTrackComments(priv, "other"), false);
  assert.deepEqual(createCommentPermission(priv, "owner"), {
    ok: false, code: "track_private", httpStatus: 403,
  });
  assert.deepEqual(createCommentPermission(priv, "other"), {
    ok: false, code: "track_not_found", httpStatus: 404,
  });
  assert.deepEqual(createCommentPermission({ status: "hidden", userId: "owner" }, "owner"), {
    ok: false, code: "track_not_found", httpStatus: 404,
  });
  assert.deepEqual(createCommentPermission({ status: "visible", userId: "owner" }, "other"), {
    ok: true,
  });
});

test("reports are accepted only for visible tracks", () => {
  assert.equal(canReportTrack({ status: "visible", userId: "owner" }), true);
  assert.equal(canReportTrack({ status: "private", userId: "owner" }), false);
  assert.equal(canReportTrack({ status: "hidden", userId: "owner" }), false);
});
