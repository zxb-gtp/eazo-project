import test from "node:test";
import assert from "node:assert/strict";
import {
  REPORT_DETAIL_MAX_LENGTH,
  MODERATION_NOTE_MAX_LENGTH,
  REPORT_REASONS,
  isModerationAction,
  isPubliclyVisible,
  isReportReason,
  moderationPatchFor,
  parseReportInput,
} from "./moderation";

test("accepts every documented report reason and rejects unknown ones", () => {
  for (const reason of REPORT_REASONS) {
    assert.equal(isReportReason(reason), true);
    const parsed = parseReportInput({ reason });
    assert.deepEqual(parsed, { ok: true, value: { reason, detail: null } });
  }
  assert.equal(isReportReason("nonsense"), false);
  assert.equal(isReportReason(""), false);
  assert.equal(isReportReason(null), false);
  assert.deepEqual(parseReportInput({ reason: "nonsense" }), {
    ok: false,
    error: "invalid_reason",
  });
  assert.deepEqual(parseReportInput(null), { ok: false, error: "invalid_reason" });
});

test("report detail is trimmed, optional and bounded to 500 chars", () => {
  assert.deepEqual(parseReportInput({ reason: "spam", detail: "   " }), {
    ok: true,
    value: { reason: "spam", detail: null },
  });
  assert.deepEqual(parseReportInput({ reason: "spam", detail: "  广告刷屏  " }), {
    ok: true,
    value: { reason: "spam", detail: "广告刷屏" },
  });
  const max = "字".repeat(REPORT_DETAIL_MAX_LENGTH);
  assert.deepEqual(parseReportInput({ reason: "other", detail: max }), {
    ok: true,
    value: { reason: "other", detail: max },
  });
  assert.deepEqual(parseReportInput({ reason: "other", detail: max + "多" }), {
    ok: false,
    error: "detail_too_long",
  });
  assert.deepEqual(parseReportInput({ reason: "other", detail: 42 }), {
    ok: false,
    error: "invalid_detail",
  });
});

test("hide patch marks the track hidden and records the note; restore clears it", () => {
  const now = new Date("2026-12-31T08:00:00Z");
  assert.deepEqual(moderationPatchFor("hide", now, "  违规内容  "), {
    status: "hidden",
    hiddenAt: now,
    hiddenReason: "违规内容",
  });
  assert.deepEqual(moderationPatchFor("hide", now, "   "), {
    status: "hidden",
    hiddenAt: now,
    hiddenReason: null,
  });
  const longNote = "注".repeat(MODERATION_NOTE_MAX_LENGTH + 20);
  const hidden = moderationPatchFor("hide", now, longNote);
  assert.equal(hidden.status, "hidden");
  assert.equal(hidden.status === "hidden" ? hidden.hiddenReason?.length : -1, MODERATION_NOTE_MAX_LENGTH);
  assert.deepEqual(moderationPatchFor("restore", now, "ignored"), {
    status: "visible",
    hiddenAt: null,
    hiddenReason: null,
  });
});

test("only visible tracks are publicly listed, playable and likeable", () => {
  assert.equal(isPubliclyVisible({ status: "visible" }), true);
  assert.equal(isPubliclyVisible({}), true);
  assert.equal(isPubliclyVisible({ status: "hidden" }), false);
  assert.equal(isModerationAction("hide"), true);
  assert.equal(isModerationAction("restore"), true);
  assert.equal(isModerationAction("delete"), false);
});
