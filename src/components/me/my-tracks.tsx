"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { auth } from "@eazo/sdk";
import { useEazo } from "@eazo/sdk/react";
import { Heart, Play, Plus, Loader2, MoreHorizontal, Sparkles } from "lucide-react";
import { fetchMyTracks } from "@/lib/api";
import { coverStyle } from "@/lib/game/cover";
import type { Track } from "@/lib/db/schema/tracks";

export function MyTracks() {
  const { t } = useTranslation();
  const router = useRouter();
  const user = useEazo((s) => s.auth.user);
  const loadingUser = useEazo((s) => s.auth.loading);
  const [tracks, setTracks] = useState<Track[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    void (async () => {
      try {
        const rows = await fetchMyTracks();
        if (!cancelled) {
          setLoadError(false);
          setTracks(rows);
        }
      } catch {
        if (!cancelled) {
          toast.error(t("feed.loadFailed"));
          setLoadError(true);
          setTracks(null);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user, t, reloadKey]);

  // Close the "more actions" popover on outside pointer / Escape.
  useEffect(() => {
    if (!openMenuId) return;
    const onDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setOpenMenuId(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenMenuId(null);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [openMenuId]);

  const handleRetry = useCallback(() => {
    setLoadError(false);
    setTracks(null);
    setReloadKey((k) => k + 1);
  }, []);

  return (
    <div
      className="h-full overflow-y-auto"
      style={{
        background:
          "radial-gradient(circle at 62% 18%, rgba(230,0,18,.22), transparent 58%), radial-gradient(900px 520px at 14% -8%, #221014 0%, var(--bg) 68%), var(--bg)",
      }}
      data-scroll-container
      data-el="my-tracks"
    >
      <div className="min-h-full px-4 pb-[calc(86px+env(safe-area-inset-bottom))] pt-[max(76px,var(--eazo-safe-area-top))]">
        <h2 className="text-[38px] font-black leading-[0.94] tracking-[-1.4px] text-[var(--ink)]">
          {t("me.title").split("\n").map((line, i) => (
            <span key={i} className="block">
              {line}
            </span>
          ))}
        </h2>
        <p className="mt-3 max-w-[300px] text-[13px] leading-snug text-[var(--muted)]">
          {t("me.subtitle")}
        </p>

        {loadingUser ? (
          <div className="mt-6 flex items-center gap-2 text-[13px] text-[var(--muted)]">
            <Loader2 className="h-4 w-4 animate-spin" />
            {t("common.loading")}
          </div>
        ) : !user ? (
          /* Keep the page header in place; the list loads right here after sign-in. */
          <div
            className="mt-6 rounded-[var(--r-card)] border border-[var(--line)] p-6 text-center neon-panel"
            style={{ boxShadow: "var(--shadow)" }}
          >
            <span
              className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full"
              style={{ background: "rgba(230,0,18,.12)", color: "var(--primary)" }}
              aria-hidden
            >
              <Sparkles className="h-6 w-6" />
            </span>
            <p className="text-[16px] font-bold text-[var(--ink)]">{t("me.signInTitle")}</p>
            <p className="mt-1.5 text-[13px] leading-snug text-[var(--muted)]">{t("me.signInDesc")}</p>
            <button
              onClick={() => void auth.login().catch(() => undefined)}
              className="mt-5 inline-flex h-[44px] items-center justify-center rounded-full px-6 text-[13px] font-black text-white transition-transform duration-[260ms] ease-out active:scale-[.96]"
              style={{ background: "var(--grad)", boxShadow: "0 10px 28px rgba(230,0,18,.32)" }}
              data-el="me-sign-in"
            >
              {t("common.signIn")}
            </button>
          </div>
        ) : loadError ? (
          <div
            role="alert"
            className="mt-6 flex flex-col items-center gap-3 rounded-[var(--r-card)] border border-[var(--line)] p-6 text-center neon-panel"
            style={{ boxShadow: "var(--shadow)" }}
            data-el="my-tracks-error"
          >
            <p className="text-[16px] font-bold text-[var(--ink)]">{t("me.errorTitle")}</p>
            <p className="text-[13px] leading-snug text-[var(--muted)]">{t("me.errorDesc")}</p>
            <button
              onClick={handleRetry}
              className="mt-1 inline-flex h-[44px] items-center justify-center gap-2 rounded-full border border-[var(--primary)] px-6 text-[13px] font-bold text-[var(--ink)]"
              style={{ background: "rgba(230,0,18,.12)" }}
              data-el="my-tracks-retry"
            >
              {t("me.retry")}
            </button>
          </div>
        ) : tracks === null ? (
          <div className="mt-6 grid gap-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex items-center gap-3 rounded-[var(--r-card)] border border-[var(--line)] bg-[var(--panel)] p-3">
                <div className="h-[56px] w-[56px] rounded-[16px] bg-[var(--chip-bg)]" />
                <div className="flex-1 space-y-2">
                  <div className="h-3.5 w-1/2 rounded bg-[var(--chip-bg)]" />
                  <div className="h-3 w-1/3 rounded bg-[var(--chip-bg)]" />
                </div>
              </div>
            ))}
          </div>
        ) : tracks.length === 0 ? (
          <div className="mt-8 flex flex-col items-center gap-3 text-center">
            <p className="text-[18px] font-bold text-[var(--ink)]">{t("me.emptyTitle")}</p>
            <p className="text-[13px] leading-snug text-[var(--muted)]">{t("me.emptyDesc")}</p>
            <Link
              href="/create"
              className="mt-1 inline-flex h-[44px] items-center justify-center gap-2 rounded-full px-6 text-[13px] font-black text-white transition-transform duration-[260ms] ease-out active:scale-[.96]"
              style={{ background: "var(--grad)", boxShadow: "0 10px 28px rgba(230,0,18,.32)" }}
              data-el="me-go-create"
            >
              <Plus className="h-4 w-4" />
              {t("me.emptyCta")}
            </Link>
          </div>
        ) : (
          <div className="mt-6 grid gap-3" role="list" data-el="my-track-list">
            {tracks.map((track) => (
              <div
                key={track.id}
                role="listitem"
                className="relative flex min-h-[80px] items-center gap-3 rounded-[var(--r-card)] border border-[var(--line)] p-3 neon-panel"
                style={{ boxShadow: "var(--shadow)" }}
                data-el="my-track-item"
              >
                {/* Vinyl-style concentric rings over the seeded cover */}
                <span
                  className="relative block h-[56px] w-[56px] shrink-0 overflow-hidden rounded-[16px]"
                  style={coverStyle(track.coverSeed)}
                  aria-hidden
                >
                  <span
                    className="absolute inset-0"
                    style={{
                      background:
                        "linear-gradient(180deg, rgba(0,0,0,.18), rgba(0,0,0,.62)), repeating-radial-gradient(circle at 50% 50%, rgba(0,0,0,.48) 0 1px, transparent 1px 4px)",
                    }}
                  />
                  <span
                    className="absolute left-1/2 top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border"
                    style={{ background: "var(--grad)", borderColor: "rgba(255,255,255,.55)" }}
                  />
                </span>
                <span className="min-w-0 flex-1">
                  <b className="block truncate text-[14px] font-bold text-[var(--ink)]">{track.title}</b>
                  <span className="mt-1 flex items-center gap-2 text-[11px] tabular-nums text-[var(--muted)]">
                    <span className="rounded-full border border-[var(--line)] bg-[var(--chip-bg)] px-2 py-0.5 text-[10px] font-bold text-[var(--accent)]">
                      {track.sourceType === "imported" || track.audioSource === "imported"
                        ? t("me.importedTag")
                        : track.audioSource === "local_synth"
                          ? t("me.localSynthTag")
                          : t("me.generatedTag")}
                    </span>
                    {track.status === "hidden" && (
                      <span
                        className="rounded-full border border-[var(--line)] bg-[var(--chip-bg)] px-2 py-0.5 text-[10px] font-bold text-[var(--muted)]"
                        data-el="my-track-taken-down"
                      >
                        {t("me.takenDownTag")}
                      </span>
                    )}
                    {track.bpm} BPM · Lv.{track.difficulty}
                  </span>
                  <span className="mt-1.5 flex items-center gap-3 text-[11px] tabular-nums">
                    <span className="flex items-center gap-1 text-[var(--primary)]">
                      <Heart className="h-3 w-3" fill="currentColor" /> {track.likesCount}
                    </span>
                    <span className="flex items-center gap-1 text-[var(--accent)]">
                      <Play className="h-3 w-3" /> {track.playsCount}
                    </span>
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => router.push(`/play/${track.id}`)}
                  disabled={track.status === "hidden"}
                  aria-label={t("me.playTrack", { title: track.title })}
                  className="flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-full text-white transition-transform duration-[260ms] ease-out active:scale-[.96] disabled:opacity-40 disabled:active:scale-100"
                  style={{ background: "var(--primary)", boxShadow: "0 8px 22px rgba(230,0,18,.3)" }}
                  data-el="my-track-play"
                >
                  <Play className="h-4 w-4" fill="currentColor" />
                </button>
                <button
                  type="button"
                  onClick={() => setOpenMenuId((id) => (id === track.id ? null : track.id))}
                  aria-label={t("me.moreActions")}
                  aria-expanded={openMenuId === track.id}
                  aria-controls={`track-more-${track.id}`}
                  className="flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-full border border-[var(--line)] bg-[var(--chip-bg)] text-[var(--muted)] transition-colors duration-[260ms] ease-out hover:text-[var(--ink)]"
                  data-el="my-track-more"
                >
                  <MoreHorizontal className="h-4 w-4" />
                </button>

                {openMenuId === track.id && (
                  <div
                    ref={menuRef}
                    id={`track-more-${track.id}`}
                    role="dialog"
                    aria-label={t("me.moreActions")}
                    className="absolute right-2 top-[68px] z-30 w-[228px] rounded-[var(--r-card)] border border-[var(--line)] p-3"
                    style={{ background: "var(--surface)", boxShadow: "var(--shadow)" }}
                  >
                    <p className="text-[13px] font-bold text-[var(--ink)]">{t("me.remix")}</p>
                    <p className="mt-1 text-[12px] leading-snug text-[var(--muted)]">
                      {t("me.remixTrack", { title: track.title })}
                    </p>
                    <div className="mt-3 flex gap-2">
                      <button
                        type="button"
                        onClick={() => setOpenMenuId(null)}
                        className="flex h-[44px] flex-1 items-center justify-center rounded-full border border-[var(--line)] bg-[var(--chip-bg)] text-[12px] font-bold text-[var(--muted)]"
                      >
                        {t("common.cancel")}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setOpenMenuId(null);
                          router.push(`/create?remix=${track.id}`);
                        }}
                        className="flex h-[44px] flex-1 items-center justify-center rounded-full text-[12px] font-black text-white"
                        style={{ background: "var(--grad)" }}
                        data-el="my-track-remix"
                      >
                        {t("common.confirm")}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
