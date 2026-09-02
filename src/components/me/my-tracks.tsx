"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { auth } from "@eazo/sdk";
import { useEazo } from "@eazo/sdk/react";
import { Heart, Play, Plus, Loader2 } from "lucide-react";
import { fetchMyTracks } from "@/lib/api";
import { coverStyle } from "@/lib/game/cover";
import type { Track } from "@/lib/db/schema/tracks";

export function MyTracks() {
  const { t } = useTranslation();
  const router = useRouter();
  const user = useEazo((s) => s.auth.user);
  const loadingUser = useEazo((s) => s.auth.loading);
  const [tracks, setTracks] = useState<Track[] | null>(null);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    void (async () => {
      try {
        const rows = await fetchMyTracks();
        if (!cancelled) setTracks(rows);
      } catch {
        if (!cancelled) {
          toast.error(t("feed.loadFailed"));
          setTracks([]);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user, t]);

  return (
    <div
      className="h-full overflow-y-auto"
      style={{
        background:
          "radial-gradient(circle at 80% 18%, rgba(255,43,214,.2), transparent 28%), radial-gradient(circle at 10% 50%, rgba(25,247,255,.16), transparent 30%), var(--neon-bg)",
      }}
      data-el="my-tracks"
    >
      <div className="min-h-full px-4 pb-[calc(86px+env(safe-area-inset-bottom))] pt-[max(76px,var(--eazo-safe-area-top))]">
        <h2 className="text-[38px] font-black leading-[0.94] tracking-[-1.4px] text-[var(--neon-ink)]">
          {t("me.title").split("\n").map((line, i) => (
            <span key={i} className="block">
              {line}
            </span>
          ))}
        </h2>
        <p className="mt-3 max-w-[300px] text-[13px] leading-snug text-[var(--neon-muted)]">
          {t("me.subtitle")}
        </p>

        {loadingUser ? (
          <div className="mt-6 flex items-center gap-2 text-[13px] text-[var(--neon-muted)]">
            <Loader2 className="h-4 w-4 animate-spin" />
            {t("common.loading")}
          </div>
        ) : !user ? (
          <div className="mt-6 rounded-[28px] border border-[var(--neon-line)] p-6 text-center neon-panel">
            <p className="text-[15px] font-bold text-[var(--neon-ink)]">{t("create.signInHint")}</p>
            <button
              onClick={() => void auth.login().catch(() => undefined)}
              className="mt-4 rounded-full px-6 py-2.5 text-[13px] font-black text-[#020207]"
              style={{ background: "linear-gradient(135deg, var(--neon-cyan), var(--neon-pink))", boxShadow: "0 0 28px rgba(25,247,255,.32)" }}
              data-el="me-sign-in"
            >
              {t("common.signIn")}
            </button>
          </div>
        ) : tracks === null ? (
          <div className="mt-6 grid gap-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex items-center gap-3 rounded-[22px] border border-white/10 bg-white/5 p-3">
                <div className="h-[54px] w-[54px] rounded-[18px] bg-white/10" />
                <div className="flex-1 space-y-2">
                  <div className="h-3.5 w-1/2 rounded bg-white/10" />
                  <div className="h-3 w-1/3 rounded bg-white/5" />
                </div>
              </div>
            ))}
          </div>
        ) : tracks.length === 0 ? (
          <div className="mt-8 flex flex-col items-center gap-3 text-center">
            <p className="text-lg font-bold text-[var(--neon-ink)]">{t("me.emptyTitle")}</p>
            <p className="text-sm text-[var(--neon-muted)]">{t("me.emptyDesc")}</p>
            <Link
              href="/create"
              className="mt-1 inline-flex items-center gap-2 rounded-full px-6 py-2.5 text-[13px] font-black text-[#020207]"
              style={{ background: "linear-gradient(135deg, var(--neon-cyan), var(--neon-pink))", boxShadow: "0 0 28px rgba(25,247,255,.32)" }}
              data-el="me-go-create"
            >
              <Plus className="h-4 w-4" />
              {t("me.goCreate")}
            </Link>
          </div>
        ) : (
          <div className="mt-6 grid gap-3" data-el="my-track-list">
            {tracks.map((track) => (
              <button
                key={track.id}
                onClick={() => router.push(`/play/${track.id}`)}
                className="flex items-center gap-3 rounded-[22px] border border-white/10 bg-white/5 p-3 text-left transition-colors hover:bg-white/10"
                data-el="my-track-item"
              >
                <span className="relative block h-[54px] w-[54px] shrink-0 overflow-hidden rounded-[18px]" style={coverStyle(track.coverSeed)} aria-hidden />
                <span className="min-w-0 flex-1">
                  <b className="block truncate text-[14px] text-[var(--neon-ink)]">{track.title}</b>
                  <span className="mt-0.5 flex items-center gap-2 text-[11px] text-[var(--neon-muted)]">
                    <span className="rounded-full border border-white/15 px-2 py-0.5">
                      {track.sourceType === "imported" ? t("me.importedTag") : t("me.generatedTag")}
                    </span>
                    {track.bpm} BPM · Lv.{track.difficulty}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1 text-[11px] text-[var(--neon-muted)]">
                  <span className="flex items-center gap-1">
                    <Heart className="h-3 w-3" fill="currentColor" /> {track.likesCount}
                  </span>
                  <span className="flex items-center gap-1">
                    <Play className="h-3 w-3" /> {track.playsCount}
                  </span>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
