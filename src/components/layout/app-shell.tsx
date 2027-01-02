"use client";

import { useEffect, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { DesktopIntro } from "./desktop-intro";
import { DemoToast } from "./demo-toast";
import { BottomNav } from "./app-bottom-nav";
import { PlayerProvider } from "@/components/community/player-context";

function currentClockText(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}

/** Persistent Demo shell: ambient background, desktop intro, phone frame, statusbar, topbar, bottom nav. */
export function AppShell({ children, demoMode = false }: { children: ReactNode; demoMode?: boolean }) {
  const { t } = useTranslation();
  const pathname = usePathname() || "/";
  const router = useRouter();
  const isPlayRoute = pathname.startsWith("/play/");

  const [clock, setClock] = useState("23:48");

  useEffect(() => {
    const kickoff = window.setTimeout(() => setClock(currentClockText()), 0);
    const timer = setInterval(() => setClock(currentClockText()), 30000);
    return () => {
      window.clearTimeout(kickoff);
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    void router.prefetch("/");
    void router.prefetch("/create");
    void router.prefetch("/me");
  }, [router]);

  useEffect(() => {
    if (isPlayRoute) return;
    try {
      sessionStorage.setItem("mn_last_route", pathname + window.location.search);
    } catch {
      // storage unavailable: fall back to default route on game exit
    }
    const el = document.getElementById("app-body");
    if (el) el.scrollTo({ top: 0, behavior: "auto" });
  }, [pathname, isPlayRoute]);

  return (
    <div className="mn-root" data-el="mn-root">
      <div className="bg-glow g1" aria-hidden="true"></div>
      <div className="bg-glow g2" aria-hidden="true"></div>
      <div className="bg-glow g3" aria-hidden="true"></div>

      <PlayerProvider demoMode={demoMode}>
      <main className="stage">
        <DesktopIntro />

        <section className="phone" id="app" aria-label={t("shell.phoneAria")} data-el="app-frame">
          <div className="statusbar">
            <span id="status-time">{clock}</span>
            <div className="status-icons">
              <span className="signal"><i></i><i></i><i></i><i></i></span>
              <span style={{ fontSize: 9, letterSpacing: ".04em" }}>5G</span>
              <span className="battery"><i></i></span>
            </div>
          </div>

          <header className="topbar">
            <div className="brand-mini">
              <span className="brand-dot"></span>
              <span className="brand-name">{t("shell.brandName")}</span>
              <span className="demo-tag">DEMO</span>
            </div>
            <button
              type="button"
              className="avatar-btn"
              id="top-avatar"
              title={t("shell.avatarTitle")}
              aria-label={t("shell.avatarAria")}
              onClick={() => router.push("/me")}
            >
              {t("shell.avatarChar")}
            </button>
          </header>

          <div className="app-body" id="app-body" hidden={isPlayRoute}>
            {!isPlayRoute ? children : null}
          </div>

          {isPlayRoute ? children : null}

          <BottomNav />

          <DemoToast />
        </section>
      </main>
      </PlayerProvider>
    </div>
  );
}
