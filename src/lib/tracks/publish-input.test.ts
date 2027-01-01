import test from "node:test";
import assert from "node:assert/strict";
import {
  createTrackSchema,
  normalizePublishSeed,
  withTruthfulSourceTag,
} from "./publish-input";

const validBase = {
  title: "霓虹雨夜",
  bpm: 128,
  difficulty: 6,
  tags: ["Synthwave"],
  sourceType: "generated" as const,
  coverSeed: 1,
  chartSeed: 7,
};

test("createTrackSchema accepts real frontend template tags up to 32 chars and rejects oversize/empty tags", () => {
  const enTags = ["✦ Trackless · Holds", "▮▮ 4-lane · Mixed", "◎ Ring · Holds"];
  const ok = createTrackSchema.safeParse({ ...validBase, tags: enTags });
  assert.equal(ok.success, true);

  const trimmed = createTrackSchema.parse({ ...validBase, tags: ["  Synthwave  "] });
  assert.deepEqual(trimmed.tags, ["Synthwave"]);

  assert.equal(
    createTrackSchema.safeParse({ ...validBase, tags: ["x".repeat(32)] }).success,
    true
  );
  assert.equal(
    createTrackSchema.safeParse({ ...validBase, tags: ["x".repeat(33)] }).success,
    false
  );
  assert.equal(createTrackSchema.safeParse({ ...validBase, tags: ["   "] }).success, false);
  assert.equal(
    createTrackSchema.safeParse({ ...validBase, tags: Array(7).fill("tag") }).success,
    false
  );
});

test("createTrackSchema accepts zero and uint32 seeds and normalizePublishSeed keeps int4 range", () => {
  for (const seed of [0, 1, 999_999, 1_000_000, 4_294_967_295]) {
    const r = createTrackSchema.safeParse({
      ...validBase,
      sourceType: "imported",
      coverSeed: seed,
      chartSeed: seed,
    });
    assert.equal(r.success, true, `seed ${seed} should be accepted`);
  }
  assert.equal(createTrackSchema.safeParse({ ...validBase, coverSeed: -1 }).success, false);
  assert.equal(
    createTrackSchema.safeParse({ ...validBase, coverSeed: 4_294_967_296 }).success,
    false
  );

  assert.equal(normalizePublishSeed(0), 0);
  assert.equal(normalizePublishSeed(500_000), 500_000);
  const INT4_MAX = 2_147_483_647;
  for (const input of [0, 1_000_000, INT4_MAX, INT4_MAX + 1, 4_294_967_295]) {
    const out = normalizePublishSeed(input);
    assert.ok(Number.isInteger(out) && out >= 0 && out < INT4_MAX, `bad normalized seed ${out}`);
    assert.equal(normalizePublishSeed(input), out);
  }
  // Seeds already in int4 non-negative range stay unchanged.
  assert.equal(normalizePublishSeed(INT4_MAX - 1), INT4_MAX - 1);
});

test("createTrackSchema accepts short imported clips >=1s and keeps existing field guards", () => {
  assert.equal(
    createTrackSchema.safeParse({ ...validBase, sourceType: "imported", audioDurationMs: 3_000 }).success,
    true
  );
  assert.equal(
    createTrackSchema.safeParse({ ...validBase, audioDurationMs: 1_000 }).success,
    true
  );
  assert.equal(
    createTrackSchema.safeParse({ ...validBase, audioDurationMs: 999 }).success,
    false
  );
  assert.equal(
    createTrackSchema.safeParse({ ...validBase, audioDurationMs: 600_001 }).success,
    false
  );

  assert.equal(createTrackSchema.safeParse({ ...validBase, title: "" }).success, false);
  assert.equal(createTrackSchema.safeParse({ ...validBase, title: "a".repeat(61) }).success, false);
  assert.equal(createTrackSchema.safeParse({ ...validBase, bpm: 59 }).success, false);
  assert.equal(createTrackSchema.safeParse({ ...validBase, bpm: 221 }).success, false);
  assert.equal(createTrackSchema.safeParse({ ...validBase, difficulty: 0 }).success, false);
  assert.equal(createTrackSchema.safeParse({ ...validBase, difficulty: 13 }).success, false);
  assert.equal(
    createTrackSchema.safeParse({ ...validBase, templateId: "not-a-template" }).success,
    false
  );
});

test("withTruthfulSourceTag keeps compliance labels and never labels imported audio as AI", () => {
  assert.deepEqual(withTruthfulSourceTag(["Synthwave", "本地合成"], "ai"), ["AI 生成", "Synthwave"]);
  assert.deepEqual(withTruthfulSourceTag(["Synthwave", "AI 生成"], "local_synth"), [
    "本地合成",
    "Synthwave",
  ]);
  const imported = withTruthfulSourceTag(["AI 生成", "Synthwave"], "imported");
  assert.deepEqual(imported, ["Synthwave"]);
  assert.equal(imported.includes("AI 生成"), false);
});
