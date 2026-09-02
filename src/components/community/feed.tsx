"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { auth } from "@eazo/sdk";
import { useEazo } from "@eazo/sdk/react";
import { fetchTracks, toggleLike } from "@/lib/api";
import type { TrackWithLike } from "@/lib/db/queries/tracks";
import { TrackCard } from "./track-card";

/**
 * Community plaza: full-screen snap-scroll track cards (TikTok-style feed).
 * First screen of the app — browse, like, play, and remix works.
 */
export function Feed() {
  const { t } = useTranslation();
  const router = useRouter();
  const user = useEazo((s) => s.auth.user);
  const [tracks, setTracks] = useState<TrackWithLike[] | null>(null);
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    setError(false);
    try {
      setTracks(await fetchTracks(50));
    } catch {
      setError(true);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const rows = await fetchTracks(50);
        if (!cancelled) setTracks(rows);
      } catch {
        if (!cancelled) setError(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleLike = useCallback(
    async (id: string) => {
      if (!user) {
        toast.info(t("common.signIn"));
        void auth.login().catch(() => undefined);
        return;
      }
      // optimistic update
      setTracks((prev) =>
        prev
          ? prev.map((tr) =>
              tr.id === id ? { ...tr, liked: !tr.liked, likesCount: tr.likesCount + (tr.liked ? -1 : 1) } : tr
            )
          : prev
      );
      try {
        const { liked, likesCount } = await toggleLike(id);
        setTracks((prev) =>
          prev ? prev.map((tr) => (tr.id === id ? { ...tr, liked, likesCount } : tr)) : prev
        );
        toast.success(liked ? t("feed.likedToast") : t("feed.unlikedToast"));
      } catch {
        toast.error(t("feed.loadFailed"));
        void load();
      }
    },
    [user, t, load]
  );

  const handlePlay = useCallback(
    (id: string) => router.push(`/play/${id}`),
    [router]
  );

  const handleRemix = useCallback(
    (id: string) => router.push(`/create?remix=${id}`),
    [router]
  );

  if (error) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 px-8 text-center">
        <p className="text-sm text-[var(--neon-muted)]">{t("feed.loadFailed")}</p>
        <button
          onClick={() => void load()}
          className="rounded-full px-5 py-2.5 text-[13px] font-bold text-[#020207]"
          style={{ background: "linear-gradient(135deg, var(--neon-cyan), var(--neon-pink))" }}
        >
          {t("common.retry")}
        </button>
      </div>
    );
  }

  if (!tracks) {
    return (
      <div className="flex h-full flex-col justify-end p-[72px_20px_120px]">
        <div className="h-[26px] w-24 rounded-full" style={{ background: "rgba(239,197,34,.35)" }} />
        <div className="mt-3 h-[38px] w-3/4 rounded-xl bg-white/10" />
        <div className="mt-3 h-[16px] w-1/2 rounded-lg bg-white/5" />
      </div>
    );
  }

  if (tracks.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center">
        <p className="text-lg font-bold text-[var(--neon-ink)]">{t("feed.emptyTitle")}</p>
        <p className="text-sm text-[var(--neon-muted)]">{t("feed.emptyDesc")}</p>
      </div>
    );
  }

  return (
    <div className="relative h-full" data-el="community-feed-view">
      {/* Topbar — brand + hot pill */}
      <div
        className="pointer-events-none absolute left-3.5 right-3.5 top-[max(12px,env(safe-area-inset-top))] z-[8] flex items-center justify-between gap-3"
        data-el="feed-topbar"
      >
        <div className="pointer-events-auto flex items-center gap-2.5 text-[13px] font-extrabold uppercase tracking-[0.08em] text-[var(--neon-ink)] neon-glow-cyan">
          <span
            className="h-3 w-3 rounded-full bg-[var(--neon-yellow)]"
            style={{ boxShadow: "0 0 22px var(--neon-yellow), 0 0 42px var(--neon-pink)", animation: "neon-pulse 1.1s ease-in-out infinite" }}
          />
          午夜霓虹
        </div>
        <div className="pointer-events-auto flex h-[44px] items-center gap-2 rounded-full border border-[var(--neon-line)] bg-black/45 px-3 text-[12px] text-[var(--neon-muted)] backdrop-blur-xl">
          <span
            className="h-[7px] w-[7px] rounded-full bg-[var(--neon-green)]"
            style={{ boxShadow: "0 0 16px var(--neon-green)", animation: "neon-pulse 1.1s ease-in-out infinite" }}
          />
          <strong className="text-white">{t("feed.hot")}</strong>
        </div>
      </div>

      <div
        className="feed h-full snap-y snap-mandatory overflow-y-auto scrollbar-none"
        data-el="community-feed"
      >
        {tracks.map((track) => (
          <TrackCard
            key={track.id}
            track={track}
            onLike={handleLike}
            onPlay={handlePlay}
            onRemix={handleRemix}
          />
        ))}
      </div>
    </div>
  );
}
