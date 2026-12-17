"use client";

import Link from "next/link";
import { FileQuestion, Home } from "lucide-react";
import { useTranslation } from "react-i18next";

import { ErrorPageShell } from "@/components/errors/error-page-shell";

export default function NotFound() {
  const { t } = useTranslation();

  return (
    <ErrorPageShell>
      <div className="flex flex-col items-center text-center">
        <div
          className="mb-6 flex size-16 items-center justify-center rounded-full border border-[var(--line,rgba(255,255,255,.10))]"
          style={{ background: "rgba(255,201,64,.10)" }}
        >
          <FileQuestion
            className="size-8 text-[var(--accent,#FFC940)]"
            strokeWidth={1.5}
          />
        </div>

        <p className="text-[5rem] font-bold leading-none tracking-tighter tabular-nums select-none" style={{ color: "rgba(255,201,64,.16)" }}>
          {t("errors.notFound.code")}
        </p>

        <h1 className="-mt-10 text-[24px] font-bold tracking-tight text-[var(--ink,#FFFFFF)]">
          {t("errors.notFound.title")}
        </h1>
        <p className="mt-3 text-[14px] leading-relaxed text-[var(--muted,#A0A0A8)]">
          {t("errors.notFound.description")}
        </p>

        <Link
          href="/"
          className="mt-8 inline-flex h-[44px] min-w-[10rem] items-center justify-center gap-2 rounded-full px-6 text-[13px] font-black text-white transition-transform duration-[260ms] ease-out active:scale-[.96]"
          style={{ background: "var(--grad,linear-gradient(135deg,#E60012,#FF4D5E))", boxShadow: "0 10px 28px rgba(230,0,18,.32)" }}
        >
          <Home className="size-4" />
          {t("errors.notFound.backHome")}
        </Link>
      </div>
    </ErrorPageShell>
  );
}
