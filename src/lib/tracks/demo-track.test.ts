import assert from "node:assert/strict";
import test from "node:test";
import {
  bpmBucket,
  coverVariant,
  diffBucket,
  formatClock,
  formatDuration,
  formatNum,
  waveBars,
} from "@/lib/ui/demo-format";
import {
  applyLikeToDemoTrack,
  buildDemoDraftTrack,
  deriveTags,
  deriveTitle,
  filterDemoTracks,
  trackToDemoTrack,
  type DemoTrack,
  type FeedFilterState,
} from "./demo-track";
import type { Track } from "@/lib/db/schema/tracks";

function mk(partial: Partial<DemoTrack> & { id: string }): DemoTrack {
  return {
    title: partial.id,
    artist: "夜行客",
    bpm: 120,
    difficulty: 6,
    mode: "lane",
    lanes: 4,
    noteStyle: "mixed",
    tags: [],
    audioSource: "ai",
    durationMs: 48000,
    likes: 0,
    plays: 0,
    coverSeed: 0,
    chartSeed: 1,
    createdAt: 1000,
    status: "visible",
    prompt: "",
    hasVocals: false,
    lyrics: null,
    ...partial,
  };
}

test("formatNum / formatDuration / formatClock match Demo output", () => {
  assert.equal(formatNum(3280), "3.3k");
  assert.equal(formatNum(12860), "1.3万");
  assert.equal(formatNum(9000), "9k");
  assert.equal(formatNum(641), "641");
  assert.equal(formatDuration(52000), "00:52");
  assert.equal(formatClock(65000), "01:05");
});

test("bucket boundaries and cover variants match Demo", () => {
  assert.equal(diffBucket(4), "low");
  assert.equal(diffBucket(5), "mid");
  assert.equal(diffBucket(8), "mid");
  assert.equal(diffBucket(9), "high");
  assert.equal(bpmBucket(105), "low");
  assert.equal(bpmBucket(106), "mid");
  assert.equal(bpmBucket(125), "mid");
  assert.equal(bpmBucket(126), "high");
  assert.deepEqual(coverVariant(0), { cv: 0, mark: "N" });
  assert.deepEqual(coverVariant(-1), { cv: 5, mark: "V" });
  assert.equal(waveBars(7).length, 13);
  assert.deepEqual(waveBars(7), waveBars(7));
});

test("filterDemoTracks mirrors Demo hidden exclusion, filters, keyword search and sort", () => {
  const tracks = [
    mk({ id: "a", title: "霓虹雨夜", tags: ["Synthwave"], likes: 3000, createdAt: 100 }),
    mk({ id: "b", title: "午夜环线", artist: "Luna_9", bpm: 128, difficulty: 8, mode: "ring", likes: 2000, createdAt: 200 }),
    mk({ id: "c", title: "隐藏磁带", bpm: 90, difficulty: 2, likes: 9999, createdAt: 300, status: "hidden" }),
  ];
  const all: FeedFilterState = { mode: "all", difficulty: "all", bpm: "all" };
  assert.deepEqual(filterDemoTracks(tracks, all, "", "hot").map((t) => t.id), ["a", "b"]);
  assert.deepEqual(filterDemoTracks(tracks, all, "", "latest").map((t) => t.id), ["b", "a"]);
  assert.deepEqual(filterDemoTracks(tracks, { ...all, mode: "ring" }, "", "hot").map((t) => t.id), ["b"]);
  assert.deepEqual(filterDemoTracks(tracks, { ...all, difficulty: "low" }, "", "hot").length, 0);
  assert.deepEqual(filterDemoTracks(tracks, { ...all, bpm: "high" }, "", "hot").map((t) => t.id), ["b"]);
  assert.deepEqual(filterDemoTracks(tracks, all, "LUNA", "hot").map((t) => t.id), ["b"]);
  assert.deepEqual(filterDemoTracks(tracks, all, "synthwave", "hot").map((t) => t.id), ["a"]);
});

test("filterDemoTracks never exposes private tracks and supports genre/vocals/mood/play", () => {
  const tracks = [
    mk({ id: "pub-rock", prompt: "雨夜摇滚 热血", hasVocals: true, gameEnabled: true, status: "visible" }),
    mk({ id: "priv-rock", prompt: "私密摇滚", hasVocals: true, gameEnabled: true, status: "private" }),
    mk({ id: "pure-electronic", prompt: "电子纯音乐 lofi", hasVocals: false, gameEnabled: false, difficulty: 11, mode: "ring", status: "visible" }),
  ];
  const base = { mode: "all" as const, difficulty: "all" as const, bpm: "all" as const };
  assert.deepEqual(filterDemoTracks(tracks, base, "", "latest").map((t) => t.id).sort(), ["pub-rock", "pure-electronic"]);
  assert.deepEqual(filterDemoTracks(tracks, { ...base, genre: "rock" }, "", "hot").map((t) => t.id), ["pub-rock"]);
  assert.deepEqual(filterDemoTracks(tracks, { ...base, vocals: "instrumental" }, "", "hot").map((t) => t.id), ["pure-electronic"]);
  // play='pure' ignores difficulty=low & mode=lane even though pure-electronic has difficulty 11 / ring.
  assert.deepEqual(
    filterDemoTracks(tracks, { ...base, play: "pure", difficulty: "low", mode: "lane" }, "", "hot").map((t) => t.id),
    ["pure-electronic"]
  );
});

test("deriveTitle and deriveTags follow Demo rules", () => {
  assert.equal(deriveTitle("生成 赛博朋克雨夜，112 BPM，带人声", "ai"), "赛博朋克雨夜");
  assert.equal(deriveTitle("来一首午夜环线，128 BPM", "ai"), "午夜环线");
  assert.equal(deriveTitle("来一首午夜环线 128 BPM", "ai"), "午夜环线 128 BPM");
  assert.equal(deriveTitle("", "local"), "午夜漫游");
  assert.equal(deriveTitle("abc", "import", "夜行驾驶.wav"), "夜行驾驶");
  const tags = deriveTags("赛博朋克雨夜 带人声", "ai", { ai: "AI 创作", local: "本地合成", imported: "外部导入", importTag: "外部导入" });
  assert.deepEqual(tags, ["Synthwave", "Vocal"]);
});

test("buildDemoDraftTrack honors remix overrides and real lyrics without fabricating lines", () => {
  const base = {
    mode: "ai" as const,
    prompt: "参考原曲 140 BPM",
    tpl: { mode: "ring" as const, lanes: 4, noteStyle: "mixed" as const, difficulty: 9 },
    voice: "vocal" as const,
    artist: "夜行客",
    remixOf: { id: "x", title: "午夜环线", bpm: 128, chartSeed: 11, coverSeed: 1 },
    now: 1700000000000,
  };
  const d = buildDemoDraftTrack({
    ...base,
    aiLyrics: "第一句真实歌词\n第二句真实歌词",
    aiTimedLyrics: [
      { text: "第一句真实歌词", startMs: 1500, endMs: 4200 },
      { text: "第二句真实歌词", startMs: 26000, endMs: 29000 },
    ],
  });
  assert.equal(d.title, "午夜环线 · Remix");
  assert.equal(d.bpm, 128);
  assert.equal(d.mode, "ring");
  assert.equal(d.lanes, 12);
  assert.equal(d.difficulty, 9);
  assert.equal(d.chartSeed, 18);
  assert.equal(d.coverSeed, 2);
  assert.equal(d.hasVocals, true);
  assert.deepEqual(d.lyrics, [
    { text: "第一句真实歌词", startMs: 1500, endMs: 4200 },
    { text: "第二句真实歌词", startMs: 26000, endMs: 29000 },
  ]);
  const noLyrics = buildDemoDraftTrack(base);
  assert.equal(noLyrics.lyrics, null);
});

test("trackToDemoTrack maps template mode, audioSource, lyrics and status", () => {
  const row = {
    id: "11111111-1111-4111-8111-111111111111",
    title: "霓虹雨夜",
    artist: "夜行客",
    bpm: 112,
    difficulty: 6,
    tags: ["Synthwave"],
    prompt: "雨夜",
    sourceType: "generated",
    coverSeed: 0,
    chartSeed: 7,
    templateId: "lane6-mixed",
    likesCount: 3280,
    playsCount: 12860,
    audioSource: "ai",
    audioDurationMs: 52000,
    hasVocals: true,
    lyrics: "第一句\n第二句",
    timedLyrics: null,
    status: "visible",
    createdAt: new Date("2026-12-31T00:00:00Z"),
  } as unknown as Track;
  const d = trackToDemoTrack(row);
  assert.equal(d.mode, "lane");
  assert.equal(d.lanes, 6);
  assert.equal(d.audioSource, "ai");
  assert.equal(d.hasVocals, true);
  assert.equal(d.lyrics?.length, 2);
  assert.equal(d.durationMs, 52000);
});

test("trackToDemoTrack normalizes likesCount to like base (excluding viewer's own like) and hydrates flags", () => {
  const baseRow = {
    id: "11111111-1111-4111-8111-111111111111",
    title: "霓虹雨夜",
    artist: "夜行客",
    userId: "author-1",
    bpm: 112,
    difficulty: 6,
    tags: ["Synthwave"],
    prompt: "雨夜",
    sourceType: "generated",
    coverSeed: 0,
    chartSeed: 7,
    templateId: "lane6-mixed",
    likesCount: 100,
    playsCount: 12860,
    audioSource: "ai",
    audioDurationMs: 52000,
    hasVocals: false,
    lyrics: null,
    timedLyrics: null,
    status: "visible",
    createdAt: new Date("2026-12-31T00:00:00Z"),
  } as unknown as Track;

  // Viewer has liked: DB likesCount=100 already includes their like -> base must be 99.
  const likedRow = { ...baseRow, liked: true, reported: true, followingAuthor: true };
  const likedDemo = trackToDemoTrack(likedRow);
  assert.equal(likedDemo.liked, true);
  assert.equal(likedDemo.reported, true);
  assert.equal(likedDemo.followingAuthor, true);
  assert.equal(likedDemo.likes, 99);
  // Exact reference formula `t.likes + (liked ? 1 : 0)` must equal DB total (100), never 101.
  assert.equal(likedDemo.likes + (likedDemo.liked ? 1 : 0), 100);

  // Viewer has not liked: base is 100; toggling liked -> true yields 101.
  const unlikedDemo = trackToDemoTrack({ ...baseRow, liked: false, reported: false });
  assert.equal(unlikedDemo.liked, false);
  assert.equal(unlikedDemo.reported, false);
  assert.equal(unlikedDemo.likes, 100);
  assert.equal(unlikedDemo.likes + (true ? 1 : 0), 101);

  // Anonymous / my-tracks legacy rows without `liked` flag: base stays likesCount.
  const anonDemo = trackToDemoTrack(baseRow);
  assert.equal(anonDemo.likes, 100);
});

test("applyLikeToDemoTrack toggles are idempotent and sync authoritative likesCount", () => {
  const baseRow = {
    id: "11111111-1111-4111-8111-111111111111",
    likesCount: 100,
  } as unknown as Track;
  const initial = trackToDemoTrack({ ...baseRow, liked: true });
  assert.equal(initial.likes + (initial.liked ? 1 : 0), 100);

  // Unlike -> 99, repeating same event stays 99.
  const unliked = applyLikeToDemoTrack(initial, false);
  assert.equal(unliked.likes + (unliked.liked ? 1 : 0), 99);
  assert.equal(applyLikeToDemoTrack(unliked, false).likes, 99);
  assert.equal(applyLikeToDemoTrack(unliked, false).liked, false);

  // Re-like -> 100, idempotent again.
  const reliked = applyLikeToDemoTrack(unliked, true);
  assert.equal(reliked.likes + (reliked.liked ? 1 : 0), 100);

  // Another user liked too: server total is now 101 while I still liked -> display 101.
  const external = applyLikeToDemoTrack(reliked, true, 101);
  assert.equal(external.likes + (external.liked ? 1 : 0), 101);
});
