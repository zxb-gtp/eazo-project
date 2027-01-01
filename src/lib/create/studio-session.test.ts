import assert from "node:assert/strict";
import test from "node:test";
import {
  createDefaultSession,
  readStudioSession,
  STUDIO_SESSION_KEY,
  writeStudioSession,
  clearStudioSession,
  sanitizeSession,
  type StorageLike,
} from "./studio-session";

function memStorage(): StorageLike {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
  };
}

test("studio session round-trips through storage and clears cleanly", () => {
  const s = memStorage();
  const session = {
    ...createDefaultSession(),
    prompt: "赛博雨夜",
    draft: {
      publishedTrackId: null,
      generationJobId: null,
      id: "d1",
      title: "赛博雨夜",
      artist: "夜行客",
      bpm: 112,
      difficulty: 6,
      mode: "lane" as const,
      lanes: 4,
      noteStyle: "mixed" as const,
      tags: ["Synthwave"],
      audioSource: "ai" as const,
      durationMs: 50000,
      likes: 0,
      plays: 0,
      coverSeed: 0,
      chartSeed: 10,
      createdAt: 12345,
      status: "visible" as const,
      prompt: "赛博雨夜",
      hasVocals: false,
      lyrics: null,
      published: false,
    },
  };
  writeStudioSession(session, s);
  assert.deepEqual(readStudioSession(s), session);
  clearStudioSession(s);
  assert.equal(s.getItem(STUDIO_SESSION_KEY), null);
  assert.equal(readStudioSession(s), null);
});

test("studio session rejects malformed json and out-of-range values are clamped", () => {
  const s = memStorage();
  s.setItem(STUDIO_SESSION_KEY, "{bad");
  assert.equal(readStudioSession(s), null);
  const clean = sanitizeSession({
    mode: "import",
    voice: "vocal",
    prompt: "x".repeat(600),
    template: { mode: "weird", lanes: 99, noteStyle: "bad", difficulty: 42 },
  });
  assert.ok(clean);
  assert.equal(clean.mode, "import");
  assert.equal(clean.prompt.length, 500);
  assert.deepEqual(clean.template, { mode: "lane", lanes: 4, noteStyle: "mixed", difficulty: 12 });
});
