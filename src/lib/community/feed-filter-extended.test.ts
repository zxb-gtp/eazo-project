import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_FILTERS,
  filterAndSortTracks,
  hasActiveFeedFilters,
} from "./filter-tracks";
import { FEED_DEFAULT_LIMIT, feedQueryString, parseFeedQuery } from "./feed-query";
import type { TrackWithLike } from "@/lib/db/queries/tracks";

function makeRow(overrides: Partial<TrackWithLike>): TrackWithLike {
  const now = new Date("2027-01-01T00:00:00Z");
  return {
    id: "00000000-0000-4000-8000-000000000001",
    userId: "u",
    title: "霓虹夜行",
    artist: "合成器",
    bpm: 128,
    difficulty: 5,
    tags: [],
    prompt: null,
    sourceType: "generated",
    coverSeed: 1,
    chartSeed: 1,
    templateId: "lane4-dot",
    likesCount: 0,
    playsCount: 0,
    audioStorageKey: null,
    audioSource: "ai",
    audioDurationMs: 50000,
    audioFormat: "mp3",
    audioSizeBytes: null,
    aiProvider: null,
    aiModel: null,
    generationJobId: null,
    hasVocals: false,
    lyrics: null,
    timedLyrics: null,
    lyricSource: null,
    lyricEdited: false,
    status: "visible",
    hiddenAt: null,
    hiddenReason: null,
    gameEnabled: true,
    previewedAt: null,
    genres: [],
    moods: [],
    lyricConfirmed: false,
    createdAt: now,
    liked: false,
    ...overrides,
  };
}

test("parseFeedQuery parses genre/vocals/mood/play and rejects unknown values explicitly", () => {
  assert.deepEqual(parseFeedQuery(new URLSearchParams("")), {
    ok: true,
    query: { ...DEFAULT_FILTERS, limit: FEED_DEFAULT_LIMIT, cursor: null },
  });
  assert.equal(DEFAULT_FILTERS.genre, "all");
  assert.equal(DEFAULT_FILTERS.vocals, "all");
  assert.equal(DEFAULT_FILTERS.mood, "all");
  assert.equal(DEFAULT_FILTERS.play, "all");

  const ok = parseFeedQuery(
    new URLSearchParams("genre=guofeng&vocals=vocal&mood=rain&play=pure")
  );
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.query.genre, "guofeng");
    assert.equal(ok.query.vocals, "vocal");
    assert.equal(ok.query.mood, "rain");
    assert.equal(ok.query.play, "pure");
    assert.equal(
      hasActiveFeedFilters(ok.query),
      true
    );
    const round = parseFeedQuery(new URLSearchParams(feedQueryString(ok.query)));
    assert.deepEqual(round, ok);
  }

  assert.deepEqual(parseFeedQuery(new URLSearchParams("genre=metal")), {
    ok: false, error: "invalid_genre",
  });
  assert.deepEqual(parseFeedQuery(new URLSearchParams("vocals=solo")), {
    ok: false, error: "invalid_vocals",
  });
  assert.deepEqual(parseFeedQuery(new URLSearchParams("mood=sad")), {
    ok: false, error: "invalid_mood",
  });
  assert.deepEqual(parseFeedQuery(new URLSearchParams("play=arcade")), {
    ok: false, error: "invalid_play",
  });
});

test("filterAndSortTracks applies genre/vocals/mood/play, prompt keyword, and never leaks non-visible rows", () => {
  const rows = [
    makeRow({
      id: "rock-vocal",
      title: "摇滚夜",
      hasVocals: true,
      gameEnabled: true,
      genres: ["rock"],
      moods: ["hotblood"],
      templateId: "lane4-dot",
      difficulty: 3,
      prompt: "午夜街头摇滚",
    }),
    makeRow({
      id: "pure-guofeng",
      title: "山水纯音",
      hasVocals: false,
      gameEnabled: false,
      genres: ["guofeng"],
      moods: ["heal"],
      templateId: "ring-mixed",
      difficulty: 10,
      prompt: "古筝山水意境",
    }),
    makeRow({
      id: "private-rock",
      status: "private",
      hasVocals: true,
      genres: ["rock"],
    }),
    makeRow({
      id: "hidden-rock",
      status: "hidden",
      hasVocals: true,
      genres: ["rock"],
    }),
  ];
  const ids = (f: Partial<typeof DEFAULT_FILTERS>) =>
    filterAndSortTracks(rows, { ...DEFAULT_FILTERS, ...f })
      .map((r) => r.id)
      .sort();

  assert.deepEqual(ids({}), ["pure-guofeng", "rock-vocal"]); // private + hidden excluded
  assert.deepEqual(ids({ genre: "rock" }), ["rock-vocal"]);
  assert.deepEqual(ids({ vocals: "vocal" }), ["rock-vocal"]);
  assert.deepEqual(ids({ vocals: "instrumental" }), ["pure-guofeng"]);
  assert.deepEqual(ids({ mood: "heal" }), ["pure-guofeng"]);
  assert.deepEqual(ids({ play: "pure" }), ["pure-guofeng"]);
  assert.deepEqual(ids({ play: "playable" }), ["rock-vocal"]);

  // HTML rule: play === 'pure' ignores mode & difficulty filters.
  assert.deepEqual(ids({ play: "pure", mode: "lane", difficulty: "low" }), ["pure-guofeng"]);
  // HTML rule: mode filter requires gameEnabled !== false when play !== 'pure'.
  assert.deepEqual(ids({ mode: "ring" }), []); // only ring row is pure (gameEnabled=false)
  assert.deepEqual(ids({ mode: "lane" }), ["rock-vocal"]);

  // Keyword searches prompt in addition to title/artist/tags.
  assert.deepEqual(ids({ keyword: "古筝山水" }), ["pure-guofeng"]);
});
