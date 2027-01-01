"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { ReportTrackDialog } from "@/components/moderation/report-track-dialog";
import { showDemoToast } from "@/components/layout/demo-toast";
import { TrackCard, modeNameFor } from "./track-card";
import { FeedFilterSheet } from "./feed-filter-sheet";
import { usePlayerLayer } from "./player-context";

async function loadAllVisibleTracks(onFirstPage?: (tracks: DemoTrack[]) => void): Promise<DemoTrack[]> {
  const collected = new Map<string, DemoTrack>();
  let cursor: string | null = null;
  for (let page = 0; page < 5; page++) {
    const res = await fetchTracksPage({ limit: 100, cursor });
    for (const row of res.tracks) {
      collected.set(row.id, trackToDemoTrack(row));
    }
    if (page === 0 && onFirstPage) onFirstPage([...collected.values()]);
    if (!res.hasMore || !res.nextCursor) break;
    cursor = res.nextCursor;
  }
  return [...collected.values()];
}

export function Feed() {
  const { t } = useTranslation();
  const router = useRouter();
  const user = useEazo((s) => s.auth.user);
  const { openPlayer } = usePlayerLayer();

  const [tracks, setTracks] = useState<DemoTrack[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [sort, setSort] = useState<FeedSort>("hot");
  const [filters, setFilters] = useState<FeedFilterState>({ ...DEFAULT_FILTERS });
  const [query, setQuery] = useState("");
  const [visibleCount, setVisibleCount] = useState(6);
  const [likedIds, setLikedIds] = useState<Set<string>>(() => new Set());
  const [reportedIds, setReportedIds] = useState<Set<string>>(() => new Set());
  const [filterOpen, setFilterOpen] = useState(false);
  const [reportTarget, setReportTarget] = useState<DemoTrack | null>(null);

  const loadSeq = useRef(0);
  const pendingLikeIdsRef = useRef<Set<string>>(new Set());
  const userId = user?.id;
  const prevUserIdRef = useRef<string | undefined>(userId);
  const refresh = useCallback(async (initial: boolean) => {
    const seq = ++loadSeq.current;
    if (initial) {
      setLoading(true);
      setLoadError(false);
    }
    let firstPageShown = false;
    const applyTracksState = (next: DemoTrack[]) => {
      setTracks(next);
      // Hydrate viewer liked/reported flags from server without clobbering in-flight toggles.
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
        let changed = false;
        const nextSet = new Set(prev);
        for (const item of next) {
          if (item.reported && !nextSet.has(item.id)) {
            nextSet.add(item.id);
            changed = true;
          }
        }
        return changed ? nextSet : prev;
      });
    };
    try {
      const next = await loadAllVisibleTracks(initial
        ? (firstTracks) => {
            if (seq !== loadSeq.current) return;
            firstPageShown = true;
            applyTracksState(firstTracks);
            setLoadError(false);
            setLoading(false);
          }
        : undefined);
      if (seq !== loadSeq.current) return;
      applyTracksState(next);
      setLoadError(false);
    } catch {
      if (seq !== loadSeq.current) return;
      if (initial && !firstPageShown) setLoadError(true);
    } finally {
      if (initial && seq === loadSeq.current) setLoading(false);
    }
  }, []);

  // Re-hydrate liked/reported flags on login/logout without flashing full-page skeletons.
  useEffect(() => {
    if (prevUserIdRef.current === userId) return;
    prevUserIdRef.current = userId;
    void refresh(false);
  }, [userId, refresh]);

  useEffect(() => {
    const kickoff = window.setTimeout(() => {
      const nextSort = consumeNextFeedSort();
      if (nextSort) setSort(nextSort);
      void refresh(true);
    }, 0);
    const onPopState = () => void refresh(false);
    window.addEventListener("popstate", onPopState);
    return () => {
      window.clearTimeout(kickoff);
      window.removeEventListener("popstate", onPopState);
    };
  }, [refresh]);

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

  const list = useMemo(
    () => filterDemoTracks(tracks, filters, query, sort),
    [tracks, filters, query, sort]
  );
  const shown = list.slice(0, visibleCount);
  const q = query.trim();
  const remain = Math.max(0, list.length - visibleCount);
  const empty = list.length === 0 && !loading;
  const f = filters;
  const hasFilter = f.mode !== "all" || f.difficulty !== "all" || f.bpm !== "all";

  const chips: { key: "mode" | "difficulty" | "bpm"; label: string }[] = [];
  if (f.mode !== "all") chips.push({ key: "mode", label: t("feed.activeMode", { name: modeNameFor(t, f.mode) }) });
  if (f.difficulty !== "all") {
    const label =
      f.difficulty === "low"
        ? t("feed.diffBucketLow")
        : f.difficulty === "mid"
          ? t("feed.diffBucketMid")
          : t("feed.diffBucketHigh");
    chips.push({ key: "difficulty", label: t("feed.activeDiff", { label }) });
  }
  if (f.bpm !== "all") {
    const label =
      f.bpm === "low"
        ? t("feed.bpmBucketLow")
        : f.bpm === "mid"
          ? t("feed.bpmBucketMid")
          : t("feed.bpmBucketHigh");
    chips.push({ key: "bpm", label: t("feed.activeBpm", { label }) });
  }

  function handleSortChange(next: FeedSort) {
    if (sort === next) return;
    setSort(next);
    setVisibleCount(6);
  }

  function resetAllFilters() {
    setFilters({ ...DEFAULT_FILTERS });
    setQuery("");
    setVisibleCount(6);
  }

  function handleLike(track: DemoTrack) {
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
    router.push(`/play/${encodeURIComponent(track.id)}`);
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
      // Demo openReport shows a toast when already reported.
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
            onChange={(e) => {
              setQuery(e.target.value);
              setVisibleCount(6);
            }}
          />
        </label>
        <button
          type="button"
          className="icon-btn"
          id="open-filter"
          aria-label={t("feed.filterTitle")}
          data-el="feed-filter-toggle"
          onClick={() => setFilterOpen(true)}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <path d="M4 7h10M18 7h2M4 17h2M10 17h10" />
            <circle cx="16" cy="7" r="2.2" />
            <circle cx="8" cy="17" r="2.2" />
          </svg>
          <span className={hasFilter ? "filter-dot show" : "filter-dot"} id="filter-dot"></span>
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
          {t("feed.countLabel", { count: loading ? 0 : list.length })}
          {!loading && q ? <>{" · "}{t("feed.countSearchSuffix", { query: q })}</> : ""}
        </span>
      </div>

      <div className="active-filters" id="active-filters" data-el="feed-active-filters">
        {chips.map((c) => (
          <button
            key={c.key}
            className="filter-chip"
            data-clear={c.key}
            type="button"
            data-el={`feed-active-filter-chip-${c.key}`}
            onClick={() => {
              setFilters((prev) => ({ ...prev, [c.key]: "all" }));
              setVisibleCount(6);
            }}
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
          <button className="ghost-btn" type="button" onClick={() => void refresh(true)}>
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
        <h3>{q ? t("feed.emptySearchTitle") : t("feed.emptyTitle")}</h3>
        <p>{q ? t("feed.emptySearchDesc", { query: q }) : t("feed.emptyDesc")}</p>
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
          onClick={() => setVisibleCount((c) => c + 3)}
        >
          {t("feed.loadMoreRemain", { count: remain })}
        </button>
      </div>

      <FeedFilterSheet
        open={filterOpen}
        filters={filters}
        query={query}
        sort={sort}
        tracks={tracks}
        onApply={(next) => {
          setFilters(next);
          setVisibleCount(6);
          setFilterOpen(false);
        }}
        onClose={() => setFilterOpen(false)}
      />

      <ReportTrackDialog
        track={reportTarget}
        alreadyReported={reportTarget ? reportedIds.has(reportTarget.id) : false}
        onClose={() => setReportTarget(null)}
        onReported={(id) => {
          setReportedIds((prev) => new Set(prev).add(id));
          window.dispatchEvent(new CustomEvent("mn:track-reported", { detail: { id } }));
        }}
      />
    </section>
  );
}
