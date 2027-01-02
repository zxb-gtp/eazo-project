"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { useEazo } from "@eazo/sdk/react";
import { auth } from "@eazo/sdk";
import { createTrackComment, fetchMyFollows, fetchTrackComments, markTrackPreviewed, setTrackFollow, toggleLike } from "@/lib/api/tracks";
import type { DemoTrack } from "@/lib/tracks/demo-track";
import { applyLikeToDemoTrack } from "@/lib/tracks/demo-track";
import {
  playerCommentCount,
  seedComments,
  PLAYER_DEMO_USER,
  type PlayerComment,
} from "@/lib/tracks/player-model";
import type { TrackCommentItem } from "@/lib/tracks/social";
import { buildPlayPreviewUrl, isCustomTrackId, patchDemoTrack } from "@/lib/create/preview-demo-store";
import { showDemoToast } from "@/components/layout/demo-toast";
import { ReportTrackDialog } from "@/components/moderation/report-track-dialog";
import { PlayerOverlay } from "./player-overlay";

export type PlayerQueueSource = "feed" | "me";

export interface OpenPlayerOptions {
  /** Ordered queue the player pages through (filtered feed list, or my visible tracks). */
  pool?: DemoTrack[];
  source?: PlayerQueueSource;
  /** Start real audio playback as soon as the track's source loads (e.g. from "试听"). */
  autoplay?: boolean;
}

interface PlayerSession {
  track: DemoTrack;
  key: number;
  /** Ordered tracks the player pages through (ids resolved via pool order). */
  queue: DemoTrack[];
  index: number;
  source: PlayerQueueSource;
  autoplay?: boolean;
}

/** Idempotent like update across the open player session's current track and queue. */
function applySessionLike(
  prev: PlayerSession | null,
  id: string,
  liked: boolean,
  likesCount?: number
): PlayerSession | null {
  if (!prev) return prev;
  let changed = false;
  const nextTrack = prev.track.id === id ? applyLikeToDemoTrack(prev.track, liked, likesCount) : prev.track;
  if (nextTrack !== prev.track) changed = true;
  const nextQueue = prev.queue.map((item) => {
    if (item.id !== id) return item;
    const nextItem = applyLikeToDemoTrack(item, liked, likesCount);
    if (nextItem !== item) changed = true;
    return nextItem;
  });
  return changed ? { ...prev, track: nextTrack, queue: nextQueue } : prev;
}

/** Demo getPlayerNeighbor(dir): immediate neighbour in queue, skipped when missing or hidden. */function neighborTrack(session: PlayerSession | null, dir: 1 | -1): DemoTrack | null {
  if (!session) return null;
  const item = session.queue[session.index + dir];
  return item && item.status !== "hidden" ? item : null;
}

interface PlayerContextValue {
  openPlayer: (track: DemoTrack, initialLiked?: boolean, opts?: OpenPlayerOptions) => void;
  closePlayer: () => void;
  playerOpen: boolean;
  playerPlaying: boolean;
  handleNavTab: (tab: "feed" | "create" | "me") => void;
}

const NOOP = () => {};
const PlayerContext = createContext<PlayerContextValue>({
  openPlayer: NOOP,
  closePlayer: NOOP,
  playerOpen: false,
  playerPlaying: false,
  handleNavTab: NOOP,
});

export function usePlayerLayer(): PlayerContextValue {
  return useContext(PlayerContext);
}

export function emitPreviewEvent(type: "mn:player-toggle-preview" | "mn:player-stop-preview"): void {
  window.dispatchEvent(new CustomEvent(type));
}

/** Provides the Demo #player-layer + persistent bottom-nav player-mode + #comment-layer state machine. */
export function PlayerProvider({ children, demoMode = false }: { children: ReactNode; demoMode?: boolean }) {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const pathname = usePathname() || "/";
  const user = useEazo((s) => s.auth.user);

  const [session, setSession] = useState<PlayerSession | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [playerPlaying, setPlayerPlaying] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentsEpoch, setCommentsEpoch] = useState(0);
  const [commentsMap, setCommentsMap] = useState<Record<string, TrackCommentItem[]>>({});
  const [commentTotals, setCommentTotals] = useState<Record<string, number>>({});
  const [likedIds, setLikedIds] = useState<Set<string>>(() => new Set());
  const [reportTarget, setReportTarget] = useState<DemoTrack | null>(null);
  const [reportedIds, setReportedIds] = useState<Set<string>>(() => new Set());
  const [followedAuthorIds, setFollowedAuthorIds] = useState<Set<string>>(() => new Set());
  const [demoComments, setDemoComments] = useState<Record<string, PlayerComment[]>>({});
  const [demoFollowedArtists, setDemoFollowedArtists] = useState<Set<string>>(() => new Set());
  const demoSeedsRef = useRef<Map<string, PlayerComment[]>>(new Map());

  const openSeq = useRef(0);
  const activeKeyRef = useRef(0);
  const closeTimer = useRef<number | null>(null);
  const originPathRef = useRef<string>("/");
  const likePendingRef = useRef<Set<string>>(new Set());

  const clearCloseTimer = useCallback(() => {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  }, []);

  const openPlayer = useCallback(
    (track: DemoTrack, initialLiked = false, opts?: OpenPlayerOptions) => {
      if (!track || track.status === "hidden") return;

      const source: PlayerQueueSource = opts?.source === "me" ? "me" : "feed";
      let queue = opts?.pool && opts.pool.length ? [...opts.pool] : [track];
      let index = queue.findIndex((item) => item.id === track.id);
      if (index < 0) {
        queue = [track];
        index = 0;
      }

      if (initialLiked || track.liked) {
        setLikedIds((prev) => {
          if (prev.has(track.id)) return prev;
          const next = new Set(prev);
          next.add(track.id);
          return next;
        });
      }
      if (track.reported) {
        setReportedIds((prev) => (prev.has(track.id) ? prev : new Set(prev).add(track.id)));
      }
      if (track.followingAuthor && track.userId) {
        const authorId = track.userId;
        setFollowedAuthorIds((prev) => (prev.has(authorId) ? prev : new Set(prev).add(authorId)));
      }

      clearCloseTimer();
      setCommentsOpen(false);
      openSeq.current += 1;
      activeKeyRef.current = openSeq.current;
      originPathRef.current = pathname;
      setSession({
        track,
        key: openSeq.current,
        queue,
        index,
        source,
        autoplay: Boolean(opts?.autoplay),
      });
      setIsOpen(true);
      setPlayerPlaying(false);
    },
    [clearCloseTimer, pathname]
  );

  const closeComments = useCallback((silent = false) => {
    if (!silent) {
      const input = document.getElementById("comment-input");
      if (input && document.activeElement === input) input.blur();
    }
    setCommentsOpen(false);
  }, []);

  const handleCloseCommentsUser = useCallback(() => closeComments(false), [closeComments]);

  const closePlayer = useCallback(() => {
    // Demo closePlayer(): closeComments(true), stopPreview, state.player=null, remove player-mode from nav immediately, animate out 280ms.
    closeComments(true);
    emitPreviewEvent("mn:player-stop-preview");
    setIsOpen(false);
    setPlayerPlaying(false);
    clearCloseTimer();
    const reduceMotion =
      typeof window !== "undefined" && window.matchMedia
        ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
        : false;
    closeTimer.current = window.setTimeout(
      () => {
        closeTimer.current = null;
        setSession(null);
      },
      reduceMotion ? 0 : 280
    );
  }, [clearCloseTimer, closeComments]);

  // Cleanup on provider unmount
  useEffect(() => () => clearCloseTimer(), [clearCloseTimer]);

  // Feed / Me like toggles are broadcast via mn:track-like — keep the player's liked set in sync.
  useEffect(() => {
    const onLike = (ev: Event) => {
      const detail = (ev as CustomEvent<{ id?: string; liked?: boolean; likesCount?: number }>).detail;
      if (!detail?.id) return;
      const id = detail.id;
      setLikedIds((prev) => {
        const has = prev.has(id);
        if (detail.liked && !has) {
          const next = new Set(prev);
          next.add(id);
          return next;
        }
        if (!detail.liked && has) {
          const next = new Set(prev);
          next.delete(id);
          return next;
        }
        return prev;
      });
      if (typeof detail.likesCount === "number") {
        const likesCount = detail.likesCount;
        setSession((prev) => applySessionLike(prev, id, Boolean(detail.liked), likesCount));
      }
    };
    window.addEventListener("mn:track-like", onLike);
    return () => window.removeEventListener("mn:track-like", onLike);
  }, []);

  // Track already-reported items synced with Feed
  useEffect(() => {
    const onReported = (ev: Event) => {
      const id = (ev as CustomEvent<{ id?: string }>).detail?.id;
      if (id) setReportedIds((prev) => new Set(prev).add(id));
    };
    window.addEventListener("mn:track-reported", onReported);
    return () => window.removeEventListener("mn:track-reported", onReported);
  }, []);

  // External route change away from origin route (not /play which opens game on top of player) closes session immediately.
  useEffect(() => {
    if (!session || isOpen === false) return;
    if (pathname.startsWith("/play/") || pathname === originPathRef.current) return;
    const id = window.setTimeout(() => {
      clearCloseTimer();
      closeComments(true);
      setSession(null);
      setIsOpen(false);
      setPlayerPlaying(false);
    }, 0);
    return () => window.clearTimeout(id);
  }, [pathname, session, isOpen, clearCloseTimer, closeComments]);

  const handleNavTab = useCallback(
    (dest: "feed" | "create" | "me") => {
      if (isOpen && session) {
        closeComments(true);
        // Demo bottom-nav click while player open -> playerNavigate(dest)
        if (dest === "create") {
          emitPreviewEvent("mn:player-toggle-preview");
          return;
        }
        const target = dest === "feed" ? "/" : "/me";
        const sameTab = pathname === target;
        closePlayer();
        if (!sameTab) router.push(target);
        return;
      }
      const target = dest === "feed" ? "/" : dest === "create" ? "/create" : "/me";
      router.push(target);
      if (pathname === target) {
        const body = document.getElementById("app-body");
        if (body) body.scrollTo({ top: 0, behavior: "auto" });
      }
    },
    [isOpen, session, pathname, closePlayer, closeComments, router]
  );

  function handleLikeToggle(track: DemoTrack, nextLiked: boolean) {
    if (demoMode) {
      setLikedIds((prev) => {
        if (prev.has(track.id) === nextLiked) return prev;
        const next = new Set(prev);
        if (nextLiked) next.add(track.id);
        else next.delete(track.id);
        return next;
      });
      setSession((prev) => applySessionLike(prev, track.id, nextLiked));
      window.dispatchEvent(
        new CustomEvent("mn:track-like", { detail: { id: track.id, liked: nextLiked } })
      );
      return;
    }
    if (!user) {
      showDemoToast(t("player.likeSignInToast"));
      void auth.login().catch(() => undefined);
      return;
    }
    if (likePendingRef.current.has(track.id)) return;
    likePendingRef.current.add(track.id);
    const applyLocal = (liked: boolean, likesCount?: number) => {
      setLikedIds((prev) => {
        if (prev.has(track.id) === liked) return prev;
        const next = new Set(prev);
        if (liked) next.add(track.id);
        else next.delete(track.id);
        return next;
      });
      setSession((prev) => applySessionLike(prev, track.id, liked, likesCount));
      window.dispatchEvent(
        new CustomEvent("mn:track-like", {
          detail: {
            id: track.id,
            liked,
            ...(typeof likesCount === "number" ? { likesCount } : {}),
          },
        })
      );
    };
    applyLocal(nextLiked);
    void toggleLike(track.id)
      .then((res) => applyLocal(Boolean(res.liked), res.likesCount))
      .catch(() => {
        applyLocal(!nextLiked);
        showDemoToast(t("player.likeFailedToast"));
      })
      .finally(() => {
        likePendingRef.current.delete(track.id);
      });
  }

  function handleOpenReport(track: DemoTrack) {
    if (reportedIds.has(track.id)) {
      showDemoToast(t("feed.alreadyReported"));
      return;
    }
    setReportTarget(track);
  }

  // Player's own internal nav requests: 'game' opens rhythm stage over player (Demo openGameFromPlayer).
  function handlePlayerOpenGame(track: DemoTrack) {
    if (!track || track.status === "hidden") return;
    if (track.gameEnabled === false) {
      emitPreviewEvent("mn:player-toggle-preview");
      return;
    }
    if (demoMode) {
      patchDemoTrack(track.id, { previewed: true });
      closeComments(true);
      emitPreviewEvent("mn:player-stop-preview");
      setPlayerPlaying(false);
      if (isCustomTrackId(track.id)) {
        router.push(buildPlayPreviewUrl(track));
      } else {
        router.push(`/play/${encodeURIComponent(track.id)}`);
      }
      return;
    }
    if (user && track.userId === user.id) {
      void markTrackPreviewed(track.id).catch(() => undefined);
    }
    closeComments(true);
    emitPreviewEvent("mn:player-stop-preview");
    setPlayerPlaying(false);
    router.push(`/play/${encodeURIComponent(track.id)}`);
  }

  function handlePlayerSearch() {
    closePlayer();
    if (pathname !== "/") {
      router.push("/");
    } else {
      const body = document.getElementById("app-body");
      if (body) body.scrollTo({ top: 0, behavior: "smooth" });
    }
    const focus = () => {
      const input = document.getElementById("search-input") as HTMLInputElement | null;
      if (input) input.focus({ preventScroll: true });
    };
    window.setTimeout(focus, 90);
    window.setTimeout(focus, 420);
  }

  // Hydrate real follow relations for the signed-in viewer.
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    fetchMyFollows()
      .then((ids) => {
        if (!cancelled) setFollowedAuthorIds(new Set(ids));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [user]);

  // Load real comments per current track; failures/non-UUID sample ids yield an empty list, never seed comments.
  const activeTrackId = !demoMode && isOpen && session && session.track.status !== "private" ? session.track.id : null;
  const commentsMapRef = useRef(commentsMap);
  useEffect(() => {
    commentsMapRef.current = commentsMap;
  }, [commentsMap]);
  useEffect(() => {
    if (!activeTrackId) return;
    let cancelled = false;
    fetchTrackComments(activeTrackId, { limit: 50 })
      .then((page) => {
        if (cancelled) return;
        const fresh = commentsMapRef.current[activeTrackId] ?? [];
        const knownIds = new Set(page.items.map((c) => c.id));
        const extra = fresh.filter((c) => c.id && !knownIds.has(c.id));
        setCommentsMap((prev) => ({ ...prev, [activeTrackId]: extra.length ? [...extra, ...page.items] : page.items }));
        setCommentTotals((prev) => ({ ...prev, [activeTrackId]: page.total + extra.length }));
      })
      .catch(() => {
        if (cancelled) return;
        setCommentsMap((prev) => ({ ...prev, [activeTrackId]: prev[activeTrackId] ?? [] }));
        setCommentTotals((prev) => ({ ...prev, [activeTrackId]: prev[activeTrackId] ?? 0 }));
      });
    return () => {
      cancelled = true;
    };
  }, [activeTrackId, commentsEpoch]);

  function handleOpenComments() {
    if (!session || !isOpen) return;
    if (session.track.status === "private") {
      showDemoToast(t("player.privateCommentToast"));
      return;
    }
    setCommentsEpoch((n) => n + 1);
    setCommentsOpen(true);
  }

  async function handleSubmitComment(rawText: string): Promise<boolean> {
    if (!session) return false;
    if (session.track.status === "private") {
      showDemoToast(t("player.privateCommentToast"));
      return false;
    }
    const text = String(rawText || "").trim().slice(0, 200);
    if (!text) return false;
    if (demoMode) {
      const track = session.track;
      const comment: PlayerComment = {
        user: PLAYER_DEMO_USER,
        text,
        time: t("player.timeAgoNow"),
        likes: 0,
        mine: true,
      };
      setDemoComments((prev) => ({
        ...prev,
        [track.id]: [comment, ...(prev[track.id] ?? [])],
      }));
      showDemoToast(t("player.commentPosted"));
      return true;
    }
    if (!user) {
      showDemoToast(t("player.commentSignInToast"));
      void auth.login().catch(() => undefined);
      return false;
    }
    const track = session.track;
    try {
      const created = await createTrackComment(track.id, text);
      setCommentsMap((prev) => {
        const current = prev[track.id] ?? [];
        if (current.some((c) => (c as { id?: string }).id === created.id)) return prev;
        return { ...prev, [track.id]: [created, ...current] };
      });
      setCommentTotals((prev) => ({ ...prev, [track.id]: (prev[track.id] ?? 0) + 1 }));
      showDemoToast(t("player.commentPosted"));
      return true;
    } catch (err) {
      const code = err instanceof Error ? err.message : "";
      if (code === "sign_in_required") {
        showDemoToast(t("player.commentSignInToast"));
        void auth.login().catch(() => undefined);
      } else if (code === "comment_rate_limited") {
        showDemoToast(t("player.commentRateLimitToast"));
      } else {
        showDemoToast(t("player.commentFailedToast"));
      }
      return false;
    }
  }

  const getComments = useCallback(
    (track: DemoTrack): readonly PlayerComment[] => {
      if (demoMode) {
        if (!track || track.status === "private") return [];
        const lang = i18n.resolvedLanguage || i18n.language || "zh-CN";
        const key = `${lang}:${track.id}:${track.audioSource}:${track.bpm}:${track.difficulty}:${track.mode}:${track.noteStyle}:${track.gameEnabled === false ? 0 : 1}:${track.hasVocals ? 1 : 0}:${(track.tags || []).join(",")}`;
        let seeds = demoSeedsRef.current.get(key);
        if (!seeds) {
          seeds = seedComments(t, track);
          demoSeedsRef.current.set(key, seeds);
        }
        const mine = demoComments[track.id] || [];
        return mine.length ? [...mine, ...seeds] : seeds;
      }
      return commentsMap[track.id] ?? [];
    },
    [demoMode, demoComments, commentsMap, t, i18n]
  );

  const getCommentTotal = useCallback(
    (track: DemoTrack): number => {
      if (demoMode) {
        if (!track || track.status === "private") return 0;
        return playerCommentCount(track, getComments(track));
      }
      return commentTotals[track.id] ?? (commentsMap[track.id]?.length || 0);
    },
    [demoMode, getComments, commentTotals, commentsMap]
  );

  async function handleToggleFollowAuthor(): Promise<boolean> {
    if (!session) return false;
    if (demoMode) {
      const artist = session.track.artist;
      if (!artist || artist === PLAYER_DEMO_USER) return false;
      setDemoFollowedArtists((prev) => {
        const next = new Set(prev);
        if (next.has(artist)) next.delete(artist);
        else next.add(artist);
        return next;
      });
      return true;
    }
    if (!user) {
      showDemoToast(t("player.followSignInToast"));
      void auth.login().catch(() => undefined);
      return false;
    }
    const authorId = session.track.userId;
    if (!authorId) {
      showDemoToast(t("player.followFailedToast"));
      return false;
    }
    try {
      const res = await setTrackFollow(session.track.id);
      setFollowedAuthorIds((prev) => {
        const next = new Set(prev);
        if (res.followed) next.add(authorId);
        else next.delete(authorId);
        return next;
      });
      return true;
    } catch (err) {
      const code = err instanceof Error ? err.message : "";
      if (code === "sign_in_required") {
        void auth.login().catch(() => undefined);
      } else if (code !== "cannot_follow_self") {
        showDemoToast(t("player.followFailedToast"));
      }
      return false;
    }
  }

  const prevTrack = neighborTrack(session, -1);
  const nextTrack = neighborTrack(session, 1);

  // Demo switchPlayerToIndex(targetIndex): close comments, reset track, keep queue/source/session.
  function handleSwitchNeighbor(dir: 1 | -1) {
    if (!session) return;
    const targetIndex = session.index + dir;
    const next = session.queue[targetIndex];
    if (!next || next.status === "hidden") return;
    closeComments(true);
    setSession({ ...session, track: next, index: targetIndex, autoplay: true });
    setPlayerPlaying(false);
  }

  const currentComments = session ? getComments(session.track) : [];
  const currentCommentTotal = session ? getCommentTotal(session.track) : 0;
  const currentFollowed = demoMode
    ? Boolean(session && demoFollowedArtists.has(session.track.artist))
    : Boolean(user && session?.track.userId && followedAuthorIds.has(session.track.userId));

  const value = useMemo<PlayerContextValue>(
    () => ({
      openPlayer,
      closePlayer,
      playerOpen: isOpen,
      playerPlaying,
      handleNavTab,
    }),
    [openPlayer, closePlayer, isOpen, playerPlaying, handleNavTab]
  );

  const isSuspended = pathname.startsWith("/play/");

  return (
    <PlayerContext.Provider value={value}>
      {children}
      {session ? (
        <PlayerOverlay
          key={session.key}
          sessionKey={session.key}
          track={session.track}
          autoPlay={Boolean(session.autoplay)}
          playing={playerPlaying}
          viewerUserId={user?.id ?? null}
          liked={likedIds.has(session.track.id)}
          isOpen={isOpen}
          suspended={isSuspended}
          followed={currentFollowed}
          demoMode={demoMode}
          comments={currentComments}
          commentTotal={currentCommentTotal}
          getCommentTotal={getCommentTotal}
          prevTrack={prevTrack}
          nextTrack={nextTrack}
          likedIds={likedIds}
          getComments={getComments}
          commentsOpen={commentsOpen}
          commentsEpoch={commentsEpoch}
          onToggleFollow={handleToggleFollowAuthor}
          onClose={closePlayer}
          onOpenGame={handlePlayerOpenGame}
          onSearch={handlePlayerSearch}
          onOpenReport={handleOpenReport}
          onLikeToggle={handleLikeToggle}
          onPlayStateChange={(key, playing) => {
            if (activeKeyRef.current === key) setPlayerPlaying(playing);
          }}
          onOpenComments={handleOpenComments}
          onCloseComments={handleCloseCommentsUser}
          onSubmitComment={handleSubmitComment}
          onSwitchNeighbor={handleSwitchNeighbor}
        />
      ) : null}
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
    </PlayerContext.Provider>
  );
}
