import test from "node:test";
import assert from "node:assert/strict";
import {
  buildRelightSession,
  describeGenerateButton,
  evaluateDraftPublish,
  evaluateGenerateGate,
  relightLineCount,
  type GenerateGateInput,
} from "./lyrics-flow";
import { createDefaultSession, type DraftResult } from "./studio-session";

const lines14 = Array.from({ length: 14 }, (_, i) => `霓虹灯下第${i + 1}句`).join("\n");

function baseGate(patch: Partial<GenerateGateInput> = {}): GenerateGateInput {
  return {
    mode: "ai",
    prompt: "雨夜摇滚",
    voice: "vocal",
    lyricMode: "ai",
    customLyrics: lines14,
    withGame: true,
    quotaRemaining: 3,
    isLoggedIn: true,
    ...patch,
  };
}

test("vocal gate passes confirmed AI-written lyrics via customLyrics with lyricSource='ai' and requireConfirmedLyrics", () => {
  const res = evaluateGenerateGate(baseGate({ lyricMode: "ai" }));
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.customLyrics, lines14);
    assert.equal(res.lyricSource, "ai");
    assert.equal(res.requireConfirmedLyrics, true);
    assert.equal(res.lyricCount, 14);
  }
});

test("vocal gate passes user lyrics with lyricSource='user' and never truncates 32 lines / 1000 chars", () => {
  const res = evaluateGenerateGate(baseGate({ lyricMode: "user", customLyrics: `  ${lines14}\n` }));
  assert.equal(res.ok, true);
  if (res.ok) assert.equal(res.lyricSource, "user");

  const exactly32 = Array.from({ length: 32 }, (_, i) => `行${i + 1}`).join("\n");
  const ok32 = evaluateGenerateGate(baseGate({ customLyrics: exactly32 }));
  assert.equal(ok32.ok, true);

  const over33 = Array.from({ length: 33 }, (_, i) => `行${i + 1}`).join("\n");
  const bad33 = evaluateGenerateGate(baseGate({ customLyrics: over33 }));
  assert.deepEqual(bad33, { ok: false, reason: "lyrics_over", focusTarget: "lyrics" });

  const overChars = "字".repeat(1001);
  assert.equal(evaluateGenerateGate(baseGate({ customLyrics: overChars })).ok, false);
  assert.equal(evaluateGenerateGate(baseGate({ customLyrics: "  \n[副歌]\n " })).ok, false);
});

test("instrumental gate never passes customLyrics; pure mode switches label to direct music", () => {
  const res = evaluateGenerateGate(baseGate({ voice: "instrumental", withGame: false, customLyrics: "应被忽略" }));
  assert.deepEqual(res, { ok: true, lyricCount: 0 });
  const btn = describeGenerateButton(baseGate({ voice: "instrumental", withGame: false }));
  assert.equal(btn.labelKey, "create.lyricFlow.pureGenerateLabel");

  const vocalBtn = describeGenerateButton(baseGate({ lyricMode: "ai", withGame: true }));
  assert.equal(vocalBtn.labelKey, "create.lyricFlow.generateLabel");
  assert.equal(vocalBtn.subKey, "create.lyricFlow.subConfirmGame");
  assert.deepEqual(vocalBtn.subOpts, { n: 14 });

  const emptyBtn = describeGenerateButton(baseGate({ customLyrics: "" }));
  assert.equal(emptyBtn.subKey, "create.lyricFlow.subNeedLyrics");

  const pureVocalBtn = describeGenerateButton(baseGate({ withGame: false }));
  assert.equal(pureVocalBtn.subKey, "create.lyricFlow.subConfirmPure");
});

test("buildRelightSession brings 14 confirmed lines back without mutating the original draft", () => {
  const session = { ...createDefaultSession(), prompt: "旧 prompt" };
  const draft: DraftResult = {
    id: "draft-1",
    title: "雨夜原曲",
    artist: "自测体验官",
    bpm: 118,
    difficulty: 6,
    mode: "lane",
    lanes: 4,
    noteStyle: "mixed",
    tags: ["摇滚"],
    audioSource: "ai",
    durationMs: 52000,
    likes: 0,
    plays: 0,
    coverSeed: 1,
    chartSeed: 2,
    createdAt: 1,
    status: "private",
    prompt: "赛博雨夜摇滚",
    hasVocals: true,
    lyrics: lines14.split("\n").map((text, i) => ({ text, startMs: i * 1000, endMs: (i + 1) * 1000 })),
    published: false,
    privateTrackId: "track-orig-1",
    gameEnabled: false,
    lyricSource: "user",
    lyricConfirmed: true,
  };
  const next = buildRelightSession(session, draft);
  assert.equal(next.customLyrics, lines14);
  assert.equal(next.customLyrics?.split("\n").length, 14);
  assert.equal(next.lyricMode, "user");
  assert.equal(next.voice, "vocal");
  assert.equal(next.withGame, false);
  assert.equal(next.draft, null);
  assert.equal(next.prompt, "赛博雨夜摇滚");
  assert.equal(draft.privateTrackId, "track-orig-1"); // original object untouched
  assert.equal(relightLineCount(draft), 14);
});

test("evaluateDraftPublish requires preview before publishing and names the right action", () => {
  assert.equal(evaluateDraftPublish({ published: false, previewed: false, gameEnabled: true }).ok, false);
  const pure = evaluateDraftPublish({ published: false, previewed: false, gameEnabled: false });
  assert.deepEqual(pure, { ok: false, actionLabelKey: "create.lyricFlow.actionListen" });
  assert.equal(evaluateDraftPublish({ published: false, previewed: true, gameEnabled: false }).ok, true);
  assert.equal(evaluateDraftPublish({ published: true, previewed: false, gameEnabled: true }).ok, true);
});

test("buildRelightSession prefers timed lyrics array over stale form customLyrics", () => {
  const s = { ...createDefaultSession(), customLyrics: "表单里没提交的半截旧词", lyricMode: "user" as const };
  const draft = {
    id: "d1", title: "歌", bpm: 100, durationMs: 50000,
    lyrics: [{ text: "第一句作品歌词" }, { text: "第二句作品歌词" }],
    customLyrics: "旧 customLyrics", lyricSource: "ai", lyricConfirmed: true,
    prompt: "p", mode: "ai", hasVocals: true, gameEnabled: true,
    status: "private", createdAt: 1,
  } as unknown as DraftResult;
  const next = buildRelightSession(s, draft);
  assert.equal(next.customLyrics, "第一句作品歌词\n第二句作品歌词");
  assert.equal(next.lyricMode, "ai");
});

test("buildRelightSession tolerates legacy string draft.lyrics and customLyrics fallback without truncation", () => {
  const s = { ...createDefaultSession(), customLyrics: "表单词" };
  const draftStr = { id: "d", title: "歌", lyrics: lines14, lyricSource: "user", prompt: "p", gameEnabled: true } as unknown as DraftResult;
  assert.equal(buildRelightSession(s, draftStr).customLyrics, lines14);
  const draftCustom = { id: "d", title: "歌", lyrics: null, customLyrics: lines14, prompt: "p" } as unknown as DraftResult;
  assert.equal(buildRelightSession(s, draftCustom).customLyrics, lines14);
});
