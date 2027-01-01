import assert from "node:assert/strict";
import test from "node:test";
import {
  buildPendingTrack,
  clearDraft,
  DRAFT_KEY,
  estimateDifficulty,
  LOCAL_SONG_DURATION_MS,
  normalizePending,
  parseBpm,
  readDraft,
  suggestTrackTitle,
  writeDraft,
  type StudioDraft,
} from "./studio-draft";

function memoryStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

test("parseBpm extracts in-range BPM from text and falls back deterministically", () => {
  assert.equal(parseBpm("cyberpunk 128bpm synth", 10), 128);
  assert.equal(parseBpm("168 BPM fast hardcore", 10), 168);
  assert.equal(parseBpm("50bpm too slow", 20), 82 + (20 % 88));
  assert.equal(parseBpm("no bpm mention", 12), 82 + (12 % 88));
});

test("estimateDifficulty stays inside [1, 12] for intense or chill prompts", () => {
  const hard = estimateDifficulty("超高速 fast hardcore 双押 chord intense");
  const chill = estimateDifficulty("舒缓 chill lofi slow");
  assert.ok(hard > chill);
  assert.ok(hard <= 12 && hard >= 1);
  assert.ok(chill >= 1 && chill <= 12);
});

test("buildPendingTrack is deterministic, honors remix source and audio source flags", () => {
  const a = buildPendingTrack({ text: "128bpm neon", audioSource: "ai", hasVocals: true, generationJobId: "job-1", audioDurationMs: 51000 });
  const b = buildPendingTrack({ text: "128bpm neon", audioSource: "ai", hasVocals: true, generationJobId: "job-1", audioDurationMs: 51000 });
  assert.deepEqual(a, b);
  assert.equal(a.bpm, 128);
  assert.equal(a.audioSource, "ai");
  assert.equal(a.hasVocals, true);
  assert.equal(a.generationJobId, "job-1");
  assert.equal(a.audioDurationMs, 51000);

  const local = buildPendingTrack({ text: "chill lofi", audioSource: "local_synth" });
  assert.equal(local.audioDurationMs, LOCAL_SONG_DURATION_MS);
  assert.equal(local.hasVocals, false);

  const remix = buildPendingTrack({
    text: "new vibe 140bpm",
    audioSource: "ai",
    remixOf: { id: "t1", bpm: 96, difficulty: 4, chartSeed: 500, coverSeed: 600 },
  });
  assert.equal(remix.bpm, 96);
  assert.equal(remix.difficulty, 4);
  assert.equal(remix.chartSeed, 507);
  assert.equal(remix.coverSeed, 613);
});

test("readDraft/writeDraft/clearDraft round-trip and sanitize legacy values", () => {
  const storage = memoryStorage();
  const draft: StudioDraft = {
    prompt: "night drive",
    title: "Night",
    importName: null,
    tplMode: "ring",
    tplLanes: 6,
    tplStyle: "hold",
    pending: null,
    genMode: "import",
    makeInstrumental: false,
    activeJobId: "job-42",
  };
  writeDraft(draft, storage);
  const loaded = readDraft(storage);
  assert.deepEqual(loaded, draft);

  clearDraft(storage);
  assert.equal(readDraft(storage), null);
});

test("readDraft tolerates malformed JSON, missing fields and storage errors", () => {
  assert.equal(readDraft(memoryStorage({ [DRAFT_KEY]: "{bad json" })), null);
  assert.equal(readDraft(memoryStorage({ [DRAFT_KEY]: JSON.stringify({ prompt: "x" }) })), null);

  const partial = readDraft(
    memoryStorage({
      [DRAFT_KEY]: JSON.stringify({
        prompt: "p",
        title: "t",
        tplLanes: 5,
        tplStyle: "weird",
        genMode: "other",
        pending: { title: "broken" },
      }),
    })
  );
  assert.ok(partial);
  assert.equal(partial.tplLanes, 4);
  assert.equal(partial.tplStyle, "dot");
  assert.equal(partial.genMode, "ai");
  assert.equal(partial.pending, null);

  const brokenStorage = {
    getItem() {
      throw new Error("denied");
    },
    setItem() {
      throw new Error("quota");
    },
    removeItem() {
      throw new Error("denied");
    },
  };
  assert.equal(readDraft(brokenStorage), null);
  assert.doesNotThrow(() => writeDraft({} as StudioDraft, brokenStorage));
  assert.doesNotThrow(() => clearDraft(brokenStorage));
});

test("normalizePending preserves audioSource consistency", () => {
  assert.equal(normalizePending({ bpm: 120, sourceType: "imported" }).audioSource, "imported");
  assert.equal(normalizePending({ bpm: 120, sourceType: "generated" }).audioSource, "local_synth");
  assert.equal(normalizePending({ bpm: 120, audioSource: "ai" }).audioSource, "ai");
});

test("suggestTrackTitle extracts concise phrases without BPM numbers or Remix labels", () => {
  assert.equal(suggestTrackTitle("超频心跳 168BPM，高速鼓点与失真贝斯", "兜底"), "超频心跳");
  assert.equal(suggestTrackTitle("赛博雨夜、女声切片、128BPM", "兜底"), "赛博雨夜");
  assert.equal(suggestTrackTitle("Cyber rain night, 128 BPM, 4K", "兜底"), "Cyber rain night");
  assert.equal(suggestTrackTitle("  128BPM  ,  ", "未命名作品"), "未命名作品");
});

test("buildPendingTrack carries a suggested title and readDraft backfills legacy empty titles", () => {
  const p = buildPendingTrack({ text: "玻璃海日落 96bpm", audioSource: "local_synth" });
  assert.equal(p.title, "玻璃海日落");

  const legacy = readDraft(
    memoryStorage({
      [DRAFT_KEY]: JSON.stringify({
        prompt: "玻璃海日落 96bpm",
        title: "",
        tplMode: "lane",
        tplLanes: 4,
        tplStyle: "dot",
        pending: p,
      }),
    })
  );
  assert.ok(legacy);
  assert.equal(legacy.title, "玻璃海日落");
});
