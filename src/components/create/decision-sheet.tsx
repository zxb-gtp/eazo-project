"use client";

import { useEffect } from "react";
import { SheetPortal } from "@/components/layout/sheet-portal";

interface DecisionSheetProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}

/** Demo-styled bottom sheet used for sign-in confirmation before protected actions. */
export function DecisionSheet({
  open,
  title,
  message,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
}: DecisionSheetProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <SheetPortal>
      <div
        className="sheet-layer"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-el="decision-sheet-layer"
        onWheel={(e) => e.stopPropagation()}
      >
        <div className="sheet-backdrop" onClick={onCancel}></div>
        <div className="sheet">
          <div className="sheet-handle"></div>
          <div className="sheet-head">
            <h2>{title}</h2>
            <button type="button" className="sheet-close" aria-label={cancelLabel} onClick={onCancel}>
              ✕
            </button>
          </div>
          <p className="demo-note" style={{ marginTop: 4, fontSize: 12, lineHeight: 1.7, color: "var(--muted)" }}>
            {message}
          </p>
          <div className="sheet-actions" style={{ marginTop: 16 }}>
            <button
              type="button"
              className="ghost-btn"
              data-el="decision-sheet-cancel"
              onClick={onCancel}
            >
              {cancelLabel}
            </button>
            <button
              type="button"
              className="primary-btn"
              data-el="decision-sheet-confirm"
              onClick={onConfirm}
            >
              {confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </SheetPortal>
  );
}
