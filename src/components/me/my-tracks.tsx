"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { auth } from "@eazo/sdk";
import { useEazo } from "@eazo/sdk/react";
import { fetchMyTracksWithStats, markTrackPreviewed, updateTrack } from "@/lib/api/tracks";
import { applyLikeToDemoTrack, trackToDemoTrack, type DemoTrack } from "@/lib/tracks/demo-track";
import { formatDuration, formatNum } from "@/lib/ui/demo-format";
import { writeRemixHandoff } from "@/lib/create/remix-handoff";
import { TrackCover, SourceBadge } from "@/components/community/track-cover";
import { PlayIcon, RemixIcon } from "@/components/community/track-icons";
import { modeTextFor } from "@/components/community/track-card";
import { usePlayerLayer } from "@/components/community/player-context";
import { showDemoToast } from "@/components/layout/demo-toast";
import {
  applyDemoOverride,
  buildPlayPreviewUrl,
  isCustomTrackId,
  listCustomTracks,
  patchDemoTrack,
} from "@/lib/create/preview-demo-store";

export function MyTracks({ demoMode = false }: { demoMode?: boolean }) {
  const { t } = useTranslation();
  const router = useRouter();
  const user = useEazo((s) => s.auth.user);
  const { openPlayer } = usePlayerLayer();

  const [tracks, setTracks] = useState<DemoTrack[]>([]);
  const [stats, setStats] = useState({ tracks: 0, likes: 0, plays: 0 });
  const [likedIds, setLikedIds] = useState<Set<string>>(() => new Set());
  const [visBusyId, setVisBusyId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const seqRef = useRef(0);
  const tracksRef = useRef<DemoTrack[]>(tracks);
  const likedIdsRef = useRef<Set<string>>(likedIds);
  useEffect(() => {
    tracksRef.current = tracks;
    likedIdsRef.current = likedIds;
  }, [tracks, likedIds]);

  const refresh = useCallback(async () => {
    const seq = ++seqRef.current;
    setLoading(true);
    try {
      // Unbounded server stats (not capped at the 100-row list); mock mode returns the 3 sample tracks.
      const { tracks: rows, stats: nextStats } = await fetchMyTracksWithStats();
      if (seq !== seqRef.current) return;
      const base = rows.map(trackToDemoTrack).map((t) => (demoMode ? applyDemoOverride(t) : t));
      const custom = demoMode ? listCustomTracks() : [];
      const known = new Set(base.map((t) => t.id));
      const nextDemo = [...custom.filter((t) => !known.has(t.id)), ...base];
      setTracks(nextDemo);
      if (demoMode) {
        const likedCount = (item: DemoTrack) => item.likes + (item.liked ? 1 : 0);
        setStats({
          tracks: nextDemo.length,
          likes: nextDemo.reduce((sum, t) => sum + likedCount(t), 0),
          plays: nextDemo.reduce((sum, t) => sum + t.plays, 0),
        });
      } else {
        setStats(nextStats);
      }
      setLikedIds((prev) => {
        const nextSet = new Set(prev);
        for (const item of nextDemo) {
          if (item.liked) nextSet.add(item.id);
          else nextSet.delete(item.id);
        }
        return nextSet;
      });
    } catch {
      if (seq !== seqRef.current) return;
      setTracks([]);
      setStats({ tracks: 0, likes: 0, plays: 0 });
    } finally {
      if (seq === seqRef.current) setLoading(false);
    }
  }, [demoMode]);

  useEffect(() => {
    const kickoff = window.setTimeout(() => void refresh(), 0);
    const onPopState = () => void refresh();
    window.addEventListener("popstate", onPopState);
    return () => {
      window.clearTimeout(kickoff);
      window.removeEventListener("popstate", onPopState);
    };
  }, [refresh, user]);

  useEffect(() => {
    const onTrackLike = (ev: Event) => {
      const detail = (ev as CustomEvent<{ id?: string; liked?: boolean; likesCount?: number }>).detail;
      if (!detail?.id) return;
      const { id, liked, likesCount } = detail;
      const nextLiked = Boolean(liked);
      const target = tracksRef.current.find((item) => item.id === id);
      if (target) {
        const updated = applyLikeToDemoTrack(target, nextLiked, likesCount);
        const delta =
          updated.likes + (nextLiked ? 1 : 0) - (target.likes + (likedIdsRef.current.has(id) ? 1 : 0));
        setTracks((prev) => prev.map((item) => (item.id === id ? applyLikeToDemoTrack(item, nextLiked, likesCount) : item)));
        if (delta !== 0) setStats((prev) => ({ ...prev, likes: Math.max(0, prev.likes + delta) }));
      }
      setLikedIds((prev) => {
        const next = new Set(prev);
        if (nextLiked) next.add(id);
        else next.delete(id);
        return next;
      });
    };
    window.addEventListener("mn:track-like", onTrackLike);
    return () => window.removeEventListener("mn:track-like", onTrackLike);
  }, []);

  const list = useMemo(() => [...tracks].sort((a, b) => b.createdAt - a.createdAt), [tracks]);

  function handlePlay(item: DemoTrack) {
    if (item.status === "hidden") return;
    if (item.gameEnabled !== false) {
      if (demoMode) {
        patchDemoTrack(item.id, { previewed: true });
        setTracks((prev) => prev.map((t) => (t.id === item.id ? { ...t, previewed: true } : t)));
      } else {
        void markTrackPreviewed(item.id).catch(() => undefined);
      }
      if (demoMode && isCustomTrackId(item.id)) {
        router.push(buildPlayPreviewUrl(item));
        return;
      }
      router.push(`/play/${encodeURIComponent(item.id)}`);
      return;
    }
    if (demoMode) {
      patchDemoTrack(item.id, { previewed: true });
      setTracks((prev) => prev.map((t) => (t.id === item.id ? { ...t, previewed: true } : t)));
      openPlayer(
        { ...item, previewed: true },
        likedIds.has(item.id),
        {
          pool: list.filter((t) => t.status !== "hidden"),
          source: "me",
          autoplay: true,
        }
      );
      return;
    }
    void markTrackPreviewed(item.id)
      .then(() => {
        setTracks((prev) => prev.map((t) => (t.id === item.id ? { ...t, previewed: true } : t)));
      })
      .catch(() => undefined);
    openPlayer(
      { ...item, previewed: true },
      likedIds.has(item.id),
      {
        pool: list.filter((t) => t.status !== "hidden"),
        source: "me",
        autoplay: true,
      }
    );
  }

  async function handleVisibility(item: DemoTrack) {
    if (item.status === "hidden" || visBusyId) return;
    if (item.status !== "visible" && !item.previewed) {
      showDemoToast(
        t("create.lyricFlow.previewFirstToast", {
          action: t(item.gameEnabled === false ? "create.lyricFlow.actionListen" : "create.lyricFlow.actionPlay"),
        })
      );
      return;
    }
    setVisBusyId(item.id);
    try {
      const nextVisibility = item.status === "visible" ? "private" : "visible";
      if (demoMode) {
        patchDemoTrack(item.id, { status: nextVisibility });
      } else {
        await updateTrack(item.id, { visibility: nextVisibility });
      }
      setTracks((prev) =>
        prev.map((t) => (t.id === item.id ? { ...t, status: nextVisibility } : t))
      );
      showDemoToast(
        nextVisibility === "visible"
          ? t("create.lyricFlow.publishedToast")
          : t("create.lyricFlow.setPrivateToast")
      );
      const delta = nextVisibility === "visible" ? 1 : -1;
      if (demoMode) {
        setStats((prev) => ({ ...prev, tracks: Math.max(0, prev.tracks) }));
        void delta;
      }
    } catch {
      showDemoToast(t("create.publishFailedToast"));
    } finally {
      setVisBusyId(null);
    }
  }

  function handleRemix(item: DemoTrack) {
    writeRemixHandoff(item);
    router.push(`/create?remix=${encodeURIComponent(item.id)}`);
  }

  function handleDetail(item: DemoTrack) {
    if (item.status === "hidden") return;
    openPlayer(item, likedIds.has(item.id), {
      pool: list.filter((t) => t.status !== "hidden"),
      source: "me",
    });
  }

  function onCoverKey(e: KeyboardEvent<HTMLDivElement>, item: DemoTrack) {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      handleDetail(item);
    }
  }

  return (
    <section className="view active" id="view-me" aria-label={t("me.ariaLabel")} data-el="me-view">
      <div className="me-hero">
        <div className="me-avatar">{t("me.avatarChar")}</div>
        <div>
          <p className="eyebrow">MY NIGHT RADIO</p>
          <h1>{t("me.heroTitle")}</h1>
          <p className="muted">{t("me.heroSub")}</p>
        </div>
      </div>

      <div className="stat-grid" id="me-stats" data-el="me-stats">
        <div className="stat-card"><b>{stats.tracks}</b><span>{t("me.statWorks")}</span></div>
        <div className="stat-card"><b>{formatNum(stats.likes)}</b><span>{t("me.statLikes")}</span></div>
        <div className="stat-card"><b>{formatNum(stats.plays)}</b><span>{t("me.statPlays")}</span></div>
      </div>

      <div className="section-title">
        <h2>{t("me.worksTitle")}</h2>
        <span id="me-count">{t("me.countWithPrivate", { count: list.length })}</span>
      </div>

      <div className="me-list" id="me-list" data-el="me-list">
        {loading ? (
          <div className="me-empty">{t("common.loading")}</div>
        ) : list.length === 0 ? (
          <div className="me-empty" data-el="me-empty">
            {t("me.emptyLine1")}<br />{t("me.emptyHintNew")}<br />
            <div style={{ display: "flex", gap: 8, justifyContent: "center", marginTop: 6 }}>
              <button className="primary-btn" id="me-go-create" type="button" data-el="me-go-create" onClick={() => router.push("/create")}>
                {t("me.goCreate")}
              </button>
              {!user ? (
                <button
                  className="ghost-btn"
                  type="button"
                  data-el="me-sign-in"
                  onClick={() => void auth.login().catch(() => undefined)}
                >
                  {t("common.signIn")}
                </button>
              ) : null}
            </div>
          </div>
        ) : (
          list.map((item) => {
            const hidden = item.status === "hidden";
            return (
              <div
                className={hidden ? "me-card me-hidden" : "me-card"}
                data-status={hidden ? "hidden" : item.status ?? "visible"}
                data-id={item.id}
                key={item.id}
                data-el="me-track-card"
              >
                <TrackCover
                  coverSeed={item.coverSeed}
                  chartSeed={item.chartSeed}
                  mark={item.mark}
                  coverUrl={item.coverUrl}
                  role={hidden ? undefined : "button"}
                  tabIndex={hidden ? undefined : 0}
                  ariaLabel={hidden ? undefined : t("feed.detailAria", { title: item.title })}
                  title={hidden ? undefined : t("feed.detailTitle")}
                  dataAction={hidden ? undefined : "detail"}
                  dataId={item.id}
                  dataEl="me-track-cover"
                  onClick={hidden ? undefined : () => handleDetail(item)}
                  onKeyDown={(e) => onCoverKey(e, item)}
                />
                <div className="me-info">
                  <h3>{item.title}</h3>
                  <div className="meta">
                    <SourceBadge audioSource={item.audioSource} style={{ padding: "2px 5px", fontSize: 9 }} />
                    <span>{item.gameEnabled !== false ? modeTextFor(t, item) : t("me.pureMeta")}</span>
                    {hidden ? (
                      <span className="badge danger" style={{ padding: "2px 5px", fontSize: 9 }}>{t("me.hiddenBadge")}</span>
                    ) : item.status === "private" ? (
                      <span className="badge private-badge" style={{ padding: "2px 5px", fontSize: 9 }} data-el="me-private-badge">
                        {t("me.privateBadge")}
                      </span>
                    ) : (
                      <span className="badge local" style={{ padding: "2px 5px", fontSize: 9 }} data-el="me-visible-badge">
                        {t("me.visibleBadge")}
                      </span>
                    )}
                  </div>
                  <div className="nums">
                    {`${formatNum(item.likes + (likedIds.has(item.id) ? 1 : 0))} ${t("me.likesUnit")} · ${formatNum(item.plays)} ${item.gameEnabled !== false ? t("me.playsUnit") : t("me.listensUnit")} · ${formatDuration(item.durationMs)}`}
                  </div>
                </div>
                <div className="me-actions">
                  <button
                    className="mini-btn play-mini"
                    data-action="play"
                    data-id={item.id}
                    type="button"
                    data-el="me-play"
                    disabled={hidden}
                    title={hidden ? t("me.hiddenPlayTitle") : undefined}
                    onClick={() => handlePlay(item)}
                  >
                    <PlayIcon /> {item.gameEnabled !== false ? t("me.trialMini") : t("me.listenMini")}
                  </button>
                  {!hidden ? (
                    <button
                      className={item.status === "private" ? "mini-btn publish-mini" : "mini-btn"}
                      data-action="visibility"
                      data-id={item.id}
                      type="button"
                      data-el="me-visibility-btn"
                      disabled={visBusyId === item.id}
                      onClick={() => void handleVisibility(item)}
                    >
                      {item.status === "private" ? t("me.publishMini") : t("me.unpublishMini")}
                    </button>
                  ) : null}
                  <button
                    className="mini-btn"
                    data-action="remix"
                    data-id={item.id}
                    type="button"
                    data-el="me-remix"
                    onClick={() => handleRemix(item)}
                  >
                    <RemixIcon /> {t("me.remixAgain")}
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
