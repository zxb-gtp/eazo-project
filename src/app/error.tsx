"use client";

import Link from "next/link";
import { useEffect } from "react";
import { AlertCircle, Home, RotateCcw } from "lucide-react";
import { useTranslation } from "react-i18next";

import { ErrorPageShell } from "@/components/errors/error-page-shell";

type ErrorProps = {
  error: Error & { digest?: string };
  reset: () => void;
};

export default function Error({ error, reset }: ErrorProps) {
  const { t } = useTranslation();

  useEffect(() => {
    console.error("[app-error]", error);
  }, [error]);

  const showDetails =
    process.env.NODE_ENV === "development" && Boolean(error.message);

  return (
    <ErrorPageShell>
      <div className="flex flex-col items-center text-center">
        <div
          className="mb-6 flex size-16 items-center justify-center rounded-2xl border border-[rgba(255,61,154,.3)]"
          style={{ background: "rgba(255,61,154,.12)", boxShadow: "0 0 40px rgba(255,61,154,.18)" }}
        >
          <AlertCircle className="size-8 text-neon-pink" strokeWidth={1.6} aria-hidden />
        </div>

        <h1 className="text-[24px] font-extrabold tracking-tight text-neon-ink">
          {t("errors.generic.title")}
        </h1>
        <p className="mt-3 text-[14px] leading-relaxed text-[var(--muted)]">
          {t("errors.generic.description")}
        </p>

        {showDetails ? (
          <p className="mt-4 max-w-full break-all rounded-2xl border border-white/10 bg-black/30 px-3 py-2 text-left font-mono text-xs text-[var(--muted)]">
            {error.message}
            {error.digest ? (
              <span className="mt-1 block text-[0.65rem] opacity-70">digest: {error.digest}</span>
            ) : null}
          </p>
        ) : null}

        <div className="mt-8 flex w-full flex-col gap-2.5 sm:flex-row sm:justify-center">
          <button
            type="button"
            onClick={() => reset()}
            className="neon-cta inline-flex h-[44px] flex-1 items-center justify-center gap-2 rounded-full px-6 text-[13px] font-black sm:flex-none"
          >
            <RotateCcw className="size-4" aria-hidden />
            {t("errors.generic.tryAgain")}
          </button>
          <Link
            href="/"
            className="neon-btn-ghost inline-flex h-[44px] flex-1 items-center justify-center gap-2 rounded-full px-6 text-[13px] font-bold sm:flex-none"
          >
            <Home className="size-4" aria-hidden />
            {t("errors.generic.backHome")}
          </Link>
        </div>
      </div>
    </ErrorPageShell>
  );
}
