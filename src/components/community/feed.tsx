"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { auth } from "@eazo/sdk";
import { useEazo } from "@eazo/sdk/react";
import { fetchTracksPage, toggleLike } from "@/lib/api";
import {
  DEFAULT_FILTERS,
  hasActiveFeedFilters,
  type FeedFilters,
} from "@/lib/community/filter-tracks";
import type { TrackWithLike } from "@/lib/db/queries/tracks";
import { ReportTrackDialog } from "@/components/moderation/report-track-dialog";
import { FeedFiltersPanel } from "./feed-filters";
import { FeedToolbar } from "./feed-toolbar";
import { TrackCard } from "./track-card";

const FEED_PAGE_LIMIT = 20;
const KEYWORD_DEBOUNCE_MS = 250;

/**
 * Community plaza: full-screen snap-scroll track cards (TikTok-style feed).
 * First screen of the app — browse, like, play, and remix works.
 *
 * 数据流约定：筛选 / 排序 / 搜索全部在服务端完成（GET /api/tracks?...），
 * rawTracks 是服务端返回的当前页，也是唯一可写数据源（点赞只乐观改它）；
 * appliedFilters 记录当前页对应的筛选条件，避免切换筛选的请求返回前误判空态。
 */
export function Feed() {
  const { t } = useTranslation();
  const router = useRouter();
  const user = useEazo((s) => s.auth.user);
  const [rawTracks, setRawTracks] = useState<TrackWithLike[] | null>(null);
  const [total, setTotal] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState(false);
  const [filters, setFilters] = useState<FeedFilters>(DEFAULT_FILTERS);
  const [appliedFilters, setAppliedFilters] = useState<FeedFilters>(DEFAULT_FILTERS);
  const [error, setError] = useState(false);
  const [reportTrackId, setReportTrackId] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const feedRef = useRef<HTMLDivElement>(null);
  const keywordRef = useRef(filters.keyword);
  const hasDataRef = useRef(false);
  const loadingMoreRef = useRef(false);
  const requestSeqRef = useRef(0);

  // Runs on mount, whenever filters change (keyword typing is debounced) and
  // on explicit retry / reload after a failed like toggle.
  useEffect(() => {
    let cancelled = false;
    const seq = ++requestSeqRef.current;
    loadingMoreRef.current = false;
    const keywordChanged = keywordRef.current !== filters.keyword;
    keywordRef.current = filters.keyword;
    const delay = keywordChanged ? KEYWORD_DEBOUNCE_MS : 0;

    const timer = window.setTimeout(async () => {
      setRefreshing(true);
      setLoadingMore(false);
      setLoadMoreError(false);
      setNextCursor(null);
      setHasMore(false);
      try {
        const page = await fetchTracksPage({ filters, limit: FEED_PAGE_LIMIT });
        if (cancelled || seq !== requestSeqRef.current) return;
        hasDataRef.current = true;
        setRawTracks(page.tracks);
        setTotal(page.total);
        setNextCursor(page.nextCursor);
        setHasMore(page.hasMore);
        setAppliedFilters(filters);
        setError(false);
      } catch {
        if (cancelled || seq !== requestSeqRef.current) return;
        if (hasDataRef.current) {
          toast.error(t("feed.loadFailed"));
        } else {
          setError(true);
        }
      } finally {
        if (!cancelled && seq === requestSeqRef.current) setRefreshing(false);
      }
    }, delay);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [filters, reloadNonce, t]);

  /** Appends the next keyset page (deduplicated by track id). Never wipes page 1. */
  const loadMore = useCallback(async () => {
    if (
      loadingMoreRef.current ||
      !hasMore ||
      !nextCursor ||
      rawTracks === null ||
      error ||
      filters !== appliedFilters
    ) {
      return;
    }
    const seq = requestSeqRef.current;
    const cursor = nextCursor;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    setLoadMoreError(false);
    try {
      const page = await fetchTracksPage({ filters, limit: FEED_PAGE_LIMIT, cursor });
      if (seq !== requestSeqRef.current) return;
      setRawTracks((prev) => {
        const base = prev ?? [];
        const seen = new Set(base.map((tr) => tr.id));
        const extra = page.tracks.filter((tr) => !seen.has(tr.id));
        return extra.length ? [...base, ...extra] : base;
      });
      setTotal(page.total);
      setNextCursor(page.nextCursor);
      setHasMore(page.hasMore);
    } catch {
      if (seq === requestSeqRef.current) setLoadMoreError(true);
    } finally {
      if (seq === requestSeqRef.current) {
        loadingMoreRef.current = false;
        setLoadingMore(false);
      }
    }
  }, [appliedFilters, error, filters, hasMore, nextCursor, rawTracks]);

  /** Prefetch next page while the user is within ~2 cards of the end. */
  const handleFeedScroll = useCallback(
    (el: HTMLDivElement) => {
      if (!hasMore || loadingMoreRef.current || error) return;
      const distanceToEnd = el.scrollHeight - el.scrollTop - el.clientHeight;
      if (distanceToEnd <= el.clientHeight * 2) {
        void loadMore();
      }
    },
    [error, hasMore, loadMore]
  );

  const scrollFeedToTop = useCallback(() => {
    feedRef.current?.scrollTo({ top: 0 });
  }, []);

  const updateFilters = useCallback(
    (patch: Partial<FeedFilters>) => {
      setFilters((prev) => ({ ...prev, ...patch }));
      scrollFeedToTop();
    },
    [scrollFeedToTop]
  );

  const resetFilters = useCallback(() => {
    setFilters(DEFAULT_FILTERS);
    scrollFeedToTop();
  }, [scrollFeedToTop]);

  const handleSortChange = useCallback(
    (sort: FeedFilters["sort"]) => updateFilters({ sort }),
    [updateFilters]
  );

  const handleKeywordChange = useCallback(
    (keyword: string) => updateFilters({ keyword }),
    [updateFilters]
  );

  const handleLike = useCallback(
    async (id: string) => {
      if (!user) {
        toast.info(t("common.signIn"));
        void auth.login().catch(() => undefined);
        return;
      }
      // 点赞反馈 = 图标状态 + 计数 + 10ms 震动；仅失败时 toast。
      if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
        navigator.vibrate(10);
      }
      // 乐观更新只作用于当前页数据源；失败后重新向服务端取当前筛选结果。
      setRawTracks((prev) =>
        prev
          ? prev.map((tr) =>
              tr.id === id
                ? { ...tr, liked: !tr.liked, likesCount: tr.likesCount + (tr.liked ? -1 : 1) }
                : tr
            )
          : prev
      );
      try {
        const { liked, likesCount } = await toggleLike(id);
        setRawTracks((prev) =>
          prev ? prev.map((tr) => (tr.id === id ? { ...tr, liked, likesCount } : tr)) : prev
        );
      } catch {
        toast.error(t("feed.loadFailed"));
        setReloadNonce((n) => n + 1);
      }
    },
    [user, t]
  );

  const handlePlay = useCallback(
    (id: string) => router.push(`/play/${id}`),
    [router]
  );

  const handleRemix = useCallback(
    (id: string) => router.push(`/create?remix=${id}`),
    [router]
  );

  const handleReport = useCallback(
    (id: string) => {
      if (!user) {
        toast.info(t("common.signIn"));
        void auth.login().catch(() => undefined);
        return;
      }
      setReportTrackId(id);
    },
    [user, t]
  );

  const isFiltered = hasActiveFeedFilters(filters);

  if (error) {
    return (
      <div
        className="flex h-full flex-col items-center justify-center gap-4 px-8 text-center"
        role="alert"
        data-el="feed-error"
      >
        <p className="text-sm text-[var(--muted)]">{t("feed.loadFailed")}</p>
        <button
          onClick={() => {
            setError(false);
            setReloadNonce((n) => n + 1);
          }}
          className="min-h-11 rounded-[var(--r-btn)] px-5 py-2.5 text-[13px] font-bold text-white"
          style={{ background: "var(--grad)", boxShadow: "var(--shadow)" }}
          data-el="feed-error-retry"
        >
          {t("common.retry")}
        </button>
      </div>
    );
  }

  if (!rawTracks) {
    return (
      <div className="flex h-full flex-col justify-end p-[72px_20px_120px]">
        <div className="h-[26px] w-24 rounded-full" style={{ background: "var(--chip-bg)" }} />
        <div className="mt-3 h-[38px] w-3/4 rounded-xl bg-white/10" />
        <div className="mt-3 h-[16px] w-1/2 rounded-lg bg-white/5" />
      </div>
    );
  }

  if (rawTracks.length === 0 && !hasActiveFeedFilters(appliedFilters)) {
    return (
      <div
        className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center"
        data-el="feed-empty"
      >
        <p className="text-lg font-bold text-[var(--ink)]">{t("feed.emptyTitle")}</p>
        <p className="text-sm text-[var(--muted)]">{t("feed.emptyDesc")}</p>
        <button
          onClick={() => router.push("/create")}
          className="mt-2 min-h-11 rounded-[var(--r-btn)] px-5 py-2.5 text-[13px] font-bold text-white"
          style={{ background: "var(--grad)" }}
          data-el="feed-empty-cta"
        >
          {t("nav.create")}
        </button>
      </div>
    );
  }

  return (
    <div className="relative h-full" data-el="community-feed-view">
      {/* 顶栏工具层：品牌 + 排序 + 搜索 + 筛选；父层 pointer-events-none 不遮挡卡片 */}
      <div
        className="pointer-events-none absolute left-3.5 right-3.5 top-[max(12px,env(safe-area-inset-top))] z-[9] flex flex-col gap-2"
        data-el="feed-topbar"
      >
        <FeedToolbar
          sort={filters.sort}
          keyword={filters.keyword}
          onSortChange={handleSortChange}
          onKeywordChange={handleKeywordChange}
        />
        <FeedFiltersPanel
          mode={filters.mode}
          difficulty={filters.difficulty}
          bpm={filters.bpm}
          onChange={updateFilters}
          onReset={resetFilters}
        />
        {isFiltered && (
          <span
            className="pointer-events-none flex min-h-9 w-fit items-center rounded-full border border-[rgba(230,0,18,.45)] bg-[rgba(230,0,18,.12)] px-3 text-[12px] font-semibold text-[var(--ink)] backdrop-blur-xl"
            aria-live="polite"
            data-el="feed-result-count"
          >
            {t("feed.filterActive")} · {t("feed.resultCount", { n: total })}
          </span>
        )}
      </div>

      <div
        ref={feedRef}
        aria-busy={refreshing}
        onScroll={(e) => handleFeedScroll(e.currentTarget)}
        className="feed h-full snap-y snap-mandatory overflow-y-auto scrollbar-none"
        data-el="community-feed"
      >
        {rawTracks.length === 0 ? (
          <div
            className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center"
            data-el="feed-filter-empty"
          >
            <p className="text-lg font-bold text-[var(--ink)]">
              {t("feed.filterEmptyTitle")}
            </p>
            <p className="text-sm text-[var(--muted)]">
              {t("feed.filterEmptyDesc")}
            </p>
            <button
              onClick={resetFilters}
              className="mt-1 min-h-11 rounded-[var(--r-btn)] px-5 py-2.5 text-[13px] font-bold text-white"
              style={{ background: "var(--grad)" }}
              data-el="feed-filter-empty-reset"
            >
              {t("feed.reset")}
            </button>
          </div>
        ) : (
          rawTracks.map((track) => (
            <TrackCard
              key={track.id}
              track={track}
              onLike={handleLike}
              onPlay={handlePlay}
              onRemix={handleRemix}
              onReport={handleReport}
            />
          ))
        )}
      </div>

      {(loadingMore || loadMoreError || hasMore) && (
        <div className="pointer-events-none absolute bottom-[max(86px,calc(env(safe-area-inset-bottom)+76px))] left-0 right-0 z-[9] flex justify-center">
          {loadingMore ? (
            <span
              role="status"
              className="inline-flex min-h-9 items-center rounded-full border border-[var(--line)] bg-[rgba(20,21,16,.82)] px-3.5 text-[12px] font-semibold text-[var(--ink)] backdrop-blur-xl"
              data-el="feed-loading-more"
            >
              {t("feed.loadingMore")}
            </span>
          ) : (
            <button
              type="button"
              onClick={() => void loadMore()}
              className={`pointer-events-auto inline-flex min-h-9 items-center rounded-full border px-3.5 text-[12px] font-semibold backdrop-blur-xl ${
                loadMoreError
                  ? "border-[rgba(230,0,18,.65)] bg-[rgba(60,14,18,.88)] text-[var(--ink)]"
                  : "border-[var(--line)] bg-[rgba(20,21,16,.72)] text-[var(--muted)]"
              }`}
              data-el="feed-load-more"
              data-load-more-state={loadMoreError ? "error" : "ready"}
            >
              {loadMoreError ? t("feed.loadMoreFailed") : t("feed.loadMore")}
            </button>
          )}
        </div>
      )}

      {reportTrackId && (
        <ReportTrackDialog
          trackId={reportTrackId}
          trackTitle={rawTracks.find((tr) => tr.id === reportTrackId)?.title}
          onClose={() => setReportTrackId(null)}
        />
      )}
    </div>
  );
}
