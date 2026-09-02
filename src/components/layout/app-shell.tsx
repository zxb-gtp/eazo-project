"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslation } from "react-i18next";
import { Music4 } from "lucide-react";
import { LanguageSwitcher } from "@/components/i18n/language-switcher";
import { UserBadge } from "@/components/user-profile/user-badge";

const TABS = [
  { href: "/", key: "community" },
  { href: "/create", key: "create" },
  { href: "/me", key: "me" },
] as const;

/**
 * Midnight Neon app shell: ambient neon desktop backdrop, centered phone
 * frame, and the three-tab bottom navigation. The bottom nav owns the bottom
 * safe inset; scrollable page content clears its total height internally.
 * The rhythm game route hides the tabs (immersive full-bleed play).
 */
export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { t } = useTranslation();
  const isPlay = pathname.startsWith("/play");

  return (
    <div
      className="relative flex h-dvh w-full flex-col items-center justify-center overflow-hidden bg-[#000] md:items-start md:justify-start md:pt-[84px] md:pb-6"
      style={{
        background:
          "radial-gradient(circle at 20% 0%, rgba(25,247,255,.22), transparent 30%), radial-gradient(circle at 80% 25%, rgba(255,43,214,.20), transparent 32%), radial-gradient(circle at 50% 100%, rgba(239,197,34,.16), transparent 34%), #000",
      }}
    >
      {/* Desktop chrome */}
      <header className="absolute top-0 z-20 hidden w-full max-w-5xl items-center justify-between px-8 py-5 md:flex">
        <div className="flex items-center gap-2 text-[13px] font-extrabold uppercase tracking-[0.12em] text-[var(--neon-ink)] neon-glow-cyan">
          <span
            className="h-2.5 w-2.5 rounded-full bg-[var(--neon-yellow)]"
            style={{ boxShadow: "0 0 22px var(--neon-yellow), 0 0 42px var(--neon-pink)" }}
          />
          午夜霓虹
        </div>
        <nav className="flex items-center gap-2" aria-label="桌面导航">
          {TABS.map((tab) => {
            const active = tab.href === "/" ? pathname === "/" : pathname.startsWith(tab.href);
            return (
              <Link
                key={tab.key}
                href={tab.href}
                className={
                  active
                    ? "rounded-full px-4 py-2 text-[13px] font-bold text-[#020207]"
                    : "rounded-full px-4 py-2 text-[13px] font-semibold text-[var(--neon-muted)] hover:text-[var(--neon-ink)]"
                }
                style={
                  active
                    ? { background: "linear-gradient(135deg, var(--neon-cyan), var(--neon-pink))", boxShadow: "0 0 28px rgba(25,247,255,.32)" }
                    : undefined
                }
              >
                {t(`nav.${tab.key}`)}
              </Link>
            );
          })}
          <LanguageSwitcher />
          <UserBadge />
        </nav>
      </header>

      {/* Phone frame */}
      <div
        className="relative h-full w-full max-w-[430px] overflow-hidden bg-[var(--neon-bg)] shadow-[0_0_0_1px_rgba(255,255,255,.12),0_35px_120px_rgba(25,247,255,.16)] md:h-[min(884px,calc(100dvh-108px))] md:rounded-[38px] md:self-center"
        data-el="app-frame"
      >
        {/* scanline + vignette overlay */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 z-0"
          style={{
            background:
              "linear-gradient(180deg, rgba(255,255,255,.06), transparent 16%, transparent 75%, rgba(0,0,0,.70)), repeating-linear-gradient(90deg, rgba(255,255,255,.025) 0 1px, transparent 1px 64px), repeating-linear-gradient(0deg, transparent 0 7px, rgba(25,247,255,.018) 8px 9px)",
            mixBlendMode: "screen",
          }}
        />
        <main className="relative z-10 h-full min-h-0 overflow-hidden">{children}</main>

        {/* Bottom tabs — owns the bottom safe inset */}
        {!isPlay && (
          <nav
            className="absolute bottom-[max(10px,env(safe-area-inset-bottom))] left-3 right-3 z-20 grid h-[60px] grid-cols-3 gap-1.5 rounded-[25px] border border-[var(--neon-line)] p-1.5 neon-glass"
            data-el="bottom-tabs"
            aria-label="底部导航"
          >
            {TABS.map((tab) => {
              const active = tab.href === "/" ? pathname === "/" : pathname.startsWith(tab.href);
              return (
                <Link
                  key={tab.key}
                  href={tab.href}
                  className={
                    active
                      ? "flex items-center justify-center rounded-[20px] text-[13px] font-extrabold text-[#020207]"
                      : "flex items-center justify-center rounded-[20px] text-[13px] font-bold text-[var(--neon-muted)] transition-colors hover:text-[var(--neon-ink)]"
                  }
                  style={
                    active
                      ? { background: "linear-gradient(135deg, var(--neon-cyan), var(--neon-pink))", boxShadow: "0 0 28px rgba(25,247,255,.32)" }
                      : undefined
                  }
                  data-el={`tab-${tab.key}`}
                >
                  {t(`nav.${tab.key}`)}
                </Link>
              );
            })}
          </nav>
        )}
      </div>

      <p className="absolute bottom-4 hidden items-center gap-2 text-xs text-white/30 md:flex">
        <Music4 className="h-3.5 w-3.5" aria-hidden />
        生成 · 打谱 · 游玩 · 分享
      </p>
    </div>
  );
}
