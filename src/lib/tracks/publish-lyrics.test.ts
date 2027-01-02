import test from "node:test";
import assert from "node:assert/strict";
import { createTrackSchema, resolvePublishLyrics } from "./publish-input";
import { buildUserTimedLyrics } from "@/lib/music/user-lyrics";

const basePayload = {
  title: "霓虹雨夜",
  bpm: 124,
  difficulty: 6,
  tags: ["Synthwave"],
  sourceType: "generated" as const,
  coverSeed: 123,
  chartSeed: 456,
};

test("createTrackSchema accepts optional lyrics override and lyricEdited flag", () => {
  const ok = createTrackSchema.safeParse({
    ...basePayload,
    generationJobId: "00000000-0000-4000-8000-0000000000aa",
    lyrics: "改过的第一句\n改过的第二句",
    lyricEdited: true,
  });
  assert.equal(ok.success, true);
  if (ok.success) {
    assert.equal(ok.data.lyrics, "改过的第一句\n改过的第二句");
    assert.equal(ok.data.lyricEdited, true);
  }

  assert.equal(createTrackSchema.safeParse({ ...basePayload, lyrics: 123 }).success, false);
  assert.equal(createTrackSchema.safeParse({ ...basePayload, lyricEdited: "yes" }).success, false);
});

test("resolvePublishLyrics ignores lyrics on non-vocal tracks", () => {
  const res = resolvePublishLyrics({
    hasVocals: false,
    baseLyrics: null,
    baseTimedLyrics: null,
    overrideLyrics: "不该出现",
    durationMs: 48_000,
  });
  assert.deepEqual(res, {
    ok: true,
    value: {
      hasVocals: false,
      lyrics: null,
      timedLyrics: null,
      lyricSource: null,
      lyricEdited: false,
    },
  });
});

test("resolvePublishLyrics without override keeps job lyrics/timings and derives lyricSource", () => {
  const baseTimed = [{ text: "原句", startMs: 1000, endMs: 3000 }];
  const userRes = resolvePublishLyrics({
    hasVocals: true,
    baseLyrics: "自定义原句",
    baseTimedLyrics: baseTimed,
    baseLyricSource: "user",
    durationMs: 48_000,
  });
  assert.equal(userRes.ok, true);
  if (userRes.ok) {
    assert.equal(userRes.value.lyrics, "自定义原句");
    assert.equal(userRes.value.timedLyrics, baseTimed);
    assert.equal(userRes.value.lyricSource, "user");
    assert.equal(userRes.value.lyricEdited, false);
  }

  const aiRes = resolvePublishLyrics({
    hasVocals: true,
    baseLyrics: "AI 词",
    baseTimedLyrics: null,
    baseLyricSource: null,
    durationMs: 48_000,
  });
  assert.equal(aiRes.ok, true);
  if (aiRes.ok) assert.equal(aiRes.value.lyricSource, "ai");
});

test("resolvePublishLyrics applies edited lyrics, refreshes timedLyrics text, and keeps lyricSource", () => {
  const res = resolvePublishLyrics({
    hasVocals: true,
    baseLyrics: "旧第一句\n旧第二句",
    baseTimedLyrics: [
      { text: "旧第一句", startMs: 1800, endMs: 4000 },
      { text: "旧第二句", startMs: 5000, endMs: 8000 },
    ],
    baseLyricSource: "ai",
    overrideLyrics: "• 新第一句\n\n[副歌]\n新第二句",
    durationMs: 48_000,
  });
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.value.lyrics, "新第一句\n新第二句");
    assert.equal(res.value.lyricSource, "ai");
    assert.equal(res.value.lyricEdited, true);
    assert.deepEqual(res.value.timedLyrics, [
      { text: "新第一句", startMs: 1800, endMs: 4000 },
      { text: "新第二句", startMs: 5000, endMs: 8000 },
    ]);
    // Ensure no stale old text remains in timedLyrics (trackToDemoTrack prefers timedLyrics).
    assert.deepEqual(
      res.value.timedLyrics?.map((l) => l.text),
      ["新第一句", "新第二句"]
    );
  }

  // Line-count change rebuilds deterministic timings to keep every line in range.
  const changedCount = resolvePublishLyrics({
    hasVocals: true,
    baseLyrics: "旧一\n旧二",
    baseTimedLyrics: [{ text: "旧一", startMs: 900, endMs: 1500 }, { text: "旧二", startMs: 2000, endMs: 3000 }],
    baseLyricSource: "ai",
    overrideLyrics: "只剩一行新词",
    durationMs: 48_000,
  });
  assert.equal(changedCount.ok, true);
  if (changedCount.ok) {
    assert.deepEqual(changedCount.value.timedLyrics, buildUserTimedLyrics(["只剩一行新词"], 48_000));
  }

  // Custom lyrics song edited stays lyricSource === 'user' (HTML label: 自定义歌词).
  const userEdited = resolvePublishLyrics({
    hasVocals: true,
    baseLyrics: "我的词一\n我的词二",
    baseTimedLyrics: null,
    baseLyricSource: "user",
    overrideLyrics: "我的词一\n我的词二改",
    durationMs: 50_000,
  });
  assert.equal(userEdited.ok, true);
  if (userEdited.ok) {
    assert.equal(userEdited.value.lyricSource, "user");
    assert.equal(userEdited.value.lyricEdited, true);
  }
});

test("resolvePublishLyrics treats whitespace-only formatting differences as unedited and blocks empty vocal lyrics", () => {
  const unchanged = resolvePublishLyrics({
    hasVocals: true,
    baseLyrics: "第一句\n第二句",
    baseTimedLyrics: null,
    baseLyricSource: "ai",
    overrideLyrics: "  第一句 \n\n 第二句 ",
    durationMs: 48_000,
  });
  assert.equal(unchanged.ok, true);
  if (unchanged.ok) assert.equal(unchanged.value.lyricEdited, false);

  for (const bad of ["", "   \n  ", "[副歌]\n- ", null]) {
    const res = resolvePublishLyrics({
      hasVocals: true,
      baseLyrics: "原词",
      baseTimedLyrics: null,
      baseLyricSource: "ai",
      overrideLyrics: bad,
      durationMs: 48_000,
    });
    assert.deepEqual(res, { ok: false, error: "lyrics_required" });
  }
});

test("resolvePublishLyrics never truncates >8 line lyrics to 8 lines", () => {
  const twelve = Array.from({ length: 12 }, (_, i) => `保留第${i + 1}句`).join("\n");
  const res = resolvePublishLyrics({
    hasVocals: true,
    baseLyrics: twelve,
    baseTimedLyrics: null,
    baseLyricSource: "ai",
    overrideLyrics: twelve,
    durationMs: 50_000,
  });
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.value.lyrics, twelve);
    assert.equal(res.value.timedLyrics?.length, 12);
    assert.equal(res.value.lyricEdited, false);
  }
});
