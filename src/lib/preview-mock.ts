import type { Track } from "@/lib/db/schema/tracks";

/**
 * Local-preview seed data. Only read when EAZO_LOCAL_PREVIEW_MOCK=1 (set in a
 * gitignored .env.local). Production has no such flag, so these are never
 * served. Cover several templates/difficulties so the plaza shows variety and
 * every card can be opened in the play page (which is fully DB-free).
 */
export type PreviewTrack = Track & { liked: boolean };

type DefaultColumns = Pick<
  Track,
  | "audioStorageKey"
  | "audioSource"
  | "audioDurationMs"
  | "audioFormat"
  | "audioSizeBytes"
  | "aiProvider"
  | "aiModel"
  | "generationJobId"
  | "hasVocals"
  | "lyrics"
  | "timedLyrics"
  | "status"
  | "hiddenAt"
  | "hiddenReason"
>;

function audioDefaults(row: Pick<Track, "sourceType">): DefaultColumns {
  return {
    audioStorageKey: null,
    audioSource: row.sourceType === "imported" ? "imported" : "local_synth",
    audioDurationMs: null,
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
  };
}

const seed: Array<Omit<PreviewTrack, "createdAt" | "liked" | keyof DefaultColumns>> = [
  {
    id: "00000000-0000-4000-8000-000000000001",
    userId: "preview-creator",
    title: "霓虹夜行",
    artist: "合成器幽灵",
    bpm: 128,
    difficulty: 5,
    tags: [" synthwave ", "city", "night"],
    prompt: null,
    sourceType: "generated",
    coverSeed: 1207,
    chartSeed: 8841,
    templateId: "lane4-dot",
    likesCount: 4820,
    playsCount: 31200,
  },
  {
    id: "00000000-0000-4000-8000-000000000002",
    userId: "preview-creator",
    title: "玻璃雨",
    artist: "NEON.RAIN",
    bpm: 100,
    difficulty: 3,
    tags: ["chill", "lofi"],
    prompt: null,
    sourceType: "generated",
    coverSeed: 3391,
    chartSeed: 2204,
    templateId: "lane6-hold",
    likesCount: 2140,
    playsCount: 12800,
  },
  {
    id: "00000000-0000-4000-8000-000000000003",
    userId: "preview-creator",
    title: "超频心跳 220",
    artist: "Overclock",
    bpm: 220,
    difficulty: 11,
    tags: ["hardcore", "speed"],
    prompt: null,
    sourceType: "generated",
    coverSeed: 7788,
    chartSeed: 5566,
    templateId: "lane8-mixed",
    likesCount: 6730,
    playsCount: 45800,
  },
  {
    id: "00000000-0000-4000-8000-000000000004",
    userId: "preview-creator",
    title: "失重圆舞曲",
    artist: "轨道回声",
    bpm: 90,
    difficulty: 4,
    tags: ["ring", "ambient"],
    prompt: null,
    sourceType: "generated",
    coverSeed: 4412,
    chartSeed: 9931,
    templateId: "ring-mixed",
    likesCount: 1580,
    playsCount: 9200,
  },
  {
    id: "00000000-0000-4000-8000-000000000005",
    userId: "preview-creator",
    title: "无轨漫游",
    artist: "自由落体",
    bpm: 140,
    difficulty: 7,
    tags: ["trackless", "dance"],
    prompt: null,
    sourceType: "imported",
    coverSeed: 6654,
    chartSeed: 1102,
    templateId: "trackless-dot",
    likesCount: 3320,
    playsCount: 21400,
  },
  {
    id: "00000000-0000-4000-8000-000000000006",
    userId: "preview-creator",
    title: "晨间电波",
    artist: "Morning Wave",
    bpm: 110,
    difficulty: 2,
    tags: ["easy", "pop"],
    prompt: null,
    sourceType: "generated",
    coverSeed: 2289,
    chartSeed: 7710,
    templateId: "lane4-hold",
    likesCount: 940,
    playsCount: 5600,
  },
];

export const previewMockEnabled = () =>
  process.env.EAZO_LOCAL_PREVIEW_MOCK === "1";

export function getMockTracks(limit = 50): PreviewTrack[] {
  const base = new Date("2026-12-17T00:00:00Z").getTime();
  return seed
    .slice(0, limit)
    .map((row, i) => ({
      ...row,
      ...audioDefaults(row),
      liked: false,
      createdAt: new Date(base - i * 3_600_000),
    }));
}

export function getMockTrackById(id: string): PreviewTrack | undefined {
  const found = seed.find((row) => row.id === id);
  if (!found) return undefined;
  return {
    ...found,
    ...audioDefaults(found),
    liked: false,
    createdAt: new Date("2026-12-17T00:00:00Z"),
  };
}
