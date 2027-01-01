import test from "node:test";
import assert from "node:assert/strict";
import {
  COMMENT_MAX_LENGTH,
  fallbackCommentAuthorName,
  formatCommentTime,
  normalizeCommentContent,
} from "./social";

test("normalizeCommentContent trims, collapses newlines, strips NUL and enforces 1..200 chars", () => {
  assert.deepEqual(normalizeCommentContent("  节奏太稳了！  "), {
    ok: true,
    text: "节奏太稳了！",
  });
  assert.deepEqual(normalizeCommentContent("第一行\n第二行\r\n第三行"), {
    ok: true,
    text: "第一行 第二行 第三行",
  });
  assert.deepEqual(normalizeCommentContent("a\u0000b"), { ok: true, text: "ab" });

  for (const empty of ["", "   \n  ", "\u0000", null, undefined, 123, {}]) {
    assert.deepEqual(normalizeCommentContent(empty), { ok: false, error: "invalid_comment" });
  }

  assert.equal(normalizeCommentContent("字".repeat(COMMENT_MAX_LENGTH)).ok, true);
  assert.deepEqual(normalizeCommentContent("字".repeat(COMMENT_MAX_LENGTH + 1)), {
    ok: false,
    error: "comment_too_long",
  });
});

test("formatCommentTime formats relative buckets in zh-CN and en-US", () => {
  const now = Date.parse("2027-01-01T12:00:00Z");
  const at = (msAgo: number) => new Date(now - msAgo);

  assert.equal(formatCommentTime(at(20_000), now, "zh-CN"), "刚刚");
  assert.equal(formatCommentTime(at(20_000), now, "en-US"), "Just now");

  assert.equal(formatCommentTime(at(120_000), now, "zh-CN"), "2 分钟前");
  assert.equal(formatCommentTime(at(120_000), now, "en-US"), "2m ago");

  assert.equal(formatCommentTime(at(3_600_000), now, "zh-CN"), "1 小时前");
  assert.equal(formatCommentTime(at(3_600_000), now, "en-US"), "1h ago");

  assert.equal(formatCommentTime(at(3 * 86_400_000), now, "zh-CN"), "3 天前");
  assert.equal(formatCommentTime(at(3 * 86_400_000), now, "en-US"), "3d ago");

  const oldZh = formatCommentTime(at(30 * 86_400_000), now, "zh-CN");
  assert.match(oldZh, /月\d+日$/);
  const oldEn = formatCommentTime(at(30 * 86_400_000), now, "en-US");
  assert.ok(oldEn.length > 0 && !oldEn.includes("ago"));

  // Clock skew in the future clamps to "just now", never negative numbers.
  assert.equal(formatCommentTime(new Date(now + 60_000), now, "zh-CN"), "刚刚");
});

test("fallbackCommentAuthorName is localized and never impersonates demo persona", () => {
  assert.equal(fallbackCommentAuthorName("zh-CN"), "乐迷");
  assert.equal(fallbackCommentAuthorName("en-US"), "Listener");
  assert.equal(fallbackCommentAuthorName("zh"), "乐迷");
});
