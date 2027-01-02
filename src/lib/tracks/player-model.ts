/**
 * Pure view helpers for the Demo "Track detail / player layer" (#player-layer).
 * Mirrors Demo playerSourceShort / playerSlides / playerReplies / playerCredits.
 */

import type { DemoTrack } from "./demo-track";

type Translate = (key: string, opts?: Record<string, unknown>) => string;

export const PLAYER_DEMO_USER = "夜行客";

export interface PlayerSlide {
  lines: string[];
  hashtag: string;
}

export interface PlayerComment {
  user: string;
  text: string;
  time: string;
  likes: number;
  mine?: boolean;
}

export interface PlayerReply {
  user: string;
  text: string;
}

export interface PlayerCredits {
  writer: string;
  composer: string;
}

function modeText(t: Translate, track: Pick<DemoTrack, "mode" | "lanes" | "noteStyle">): string {
  const styleLabel =
    track.noteStyle === "dot" ? t("feed.styleDot") : track.noteStyle === "hold" ? t("feed.styleHold") : t("feed.styleMixed");
  if (track.mode === "lane") return t("feed.modeTextLane", { lanes: track.lanes, style: styleLabel });
  if (track.mode === "trackless") return t("feed.modeTextTrackless", { style: styleLabel });
  return t("feed.modeTextRing", { style: styleLabel });
}

export function playerSourceShort(t: Translate, track: Pick<DemoTrack, "audioSource">): string {
  if (track.audioSource === "ai") return t("player.sourceAi");
  if (track.audioSource === "local_synth") return t("player.sourceLocal");
  return t("player.sourceImported");
}

export function playerSlides(t: Translate, track: DemoTrack): PlayerSlide[] {
  const slides: PlayerSlide[] = [];
  const tags = track.tags || [];
  const tag0 = tags[0] || t("player.defaultTag");
  if (track.hasVocals && track.lyrics && track.lyrics.length) {
    const lines = track.lyrics.map((l) => l.text);
    for (let i = 0; i < lines.length; i += 2) {
      slides.push({ lines: lines.slice(i, i + 2), hashtag: i === 0 ? t("player.hotTag") : `#${tag0}` });
    }
    if (slides.length === 1) {
      slides.push({
        lines: [track.title, t("player.bpmModeLine", { bpm: track.bpm, mode: modeText(t, track) })],
        hashtag: `#${tag0}`,
      });
    }
  } else {
    const prompt = String(track.prompt || "").trim();
    const first = prompt ? prompt.split(/[，,。；;！!？?]/)[0].trim().slice(0, 18) : t("player.defaultFirstLine");
    slides.push({ lines: [first || t("player.defaultFirstLine"), t("player.secondDefaultLine")], hashtag: `#${tag0}` });
    slides.push({
      lines: [
        t("player.titleBpmLine", { title: track.title, bpm: track.bpm }),
        t("player.headphonesLine"),
      ],
      hashtag: t("player.pureLoopTag"),
    });
  }
  return slides;
}

/** Demo seedComments(track): 6 deterministic sample comments cached per track id. */
export function seedComments(t: Translate, track: DemoTrack): PlayerComment[] {
  const tag = (track.tags && track.tags[0]) || t("player.defaultReplyTag");
  const aiLine =
    track.audioSource === "imported"
      ? t("player.c4ImportText")
      : track.audioSource === "local_synth"
        ? t("player.c4LocalText")
        : t("player.c4AiText", { bpm: track.bpm });
  const playLine =
    track.gameEnabled === false
      ? t("player.playLinePure")
      : track.mode === "ring"
        ? t("player.playLineRing")
        : t("player.playLineSuffix", {
            lead: track.hasVocals ? t("player.playLeadVocal") : t("player.playLeadPure"),
            difficulty: track.difficulty,
          });
  return [
    {
      user: "Luna_9",
      text: track.hasVocals ? t("player.reply1Vocal") : t("player.reply1Pure", { tag }),
      time: t("player.timeAgoMinutes", { n: 2 }),
      likes: 42,
    },
    {
      user: "Mori",
      text: track.audioSource === "ai" ? t("player.reply2Ai") : t("player.reply2Other"),
      time: t("player.timeAgoMinutes", { n: 8 }),
      likes: 27,
    },
    {
      user: "阿七",
      text: playLine,
      time: t("player.timeAgoMinutes", { n: 15 }),
      likes: 19,
    },
    {
      user: "夜航船",
      text: aiLine,
      time: t("player.timeAgoMinutes", { n: 28 }),
      likes: 14,
    },
    {
      user: "小满",
      text: track.hasVocals ? t("player.c5Vocal") : t("player.c5Pure"),
      time: t("player.timeAgoHours", { n: 1 }),
      likes: 9,
    },
    {
      user: "K-77",
      text: t("player.c6Text", { tag }),
      time: t("player.timeAgoHours", { n: 2 }),
      likes: 6,
    },
  ];
}

/** Demo playerReplies(track) = getComments(track).slice(0, 2). */
export function playerReplies(comments: readonly PlayerComment[]): PlayerComment[] {
  return comments.slice(0, 2);
}

export function commentAvatarText(user: string): string {
  return String(user || "?").slice(0, 1).toUpperCase();
}

/** Demo playerCommentCount(track): base + number of my posted comments. */
export function playerCommentCount(
  track: Pick<DemoTrack, "likes">,
  comments: readonly PlayerComment[]
): number {
  const base = Math.max(2, Math.round((Number(track.likes) || 0) / 13));
  const added = comments.filter((c) => c.mine).length;
  return base + added;
}

export function playerTimeAgo(t: Translate, ts: number, now: number = Date.now()): string {
  const diff = Math.max(0, now - (Number(ts) || now));
  const m = Math.floor(diff / 60000);
  if (m < 1) return t("player.timeAgoNow");
  if (m < 60) return t("player.timeAgoMinutes", { n: m });
  const h = Math.floor(m / 60);
  if (h < 24) return t("player.timeAgoHours", { n: h });
  const d = Math.floor(h / 24);
  return t("player.timeAgoDays", { n: d });
}

export function playerBrief(t: Translate, track: DemoTrack): string {
  const p = String(track.prompt || "").trim();
  if (p) return p;
  if (track.audioSource === "local_synth") return t("player.briefLocal");
  if (track.audioSource === "imported") return t("player.briefImport");
  if (track.hasVocals) return t("player.briefAiVocal");
  return t("player.briefAiPure");
}

/** Demo playerRecommendations(track): top 3 by shared tags / audioSource / mode score, tie-break likes. */
export function playerRecommendations(track: DemoTrack, pool: readonly DemoTrack[]): DemoTrack[] {
  const curTags = new Set(track.tags || []);
  return pool
    .filter((item) => item.id !== track.id && item.status !== "hidden")
    .map((item) => {
      let score = 0;
      (item.tags || []).forEach((tag) => {
        if (curTags.has(tag)) score += 3;
      });
      if (item.audioSource === track.audioSource) score += 1;
      if (item.mode === track.mode) score += 1;
      return { item, score };
    })
    .sort((a, b) => (b.score - a.score) || (b.item.likes - a.item.likes))
    .slice(0, 3)
    .map((x) => x.item);
}

export function playerCredits(
  t: Translate,
  track: Pick<DemoTrack, "audioSource" | "hasVocals" | "lyricSource" | "lyricEdited" | "lyricConfirmed">
): PlayerCredits {
  if (track.audioSource === "ai") {
    let writer = t("player.writerAiVocal");
    if (track.hasVocals) {
      if (track.lyricConfirmed) {
        writer = track.lyricSource === "user" ? t("player.writerUserConfirmed") : t("player.writerAiConfirmed");
      } else if (track.lyricSource === "user") writer = t("player.writerUser");
      else if (track.lyricEdited) writer = t("player.writerAiEdited");
    } else {
      writer = t("player.writerPure");
    }
    return { writer, composer: t("player.composerAi") };
  }
  if (track.audioSource === "local_synth") {
    return { writer: t("player.writerPure"), composer: t("player.composerLocal") };
  }
  return { writer: t("player.writerNone"), composer: t("player.composerImport") };
}

export function playerCounts(track: Pick<DemoTrack, "likes" | "plays">, liked: boolean) {
  return {
    likeCount: track.likes + (liked ? 1 : 0),
    commentCount: Math.max(2, Math.round(track.likes / 13)),
    shareCount: Math.max(1, Math.round(track.plays / 85)),
  };
}

export function formatPlayerClock(date: Date = new Date()): string {
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}
