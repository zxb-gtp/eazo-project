"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { useEazo } from "@eazo/sdk/react";
import { auth } from "@eazo/sdk";
import { fetchTracksPage, toggleLike } from "@/lib/api/tracks";
import { consumeNextFeedSort, writeRemixHandoff } from "@/lib/create/remix-handoff";
import {
  applyLikeToDemoTrack,
  DEFAULT_FILTERS,
  filterDemoTracks,
  trackToDemoTrack,
  type DemoTrack,
  type FeedFilterState,
  type FeedSort,
} from "@/lib/tracks/demo-track";
import {
  applyDemoOverride,
  buildPlayPreviewUrl,
  isCustomTrackId,
  listCustomTracks,
  patchDemoTrack,
  subscribeCustomTracks,
} from "@/lib/create/preview-demo-store";
import { ReportTrackDialog } from "@/components/moderation/report-track-dialog";
import { showDemoToast } from "@/components/layout/demo-toast";
import { TrackCard, modeNameFor } from "./track-card";
import { FeedFilterSheet } from "./feed-filter-sheet";
import { usePlayerLayer } from "./player-context";
import {
  chipLabelKeyFor,
  toFeedApiFilters,
  type FilterChipKey,
} from "@/lib/community/feed-filter-options";

const FEED_PAGE_SIZE = 20;

type QuickKey = "all" | "rock" | "guofeng" | "electronic" | "hiphop" | "pop" | "heal" | "hotblood" | "rain" | "inst";
const QUICK_FILTER_ITEMS: { key: QuickKey; labelKey: string; patch?: Partial<FeedFilterState> }[] = [
  { key: "all", labelKey: "feed.filterAll" },
  { key: "rock", labelKey: "feed.genreRock", patch: { genre: "rock" } },
  { key: "guofeng", labelKey: "feed.genreGuofeng", patch: { genre: "guofeng" } },
  { key: "electronic", labelKey: "feed.genreElectronic", patch: { genre: "electronic" } },
  { key: "hiphop", labelKey: "feed.genreHiphop", patch: { genre: "hiphop" } },
  { key: "pop", labelKey: "feed.genrePop", patch: { genre: "pop" } },
  { key: "heal", labelKey: "feed.moodHeal", patch: { mood: "heal" } },
  { key: "hotblood", labelKey: "feed.moodHotblood", patch: { mood: "hotblood" } },
  { key: "rain", labelKey: "feed.moodRain", patch: { mood: "rain" } },
  { key: "inst", labelKey: "feed.filterVocalNo", patch: { vocals: "instrumental" } },
];

function isQuickItemActive(item: (typeof QUICK_FILTER_ITEMS)[number], f: FeedFilterState): boolean {
  if (item.key === "all") return f.genre === "all" && f.mood === "all" && f.vocals === "all";
  return Object.entries(item.patch ?? {}).every(([k, value]) => f[k as keyof FeedFilterState] === value);
}

export function Feed({ demoMode = false }: { demoMode?: boolean }) {
  const { t } = useTranslation();
  const router = useRouter();
  const user = useEazo((s) => s.auth.user);
  const { openPlayer } = usePlayerLayer();

  const [tracks, setTracks] = useState<DemoTrack[]>([]);
  const [total, setTotal] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [booted, setBooted] = useState(false);
  const [sort, setSort] = useState<FeedSort>("hot");
  const [filters, setFilters] = useState<FeedFilterState>({ ...DEFAULT_FILTERS });
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [likedIds, setLikedIds] = useState<Set<string>>(() => new Set());
  const [reportedIds, setReportedIds] = useState<Set<string>>(() => new Set());
  const [filterOpen, setFilterOpen] = useState(false);
  const [reportTarget, setReportTarget] = useState<DemoTrack | null>(null);
  const [relaxSuggestions, setRelaxSuggestions] = useState<{ key: string; labelText: string; cnt: number }[]>([]);
  const [demoTick, setDemoTick] = useState(0);
  const [visibleCount, setVisibleCount] = useState(6);

  useEffect(() => {
    if (!demoMode) return;
    return subscribeCustomTracks(() => setDemoTick((v) => v + 1));
  }, [demoMode]);

  const loadSeq = useRef(0);
  const relaxSeqRef = useRef(0);
  const loadMoreRemainRef = useRef(7);
  const pendingLikeIdsRef = useRef<Set<string>>(new Set());
  const userId = user?.id;

  // Debounce search keyword before hitting the server.
  useEffect(() => {
    const id = window.setTimeout(() => setDebouncedQuery(query), 300);
    return () => window.clearTimeout(id);
  }, [query]);

  const applyTracksState = useCallback((next: DemoTrack[]) => {
    setTracks(next);
    setLikedIds((prev) => {
      const nextSet = new Set(prev);
      for (const item of next) {
        if (pendingLikeIdsRef.current.has(item.id)) continue;
        if (item.liked) nextSet.add(item.id);
        else nextSet.delete(item.id);
      }
      return nextSet;
    });
    setReportedIds((prev) => {
      const nextSet = new Set(prev);
      for (const item of next) {
        if (item.reported) nextSet.add(item.id);
      }
      return nextSet;
    });
  }, []);

  // Server-side filtered first page: ALWAYS pass cursor: null whenever filters / sort / debounced query change.
  const loadFirstPage = useCallback(async () => {
    const seq = ++loadSeq.current;
    setLoading(true);
    setLoadError(false);
    try {
      const res = await fetchTracksPage({
        filters: toFeedApiFilters(filters, sort, debouncedQuery),
        limit: FEED_PAGE_SIZE,
        cursor: null,
      });
      if (seq !== loadSeq.current) return;
      const rawBase = res.tracks.map(trackToDemoTrack);
      const baseAll = demoMode ? rawBase.map(applyDemoOverride) : rawBase;
      const baseVisible = baseAll.filter((t) => t.status === "visible");
      let extraCount = 0;
      let finalTracks = baseVisible;
      if (demoMode) {
        const custom = listCustomTracks().map(applyDemoOverride).filter((t) => t.status === "visible");
        const matched = filterDemoTracks(custom, filters, debouncedQuery, sort);
        const known = new Set(baseVisible.map((t) => t.id));
        const extra = matched.filter((t) => !known.has(t.id));
        extraCount = extra.length;
        finalTracks = [...baseVisible, ...extra].sort((a, b) =>
          sort === "hot" ? b.likes - a.likes || b.createdAt - a.createdAt : b.createdAt - a.createdAt
        );
      }
      applyTracksState(finalTracks);
      setTotal(Math.max(0, res.total - (rawBase.length - baseVisible.length) + extraCount));
      setNextCursor(res.nextCursor);
      if (demoMode) setLoading(false);
    } catch {
      if (seq !== loadSeq.current) return;
      setLoadError(true);
      setNextCursor(null);
      setTotal(0);
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [filters, sort, debouncedQuery, applyTracksState, demoMode, demoTick]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      const nextSort = consumeNextFeedSort();
      if (nextSort) setSort(nextSort);
      setBooted(true);
    }, 0);
    return () => window.clearTimeout(id);
  }, []);

  useEffect(() => {
    if (!booted) return;
    const id = window.setTimeout(() => void loadFirstPage(), 0);
    return () => window.clearTimeout(id);
  }, [booted, loadFirstPage, userId]);

  // Reset the reference Demo's incremental visible window whenever the query changes.
  useEffect(() => {
    setVisibleCount(6);
  }, [filters, sort, debouncedQuery]);

  async function handleLoadMore() {
    if (loading || loadingMore) return;
    const nextCount = visibleCount + 3;
    if (nextCount <= tracks.length || !nextCursor) {
      setVisibleCount(nextCount);
      return;
    }
    const seq = loadSeq.current;
    setLoadingMore(true);
    try {
      const res = await fetchTracksPage({
        filters: toFeedApiFilters(filters, sort, debouncedQuery),
        limit: FEED_PAGE_SIZE,
        cursor: nextCursor,
      });
      if (seq !== loadSeq.current) return; // filter changed meanwhile — discard stale page
      setTracks((prev) => {
        const known = new Set(prev.map((t) => t.id));
        const extra = res.tracks.map(trackToDemoTrack).filter((t) => !known.has(t.id));
        return extra.length ? [...prev, ...extra] : prev;
      });
      setTotal(res.total);
      setNextCursor(res.nextCursor);
      setVisibleCount(nextCount);
    } catch {
      showDemoToast(t("feed.loadFailedDesc"));
    } finally {
      if (seq === loadSeq.current) setLoadingMore(false);
    }
  }

  // Sync likes/reports performed inside the song detail player back to the feed cards.
  useEffect(() => {
    const onTrackLike = (ev: Event) => {
      const detail = (ev as CustomEvent<{ id?: string; liked?: boolean; likesCount?: number }>).detail;
      if (!detail?.id) return;
      const { id, liked, likesCount } = detail;
      setLikedIds((prev) => {
        const next = new Set(prev);
        if (liked) next.add(id);
        else next.delete(id);
        return next;
      });
      setTracks((prev) => {
        let changed = false;
        const next = prev.map((item) => {
          if (item.id !== id) return item;
          const updated = applyLikeToDemoTrack(item, Boolean(liked), likesCount);
          if (updated !== item) changed = true;
          return updated;
        });
        return changed ? next : prev;
      });
    };
    const onTrackReported = (ev: Event) => {
      const id = (ev as CustomEvent<{ id?: string }>).detail?.id;
      if (id) setReportedIds((prev) => new Set(prev).add(id));
    };
    window.addEventListener("mn:track-like", onTrackLike);
    window.addEventListener("mn:track-reported", onTrackReported);
    return () => {
      window.removeEventListener("mn:track-like", onTrackLike);
      window.removeEventListener("mn:track-reported", onTrackReported);
    };
  }, []);

  const list = tracks;
  const shown = tracks.slice(0, visibleCount);
  const q = query.trim();
  const remain = Math.max(0, total - shown.length);
  if (remain > 0) loadMoreRemainRef.current = remain;
  const empty = list.length === 0 && !loading;
  const f = filters;

  const entries: { key: FilterChipKey; label: string; short: string }[] = [];
  if (f.genre && f.genre !== "all") {
    entries.push({
      key: "genre",
      label: t("feed.activeGenre", { name: t(chipLabelKeyFor("genre", f.genre)) }),
      short: t("feed.chipShortGenre"),
    });
  }
  if (f.vocals && f.vocals !== "all") {
    entries.push({
      key: "vocals",
      label: t("feed.activeVocals", { name: t(chipLabelKeyFor("vocals", f.vocals)) }),
      short: t("feed.chipShortVocals"),
    });
  }
  if (f.mood && f.mood !== "all") {
    entries.push({
      key: "mood",
      label: t("feed.activeMood", { name: t(chipLabelKeyFor("mood", f.mood)) }),
      short: t("feed.chipShortMood"),
    });
  }
  if (f.play && f.play !== "all") {
    entries.push({
      key: "play",
      label: t("feed.activePlay", { name: t(chipLabelKeyFor("play", f.play)) }),
      short: t("feed.chipShortPlay"),
    });
  }
  if ((f.play ?? "all") !== "pure") {
    if (f.mode !== "all") {
      entries.push({
        key: "mode",
        label: t("feed.activeMode", { name: modeNameFor(t, f.mode) }),
        short: t("feed.chipShortMode"),
      });
    }
    if (f.difficulty !== "all") {
      const label =
        f.difficulty === "low"
          ? t("feed.diffBucketLow")
          : f.difficulty === "mid"
            ? t("feed.diffBucketMid")
            : t("feed.diffBucketHigh");
      entries.push({ key: "difficulty", label: t("feed.activeDiff", { label }), short: t("feed.chipShortDifficulty") });
    }
  }
  if (f.bpm !== "all") {
    const label =
      f.bpm === "low"
        ? t("feed.bpmBucketLow")
        : f.bpm === "mid"
          ? t("feed.bpmBucketMid")
          : t("feed.bpmBucketHigh");
    entries.push({ key: "bpm", label: t("feed.activeBpm", { label }), short: t("feed.chipShortBpm") });
  }
  const chips = entries;

  // When the result set is empty, compute "drop one condition" suggestions from server counts.
  useEffect(() => {
    if (!empty) {
      setRelaxSuggestions([]);
      return;
    }
    let cancelled = false;
    const seq = ++relaxSeqRef.current;
    const baseFilters = toFeedApiFilters(filters, sort, "");
    const tasks: { key: string; labelText: string; promise: Promise<number> }[] = [];
    for (const en of entries) {
      const relaxed = { ...filters, [en.key]: "all" } as FeedFilterState;
      tasks.push({
        key: en.key,
        labelText: t("feed.relaxDropCondition", { name: en.short }),
        promise: fetchTracksPage({
          filters: toFeedApiFilters(relaxed, sort, debouncedQuery),
          limit: 1,
          cursor: null,
        }).then((res) => res.total),
      });
    }
    if (q) {
      tasks.push({
        key: "__query__",
        labelText: t("feed.relaxDropQuery"),
        promise: fetchTracksPage({ filters: baseFilters, limit: 1, cursor: null }).then((res) => res.total),
      });
    }
    if (!tasks.length) {
      setRelaxSuggestions([]);
      return;
    }
    void Promise.allSettled(tasks.map((x) => x.promise)).then((settled) => {
      if (cancelled || seq !== relaxSeqRef.current) return;
      const next: { key: string; labelText: string; cnt: number }[] = [];
      settled.forEach((r, i) => {
        if (r.status === "fulfilled" && r.value > 0) {
          next.push({ key: tasks[i].key, labelText: tasks[i].labelText, cnt: r.value });
        }
      });
      next.sort((a, b) => b.cnt - a.cnt);
      setRelaxSuggestions(next.slice(0, 2));
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [empty, filters, sort, debouncedQuery, q, t]);

  function handleSortChange(next: FeedSort) {
    if (sort === next) return;
    setSort(next);
  }

  function resetAllFilters() {
    setFilters({ ...DEFAULT_FILTERS });
    setQuery("");
    setDebouncedQuery("");
  }

  function handleQuickFilter(item: (typeof QUICK_FILTER_ITEMS)[number]) {
    setFilters((prev) => {
      if (item.key === "all") return { ...prev, genre: "all", mood: "all", vocals: "all" };
      if (isQuickItemActive(item, prev)) {
        const patchKeys = Object.keys(item.patch ?? {});
        const next = { ...prev };
        for (const k of patchKeys) (next as unknown as Record<string, unknown>)[k] = "all";
        return next;
      }
      return { ...prev, ...item.patch };
    });
  }

  function handleRelax(key: string) {
    if (key === "__query__") {
      setQuery("");
      setDebouncedQuery("");
    } else {
      setFilters((prev) => ({ ...prev, [key]: "all" }));
    }
  }

  function handleLike(track: DemoTrack) {
    if (demoMode) {
      const wasLiked = likedIds.has(track.id);
      const nextLiked = !wasLiked;
      setLikedIds((prev) => {
        const next = new Set(prev);
        if (nextLiked) next.add(track.id);
        else next.delete(track.id);
        return next;
      });
      setTracks((prev) => prev.map((item) => (item.id === track.id ? applyLikeToDemoTrack(item, nextLiked) : item)));
      window.dispatchEvent(new CustomEvent("mn:track-like", { detail: { id: track.id, liked: nextLiked } }));
      return;
    }
    if (!user) {
      showDemoToast(t("player.likeSignInToast"));
      void auth.login().catch(() => undefined);
      return;
    }
    if (pendingLikeIdsRef.current.has(track.id)) return;
    pendingLikeIdsRef.current.add(track.id);
    const wasLiked = likedIds.has(track.id);
    const nextLiked = !wasLiked;
    setLikedIds((prev) => {
      const next = new Set(prev);
      if (nextLiked) next.add(track.id);
      else next.delete(track.id);
      return next;
    });
    setTracks((prev) => prev.map((item) => (item.id === track.id ? applyLikeToDemoTrack(item, nextLiked) : item)));
    void toggleLike(track.id)
      .then((res) => {
        const finalLiked = Boolean(res.liked);
        setLikedIds((prev) => {
          const next = new Set(prev);
          if (finalLiked) next.add(track.id);
          else next.delete(track.id);
          return next;
        });
        setTracks((prev) =>
          prev.map((item) => (item.id === track.id ? applyLikeToDemoTrack(item, finalLiked, res.likesCount) : item))
        );
        window.dispatchEvent(
          new CustomEvent("mn:track-like", {
            detail: { id: track.id, liked: finalLiked, likesCount: res.likesCount },
          })
        );
      })
      .catch(() => {
        setLikedIds((prev) => {
          const next = new Set(prev);
          if (wasLiked) next.add(track.id);
          else next.delete(track.id);
          return next;
        });
        setTracks((prev) => prev.map((item) => (item.id === track.id ? applyLikeToDemoTrack(item, wasLiked) : item)));
        showDemoToast(t("player.likeFailedToast"));
      })
      .finally(() => {
        pendingLikeIdsRef.current.delete(track.id);
      });
  }

  function handlePlay(track: DemoTrack) {
    if (track.status === "hidden") return;
    if (track.gameEnabled !== false) {
      if (demoMode) {
        patchDemoTrack(track.id, { previewed: true });
        if (isCustomTrackId(track.id)) {
          router.push(buildPlayPreviewUrl(track));
          return;
        }
      }
      router.push(`/play/${encodeURIComponent(track.id)}`);
      return;
    }
    if (demoMode) patchDemoTrack(track.id, { previewed: true });
    openPlayer(track, likedIds.has(track.id), {
      pool: list,
      source: "feed",
      autoplay: true,
    });
  }

  function handleDetail(track: DemoTrack) {
    if (track.status === "hidden") return;
    openPlayer(track, likedIds.has(track.id), { pool: list, source: "feed" });
  }

  function handleRemix(track: DemoTrack) {
    writeRemixHandoff(track);
    router.push(`/create?remix=${encodeURIComponent(track.id)}`);
  }

  function handleReport(track: DemoTrack) {
    if (reportedIds.has(track.id)) {
      showDemoToast(t("feed.alreadyReported"));
      return;
    }
    setReportTarget(track);
  }

  return (
    <section className="view active" id="view-feed" aria-label={t("feed.viewAria")} data-el="feed-view">
      <div className="hero-row">
        <div>
          <p className="eyebrow">TONIGHT&apos;S FEED</p>
          <h1>
            {t("feed.heroLine1")}
            <br />
            <em>{t("feed.heroLine2")}</em>
          </h1>
        </div>
        <div className="hero-disc" aria-hidden="true"><span></span></div>
      </div>

      <div className="search-row">
        <label className="search-box">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.6-3.6" />
          </svg>
          <input
            id="search-input"
            maxLength={50}
            placeholder={t("feed.searchPlaceholder")}
            aria-label={t("feed.searchAria")}
            data-el="feed-search-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <button
          type="button"
          className="icon-btn"
          id="open-filter"
          aria-label={chips.length ? t("feed.filterAriaSelected", { count: chips.length }) : t("feed.filterTitle")}
          data-el="feed-filter-toggle"
          onClick={() => setFilterOpen(true)}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <path d="M4 7h10M18 7h2M4 17h2M10 17h10" />
            <circle cx="16" cy="7" r="2.2" />
            <circle cx="8" cy="17" r="2.2" />
          </svg>
          <span className={chips.length > 0 ? "filter-dot show" : "filter-dot"} id="filter-dot">
            {chips.length > 0 ? String(chips.length) : ""}
          </span>
        </button>
      </div>

      <div className="feed-toolbar">
        <div className="sort-tabs" role="tablist" aria-label={t("feed.sortAria")}>
          <button
            type="button"
            data-sort="hot"
            role="tab"
            aria-selected={sort === "hot" ? "true" : "false"}
            className={sort === "hot" ? "active" : undefined}
            data-el="feed-sort-hot"
            onClick={() => handleSortChange("hot")}
          >
            {t("feed.sortHot")}
          </button>
          <button
            type="button"
            data-sort="latest"
            role="tab"
            aria-selected={sort === "latest" ? "true" : "false"}
            className={sort === "latest" ? "active" : undefined}
            data-el="feed-sort-latest"
            onClick={() => handleSortChange("latest")}
          >
            {t("feed.sortLatest")}
          </button>
        </div>
        <span className="feed-count" id="feed-count" data-el="feed-count">
          {t("feed.countLabel", { count: loading && tracks.length === 0 ? 0 : total })}
          {!loading && q ? <>{" · "}{t("feed.countSearchSuffix", { query: q })}</> : ""}
        </span>
      </div>

      <div className="quick-filter-row" id="quick-filter-row" aria-label={t("feed.quickAria")} data-el="feed-quick-filter-row">
        {QUICK_FILTER_ITEMS.map((item) => {
          const active = isQuickItemActive(item, filters);
          return (
            <button
              key={item.key}
              type="button"
              className={active ? "quick-chip active" : "quick-chip"}
              data-quick={item.key}
              aria-pressed={active ? "true" : "false"}
              data-el={`feed-quick-${item.key}`}
              onClick={() => handleQuickFilter(item)}
            >
              {t(item.labelKey)}
            </button>
          );
        })}
      </div>

      <div className="active-filters" id="active-filters" data-el="feed-active-filters">
        {chips.map((c) => (
          <button
            key={c.key}
            className="filter-chip"
            data-clear={c.key}
            type="button"
            data-el={`feed-active-filter-chip-${c.key}`}
            onClick={() => setFilters((prev) => ({ ...prev, [c.key]: "all" }))}
          >
            {c.label}
            <span>×</span>
          </button>
        ))}
      </div>

      {loadError && !tracks.length && (
        <div className="empty-state" data-el="feed-load-error">
          <div className="empty-icon">🌙</div>
          <h3>{t("feed.loadFailedTitle")}</h3>
          <p>{t("feed.loadFailedDesc")}</p>
          <button className="ghost-btn" type="button" onClick={() => void loadFirstPage()}>
            {t("common.retry")}
          </button>
        </div>
      )}

      <div className="feed-list" id="feed-list" hidden={empty || loadError} data-el="feed-list">
        {loading && tracks.length === 0 ? (
          <article className="track-card" data-el="feed-skeleton">
            <div className="cover cv-0"><span className="cover-mark">N</span></div>
            <div className="track-main">
              <div className="track-top">
                <div className="badge-row"><span className="badge ai">{t("common.loading")}</span></div>
              </div>
              <h3>{t("common.loading")}</h3>
            </div>
          </article>
        ) : (
          shown.map((track) => (
            <TrackCard
              key={track.id}
              track={track}
              liked={likedIds.has(track.id)}
              reported={reportedIds.has(track.id)}
              onLike={handleLike}
              onDetail={handleDetail}
              onPlay={handlePlay}
              onRemix={handleRemix}
              onReport={handleReport}
            />
          ))
        )}
      </div>

      <div className="empty-state" id="feed-empty" hidden={!empty} data-el="feed-filter-empty">
        <div className="empty-icon">🌙</div>
        <h3>
          {empty
            ? q
              ? t("feed.emptySearchTitle")
              : t("feed.emptyTitle")
            : t("feed.emptyIdleTitle")}
        </h3>
        <p>
          {empty
            ? q
              ? t("feed.emptySearchDesc", { query: q })
              : t("feed.emptyDesc")
            : t("feed.emptyIdleDesc")}
        </p>
        <div className="relax-wrap" id="feed-relax-wrap" hidden={relaxSuggestions.length === 0} data-el="feed-relax-wrap">
          <span className="relax-title">{t("feed.relaxTitle")}</span>
          <div className="relax-chips" id="feed-relax-chips" data-el="feed-relax-chips">
            {relaxSuggestions.map((s) => (
              <button
                key={s.key}
                type="button"
                className="relax-chip"
                data-relax={s.key}
                data-el={`feed-relax-${s.key}`}
                onClick={() => handleRelax(s.key)}
              >
                {s.labelText} · {s.cnt} {t("feed.relaxCountSuffix")}
              </button>
            ))}
          </div>
        </div>
        <button className="ghost-btn" id="empty-reset" type="button" data-el="feed-filter-empty-reset" onClick={resetAllFilters}>
          {t("feed.emptyReset")}
        </button>
      </div>

      <div className="load-more-wrap" id="load-more-wrap" hidden={empty || remain === 0} data-el="feed-load-more-wrap">
        <button
          className="ghost-btn"
          id="load-more-btn"
          type="button"
          data-el="feed-load-more"
          disabled={loadingMore}
          onClick={() => void handleLoadMore()}
        >
          {t("feed.loadMoreRemain", { count: remain > 0 ? remain : loadMoreRemainRef.current })}
        </button>
      </div>

      <FeedFilterSheet
        open={filterOpen}
        filters={filters}
        query={debouncedQuery}
        sort={sort}
        tracks={tracks}
        onApply={(next) => {
          setFilters(next);
          setFilterOpen(false);
        }}
        onClose={() => setFilterOpen(false)}
      />

      <ReportTrackDialog
        track={reportTarget}
        alreadyReported={reportTarget ? reportedIds.has(reportTarget.id) : false}
        demoMode={demoMode}
        onClose={() => setReportTarget(null)}
        onReported={(id) => {
          setReportedIds((prev) => new Set(prev).add(id));
          window.dispatchEvent(new CustomEvent("mn:track-reported", { detail: { id } }));
        }}
      />
    </section>
  );
}
