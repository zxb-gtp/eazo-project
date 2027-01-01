import type { Track } from "@/lib/db/schema/tracks";
import { templateIdFor } from "@/lib/game/templates";
import { makeLyrics, type DemoChartMode, type DemoNoteStyle } from "@/lib/tracks/demo-track";

/**
 * Local-preview seed data matching the reference Demo's SAMPLE_TRACKS 1:1.
 * Only read when EAZO_LOCAL_PREVIEW_MOCK=1 (gitignored .env.local); never in production.
 */
export type PreviewTrack = Track & {
  liked: boolean;
  audioUrl?: string | null;
  coverUrl?: string | null;
};

interface DemoSeedItem {
  slug: string;
  title: string;
  artist: string;
  bpm: number;
  difficulty: number;
  mode: DemoChartMode;
  lanes: number;
  noteStyle: DemoNoteStyle;
  tags: string[];
  audioSource: "ai" | "local_synth" | "imported";
  durationMs: number;
  likes: number;
  plays: number;
  coverSeed: number;
  chartSeed: number;
  ageMs: number;
  owner: boolean;
  hidden?: boolean;
  prompt?: string;
  lyricsLines?: string[];
  fixedId?: string;
  audioUrl?: string;
  coverUrl?: string;
}

const MIN = 60_000;
const HOUR = 3_600_000;

const SAMPLE_ITEMS: DemoSeedItem[] = [
  {
    slug: "t-rain", title: "霓虹雨夜", artist: "夜行客", bpm: 112, difficulty: 6,
    mode: "lane", lanes: 6, noteStyle: "mixed", tags: ["Synthwave", "赛博雨夜"], audioSource: "ai",
    durationMs: 52000, likes: 3280, plays: 12860, coverSeed: 0, chartSeed: 7, ageMs: 32 * MIN, owner: true,
    prompt: "赛博朋克雨夜，112 BPM，合成器前奏铺底，带一点孤独感，45–60 秒",
    lyricsLines: ["霓虹落进雨里 城市还没睡", "我们沿着光走 不问终点", "把心跳调成 午夜的频率", "在最后一盏灯熄灭之前", "再唱一遍 这雨夜的歌"],
  },
  {
    slug: "t-night", title: "午夜环线", artist: "Luna_9", bpm: 128, difficulty: 8,
    mode: "ring", lanes: 12, noteStyle: "dot", tags: ["Deep House", "城市夜行"], audioSource: "ai",
    durationMs: 48000, likes: 2451, plays: 9820, coverSeed: 1, chartSeed: 11, ageMs: 85 * MIN, owner: false,
  },
  {
    slug: "t-pixel", title: "像素心跳", artist: "阿岚", bpm: 140, difficulty: 10,
    mode: "lane", lanes: 8, noteStyle: "hold", tags: ["Chiptune", "高能"], audioSource: "local_synth",
    durationMs: 48000, likes: 1840, plays: 7650, coverSeed: 2, chartSeed: 23, ageMs: 4 * HOUR, owner: false,
    prompt: "复古像素游戏 8-bit 高能电子鼓",
  },
  {
    slug: "t-cloud", title: "云层之上", artist: "Mori", bpm: 96, difficulty: 4,
    mode: "trackless", lanes: 8, noteStyle: "dot", tags: ["Dream Pop", "放松"], audioSource: "ai",
    durationMs: 56000, likes: 1560, plays: 6120, coverSeed: 3, chartSeed: 31, ageMs: 7 * HOUR, owner: false,
    lyricsLines: ["云在窗外慢慢经过", "把城市的声音调小一点", "让风替我们说晚安", "在云层之上 再做一个梦"],
  },
  {
    slug: "t-echo", title: "回声走廊", artist: "K-77", bpm: 118, difficulty: 5,
    mode: "lane", lanes: 4, noteStyle: "mixed", tags: ["Lo-fi", "复古"], audioSource: "imported",
    durationMs: 48000, likes: 984, plays: 4230, coverSeed: 4, chartSeed: 42, ageMs: 12 * HOUR, owner: false,
  },
  {
    slug: "t-neon", title: "霓虹残影", artist: "夜行客", bpm: 132, difficulty: 9,
    mode: "ring", lanes: 12, noteStyle: "mixed", tags: ["Cyberpunk", "高速"], audioSource: "ai",
    durationMs: 58000, likes: 862, plays: 3610, coverSeed: 5, chartSeed: 57, ageMs: 20 * HOUR, owner: true,
    prompt: "霓虹残影 132 BPM 高速赛博朋克 带人声",
    lyricsLines: ["是谁把夜色 调成霓虹色", "残影一闪而过 像你的轮廓", "加速的心跳 追上末班车", "别回头 城市正在为我们闪烁", "这一秒 让世界慢下来"],
  },
  {
    slug: "t-after", title: "下班以后", artist: "小满", bpm: 104, difficulty: 3,
    mode: "trackless", lanes: 8, noteStyle: "dot", tags: ["City Pop", "轻松"], audioSource: "local_synth",
    durationMs: 48000, likes: 641, plays: 2310, coverSeed: 0, chartSeed: 68, ageMs: 26 * HOUR, owner: false,
  },
  {
    slug: "t-star", title: "星港漫游", artist: "Vega", bpm: 124, difficulty: 7,
    mode: "lane", lanes: 6, noteStyle: "mixed", tags: ["Synthwave", "太空"], audioSource: "ai",
    durationMs: 54000, likes: 412, plays: 1220, coverSeed: 2, chartSeed: 77, ageMs: 30 * HOUR, owner: false,
  },
  {
    slug: "t-old", title: "旧磁带", artist: "夜行客", bpm: 90, difficulty: 2,
    mode: "lane", lanes: 4, noteStyle: "dot", tags: ["Vaporwave", "怀旧"], audioSource: "local_synth",
    durationMs: 48000, likes: 204, plays: 890, coverSeed: 1, chartSeed: 81, ageMs: 48 * HOUR, owner: true, hidden: true,
  },
];

/**
 * 5 real royalty-free tracks from Free Music Archive (CC BY 4.0 / CC BY 3.0, no NC).
 * MP3 and each track's own page cover are bundled in public/demo-music/ for same-origin
 * preview. Honest metadata: audioSource="imported" (↗ 外部导入 badge, never AI), real
 * decoded durations, 0 local likes/plays, no fabricated lyrics. BPM is an onset-estimated
 * integer value used only for chart sync when live analyzeTempo is low-confidence.
 * Full attribution: public/demo-music/CREDITS.txt and manifest.json.
 */
const EXTERNAL_FREE_ITEMS: DemoSeedItem[] = [
  {
    slug: "fma-motivational-synth-pop", title: "Motivational Synth Pop", artist: "Orchestraman",
    bpm: 81, difficulty: 5, mode: "lane", lanes: 4, noteStyle: "dot",
    tags: ["Synth Pop", "Electronic", "纯音乐"], audioSource: "imported", durationMs: 71340,
    likes: 0, plays: 0, coverSeed: 0, chartSeed: 101, ageMs: 2 * MIN, owner: false,
    fixedId: "00000000-0000-4000-8000-000000000101",
    audioUrl: "/demo-music/01-motivational-synth-pop.mp3",
    coverUrl: "/demo-music/01-motivational-synth-pop-cover.webp",
    prompt: "霓虹 synth-pop 纯音乐，Orchestraman 免费作品（CC BY 4.0）",
  },
  {
    slug: "fma-when-the-leaves-leaf", title: "When the Leaves Leaf", artist: "RoccoW",
    bpm: 90, difficulty: 7, mode: "lane", lanes: 6, noteStyle: "mixed",
    tags: ["Chiptune", "纯音乐"], audioSource: "imported", durationMs: 245394,
    likes: 0, plays: 0, coverSeed: 1, chartSeed: 102, ageMs: 4 * MIN, owner: false,
    fixedId: "00000000-0000-4000-8000-000000000102",
    audioUrl: "/demo-music/02-when-the-leaves-leaf.mp3",
    coverUrl: "/demo-music/02-when-the-leaves-leaf-cover.webp",
    prompt: "Weekly Beats 芯片音乐纯音乐，RoccoW 作品（CC BY 4.0）",
  },
  {
    slug: "fma-look-at-the-sky", title: "Look At The Sky", artist: "Joseph Sacco",
    bpm: 100, difficulty: 4, mode: "trackless", lanes: 8, noteStyle: "dot",
    tags: ["Ambient Electronic", "Chill-out"], audioSource: "imported", durationMs: 60000,
    likes: 0, plays: 0, coverSeed: 3, chartSeed: 103, ageMs: 6 * MIN, owner: false,
    fixedId: "00000000-0000-4000-8000-000000000103",
    audioUrl: "/demo-music/03-look-at-the-sky.mp3",
    coverUrl: "/demo-music/03-look-at-the-sky-cover.webp",
    prompt: "合成器氛围电子短曲，Joseph Sacco 作品（CC BY 4.0）",
  },
  {
    slug: "fma-crossing-the-divide", title: "Crossing the Divide", artist: "Kevin MacLeod",
    bpm: 90, difficulty: 4, mode: "ring", lanes: 12, noteStyle: "dot",
    tags: ["Ambient Electronic", "Soundtrack"], audioSource: "imported", durationMs: 193071,
    likes: 0, plays: 0, coverSeed: 4, chartSeed: 104, ageMs: 8 * MIN, owner: false,
    fixedId: "00000000-0000-4000-8000-000000000104",
    audioUrl: "/demo-music/04-crossing-the-divide.mp3",
    coverUrl: "/demo-music/04-crossing-the-divide-cover.jpg",
    prompt: "Kevin MacLeod 环境电子曲，Best of 2014 收录（CC BY 3.0）",
  },
  {
    slug: "fma-top-gun-1000-handz", title: "Top Gun", artist: "1000 Handz",
    bpm: 88, difficulty: 6, mode: "lane", lanes: 6, noteStyle: "mixed",
    tags: ["Synth Pop", "纯音乐"], audioSource: "imported", durationMs: 152007,
    likes: 0, plays: 0, coverSeed: 5, chartSeed: 105, ageMs: 10 * MIN, owner: false,
    fixedId: "00000000-0000-4000-8000-000000000105",
    audioUrl: "/demo-music/05-top-gun.mp3",
    coverUrl: "/demo-music/05-top-gun-cover.webp",
    prompt: "1000 Handz 合成器波纯音乐，免费使用需署名（CC BY 4.0）",
  },
];

const BASE_TIME = Date.now();

function buildRow(item: DemoSeedItem, index: number): PreviewTrack {
  const id = item.fixedId ?? `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;
  const createdAt = new Date(BASE_TIME - item.ageMs);
  const timedLyrics = item.lyricsLines?.length ? makeLyrics(item.lyricsLines) : null;
  const hidden = Boolean(item.hidden);
  return {
    id,
    userId: item.owner ? "preview-demo-user" : `preview-author-${index}`,
    title: item.title,
    artist: item.artist,
    bpm: item.bpm,
    difficulty: item.difficulty,
    tags: item.tags,
    prompt: item.prompt ?? null,
    sourceType: item.audioSource === "imported" ? "imported" : "generated",
    coverSeed: item.coverSeed,
    chartSeed: item.chartSeed,
    templateId: templateIdFor(item.mode, item.mode === "lane" ? item.lanes : 0, item.noteStyle),
    likesCount: item.likes,
    playsCount: item.plays,
    audioStorageKey: null,
    audioSource: item.audioSource,
    audioDurationMs: item.durationMs,
    audioFormat: "mp3",
    audioSizeBytes: null,
    aiProvider: item.audioSource === "ai" ? "HappyShrimp" : null,
    aiModel: item.audioSource === "ai" ? "2.0" : null,
    generationJobId: null,
    hasVocals: Boolean(item.lyricsLines?.length),
    lyrics: item.lyricsLines?.length ? item.lyricsLines.join("\n") : null,
    timedLyrics,
    lyricSource: item.lyricsLines?.length ? "ai" : null,
    lyricEdited: false,
    status: hidden ? "hidden" : "visible",
    hiddenAt: hidden ? createdAt : null,
    hiddenReason: hidden ? "demo_sample_hidden" : null,
    createdAt,
    liked: false,
    audioUrl: item.audioUrl ?? null,
    coverUrl: item.coverUrl ?? null,
  };
}

const ALL_ROWS: PreviewTrack[] = [
  ...SAMPLE_ITEMS.map(buildRow),
  ...EXTERNAL_FREE_ITEMS.map((item, i) => buildRow(item, SAMPLE_ITEMS.length + i)),
];

export const previewMockEnabled = () =>
  process.env.EAZO_LOCAL_PREVIEW_MOCK === "1";

/** Public feed tracks (8 visible sample songs, hidden 《旧磁带》 excluded). */
export function getMockTracks(limit = 50): PreviewTrack[] {
  return ALL_ROWS.filter((row) => row.status === "visible")
    .slice(0, limit)
    .map((row) => ({ ...row, liked: false }));
}

export function getMockTrackById(id: string): PreviewTrack | undefined {
  const found = ALL_ROWS.find((row) => row.id === id && row.status === "visible");
  return found ? { ...found, liked: false } : undefined;
}

/** The Demo user's 3 tracks: 《霓虹雨夜》《霓虹残影》 and hidden 《旧磁带》. */
export function getMockMyTracks(): PreviewTrack[] {
  return ALL_ROWS.filter((row) => row.userId === "preview-demo-user")
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .map((row) => ({ ...row, liked: false }));
}
