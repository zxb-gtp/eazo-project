import type { Metadata, Viewport } from "next";
import "./globals.css";
import "@/components/layout/mn-shell-base.css";
import "@/components/create/mn-create.css";
import "@/components/me/mn-me.css";
import "@/components/layout/mn-nav-sheet.css";
import "@/components/rhythm/mn-game.css";
import "@/components/community/mn-player.css";
import "@/components/layout/mn-responsive.css";
import "@/components/layout/mn-overrides.css";
import "@/components/layout/mn-theme-midnight.css";
import Script from "next/script";
import { Geist } from "next/font/google";
import { EazoProvider } from "@eazo/sdk/react";
import { cn } from "@/utils/utils";
import { UserSyncEffect } from "@/components/user-profile/user-sync-effect";
import { I18nProvider } from "@/components/i18n/i18n-provider";
import { LocaleSyncEffect } from "@/components/i18n/locale-sync-effect";
import { PreviewInspector } from "@/components/eazo/preview-inspector";
import { AppShell } from "@/components/layout/app-shell";
import { getServerLocale } from "@/lib/i18n/server-preference";
import { previewMockEnabled } from "@/lib/preview-mock";

const geist = Geist({ subsets: ["latin"], variable: "--font-sans" });

const DEMO_FONTS_HREF =
  "https://miaoda.feishu.cn/fonts/css2?family=Noto+Sans+SC:wght@400;500;700;900&family=Space+Grotesk:wght@500;600;700&display=swap";

const SITE_URL = process.env.VERCEL_URL
  ? `https://${process.env.VERCEL_URL}`
  : undefined;

const SITE_TITLE = process.env.NEXT_PUBLIC_APP_TITLE?.trim() || "午夜霓虹";
const SITE_DESCRIPTION =
  process.env.NEXT_PUBLIC_APP_DESCRIPTION?.trim() || "午夜霓虹 · 可玩的音乐创作广场";

const INSPECTOR_ENABLED = process.env.NEXT_PUBLIC_EAZO_INSPECTOR === "1";

const EAZO_APP_ID = process.env.EAZO_APP_ID?.trim();
const EAZO_BRAND_BANNER_SRC =
  "https://cdn.eazo.ai/branding/eazo-brand-banner.js";

export const metadata: Metadata = {
  ...(SITE_URL ? { metadataBase: new URL(SITE_URL) } : {}),
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  icons: {
    icon: "https://eazo.ai/favicon.ico",
  },
  openGraph: {
    type: "website",
    siteName: SITE_TITLE,
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    url: "/",
    locale: "zh_CN",
  },
  twitter: {
    card: "summary_large_image",
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#070511",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const locale = await getServerLocale();
  const demoMode = previewMockEnabled();

  return (
    <html
      lang={locale || "zh-CN"}
      data-theme="neon"
      suppressHydrationWarning
      className={cn("h-full antialiased", geist.variable)}
    >
      <body
        className="h-full"
        data-eazo-preview-inspector-runtime=""
      >
        <link rel="stylesheet" precedence="default" href={DEMO_FONTS_HREF} />
        <I18nProvider>
          <EazoProvider>
            <LocaleSyncEffect />
            <UserSyncEffect />
            <AppShell demoMode={demoMode}>{children}</AppShell>
            {INSPECTOR_ENABLED && <PreviewInspector />}
          </EazoProvider>
        </I18nProvider>
        {EAZO_APP_ID && (
          <Script
            src={EAZO_BRAND_BANNER_SRC}
            strategy="afterInteractive"
            data-eazo-app-id={EAZO_APP_ID}
          />
        )}
      </body>
    </html>
  );
}
