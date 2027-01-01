"use client";

import { usePathname } from "next/navigation";
import { useTranslation } from "react-i18next";
import { cn } from "@/utils/utils";
import { usePlayerLayer } from "@/components/community/player-context";

/** Exact Demo <nav class="bottom-nav"> (lines 799-819) including player-mode skin. */
export function BottomNav() {
  const { t } = useTranslation();
  const pathname = usePathname() || "/";
  const { playerOpen, playerPlaying, handleNavTab } = usePlayerLayer();

  const tab: "feed" | "create" | "me" = pathname.startsWith("/create")
    ? "create"
    : pathname.startsWith("/me")
      ? "me"
      : "feed";

  const centerAria = playerOpen
    ? playerPlaying
      ? t("player.pauseLabel")
      : t("player.playLabel")
    : t("nav.create");

  return (
    <nav
      className={cn("bottom-nav", playerOpen && "player-mode", playerOpen && playerPlaying && "is-playing")}
      aria-label={t("shell.navAria")}
    >
      <button
        className={cn("nav-btn", tab === "feed" && "active")}
        data-tab="feed"
        type="button"
        aria-current={!playerOpen && tab === "feed" ? "page" : undefined}
        data-el="nav-community"
        onClick={() => handleNavTab("feed")}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-4.5v-6h-5v6H5a1 1 0 0 1-1-1Z" />
        </svg>
        <span>{t("nav.community")}</span>
      </button>

      <button
        className={cn("nav-btn create-nav", tab === "create" && "active")}
        data-tab="create"
        id="nav-create-btn"
        type="button"
        aria-label={centerAria}
        title={playerOpen ? centerAria : undefined}
        data-el="nav-create"
        onClick={() => handleNavTab("create")}
      >
        <span className="nav-orb" aria-hidden="true">
          <svg className="orb-icon orb-plus" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
            <path d="M12 5v14M5 12h14" />
          </svg>
          <svg className="orb-icon orb-play" viewBox="0 0 24 24" fill="currentColor">
            <path d="M8.2 5.4v13.2a1 1 0 0 0 1.52.85l11-6.6a1 1 0 0 0 0-1.7l-11-6.6a1 1 0 0 0-1.52.85Z" />
          </svg>
          <svg className="orb-icon orb-pause" viewBox="0 0 24 24" fill="currentColor">
            <rect x="6.6" y="5" width="3.8" height="14" rx="1.3" />
            <rect x="13.6" y="5" width="3.8" height="14" rx="1.3" />
          </svg>
        </span>
        <span className="nav-label-wrap" aria-hidden="true">
          <span className="nav-label nav-label-tab">{t("nav.create")}</span>
          <span className="nav-label nav-label-player" id="nav-play-label">
            {playerOpen && playerPlaying ? t("player.pauseWord") : t("player.playWord")}
          </span>
        </span>
      </button>

      <button
        className={cn("nav-btn", tab === "me" && "active")}
        data-tab="me"
        type="button"
        aria-current={!playerOpen && tab === "me" ? "page" : undefined}
        data-el="nav-me"
        onClick={() => handleNavTab("me")}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="8" r="4" />
          <path d="M4.5 20c.8-3.4 3.7-5.2 7.5-5.2s6.7 1.8 7.5 5.2" />
        </svg>
        <span>{t("nav.me")}</span>
      </button>
    </nav>
  );
}
