import type { FeedFilters } from "@/lib/community/filter-tracks";
import type { GenreFilter, MoodFilter, PlayFilter, VocalFilter } from "@/lib/tracks/genre-mood";
import type { FeedFilterState, FeedSort } from "@/lib/tracks/demo-track";

export type FilterChipKey = "mode" | "difficulty" | "bpm" | "genre" | "vocals" | "mood" | "play";

export const GENRE_LABEL_KEYS: Record<GenreFilter, string> = {
  all: "feed.filterAll",
  rock: "feed.genreRock",
  guofeng: "feed.genreGuofeng",
  electronic: "feed.genreElectronic",
  pop: "feed.genrePop",
  hiphop: "feed.genreHiphop",
  rnb: "feed.genreRnb",
  folk: "feed.genreFolk",
  jazz: "feed.genreJazz",
  lofi: "feed.genreLofi",
  light: "feed.genreLight",
};

export const VOCAL_LABEL_KEYS: Record<VocalFilter, string> = {
  all: "feed.filterAll",
  vocal: "feed.filterVocalYes",
  instrumental: "feed.filterVocalNo",
};

export const MOOD_LABEL_KEYS: Record<MoodFilter, string> = {
  all: "feed.filterAll",
  hotblood: "feed.moodHotblood",
  heal: "feed.moodHeal",
  emo: "feed.moodEmo",
  rain: "feed.moodRain",
  retro: "feed.moodRetro",
  romance: "feed.moodRomance",
};

export const PLAY_LABEL_KEYS: Record<PlayFilter, string> = {
  all: "feed.filterAll",
  playable: "feed.playPlayable",
  pure: "feed.playPure",
};

/** Builds server `FeedFilters` from UI filter state; pure ignores mode/difficulty like SQL. */
export function toFeedApiFilters(
  filters: FeedFilterState,
  sort: FeedSort,
  keyword: string
): FeedFilters {
  const play = filters.play ?? "all";
  const isPure = play === "pure";
  return {
    sort,
    mode: isPure ? "all" : filters.mode,
    difficulty: isPure ? "all" : filters.difficulty,
    bpm: filters.bpm,
    keyword: keyword.trim().slice(0, 100),
    genre: filters.genre ?? "all",
    vocals: filters.vocals ?? "all",
    mood: filters.mood ?? "all",
    play,
  };
}

export function hasAnyFeedFilter(filters: FeedFilterState): boolean {
  return (
    filters.mode !== "all" ||
    filters.difficulty !== "all" ||
    filters.bpm !== "all" ||
    (filters.genre ?? "all") !== "all" ||
    (filters.vocals ?? "all") !== "all" ||
    (filters.mood ?? "all") !== "all" ||
    (filters.play ?? "all") !== "all"
  );
}

/** Label key for an active-filter chip for the given dimension (caller ensures value !== 'all'). */
export function chipLabelKeyFor(key: FilterChipKey, value: string): string {
  if (key === "genre") return GENRE_LABEL_KEYS[(value || "all") as GenreFilter] ?? "feed.filterAll";
  if (key === "vocals") return VOCAL_LABEL_KEYS[(value || "all") as VocalFilter] ?? "feed.filterAll";
  if (key === "mood") return MOOD_LABEL_KEYS[(value || "all") as MoodFilter] ?? "feed.filterAll";
  if (key === "play") return PLAY_LABEL_KEYS[(value || "all") as PlayFilter] ?? "feed.filterAll";
  return "feed.filterAll";
}
