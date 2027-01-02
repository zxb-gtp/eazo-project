import test from "node:test";
import assert from "node:assert/strict";
import {
  BPM_RANGES,
  DEFAULT_FILTERS,
  compareFeedOrder,
  filterAndSortTracks,
  hasActiveFeedFilters,
  isAfterFeedCursor,
  type FeedFilters,
} from "./filter-tracks";
import {
  FEED_DEFAULT_LIMIT,
  FEED_MAX_LIMIT,
  clampFeedLimit,
  decodeFeedCursor,
  encodeFeedCursor,
  escapeLikePattern,
  feedQueryString,
  parseFeedQuery,
} from "./feed-query";
import { templateIdsForMode } from "@/lib/game/templates";
import type { TrackWithLike } from "@/lib/db/queries/tracks";

test("parseFeedQuery applies defaults when no params are present", () => {
  assert.deepEqual(parseFeedQuery(new URLSearchParams("")), {
    ok: true,
    query: { ...DEFAULT_FILTERS, limit: FEED_DEFAULT_LIMIT, cursor: null },
  });
  assert.equal(hasActiveFeedFilters(DEFAULT_FILTERS), false);
  assert.equal(hasActiveFeedFilters({ ...DEFAULT_FILTERS, sort: "hot" }), false);
  assert.equal(hasActiveFeedFilters({ ...DEFAULT_FILTERS, keyword: "  " }), false);
  assert.equal(hasActiveFeedFilters({ ...DEFAULT_FILTERS, mode: "ring" }), true);
  assert.equal(hasActiveFeedFilters({ ...DEFAULT_FILTERS, keyword: "霓虹" }), true);
});

test("parseFeedQuery reads valid filter params and trims the keyword", () => {
  const parsed = parseFeedQuery(
    new URLSearchParams("sort=hot&mode=ring&difficulty=mid&bpm=high&q=%20%E9%9C%93%E8%99%B9%20&limit=20")
  );
  assert.deepEqual(parsed, {
    ok: true,
    query: {
      ...DEFAULT_FILTERS,
      sort: "hot",
      mode: "ring",
      difficulty: "mid",
      bpm: "high",
      keyword: "霓虹",
      limit: 20,
      cursor: null,
    },
  });
});

test("parseFeedQuery rejects unknown enums and overly long keywords", () => {
  assert.deepEqual(parseFeedQuery(new URLSearchParams("sort=random")), {
    ok: false,
    error: "invalid_sort",
  });
  assert.deepEqual(parseFeedQuery(new URLSearchParams("mode=sideways")), {
    ok: false,
    error: "invalid_mode",
  });
  assert.deepEqual(parseFeedQuery(new URLSearchParams("difficulty=hard")), {
    ok: false,
    error: "invalid_difficulty",
  });
  assert.deepEqual(parseFeedQuery(new URLSearchParams("bpm=fast")), {
    ok: false,
    error: "invalid_bpm",
  });
  assert.deepEqual(parseFeedQuery(new URLSearchParams(`q=${"a".repeat(101)}`)), {
    ok: false,
    error: "keyword_too_long",
  });
});

test("limit is clamped into 1..100 with safe fallback", () => {
  assert.equal(clampFeedLimit(undefined), FEED_DEFAULT_LIMIT);
  assert.equal(clampFeedLimit("abc"), FEED_DEFAULT_LIMIT);
  assert.equal(clampFeedLimit("0"), 1);
  assert.equal(clampFeedLimit("-5"), 1);
  assert.equal(clampFeedLimit("1000"), FEED_MAX_LIMIT);
  assert.equal(clampFeedLimit(25.9), 25);
  const parsed = parseFeedQuery(new URLSearchParams("limit=999"));
  assert.equal(parsed.ok && parsed.query.limit, FEED_MAX_LIMIT);
});

test("feedQueryString omits defaults and round-trips through parseFeedQuery", () => {
  assert.equal(feedQueryString(), "");
  assert.equal(feedQueryString(DEFAULT_FILTERS), "");
  const filters: FeedFilters = {
    ...DEFAULT_FILTERS,
    sort: "hot",
    mode: "trackless",
    difficulty: "low",
    bpm: "high",
    keyword: "  霓虹 100% ",
  };
  const qs = feedQueryString(filters, 30);
  const parsed = parseFeedQuery(new URLSearchParams(qs));
  assert.deepEqual(parsed, {
    ok: true,
    query: { ...filters, keyword: "霓虹 100%", limit: 30, cursor: null },
  });
});

test("escapeLikePattern neutralises LIKE wildcards and backslashes", () => {
  assert.equal(escapeLikePattern("100%_a\\b"), "100\\%\\_a\\\\b");
  assert.equal(escapeLikePattern("霓虹"), "霓虹");
});

test("templateIdsForMode resolves current templates, legacy aliases and the fallback mode", () => {
  const lane = templateIdsForMode("lane");
  const ring = templateIdsForMode("ring");
  const trackless = templateIdsForMode("trackless");
  assert.ok(lane.includes("lane4-dot"));
  assert.ok(lane.includes("lane6-mix")); // legacy alias resolves to lane6-mixed
  assert.ok(ring.includes("ring-mixed"));
  assert.ok(ring.includes("ring")); // legacy alias
  assert.ok(trackless.includes("trackless-dot"));
  assert.ok(trackless.includes("trackless"));
  // Every current template id belongs to exactly one mode bucket.
  const all = [...lane, ...ring, ...trackless];
  assert.equal(new Set(all).size, all.length);
});

function track(overrides: Partial<TrackWithLike>): TrackWithLike {
  const now = new Date("2026-12-20T00:00:00Z");
  return {
    id: "00000000-0000-4000-8000-000000000001",
    userId: "u",
    title: "霓虹夜行",
    artist: "合成器幽灵",
    bpm: 128,
    difficulty: 5,
    tags: ["synthwave", "night"],
    prompt: null,
    sourceType: "generated",
    coverSeed: 1,
    chartSeed: 1,
    templateId: "lane4-dot",
    likesCount: 10,
    playsCount: 0,
    audioStorageKey: null,
    audioSource: "local_synth",
    audioDurationMs: 48000,
    audioFormat: "mp3",
    audioSizeBytes: null,
    aiProvider: null,
    aiModel: null,
    generationJobId: null,
    hasVocals: false,
    lyrics: null,
    timedLyrics: null,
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

test("filterAndSortTracks matches keyword on title, artist and tags case-insensitively", () => {
  const rows = [
    track({ id: "1", title: "Neon Drive", artist: "A", tags: [] }),
    track({ id: "2", title: "午夜", artist: "Synth Ghost", tags: [] }),
    track({ id: "3", title: "无题", artist: "B", tags: ["CityPop"] }),
    track({ id: "4", title: "无关", artist: "C", tags: ["rock"] }),
  ];
  const pick = (keyword: string) =>
    filterAndSortTracks(rows, { ...DEFAULT_FILTERS, keyword }).map((t) => t.id);
  assert.deepEqual(pick("neon"), ["1"]);
  assert.deepEqual(pick("ghost"), ["2"]);
  assert.deepEqual(pick("citypop"), ["3"]);
  // Same createdAt falls back to deterministic id DESC, matching SQL ORDER BY.
  assert.deepEqual(pick("  "), ["4", "3", "2", "1"]);
});

test("filterAndSortTracks applies mode, difficulty and bpm ranges like the SQL feed", () => {
  const rows = [
    track({ id: "lane", templateId: "lane8-mixed", difficulty: 3, bpm: 90 }),
    track({ id: "legacy-ring", templateId: "ring", difficulty: 6, bpm: 120 }),
    track({ id: "ring-mixed", templateId: "ring-mixed", difficulty: 10, bpm: 150 }),
    track({ id: "unknown", templateId: "mystery-template", difficulty: 5, bpm: 128 }),
  ];
  // Unknown template ids fall back to the default template (lane4-dot → lane).
  assert.deepEqual(
    filterAndSortTracks(rows, { ...DEFAULT_FILTERS, mode: "lane" }).map((t) => t.id).sort(),
    ["lane", "unknown"]
  );
  assert.deepEqual(
    filterAndSortTracks(rows, { ...DEFAULT_FILTERS, mode: "ring" }).map((t) => t.id).sort(),
    ["legacy-ring", "ring-mixed"]
  );
  assert.deepEqual(
    filterAndSortTracks(rows, { ...DEFAULT_FILTERS, difficulty: "mid" }).map((t) => t.id).sort(),
    ["legacy-ring", "unknown"]
  );
  assert.deepEqual(
    filterAndSortTracks(rows, { ...DEFAULT_FILTERS, bpm: "high" })
      .map((t) => t.id)
      .sort(),
    ["ring-mixed", "unknown"]
  );
});

test("BPM filter buckets match prototype bpmBucket boundaries (<=105 / 106-125 / >=126)", () => {
  assert.deepEqual(BPM_RANGES.low, [0, 105]);
  assert.deepEqual(BPM_RANGES.mid, [106, 125]);
  assert.deepEqual(BPM_RANGES.high, [126, 2_147_483_647]);
  const rows = [0, 105, 106, 125, 126, 220].map((bpm) =>
    track({ id: `bpm-${bpm}`, bpm })
  );
  const pick = (bpm: "low" | "mid" | "high") =>
    filterAndSortTracks(rows, { ...DEFAULT_FILTERS, bpm })
      .map((t) => t.bpm)
      .sort((a, b) => a - b);
  assert.deepEqual(pick("low"), [0, 105]);
  assert.deepEqual(pick("mid"), [106, 125]);
  assert.deepEqual(pick("high"), [126, 220]);
});

test("filterAndSortTracks sorts latest by time and hot by likes with a time tiebreak", () => {
  const rows = [
    track({ id: "old-hot", likesCount: 50, createdAt: new Date("2026-12-01T00:00:00Z") }),
    track({ id: "new-cold", likesCount: 1, createdAt: new Date("2026-12-25T00:00:00Z") }),
    track({ id: "mid-hot", likesCount: 50, createdAt: new Date("2026-12-10T00:00:00Z") }),
  ];
  assert.deepEqual(
    filterAndSortTracks(rows, { ...DEFAULT_FILTERS, sort: "latest" }).map((t) => t.id),
    ["new-cold", "mid-hot", "old-hot"]
  );
  assert.deepEqual(
    filterAndSortTracks(rows, { ...DEFAULT_FILTERS, sort: "hot" }).map((t) => t.id),
    ["mid-hot", "old-hot", "new-cold"]
  );
});

test("BPM range bounds stay inside PostgreSQL int4 range for SQL binds", () => {
  // tracks.bpm is a 4-byte integer; Number.MAX_SAFE_INTEGER overflows it (22003).
  const PG_INT4_MAX = 2_147_483_647;
  for (const [min, max] of Object.values(BPM_RANGES)) {
    assert.ok(Number.isInteger(min) && Number.isInteger(max));
    assert.ok(min >= 0 && max <= PG_INT4_MAX, `range [${min}, ${max}] exceeds int4`);
  }
});

test("keyset cursor codec round-trips and rejects tampered, non-uuid or sort-mismatched cursors", () => {
  const item = track({
    id: "3f2504e0-4f89-41d3-9a0c-0305e82c3301",
    createdAt: new Date("2026-12-25T10:20:30.456Z"),
    likesCount: 42,
  });
  const encoded = encodeFeedCursor(item, "hot");
  assert.match(encoded, /^[A-Za-z0-9_-]+$/);
  assert.deepEqual(decodeFeedCursor(encoded, "hot"), {
    sort: "hot",
    createdAtMs: Date.parse("2026-12-25T10:20:30.456Z"),
    likesCount: 42,
    id: "3f2504e0-4f89-41d3-9a0c-0305e82c3301",
  });
  assert.equal(decodeFeedCursor(encoded, "latest"), null); // sort mismatch
  assert.equal(decodeFeedCursor("not-base64-!!!", "hot"), null);
  assert.equal(decodeFeedCursor("a".repeat(600), "hot"), null);
  const badUuid = btoa(
    JSON.stringify({ v: 1, s: "hot", t: 1, l: 1, i: "1); drop table tracks;--" })
  )
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  assert.equal(decodeFeedCursor(badUuid, "hot"), null);

  // parseFeedQuery rejects invalid cursor with invalid_cursor and round-trips valid cursor.
  const parsedOk = parseFeedQuery(new URLSearchParams(`sort=hot&cursor=${encoded}`));
  assert.deepEqual(parsedOk, {
    ok: true,
    query: { ...DEFAULT_FILTERS, sort: "hot", cursor: encoded, limit: FEED_DEFAULT_LIMIT },
  });
  assert.deepEqual(parseFeedQuery(new URLSearchParams("cursor=garbage")), {
    ok: false,
    error: "invalid_cursor",
  });
  assert.deepEqual(parseFeedQuery(new URLSearchParams(`sort=latest&cursor=${encoded}`)), {
    ok: false,
    error: "invalid_cursor",
  });
  const qs = feedQueryString({ sort: "hot" }, 20, encoded);
  assert.deepEqual(parseFeedQuery(new URLSearchParams(qs)), {
    ok: true,
    query: { ...parsedOk.query, limit: 20 },
  });
});

test("isAfterFeedCursor and compareFeedOrder paginate without duplicates or gaps including ties", () => {
  const sameTime = new Date("2026-12-25T00:00:00.000Z");
  const rows = [
    track({ id: "00000000-0000-4000-8000-000000000001", likesCount: 10, createdAt: sameTime }),
    track({ id: "00000000-0000-4000-8000-000000000002", likesCount: 10, createdAt: sameTime }),
    track({ id: "00000000-0000-4000-8000-000000000003", likesCount: 10, createdAt: sameTime }),
    track({ id: "00000000-0000-4000-8000-000000000004", likesCount: 5, createdAt: sameTime }),
  ];
  for (const sort of ["hot", "latest"] as const) {
    const ordered = [...rows].sort((a, b) => compareFeedOrder(sort, a, b));
    const collected: string[] = [];
    let cursor: ReturnType<typeof decodeFeedCursor> = null;
    while (true) {
      const remaining = cursor ? ordered.filter((t) => isAfterFeedCursor(sort, t, cursor!)) : ordered;
      const page = remaining.slice(0, 2);
      if (!page.length) break;
      collected.push(...page.map((t) => t.id));
      if (remaining.length <= 2) break;
      const last = page[page.length - 1];
      cursor = decodeFeedCursor(encodeFeedCursor(last, sort), sort);
    }
    assert.deepEqual(collected, ordered.map((t) => t.id));
    assert.equal(new Set(collected).size, ordered.length);
  }
});
