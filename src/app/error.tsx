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
          className="mb-6 flex size-16 items-center justify-center rounded-full border border-[var(--line,rgba(255,255,255,.10))]"
          style={{ background: "rgba(230,0,18,.12)", boxShadow: "0 0 40px rgba(230,0,18,.18)" }}
        >
          <AlertCircle
            className="size-8 text-[var(--primary,#E60012)]"
            strokeWidth={1.5}
          />
        </div>

        <h1 className="text-[24px] font-bold tracking-tight text-[var(--ink,#FFFFFF)]">
          {t("errors.generic.title")}
        </h1>
        <p className="mt-3 text-[14px] leading-relaxed text-[var(--muted,#A0A0A8)]">
          {t("errors.generic.description")}
        </p>

        {showDetails ? (
          <p className="mt-4 max-w-full rounded-[var(--r-input,20px)] border border-[var(--line,rgba(255,255,255,.10))] bg-[var(--surface,#1C1C1F)] px-3 py-2 text-left font-mono text-xs text-[var(--muted,#A0A0A8)] break-all">
            {error.message}
            {error.digest ? (
              <span className="mt-1 block text-[0.65rem] opacity-70">
                digest: {error.digest}
              </span>
            ) : null}
          </p>
        ) : null}

        <div className="mt-8 flex w-full flex-col gap-2.5 sm:flex-row sm:justify-center">
          <button
            type="button"
            onClick={() => reset()}
            className="inline-flex h-[44px] flex-1 items-center justify-center gap-2 rounded-full px-6 text-[13px] font-black text-white transition-transform duration-[260ms] ease-out active:scale-[.96] sm:flex-none"
            style={{ background: "var(--grad,linear-gradient(135deg,#E60012,#FF4D5E))", boxShadow: "0 10px 28px rgba(230,0,18,.32)" }}
          >
            <RotateCcw className="size-4" />
            {t("errors.generic.tryAgain")}
          </button>
          <Link
            href="/"
            className="inline-flex h-[44px] flex-1 items-center justify-center gap-2 rounded-full border px-6 text-[13px] font-bold transition-colors duration-[260ms] ease-out sm:flex-none"
            style={{
              borderColor: "rgba(255,201,64,.5)",
              color: "var(--accent,#FFC940)",
              background: "var(--surface,#1C1C1F)",
            }}
          >
            <Home className="size-4" />
            {t("errors.generic.backHome")}
          </Link>
        </div>
      </div>
    </ErrorPageShell>
  );
}
