import test from "node:test";
import assert from "node:assert/strict";
import {
  GENRE_FILTER_VALUES,
  MOOD_FILTER_VALUES,
  getTrackGenres,
  getTrackMoods,
} from "./genre-mood";

test("genre and mood filter vocabularies match HTML option sets", () => {
  assert.deepEqual([...GENRE_FILTER_VALUES], [
    "rock", "guofeng", "electronic", "pop", "hiphop", "rnb", "folk", "jazz", "lofi", "light",
  ]);
  assert.deepEqual([...MOOD_FILTER_VALUES], [
    "hotblood", "heal", "emo", "rain", "retro", "romance",
  ]);
});

test("getTrackGenres matches tags + prompt + title and excludes 赛博朋克 from punk rock", () => {
  const cyber = getTrackGenres({
    title: "赛博朋克夜行",
    tags: ["cyberpunk"],
    prompt: "电子 synthwave",
  });
  assert.ok(cyber.includes("electronic"));
  assert.ok(!cyber.includes("rock"), "赛博朋克/cyberpunk must not trigger punk/rock");

  const punk = getTrackGenres({ title: "朋克少女", tags: [], prompt: "" });
  assert.ok(punk.includes("rock"));

  const guofeng = getTrackGenres({ title: "夜行", tags: ["国风"], prompt: "轻电子" });
  assert.ok(guofeng.includes("guofeng"));
});

test("getTrackMoods matches multiple moods like HTML", () => {
  const moods = getTrackMoods({ title: "雨夜电台", tags: [], prompt: "温柔治愈的晚风" });
  assert.ok(moods.includes("rain"));
  assert.ok(moods.includes("heal"));
  assert.deepEqual(getTrackMoods({ title: "普通标题", tags: [], prompt: "" }), []);
});
