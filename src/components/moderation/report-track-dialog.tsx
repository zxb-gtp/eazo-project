"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Flag, Loader2, X } from "lucide-react";
import { reportTrack } from "@/lib/api";
import {
  REPORT_DETAIL_MAX_LENGTH,
  REPORT_REASONS,
  type ReportReason,
} from "@/lib/moderation/moderation";

interface ReportTrackDialogProps {
  trackId: string;
  trackTitle?: string;
  onClose: () => void;
  onReported?: (reason: ReportReason) => void;
}

/**
 * Content-report bottom sheet shared by the community feed and the play page.
 * Render it only while open (mount/unmount resets the form). Fits inside the
 * nearest `relative` phone-frame container via `absolute inset-0`.
 */
export function ReportTrackDialog({
  trackId,
  trackTitle,
  onClose,
  onReported,
}: ReportTrackDialogProps) {
  const { t } = useTranslation();
  const panelRef = useRef<HTMLDivElement>(null);
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [detail, setDetail] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    panelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const submit = async () => {
    if (!reason || submitting) return;
    setSubmitting(true);
    try {
      const result = await reportTrack(trackId, {
        reason,
        detail: detail.trim() || undefined,
      });
      if (result.duplicate) toast.info(t("report.alreadyReported"));
      else toast.success(t("report.success"));
      onReported?.(reason);
      onClose();
    } catch (err) {
      const code = err instanceof Error ? err.message : "";
      if (code === "detail_too_long") toast.error(t("report.detailTooLong"));
      else if (code === "sign_in_required") toast.info(t("common.signIn"));
      else toast.error(t("report.failed"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="absolute inset-0 z-50 flex items-end justify-center" data-el="report-overlay">
      <button
        type="button"
        aria-label={t("common.close")}
        onClick={onClose}
        className="absolute inset-0 h-full w-full cursor-default"
        style={{ background: "rgba(0,0,0,.72)" }}
        data-el="report-backdrop"
      />
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="report-dialog-title"
        className="relative flex max-h-[88%] w-full flex-col overflow-y-auto rounded-t-[24px] border border-b-0 px-5 pb-[calc(20px+env(safe-area-inset-bottom))] pt-5 outline-none"
        style={{
          background: "var(--surface)",
          borderColor: "var(--line)",
          boxShadow: "var(--shadow)",
        }}
        data-el="report-dialog"
      >
        <div
          className="mx-auto mb-4 h-1 w-10 shrink-0 rounded-full"
          style={{ background: "var(--line)" }}
          aria-hidden
        />
        <div className="flex items-start gap-3">
          <span
            className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
            style={{ background: "rgba(230,0,18,.12)", color: "var(--primary)" }}
            aria-hidden
          >
            <Flag className="h-4 w-4" />
          </span>
          <div className="min-w-0 flex-1">
            <h3
              id="report-dialog-title"
              className="text-[18px] font-bold leading-snug text-[var(--ink)]"
            >
              {t("report.title")}
            </h3>
            <p className="mt-1 text-[12px] leading-snug text-[var(--muted)]">
              {trackTitle ? t("report.subtitleFor", { title: trackTitle }) : t("report.subtitle")}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("common.close")}
            className="-mr-2 -mt-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--muted)]"
            data-el="report-close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-4 text-[12px] font-bold text-[var(--ink)]">{t("report.reasonLabel")}</p>
        <div className="mt-2 grid grid-cols-2 gap-2" role="group" aria-label={t("report.reasonLabel")}>
          {REPORT_REASONS.map((code) => {
            const selected = reason === code;
            return (
              <button
                key={code}
                type="button"
                aria-pressed={selected}
                onClick={() => setReason(code)}
                className="min-h-[44px] rounded-xl border px-3 text-[12px] font-bold transition-colors"
                style={{
                  borderColor: selected ? "var(--primary)" : "var(--line)",
                  background: selected ? "rgba(230,0,18,.14)" : "var(--chip-bg)",
                  color: selected ? "var(--ink)" : "var(--muted)",
                }}
                data-el={`report-reason-${code}`}
              >
                {t(`report.reason.${code}`)}
              </button>
            );
          })}
        </div>

        <label className="mt-4 block text-[12px] font-bold text-[var(--ink)]" htmlFor="report-detail">
          {t("report.detailLabel")}
        </label>
        <textarea
          id="report-detail"
          value={detail}
          onChange={(e) => setDetail(e.target.value)}
          maxLength={REPORT_DETAIL_MAX_LENGTH}
          rows={3}
          placeholder={t("report.detailPlaceholder")}
          className="mt-2 w-full resize-none rounded-xl border px-3 py-2.5 text-[13px] text-[var(--ink)] outline-none placeholder:text-[var(--muted)]"
          style={{ borderColor: "var(--line)", background: "var(--chip-bg)" }}
          data-el="report-detail"
        />
        <span className="mt-1 self-end text-[10px] tabular-nums text-[var(--muted)]">
          {t("report.counter", { n: detail.length })}
        </span>

        <div className="mt-4 flex gap-2.5">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="flex min-h-[44px] flex-1 items-center justify-center rounded-full border text-[13px] font-bold text-[var(--ink)] disabled:opacity-50"
            style={{ borderColor: "var(--line)", background: "var(--chip-bg)" }}
            data-el="report-cancel"
          >
            {t("common.cancel")}
          </button>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={!reason || submitting}
            className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-full text-[13px] font-black text-white disabled:opacity-50"
            style={{ background: "var(--grad)", boxShadow: "var(--shadow)" }}
            data-el="report-submit"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
            {submitting ? t("report.submitting") : t("report.submit")}
          </button>
        </div>
      </div>
    </div>
  );
}
