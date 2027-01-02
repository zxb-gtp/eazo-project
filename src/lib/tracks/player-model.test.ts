import test from "node:test";
import assert from "node:assert/strict";
import zh from "@/i18n/locales/zh-CN.json";
import {
  commentAvatarText,
  playerBrief,
  playerCommentCount,
  playerCredits,
  playerRecommendations,
  playerReplies,
  playerSlides,
  playerTimeAgo,
  seedComments,
  playerCounts,
  type playerSourceShort,
} from "./player-model";
import type { DemoTrack } from "./demo-track";

function t(key: string, opts?: Record<string, unknown>): string {
  const parts = key.split(".");
  let cur: unknown = zh as Record<string, unknown>;
  for (const p of parts) cur = (cur as Record<string, unknown>)[p];
  let s = String(cur);
  if (opts) for (const [k, v] of Object.entries(opts)) s = s.split(`{{${k}}}`).join(String(v));
  return s;
}

const base: DemoTrack = {
  id: "t1",
  title: "测试曲",
  artist: "夜行客",
  bpm: 112,
  difficulty: 6,
  mode: "lane",
  lanes: 6,
  noteStyle: "mixed",
  tags: ["Synthwave", "赛博雨夜"],
  audioSource: "ai",
  durationMs: 52000,
  likes: 3280,
  plays: 12860,
  coverSeed: 0,
  chartSeed: 7,
  createdAt: Date.now(),
  status: "visible",
  prompt: "",
  hasVocals: true,
  lyrics: [
    { startMs: 0, endMs: 1000, text: "第一句歌词" },
    { startMs: 1000, endMs: 2000, text: "第二句歌词" },
    { startMs: 2000, endMs: 3000, text: "第三句歌词" },
  ],
};

test("playerSlides builds lyric slides with Demo hashtags", () => {
  const s = playerSlides(t, base);
  assert.equal(s.length, 2);
  assert.deepEqual(s[0], { lines: ["第一句歌词", "第二句歌词"], hashtag: "#好听到单曲循环" });
  assert.deepEqual(s[1], { lines: ["第三句歌词"], hashtag: "#Synthwave" });
});

test("playerSlides for pure instrumental uses first prompt clause and fallback", () => {
  const s = playerSlides(t, { ...base, hasVocals: false, prompt: "赛博朋克雨夜，112 BPM 合成器" });
  assert.equal(s[0].lines[0], "赛博朋克雨夜");
  assert.equal(s[1].hashtag, "#纯音乐循环");
  const fallback = playerSlides(t, { ...base, hasVocals: false, prompt: "" });
  assert.equal(fallback[0].lines[0], "把城市的灯关小一点");
});

test("playerCredits, playerReplies and playerCounts match Demo rules", () => {
  assert.deepEqual(playerCredits(t, base), { writer: "AI 辅助生成", composer: "HappyShrimp 2.0" });
  const confirmedDict: Record<string, string> = {
    "player.writerUserConfirmed": "用户提供 · 已确认歌词",
    "player.writerAiConfirmed": "AI 写词 · 用户已确认",
  };
  const ct = (k: string) => confirmedDict[k] ?? t(k);
  assert.equal(
    playerCredits(ct, { ...base, hasVocals: true, lyricSource: "user", lyricConfirmed: true }).writer,
    "用户提供 · 已确认歌词"
  );
  assert.equal(
    playerCredits(ct, { ...base, hasVocals: true, lyricSource: "ai", lyricConfirmed: true }).writer,
    "AI 写词 · 用户已确认"
  );
  const seeds = seedComments(t, base);
  assert.equal(seeds.length, 6);
  assert.deepEqual(playerReplies(seeds), seeds.slice(0, 2));
  assert.deepEqual(playerCounts(base, false), { likeCount: 3280, commentCount: 252, shareCount: 151 });
  assert.equal(playerCounts(base, true).likeCount, 3281);
  // Reference type import sanity (tree-shaken type-only)
  void (undefined as unknown as typeof playerSourceShort);
});

test("seedComments and playerCommentCount match Demo seed text and mine-count logic", () => {
  const seeds = seedComments(t, base);
  assert.deepEqual(seeds.map((c) => c.user), ["Luna_9", "Mori", "阿七", "夜航船", "小满", "K-77"]);
  assert.equal(seeds[0].text, "副歌一进来就单曲循环了，氛围感好强。");
  assert.equal(seeds[3].text, "AI 生成的 112 BPM 很稳，副歌前那一下停顿太会了。");
  assert.equal(seeds[5].text, "有点 Synthwave 的味道，前奏一响就知道是今晚的歌。");
  assert.equal(seeds[2].text, "歌词跟拍点贴得很紧，6 级不算劝退。");
  assert.equal(playerCommentCount(base, seeds), 252);
  const withMine = [{ user: "夜行客", text: "好听", time: "刚刚", likes: 0, mine: true }, ...seeds];
  assert.equal(playerCommentCount(base, withMine), 253);
  assert.deepEqual(playerReplies(withMine)[0], withMine[0]);
  assert.equal(commentAvatarText("luna_9"), "L");
});

test("playerTimeAgo and playerBrief follow Demo branches", () => {
  const now = Date.now();
  assert.equal(playerTimeAgo(t, now - 20000, now), "刚刚");
  assert.equal(playerTimeAgo(t, now - 5 * 60000, now), "5 分钟前");
  assert.equal(playerTimeAgo(t, now - 3 * 3600000, now), "3 小时前");
  assert.equal(playerTimeAgo(t, now - 2 * 86400000, now), "2 天前");
  assert.equal(playerBrief(t, { ...base, prompt: "  雨夜漫步  " }), "雨夜漫步");
  assert.equal(playerBrief(t, { ...base, prompt: "", audioSource: "local_synth" }), "浏览器本地合成：无歌词的纯音乐，旋律与鼓点由 Web Audio 实时合成，适合夜晚放松循环。");
  assert.equal(playerBrief(t, { ...base, prompt: "", audioSource: "imported" }), "外部导入音频：原曲仅在会话内试听，广场发布版本为同 BPM 的本地合成改编曲。");
  assert.equal(playerBrief(t, { ...base, prompt: "", hasVocals: true }), "AI 生成的带人声作品：旋律、编曲与人声由模型创作，可直接试玩。");
  assert.equal(playerBrief(t, { ...base, prompt: "", hasVocals: false, audioSource: "ai" }), "AI 生成的纯音乐：以氛围铺底和节拍为主，适合作为夜晚陪伴或游戏试玩背景。");
});

test("playerRecommendations scores shared tags, audioSource, mode and skips hidden/self", () => {
  const pool: DemoTrack[] = [
    { ...base, id: "t1", title: "霓虹雨夜", tags: ["Synthwave", "赛博雨夜"], likes: 3280 },
    { ...base, id: "t2", title: "星港漫游", tags: ["Synthwave", "太空"], audioSource: "ai", mode: "lane", likes: 412 },
    { ...base, id: "t3", title: "午夜环线", tags: ["Deep House"], audioSource: "ai", mode: "ring", likes: 2451 },
    { ...base, id: "t4", title: "旧磁带", tags: ["Vaporwave"], audioSource: "local_synth", mode: "trackless", likes: 204, status: "hidden" },
    { ...base, id: "t5", title: "霓虹残影", tags: ["赛博雨夜"], audioSource: "ai", mode: "ring", likes: 862 },
  ];
  const recs = playerRecommendations(pool[0], pool).map((x) => x.id);
  // t2: shared Synthwave(+3) + same audioSource(+1) + same mode(+1) = 5; t5: shared 赛博雨夜(+3) = 3; t3: audioSource(+1) = 1
  assert.deepEqual(recs, ["t2", "t5", "t3"]);
});
