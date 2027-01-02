/**
 * Reference Demo `buildTrack` for the browser-only AI simulation timeline.
 * Produces the exact private-first draft shape stored in the in-memory demo store.
 */

import { buildTimedLyrics, generateAiLyrics } from "@/lib/tracks/lyrics";
import { effectiveLanes, type ChartTemplateState, type DemoTrack, type RemixSource } from "@/lib/tracks/demo-track";
import { deriveDemoTags } from "@/lib/tracks/genre-mood";
import { COVER_MARKS, hashStr } from "@/lib/ui/demo-format";
import type { DraftResult } from "@/lib/create/studio-session";

export interface BuildDemoStudioTrackInput {
  mode: "ai" | "local" | "import";
  prompt: string;
  voice: "instrumental" | "vocal";
  lyricSource?: "user" | "ai" | null;
  lyricLines?: string[] | null;
  tpl: ChartTemplateState;
  withGame: boolean;
  remixOf?: RemixSource | null;
  fileName?: string | null;
  fileBpm?: number | null;
  artist: string;
  now?: number;
}

function deriveDemoTitle(
  prompt: string,
  mode: "ai" | "local" | "import",
  fileName?: string | null
): string {
  if (mode === "import" && fileName) {
    return fileName.replace(/\.[^.]+$/, "").slice(0, 24) || "我的导入音频";
  }
  const text = String(prompt || "").trim();
  if (text) {
    let first = text.split(/[，,。.\n；;!?！？]/)[0].trim();
    first = first.replace(/^(生成|来一首|做一首|一首)/, "").trim();
    if (first.length > 16) first = first.slice(0, 16).replace(/[的了和与跟及或]+$/g, "");
    if (first) return first;
  }
  return mode === "local" ? "午夜漫游" : "未命名霓虹";
}

export function buildDemoStudioTrack(input: BuildDemoStudioTrackInput): DraftResult {
  const prompt = input.prompt || "";
  const remix = input.remixOf || null;
  const audioSource: DemoTrack["audioSource"] =
    input.mode === "ai" ? "ai" : input.mode === "local" ? "local_synth" : "imported";
  const now = input.now ?? Date.now();
  const hash = hashStr(prompt + "|" + input.mode + "|" + now + "|" + input.tpl.mode + "|" + input.tpl.difficulty);
  let bpm = 112;
  const m = prompt.match(/(\d{2,3})\s*(?:bpm|拍)/i);
  if (audioSource === "imported" && input.fileBpm) bpm = input.fileBpm;
  else if (m) bpm = Number(m[1]);
  else bpm = 96 + (hash % 37);
  if (remix && remix.bpm) bpm = remix.bpm;
  bpm = Math.min(180, Math.max(60, Math.round(bpm)));
  const durationMs = audioSource === "ai" ? 45000 + (hash % 15000) : 48000;
  const coverSeed = remix ? (((remix.coverSeed || 0) + 13) % 6 + 6) % 6 : hash % 6;
  const chartSeed = remix ? (remix.chartSeed || 1) + 7 : 100 + (hash % 900);
  const hasVocals = input.mode === "ai" && input.voice === "vocal";
  const lyricSource = hasVocals ? input.lyricSource || "ai" : null;
  const lyricLines = hasVocals
    ? input.lyricLines && input.lyricLines.length
      ? input.lyricLines
      : generateAiLyrics(prompt)
    : null;
  const titleRaw = remix && remix.title ? `${remix.title} · Remix` : deriveDemoTitle(prompt, input.mode, input.fileName);
  const id = `t-custom-${now}-${hash % 1000}`;
  return {
    id,
    title: titleRaw.slice(0, 40),
    artist: input.artist,
    bpm,
    difficulty: input.tpl.difficulty || 6,
    mode: input.tpl.mode,
    lanes: effectiveLanes(input.tpl),
    noteStyle: input.tpl.noteStyle,
    tags: deriveDemoTags(prompt, audioSource),
    audioSource,
    durationMs,
    likes: 0,
    plays: 0,
    coverSeed,
    chartSeed,
    mark: COVER_MARKS[coverSeed],
    createdAt: now,
    status: "private",
    prompt,
    hasVocals,
    lyrics: hasVocals && lyricLines ? buildTimedLyrics(lyricLines, durationMs) : null,
    lyricSource,
    lyricConfirmed: hasVocals,
    lyricEdited: false,
    gameEnabled: input.withGame,
    previewed: false,
    published: false,
    privateTrackId: id,
    publishedTrackId: null,
    generationJobId: null,
  };
}
