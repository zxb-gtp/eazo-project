"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslation } from "react-i18next";
import { Music4 } from "lucide-react";
import { LanguageSwitcher } from "@/components/i18n/language-switcher";
import { UserBadge } from "@/components/user-profile/user-badge";
import { Toaster } from "@/components/ui/sonner";
import { useEffect, useRef } from "react";

const TABS = [
  { href: "/", key: "community" },
  { href: "/create", key: "create" },
  { href: "/me", key: "me" },
] as const;

/** 切换 Tab 时保留各自滚动位置；AppShell 会随路由重挂载，故缓存在模块级。 */
const SCROLL_CACHE = new Map<string, number>();

function TabIcon({ name }: { name: (typeof TABS)[number]["key"] }) {
  const paths: Record<(typeof TABS)[number]["key"], React.ReactNode> = {
    community: (
      <>
        <path d="m3.5 10.5 8.5-7 8.5 7V20a1 1 0 0 1-1 1h-5v-6h-5v6h-5a1 1 0 0 1-1-1Z" />
      </>
    ),
    create: (
      <>
        <rect x="3.5" y="3.5" width="17" height="17" rx="5" />
        <path d="M12 8v8M8 12h8" />
      </>
    ),
    me: (
      <>
        <circle cx="12" cy="8" r="4" />
        <path d="M4.5 20c1-4 3.8-6 7.5-6s6.5 2 7.5 6" />
      </>
    ),
  };
  return (
    <svg
      className="h-[19px] w-[19px] shrink-0"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}

/**
 * 午夜霓虹 app shell（B 华为音乐深色沉浸风）：深黑 + 红色氛围光，
 * 居中手机框，底部三 Tab 用红点 + 红字 + 图标 + 文字双通道。
 * 底部导航拥有底部安全区；游玩路由隐藏 Tab 保持全屏沉浸。
 * Toaster 挂进手机框内，避免 toast 飘出设备外。
 */
export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { t } = useTranslation();
  const isPlay = pathname.startsWith("/play");
  const mainRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const main = mainRef.current;
    if (!main) return;
    let cancelled = false;

    // 找到真正的滚动容器（社区 feed 用 data-el，其他页面按 overflow 探测）。
    const explicit = main.querySelector<HTMLElement>(
      '[data-el="community-feed"], [data-scroll-container]'
    );
    const scroller =
      explicit ??
      Array.from(main.querySelectorAll<HTMLElement>("*"))
        .reverse()
        .find((el) => {
          const overflow = getComputedStyle(el).overflowY;
          return (
            el.scrollHeight > el.clientHeight + 8 &&
            (overflow === "auto" || overflow === "scroll")
          );
        }) ??
      main;

    const saved = SCROLL_CACHE.get(pathname);
    if (saved != null) {
      requestAnimationFrame(() => {
        if (!cancelled) scroller.scrollTop = saved;
      });
    }

    const onScroll = () => {
      if (!cancelled) SCROLL_CACHE.set(pathname, scroller.scrollTop);
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelled = true;
      SCROLL_CACHE.set(pathname, scroller.scrollTop);
      scroller.removeEventListener("scroll", onScroll);
    };
  }, [pathname]);

  return (
    <div
      data-theme="b"
      className="relative flex h-dvh w-full flex-col items-center justify-center overflow-hidden bg-[var(--bg)] md:items-start md:justify-start md:pt-[84px] md:pb-6"
      style={{
        background:
          "radial-gradient(circle at 50% 0%, rgba(230,0,18,.30), transparent 42%), radial-gradient(circle at 12% 24%, rgba(230,0,18,.14), transparent 36%), radial-gradient(circle at 88% 76%, rgba(255,201,64,.07), transparent 40%), var(--bg)",
      }}
    >
      {/* Desktop chrome */}
      <header className="absolute top-0 z-20 hidden w-full max-w-5xl items-center justify-between px-8 py-5 md:flex">
        <div className="flex items-center gap-2 text-[13px] font-extrabold uppercase tracking-[0.12em] text-[var(--ink)] neon-glow-cyan">
          <span
            className="neon-decorative h-2.5 w-2.5 rounded-full bg-[var(--primary)]"
            style={{ boxShadow: "0 0 22px rgba(230,0,18,.75), 0 0 42px rgba(255,201,64,.30)" }}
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
                aria-current={active ? "page" : undefined}
                className={
                  active
                    ? "min-h-11 rounded-full px-4 py-2 text-[13px] font-bold text-white"
                    : "min-h-11 rounded-full px-4 py-2 text-[13px] font-semibold text-[var(--muted)] transition-colors hover:text-[var(--ink)]"
                }
                style={
                  active
                    ? { background: "var(--grad)", boxShadow: "0 8px 30px rgba(230,0,18,.32)" }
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
        className="relative h-full w-full max-w-[430px] overflow-hidden bg-[var(--bg)] md:h-[min(884px,calc(100dvh-108px))] md:rounded-[38px] md:self-center"
        style={{ boxShadow: "0 0 0 1px var(--line), var(--shadow)" }}
        data-el="app-frame"
      >
        {/* 顶部红色氛围光晕 + 中性扫描线 / 暗角 */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 z-0"
          style={{
            background:
              "linear-gradient(180deg, rgba(255,255,255,.05), transparent 16%, transparent 75%, rgba(0,0,0,.72)), radial-gradient(circle at 50% 0%, rgba(230,0,18,.18), transparent 46%), repeating-linear-gradient(0deg, transparent 0 7px, rgba(230,0,18,.012) 8px 9px)",
            mixBlendMode: "screen",
          }}
        />
        <main ref={mainRef} className="relative z-10 h-full min-h-0 overflow-hidden">
          {children}
        </main>

        {/* Toaster 限定在手机框内：transform 建立 fixed 的包含块 */}
        <div
          className="pointer-events-none absolute inset-0 z-30"
          style={{ transform: "translateZ(0)" }}
        >
          <Toaster
            position={isPlay ? "bottom-center" : "top-center"}
            offset={isPlay ? 60 : 120}
          />
        </div>

        {/* Bottom tabs — 半透黑底 + 红点 / 红字，≥48px 热区 */}
        {!isPlay && (
          <nav
            className="neon-glass absolute bottom-[max(10px,env(safe-area-inset-bottom))] left-3 right-3 z-20 grid grid-cols-3 gap-1.5 rounded-[var(--r-card)] border border-[var(--line)] p-1.5"
            data-el="bottom-tabs"
            aria-label="底部导航"
          >
            {TABS.map((tab) => {
              const active = tab.href === "/" ? pathname === "/" : pathname.startsWith(tab.href);
              return (
                <Link
                  key={tab.key}
                  href={tab.href}
                  aria-current={active ? "page" : undefined}
                  className={`flex min-h-[48px] min-w-[44px] flex-col items-center justify-center gap-0.5 rounded-[calc(var(--r-card)-6px)] text-[12px] font-bold transition-colors ${
                    active
                      ? "text-[var(--primary)]"
                      : "text-[var(--muted)] hover:text-[var(--ink)]"
                  }`}
                  data-el={`tab-${tab.key}`}
                >
                  <TabIcon name={tab.key} />
                  <span>{t(`nav.${tab.key}`)}</span>
                  <span
                    aria-hidden
                    className={`h-[3px] w-[3px] rounded-full ${
                      active ? "bg-[var(--primary)]" : "bg-transparent"
                    }`}
                  />
                </Link>
              );
            })}
          </nav>
        )}
      </div>

      <p className="absolute bottom-4 hidden items-center gap-2 text-xs text-[var(--muted)] md:flex">
        <Music4 className="h-3.5 w-3.5" aria-hidden />
        生成 · 打谱 · 游玩 · 分享
      </p>
    </div>
  );
}
