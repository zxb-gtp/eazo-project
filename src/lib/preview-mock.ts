import type { Track } from "@/lib/db/schema/tracks";
import { templateIdFor } from "@/lib/game/templates";
import { makeLyrics, type DemoChartMode, type DemoNoteStyle } from "@/lib/tracks/demo-track";
import { getTrackGenres, getTrackMoods } from "@/lib/tracks/genre-mood";

/**
 * Local-preview seed data matching the reference Demo's SAMPLE_TRACKS 1:1.
 * Only read when EAZO_LOCAL_PREVIEW_MOCK=1 (gitignored .env.local); never in production.
 */
export type PreviewTrack = Track & {
  liked: boolean;
  mark?: string | null;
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
  mark?: string;
  ageMs: number;
  owner: boolean;
  hidden?: boolean;
  prompt?: string;
  lyricsLines?: string[];
  gameEnabled?: boolean;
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
    durationMs: 52000, likes: 3280, plays: 12860, coverSeed: 0, chartSeed: 7, mark: "N", ageMs: 32 * MIN, owner: true,
    prompt: "赛博朋克雨夜，112 BPM，合成器前奏铺底，带一点孤独感，45–60 秒",
    lyricsLines: ["霓虹落进雨里 城市还没睡", "我们沿着光走 不问终点", "把心跳调成 午夜的频率", "在最后一盏灯熄灭之前", "再唱一遍 这雨夜的歌"],
  },
  {
    slug: "t-night", title: "午夜环线", artist: "Luna_9", bpm: 128, difficulty: 8,
    mode: "ring", lanes: 12, noteStyle: "dot", tags: ["Deep House", "城市夜行"], audioSource: "ai",
    durationMs: 48000, likes: 2451, plays: 9820, coverSeed: 1, chartSeed: 11, mark: "M", ageMs: 85 * MIN, owner: false,
  },
  {
    slug: "t-pixel", title: "像素心跳", artist: "阿岚", bpm: 140, difficulty: 10,
    mode: "lane", lanes: 8, noteStyle: "hold", tags: ["Chiptune", "高能"], audioSource: "local_synth",
    durationMs: 48000, likes: 1840, plays: 7650, coverSeed: 2, chartSeed: 23, mark: "X", ageMs: 4 * HOUR, owner: false,
    prompt: "复古像素游戏 8-bit 高能电子鼓",
  },
  {
    slug: "t-cloud", title: "云层之上", artist: "Mori", bpm: 96, difficulty: 4,
    mode: "trackless", lanes: 8, noteStyle: "dot", tags: ["Dream Pop", "放松"], audioSource: "ai",
    durationMs: 56000, likes: 1560, plays: 6120, coverSeed: 3, chartSeed: 31, mark: "Z", ageMs: 7 * HOUR, owner: false,
    lyricsLines: ["云在窗外慢慢经过", "把城市的声音调小一点", "让风替我们说晚安", "在云层之上 再做一个梦"],
  },
  {
    slug: "t-echo", title: "回声走廊", artist: "K-77", bpm: 118, difficulty: 5,
    mode: "lane", lanes: 4, noteStyle: "mixed", tags: ["Lo-fi", "复古"], audioSource: "imported",
    durationMs: 48000, likes: 984, plays: 4230, coverSeed: 4, chartSeed: 42, mark: "K", ageMs: 12 * HOUR, owner: false,
  },
  {
    slug: "t-neon", title: "霓虹残影", artist: "夜行客", bpm: 132, difficulty: 9,
    mode: "ring", lanes: 12, noteStyle: "mixed", tags: ["Cyberpunk", "高速"], audioSource: "ai",
    durationMs: 58000, likes: 862, plays: 3610, coverSeed: 5, chartSeed: 57, mark: "V", ageMs: 20 * HOUR, owner: true,
    prompt: "霓虹残影 132 BPM 高速赛博朋克 带人声",
    lyricsLines: ["是谁把夜色 调成霓虹色", "残影一闪而过 像你的轮廓", "加速的心跳 追上末班车", "别回头 城市正在为我们闪烁", "这一秒 让世界慢下来"],
  },
  {
    slug: "t-after", title: "下班以后", artist: "小满", bpm: 104, difficulty: 3,
    mode: "trackless", lanes: 8, noteStyle: "dot", tags: ["City Pop", "轻松"], audioSource: "local_synth",
    durationMs: 48000, likes: 641, plays: 2310, coverSeed: 0, chartSeed: 68, mark: "N", ageMs: 26 * HOUR, owner: false,
  },
  {
    slug: "t-star", title: "星港漫游", artist: "Vega", bpm: 124, difficulty: 7,
    mode: "lane", lanes: 6, noteStyle: "mixed", tags: ["Synthwave", "太空"], audioSource: "ai",
    durationMs: 54000, likes: 412, plays: 1220, coverSeed: 2, chartSeed: 77, mark: "X", ageMs: 30 * HOUR, owner: false,
  },
  {
    slug: "t-old", title: "旧磁带", artist: "夜行客", bpm: 90, difficulty: 2,
    mode: "lane", lanes: 4, noteStyle: "dot", tags: ["Vaporwave", "怀旧"], audioSource: "local_synth",
    durationMs: 48000, likes: 204, plays: 890, coverSeed: 1, chartSeed: 81, mark: "M", ageMs: 48 * HOUR, owner: true, hidden: true,
  },
  {
    slug: "t-rock", title: "逆光呐喊", artist: "野火乐队", bpm: 136, difficulty: 9,
    mode: "lane", lanes: 6, noteStyle: "mixed", tags: ["摇滚", "热血"], audioSource: "ai",
    durationMs: 52000, likes: 368, plays: 4120, coverSeed: 3, chartSeed: 91, mark: "V", ageMs: 31 * HOUR, owner: false,
    prompt: "热血流行摇滚，136 BPM，失真电吉他扫弦与鼓组推进，男声高亢呐喊，唱冲破黑夜的不甘",
    lyricsLines: ["把黑夜踩碎在脚下", "让引擎烧穿这末班晚霞", "迎着逆光往前闯 哪怕满身是伤", "把那句不甘心 喊到天边都发亮"],
    gameEnabled: true,
  },
  {
    slug: "t-guofeng", title: "长安月下", artist: "青梧", bpm: 92, difficulty: 4,
    mode: "trackless", lanes: 8, noteStyle: "hold", tags: ["国风", "治愈"], audioSource: "ai",
    durationMs: 54000, likes: 336, plays: 3560, coverSeed: 4, chartSeed: 93, mark: "N", ageMs: 34 * HOUR, owner: false,
    prompt: "国风古风音乐，92 BPM，古筝与竹笛前奏，琵琶点缀，温柔女声唱长安月色与山水相逢",
    lyricsLines: ["春风十里拂过柳梢头", "燕归梁上呢喃旧温柔", "青山绿水绕 人间好时节", "愿把此情 长留在这山水间"],
    gameEnabled: true,
  },
  {
    slug: "t-rap", title: "凌晨三点 Flow", artist: "K-Drift", bpm: 96, difficulty: 8,
    mode: "lane", lanes: 4, noteStyle: "dot", tags: ["说唱", "嘻哈"], audioSource: "ai",
    durationMs: 50000, likes: 305, plays: 2890, coverSeed: 5, chartSeed: 95, mark: "M", ageMs: 38 * HOUR, owner: false,
    prompt: "Boombap 说唱嘻哈，96 BPM，黑胶采样与沉重鼓点，男声快节奏 flow 唱午夜街头奋斗",
    lyricsLines: ["凌晨三点的路灯还亮着", "脚步声踩准了底鼓的拍", "把昨天写进韵脚里", "下一句押给不服输的未来"],
    gameEnabled: true,
  },
  {
    slug: "t-jazz-pure", title: "午夜蓝调咖啡馆", artist: "慢半拍三重奏", bpm: 84, difficulty: 2,
    mode: "lane", lanes: 4, noteStyle: "hold", tags: ["爵士", "纯音乐"], audioSource: "ai",
    durationMs: 58000, likes: 276, plays: 2210, coverSeed: 1, chartSeed: 97, mark: "Z", ageMs: 44 * HOUR, owner: false,
    prompt: "慵懒爵士纯音乐，84 BPM，低音提琴 walking bass、钢琴和弦与柔和萨克斯独奏，深夜咖啡馆放松",
    gameEnabled: false,
  },
  {
    slug: "t-piano-pure", title: "雨停之后", artist: "Mori", bpm: 72, difficulty: 1,
    mode: "trackless", lanes: 8, noteStyle: "dot", tags: ["轻音乐", "纯钢琴", "治愈"], audioSource: "ai",
    durationMs: 56000, likes: 228, plays: 1980, coverSeed: 2, chartSeed: 99, mark: "X", ageMs: 52 * HOUR, owner: false,
    prompt: "纯钢琴独奏轻音乐，72 BPM，雨滴渐停后的窗边安静旋律，治愈助眠，不带人声",
    gameEnabled: false,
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
    mark: item.mark ?? null,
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
    gameEnabled: item.gameEnabled !== false,
    previewedAt: null,
    genres: getTrackGenres({ tags: item.tags, prompt: item.prompt ?? null, title: item.title }),
    moods: getTrackMoods({ tags: item.tags, prompt: item.prompt ?? null, title: item.title }),
    lyricConfirmed: false,
    createdAt,
    liked: false,
    audioUrl: null,
    coverUrl: null,
  };
}

const ALL_ROWS: PreviewTrack[] = SAMPLE_ITEMS.map(buildRow);

export const previewMockEnabled = () =>
  process.env.EAZO_LOCAL_PREVIEW_MOCK === "1";

/** Public feed tracks (13 visible sample songs, hidden 《旧磁带》 excluded). */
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
