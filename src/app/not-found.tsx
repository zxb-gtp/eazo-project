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
          className="mb-6 flex size-16 items-center justify-center rounded-2xl border border-[rgba(45,226,230,.3)] bg-[rgba(45,226,230,.1)] text-neon-cyan"
        >
          <FileQuestion className="size-8" strokeWidth={1.6} aria-hidden />
        </div>

        <p className="neon-grad-text text-[5rem] font-black leading-none tracking-tighter tabular-nums select-none">
          {t("errors.notFound.code")}
        </p>

        <h1 className="-mt-8 text-[24px] font-extrabold tracking-tight text-neon-ink">
          {t("errors.notFound.title")}
        </h1>
        <p className="mt-3 text-[14px] leading-relaxed text-[var(--muted)]">
          {t("errors.notFound.description")}
        </p>

        <Link
          href="/"
          className="neon-cta mt-8 inline-flex h-[46px] min-w-[10rem] items-center justify-center gap-2 rounded-full px-6 text-[13px] font-black"
        >
          <Home className="size-4" aria-hidden />
          {t("errors.notFound.backHome")}
        </Link>
      </div>
    </ErrorPageShell>
  );
}
