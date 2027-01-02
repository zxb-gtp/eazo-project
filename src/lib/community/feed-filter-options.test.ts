import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  GENRE_LABEL_KEYS,
  MOOD_LABEL_KEYS,
  PLAY_LABEL_KEYS,
  VOCAL_LABEL_KEYS,
  hasAnyFeedFilter,
  toFeedApiFilters,
} from "./feed-filter-options";
import { feedQueryString } from "./feed-query";
import { DEFAULT_FILTERS } from "@/lib/tracks/demo-track";

function lookup(obj: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((acc, k) => (acc && typeof acc === "object" ? (acc as Record<string, unknown>)[k] : undefined), obj);
}

test("all genre/vocal/mood/play label keys exist as non-empty strings in both locales", () => {
  const zh = JSON.parse(fs.readFileSync("src/i18n/locales/zh-CN.json", "utf8"));
  const en = JSON.parse(fs.readFileSync("src/i18n/locales/en-US.json", "utf8"));
  for (const dict of [GENRE_LABEL_KEYS, VOCAL_LABEL_KEYS, MOOD_LABEL_KEYS, PLAY_LABEL_KEYS]) {
    for (const key of Object.values(dict)) {
      assert.equal(typeof lookup(zh, key), "string", `missing zh ${key}`);
      assert.equal(typeof lookup(en, key), "string", `missing en ${key}`);
    }
  }
});

test("toFeedApiFilters passes all 8 dimensions and ignores mode/difficulty when play='pure'", () => {
  const api = toFeedApiFilters(
    { mode: "ring", difficulty: "high", bpm: "mid", genre: "rock", vocals: "vocal", mood: "rain", play: "pure" },
    "latest",
    "  霓虹  "
  );
  assert.equal(api.mode, "all");
  assert.equal(api.difficulty, "all");
  assert.equal(api.genre, "rock");
  assert.equal(api.vocals, "vocal");
  assert.equal(api.mood, "rain");
  assert.equal(api.play, "pure");
  assert.equal(api.keyword, "霓虹");
  assert.equal(api.bpm, "mid");
  const qs = feedQueryString(api, 20, null);
  assert.ok(!qs.includes("cursor=")); // cursor=null -> first page
  assert.ok(qs.includes("play=pure") && qs.includes("genre=rock") && qs.includes("q="));

  const nonPure = toFeedApiFilters({ ...DEFAULT_FILTERS, mode: "lane", difficulty: "low" }, "hot", "");
  assert.equal(nonPure.mode, "lane");
  assert.equal(nonPure.difficulty, "low");
});

test("hasAnyFeedFilter detects any of the 7 dimensions", () => {
  assert.equal(hasAnyFeedFilter({ ...DEFAULT_FILTERS }), false);
  assert.equal(hasAnyFeedFilter({ ...DEFAULT_FILTERS, mood: "emo" }), true);
  assert.equal(hasAnyFeedFilter({ ...DEFAULT_FILTERS, play: "pure" }), true);
});
