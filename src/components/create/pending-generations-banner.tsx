"use client";

import { useTranslation } from "react-i18next";
import { Bell } from "lucide-react";
import type { GenerationJobView } from "@/lib/api";

const MAX_VISIBLE = 3;

/**
 * In-app completion reminder for generation jobs that finished while the user
 * was away (succeeded / failed / canceled, not yet acknowledged).
 */
export function PendingGenerationsBanner({
  jobs,
  busy,
  onOpen,
  onDismiss,
}: {
  jobs: GenerationJobView[];
  busy?: boolean;
  onOpen: (job: GenerationJobView) => void;
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  if (jobs.length === 0) return null;
  const visible = jobs.slice(0, MAX_VISIBLE);

  return (
    <div
      role="status"
      className="mt-4 rounded-[var(--r-card)] border p-3"
      style={{ borderColor: "rgba(255,201,64,.4)", background: "rgba(255,201,64,.08)" }}
      data-el="pending-generations-banner"
    >
      <div className="flex items-center gap-2">
        <Bell className="h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden />
        <p className="min-w-0 flex-1 text-[12px] font-bold text-[var(--ink)]">
          {t("create.pendingTitle", { n: jobs.length })}
        </p>
        <button
          type="button"
          onClick={onDismiss}
          className="min-h-[32px] shrink-0 rounded-full border border-[var(--line)] bg-[var(--chip-bg)] px-3 text-[11px] font-bold text-[var(--muted)]"
          data-el="pending-dismiss"
        >
          {t("create.pendingDismiss")}
        </button>
      </div>
      <ul className="mt-2 flex flex-col gap-1.5">
        {visible.map((job) => {
          const ok = job.status === "succeeded";
          const label = job.prompt.length > 24 ? `${job.prompt.slice(0, 24)}…` : job.prompt;
          return (
            <li
              key={job.id}
              className="flex items-center gap-2 rounded-[var(--r-input)] border border-[var(--line)] bg-black/25 px-2.5 py-1.5 text-[12px] text-[var(--ink)]"
              data-el="pending-generation-item"
            >
              <span className="min-w-0 flex-1 truncate" title={job.prompt}>
                {label || t("create.pendingUntitled")}
              </span>
              <span
                className="shrink-0 text-[11px] font-bold"
                style={{ color: ok ? "var(--accent)" : "var(--muted)" }}
              >
                {t(ok ? "create.pendingDone" : "create.pendingFailed")}
              </span>
              <button
                type="button"
                onClick={() => onOpen(job)}
                disabled={busy}
                className="min-h-[32px] shrink-0 rounded-full px-3 text-[11px] font-black text-white disabled:opacity-50"
                style={{ background: "var(--grad)" }}
                data-el="pending-open"
              >
                {t("create.pendingOpen")}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
