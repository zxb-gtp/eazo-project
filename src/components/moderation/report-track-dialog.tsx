"use client";

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { auth } from "@eazo/sdk";
import { useEazo } from "@eazo/sdk/react";
import { SheetPortal } from "@/components/layout/sheet-portal";
import { showDemoToast } from "@/components/layout/demo-toast";
import { reportTrack } from "@/lib/api/tracks";
import type { ReportReason } from "@/lib/moderation/moderation";
import type { DemoTrack } from "@/lib/tracks/demo-track";
import { coverVariant } from "@/lib/ui/demo-format";

const REPORT_REASON_VALUES: ReportReason[] = [
  "sexual",
  "violence",
  "hate",
  "illegal",
  "copyright",
  "privacy",
  "spam",
  "other",
];

interface ReportTrackDialogProps {
  track: Pick<DemoTrack, "id" | "title" | "coverSeed" | "mark"> | null;
  alreadyReported?: boolean;
  demoMode?: boolean;
  onClose: () => void;
  onReported: (trackId: string) => void;
}

/** Exact Demo #report-layer bottom sheet, connected to the real report API. */
export function ReportTrackDialog({ track, alreadyReported, demoMode = false, onClose, onReported }: ReportTrackDialogProps) {
  if (!track) return null;
  return (
    <ReportSheetInner
      key={track.id}
      track={track}
      alreadyReported={alreadyReported}
      demoMode={demoMode}
      onClose={onClose}
      onReported={onReported}
    />
  );
}

function ReportSheetInner({
  track,
  alreadyReported,
  demoMode,
  onClose,
  onReported,
}: {
  track: Pick<DemoTrack, "id" | "title" | "coverSeed" | "mark">;
  alreadyReported?: boolean;
  demoMode: boolean;
  onClose: () => void;
  onReported: (trackId: string) => void;
}) {
  const { t } = useTranslation();
  const user = useEazo((s) => s.auth.user);
  const [reason, setReason] = useState<ReportReason | "">("");
  const [detail, setDetail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const { cv, mark: defaultMark } = coverVariant(track.coverSeed);
  const mark = track.mark || defaultMark;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose, submitting]);

  async function submit() {
    if (submitting) return;
    if (!reason) {
      showDemoToast(t("feed.reportNeedReason"));
      return;
    }
    if (alreadyReported) {
      onClose();
      showDemoToast(t("feed.alreadyReported"));
      return;
    }
    if (demoMode) {
      onReported(track.id);
      onClose();
      showDemoToast(t("feed.reportSubmitted"));
      return;
    }
    if (!user) {
      showDemoToast(t("report.signInFirst"));
      void auth.login().catch(() => undefined);
      return;
    }
    setSubmitting(true);
    try {
      const result = await reportTrack(track.id, {
        reason,
        detail: detail.trim() ? detail.trim() : undefined,
      });
      onReported(track.id);
      onClose();
      showDemoToast(result.duplicate ? t("feed.alreadyReported") : t("feed.reportSubmitted"));
    } catch (err) {
      if (err instanceof Error && err.message === "sign_in_required") {
        showDemoToast(t("report.signInFirst"));
        void auth.login().catch(() => undefined);
      } else {
        showDemoToast(t("report.failed"));
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <SheetPortal>
      <div
        className="sheet-layer"
        id="report-layer"
        role="dialog"
        aria-modal="true"
        aria-label={t("report.title")}
        data-el="report-sheet"
        onWheel={(e) => e.stopPropagation()}
      >
        <div className="sheet-backdrop" data-close="report" data-el="report-backdrop" onClick={onClose}></div>
        <div className="sheet">
          <div className="sheet-handle"></div>
          <div className="sheet-head">
            <h2>{t("report.title")}</h2>
            <button
              type="button"
              className="sheet-close"
              data-close="report"
              aria-label={t("feed.reportClose")}
              onClick={onClose}
            >
              ✕
            </button>
          </div>
          <div className="report-track" id="report-track">
            <div className={`cover cv-${cv}`} id="report-cover">
              <span className="cover-mark" id="report-cover-mark">{mark}</span>
            </div>
            <div><b id="report-track-title">{`《${track.title}》`}</b>{t("feed.reportHint")}</div>
          </div>
          <div className="reason-grid" id="report-reasons">
            {REPORT_REASON_VALUES.map((value) => (
              <button
                key={value}
                type="button"
                className={reason === value ? "reason-btn active" : "reason-btn"}
                data-reason={value}
                data-el={`report-reason-${value}`}
                onClick={() => setReason(value)}
              >
                {t(`report.reason.${value}`)}
              </button>
            ))}
          </div>
          <textarea
            id="report-detail"
            maxLength={500}
            placeholder={t("feed.reportPlaceholder")}
            data-el="report-detail"
            value={detail}
            onChange={(e) => setDetail(e.target.value.slice(0, 500))}
          ></textarea>
          <div className="field-head" style={{ marginTop: 4 }}>
            <span></span>
            <span id="report-count">{t("feed.reportCount", { count: detail.length })}</span>
          </div>
          <div className="sheet-actions">
            <button
              className="ghost-btn"
              data-close="report"
              type="button"
              onClick={onClose}
            >
              {t("report.cancelBtn")}
            </button>
            <button
              className="primary-btn"
              id="report-submit"
              type="button"
              data-el="report-submit"
              disabled={submitting}
              onClick={() => void submit()}
            >
              {submitting ? t("report.submitting") : t("report.submit")}
            </button>
          </div>
        </div>
      </div>
    </SheetPortal>
  );
}
