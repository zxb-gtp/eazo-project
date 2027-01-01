import test from "node:test";
import assert from "node:assert/strict";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import {
  LIST_TRACKS_INPUT_SCHEMA,
  listTracksInputObjectSchema,
  registerReadOnlyTrackTools,
} from "./tracks";
import { BPM_RANGES } from "@/lib/community/filter-tracks";

type ToolHandler = (args: Record<string, unknown>) => Promise<CallToolResult>;

function captureTools(userId = "user-from-session") {
  const handlers = new Map<string, ToolHandler>();
  const configs = new Map<string, { inputSchema: Record<string, unknown> }>();
  const fakeServer = {
    registerTool(name: string, config: { inputSchema: Record<string, unknown> }, cb: ToolHandler) {
      handlers.set(name, cb);
      configs.set(name, config);
    },
  } as unknown as McpServer;
  registerReadOnlyTrackTools(fakeServer, userId);
  return { handlers, configs };
}

test("list_tracks input schema applies defaults, bounds enums/limits and never exposes userId", () => {
  assert.equal("userId" in LIST_TRACKS_INPUT_SCHEMA, false);
  const defaults = listTracksInputObjectSchema.parse({});
  assert.deepEqual(defaults, {
    sort: "latest",
    mode: "all",
    difficulty: "all",
    bpm: "all",
    limit: 10,
  });

  const custom = listTracksInputObjectSchema.parse({
    sort: "hot",
    mode: "ring",
    difficulty: "high",
    bpm: "mid",
    q: " 霓虹 ",
    limit: 20,
    cursor: "abc",
  });
  assert.deepEqual(custom, {
    sort: "hot",
    mode: "ring",
    difficulty: "high",
    bpm: "mid",
    q: "霓虹",
    limit: 20,
    cursor: "abc",
  });

  assert.equal(listTracksInputObjectSchema.safeParse({ mode: "sideways" }).success, false);
  assert.equal(listTracksInputObjectSchema.safeParse({ sort: "random" }).success, false);
  assert.equal(listTracksInputObjectSchema.safeParse({ difficulty: "hard" }).success, false);
  assert.equal(listTracksInputObjectSchema.safeParse({ bpm: "fast" }).success, false);
  assert.equal(listTracksInputObjectSchema.safeParse({ q: "a".repeat(101) }).success, false);
  assert.equal(listTracksInputObjectSchema.safeParse({ limit: 0 }).success, false);
  assert.equal(listTracksInputObjectSchema.safeParse({ limit: 51 }).success, false);
  assert.equal(listTracksInputObjectSchema.safeParse({ limit: 2.5 }).success, false);
});

test("list_tracks handler filters, paginates and validates cursor against shared store", async () => {
  const prevMock = process.env.EAZO_LOCAL_PREVIEW_MOCK;
  process.env.EAZO_LOCAL_PREVIEW_MOCK = "1";
  try {
    const { handlers } = captureTools();
    const listTracks = handlers.get("list_tracks")!;

    const firstRes = await listTracks(listTracksInputObjectSchema.parse({ limit: 2, sort: "latest" }));
    assert.equal(firstRes.isError, undefined);
    const first = firstRes.structuredContent as {
      tracks: { id: string }[];
      count: number;
      total: number;
      nextCursor: string | null;
      hasMore: boolean;
    };
    assert.equal(first.count, 2);
    assert.ok(first.total >= 2);
    assert.equal(first.hasMore, true);
    assert.ok(first.nextCursor);

    const secondRes = await listTracks(
      listTracksInputObjectSchema.parse({ limit: 2, sort: "latest", cursor: first.nextCursor })
    );
    const second = secondRes.structuredContent as { tracks: { id: string }[] };
    assert.equal(second.tracks.length, 2);
    assert.equal(
      second.tracks.some((t) => first.tracks.some((f) => f.id === t.id)),
      false
    );

    // Filter by mode & bpm & difficulty reduces total and matches constraints.
    const ringRes = await listTracks(
      listTracksInputObjectSchema.parse({ mode: "ring", bpm: "high", limit: 50 })
    );
    const ring = ringRes.structuredContent as {
      tracks: { bpm: number; templateId: string }[];
      total: number;
      count: number;
      hasMore: boolean;
    };
    assert.equal(ring.count, ring.tracks.length);
    assert.ok(ring.tracks.every((t) => t.bpm >= BPM_RANGES.high[0]));

    // Cursor mismatched with sort returns a tool-level errorResult, not a crash.
    const mismatch = await listTracks({ limit: 5, sort: "hot", mode: "all", difficulty: "all", bpm: "all", cursor: first.nextCursor! });
    assert.equal(mismatch.isError, true);
  } finally {
    if (prevMock === undefined) delete process.env.EAZO_LOCAL_PREVIEW_MOCK;
    else process.env.EAZO_LOCAL_PREVIEW_MOCK = prevMock;
  }
});

test("list_tracks configs never accept userId or include write tools", () => {
  const { configs } = captureTools();
  for (const config of configs.values()) {
    assert.equal("userId" in config.inputSchema, false);
  }
  assert.deepEqual([...configs.keys()].sort(), ["get_track", "list_my_tracks", "list_tracks"]);
});
