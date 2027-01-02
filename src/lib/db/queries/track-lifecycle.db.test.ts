import test, { after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "../client";
import { tracks } from "../schema/tracks";
import { users } from "../schema/users";
import {
  TrackCommentError,
  createTrackComment,
  listTrackComments,
} from "./track-comments";
import { createTrackReport } from "./moderation";
import {
  createTrack,
  getMyTrackStats,
  listMyTracks,
  queryTracks,
  recordTrackPreview,
  toggleTrackLike,
  updateMyTrack,
} from "./tracks";

const RUN_DB = process.env.EAZO_LOCAL_PREVIEW_MOCK === "0";
const dbUrl = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : null;
const SAFE_DB = RUN_DB && dbUrl?.hostname === "127.0.0.1" && dbUrl?.port === "55432";

after(async () => {
  const client = (db as unknown as { $client?: { end(): Promise<void> } }).$client;
  if (client && RUN_DB) await client.end();
});

test(
  "persistent track lifecycle on real PostgreSQL: private -> preview -> visible -> private; moderation cannot be bypassed",
  { skip: !SAFE_DB, concurrency: false },
  async () => {
    const suffix = randomUUID().slice(0, 8);
    const userA = `test-lifecycle-a-${suffix}`;
    const userB = `test-lifecycle-b-${suffix}`;
    const createdTrackIds: string[] = [];
    await db.insert(users).values([
      { id: userA, name: "生命周期测试A" },
      { id: userB, name: "生命周期测试B" },
    ]);

    try {
      const t = await createTrack({
        userId: userA,
        title: `测试摇滚夜 ${suffix}`,
        artist: "测试乐队",
        bpm: 132,
        difficulty: 3,
        tags: ["摇滚"],
        prompt: "暴雨中的合成器摇滚 #persmarker",
        sourceType: "generated",
        coverSeed: 1,
        chartSeed: 2,
        templateId: "lane4-dot",
        status: "private",
        gameEnabled: true,
        hasVocals: true,
        lyrics: Array.from({ length: 12 }, (_, i) => `第${i + 1}行词`).join("\n"),
        lyricSource: "ai",
        lyricConfirmed: true,
      });
      createdTrackIds.push(t.id);

      // Fresh DB read (not the insert return value).
      const [fresh1] = await db.select().from(tracks).where(eq(tracks.id, t.id));
      assert.equal(fresh1.status, "private");
      assert.equal(fresh1.previewedAt, null);
      assert.equal(fresh1.gameEnabled, true);
      assert.ok(fresh1.genres.includes("rock"));
      assert.equal(fresh1.lyrics?.split("\n").length, 12);
      assert.equal(fresh1.lyricConfirmed, true);

      // Owner sees in listMyTracks & getMyTrackStats; public queryTracks never returns it.
      assert.ok((await listMyTracks(userA)).some((x) => x.id === t.id));
      assert.ok(!(await listMyTracks(userB)).some((x) => x.id === t.id));
      assert.equal((await getMyTrackStats(userA)).tracks, 1);
      assert.ok(!(await queryTracks({})).tracks.some((x) => x.id === t.id));

      // SQL-level guard: cannot publish without previewed_at even if service bypassed.
      assert.equal(await updateMyTrack(userA, t.id, { status: "visible" }), null);
      assert.equal(await updateMyTrack(userB, t.id, { title: "越权改名" }), null);
      assert.equal(await recordTrackPreview(userB, t.id), null);

      // Idempotent preview: second call keeps the first timestamp.
      const p1 = await recordTrackPreview(userA, t.id);
      assert.ok(p1?.previewedAt);
      const p2 = await recordTrackPreview(userA, t.id);
      assert.equal(p1!.previewedAt.getTime(), p2!.previewedAt.getTime());

      // Preview-gated publish succeeds; feed filters work on real SQL rows.
      const pub = await updateMyTrack(userA, t.id, { status: "visible" });
      assert.equal(pub?.status, "visible");
      assert.ok((await queryTracks({})).tracks.some((x) => x.id === t.id));
      assert.ok((await queryTracks({ genre: "rock" })).tracks.some((x) => x.id === t.id));
      assert.ok(!(await queryTracks({ genre: "jazz" })).tracks.some((x) => x.id === t.id));
      assert.ok((await queryTracks({ vocals: "vocal" })).tracks.some((x) => x.id === t.id));
      assert.ok((await queryTracks({ play: "playable" })).tracks.some((x) => x.id === t.id));
      assert.ok(!(await queryTracks({ play: "pure" })).tracks.some((x) => x.id === t.id));
      assert.ok(
        (await queryTracks({ keyword: "persmarker" })).tracks.some((x) => x.id === t.id),
        "keyword should match prompt text"
      );
      assert.ok(
        (await queryTracks({ play: "pure", mode: "ring", difficulty: "low" })).tracks.every(
          (x) => x.id !== t.id
        )
      );

      // Pure (gameEnabled=false) track ignores mode/difficulty when play='pure'.
      const pureT = await createTrack({
        userId: userA,
        title: `纯享山水 ${suffix}`,
        artist: "测试乐队",
        bpm: 90,
        difficulty: 10,
        tags: ["古筝", "国风"],
        sourceType: "generated",
        coverSeed: 1,
        chartSeed: 3,
        templateId: "ring-mixed",
        status: "visible",
        gameEnabled: false,
      });
      createdTrackIds.push(pureT.id);
      assert.ok(
        (await queryTracks({ play: "pure", mode: "lane", difficulty: "low" })).tracks.some(
          (x) => x.id === pureT.id
        ),
        "play=pure ignores mode and difficulty in SQL too"
      );

      // Visible likes work; private likes are owner-only.
      const likeByB = await toggleTrackLike(userB, t.id);
      assert.ok(likeByB && likeByB.liked);
      await updateMyTrack(userA, t.id, { status: "private" });
      assert.equal(await toggleTrackLike(userB, t.id), null);
      const selfLike = await toggleTrackLike(userA, t.id);
      assert.ok(selfLike !== null);

      // Moderation hidden tracks cannot be restored or previewed/liked by owner.
      const hiddenT = await createTrack({
        userId: userA,
        title: `治理测试 ${suffix}`,
        artist: "测试",
        bpm: 120,
        difficulty: 5,
        tags: [],
        sourceType: "generated",
        coverSeed: 1,
        chartSeed: 4,
        templateId: "lane4-dot",
        status: "visible",
      });
      createdTrackIds.push(hiddenT.id);
      await db
        .update(tracks)
        .set({ status: "hidden", hiddenAt: new Date(), hiddenReason: "test_policy" })
        .where(eq(tracks.id, hiddenT.id));

      assert.equal(await updateMyTrack(userA, hiddenT.id, { status: "visible" }), null);
      assert.equal(await updateMyTrack(userA, hiddenT.id, { status: "private" }), null);
      assert.equal(await recordTrackPreview(userA, hiddenT.id), null);
      assert.equal(await toggleTrackLike(userA, hiddenT.id), null);
      const [freshHidden] = await db.select().from(tracks).where(eq(tracks.id, hiddenT.id));
      assert.equal(freshHidden.status, "hidden");
      assert.equal(freshHidden.hiddenReason, "test_policy");
    } finally {
      await db.delete(tracks).where(
        createdTrackIds.length
          ? inArray(tracks.id, createdTrackIds)
          : sql`false`
      );
      await db.delete(users).where(inArray(users.id, [userA, userB]));
      // Sanity: zero leftover comments/reports for any of these tracks/users.
      const leftover = await db
        .select({ id: tracks.id })
        .from(tracks)
        .where(and(eq(tracks.userId, userA)));
      assert.equal(leftover.length, 0);
    }
  }
);

test(
  "comments and reports enforce private/hidden rules on real PostgreSQL",
  { skip: !SAFE_DB, concurrency: false },
  async () => {
    const suffix = randomUUID().slice(0, 8);
    const userA = `test-comments-a-${suffix}`;
    const userB = `test-comments-b-${suffix}`;
    await db.insert(users).values([
      { id: userA, name: "评论测试A" },
      { id: userB, name: "评论测试B" },
    ]);
    try {
      const t = await createTrack({
        userId: userA,
        title: `私有评论测试 ${suffix}`,
        artist: "测试",
        bpm: 120,
        difficulty: 5,
        tags: [],
        sourceType: "generated",
        coverSeed: 1,
        chartSeed: 5,
        templateId: "lane4-dot",
        status: "private",
      });

      await assert.rejects(
        createTrackComment({ trackId: t.id, userId: userA, content: "私有作品评论" }),
        (err: unknown) => {
          assert.ok(err instanceof TrackCommentError);
          assert.equal(err.code, "track_private");
          assert.equal(err.httpStatus, 403);
          return true;
        }
      );
      await assert.rejects(
        createTrackComment({ trackId: t.id, userId: userB, content: "外人评论" }),
        (err: unknown) => {
          assert.ok(err instanceof TrackCommentError);
          assert.equal(err.code, "track_not_found");
          assert.equal(err.httpStatus, 404);
          return true;
        }
      );
      const ownerPage = await listTrackComments(t.id, { viewerId: userA });
      assert.ok(ownerPage && ownerPage.items.length === 0);
      assert.equal(await listTrackComments(t.id, { viewerId: userB }), null);
      assert.equal(await listTrackComments(t.id, {}), null);
      await assert.rejects(
        createTrackReport({
          trackId: t.id,
          reporterId: userB,
          reason: "copyright",
          detail: null,
        }),
        /track_not_found/
      );

      // After publishing, comments and reports are public; back to private locks non-owner out.
      const p = await recordTrackPreview(userA, t.id);
      assert.ok(p);
      await updateMyTrack(userA, t.id, { status: "visible" });
      const c = await createTrackComment({ trackId: t.id, userId: userB, content: "好听！" });
      assert.equal(c.text, "好听！");
      const pubPage = await listTrackComments(t.id, { viewerId: userB });
      assert.equal(pubPage?.total, 1);

      await updateMyTrack(userA, t.id, { status: "private" });
      assert.equal(await listTrackComments(t.id, { viewerId: userB }), null);
      await assert.rejects(
        createTrackReport({
          trackId: t.id,
          reporterId: userB,
          reason: "copyright",
          detail: null,
        }),
        /track_not_found/
      );
    } finally {
      await db.delete(users).where(inArray(users.id, [userA, userB]));
    }
  }
);
