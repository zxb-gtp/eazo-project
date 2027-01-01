"use client";

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { SheetPortal } from "@/components/layout/sheet-portal";
import {
  DEFAULT_FILTERS,
  filterDemoTracks,
  type DemoTrack,
  type FeedFilterState,
  type FeedSort,
  type FilterBucket,
} from "@/lib/tracks/demo-track";

interface FeedFilterSheetProps {
  open: boolean;
  filters: FeedFilterState;
  query: string;
  sort: FeedSort;
  tracks: readonly DemoTrack[];
  onApply: (next: FeedFilterState) => void;
  onClose: () => void;
}

export function FeedFilterSheet(props: FeedFilterSheetProps) {
  if (!props.open) return null;
  return <FilterSheetInner {...props} />;
}

function FilterSheetInner({ filters, query, sort, tracks, onApply, onClose }: FeedFilterSheetProps) {
  const { t } = useTranslation();
  const [pending, setPending] = useState<FeedFilterState>(() => ({ ...filters }));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const matchCount = filterDemoTracks(tracks, pending, query, sort).length;

  const modeOptions: { value: FeedFilterState["mode"]; label: string }[] = [
    { value: "all", label: t("feed.filterAll") },
    { value: "lane", label: t("feed.modeLane") },
    { value: "trackless", label: t("feed.modeTrackless") },
    { value: "ring", label: t("feed.modeRing") },
  ];
  const diffOptions: { value: FilterBucket; label: string }[] = [
    { value: "all", label: t("feed.filterAll") },
    { value: "low", label: t("feed.filterDiffLow") },
    { value: "mid", label: t("feed.filterDiffMid") },
    { value: "high", label: t("feed.filterDiffHigh") },
  ];
  const bpmOptions: { value: FilterBucket; label: string }[] = [
    { value: "all", label: t("feed.filterAll") },
    { value: "low", label: t("feed.filterBpmLow") },
    { value: "mid", label: t("feed.filterBpmMid") },
    { value: "high", label: t("feed.filterBpmHigh") },
  ];

  return (
    <SheetPortal>
      <div
        className="sheet-layer"
        id="filter-layer"
        role="dialog"
        aria-modal="true"
        aria-label={t("feed.filterTitle")}
        data-el="feed-filter-sheet"
        onWheel={(e) => e.stopPropagation()}
      >
        <div className="sheet-backdrop" data-close="filter" data-el="feed-filter-backdrop" onClick={onClose}></div>
        <div className="sheet">
          <div className="sheet-handle"></div>
          <div className="sheet-head">
            <h2>{t("feed.filterTitle")}</h2>
            <button
              type="button"
              className="sheet-close"
              data-close="filter"
              data-el="feed-filter-close"
              aria-label={t("feed.filterClose")}
              onClick={onClose}
            >
              ✕
            </button>
          </div>

          <div className="filter-group">
            <label>{t("feed.filterGroupMode")}</label>
            <div className="opt-pills" id="filter-mode" data-el="feed-filter-group-mode">
              {modeOptions.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  data-value={opt.value}
                  data-el={`feed-filter-mode-${opt.value}`}
                  className={pending.mode === opt.value ? "active" : undefined}
                  onClick={() => setPending((p) => ({ ...p, mode: opt.value }))}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="filter-group">
            <label>{t("feed.filterGroupDiff")}</label>
            <div className="opt-pills" id="filter-difficulty" data-el="feed-filter-group-difficulty">
              {diffOptions.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  data-value={opt.value}
                  data-el={`feed-filter-difficulty-${opt.value}`}
                  className={pending.difficulty === opt.value ? "active" : undefined}
                  onClick={() => setPending((p) => ({ ...p, difficulty: opt.value }))}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="filter-group">
            <label>{t("feed.filterGroupBpm")}</label>
            <div className="opt-pills" id="filter-bpm" data-el="feed-filter-group-bpm">
              {bpmOptions.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  data-value={opt.value}
                  data-el={`feed-filter-bpm-${opt.value}`}
                  className={pending.bpm === opt.value ? "active" : undefined}
                  onClick={() => setPending((p) => ({ ...p, bpm: opt.value }))}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="sheet-actions">
            <button
              className="ghost-btn"
              id="filter-reset"
              type="button"
              data-el="feed-filter-sheet-reset"
              onClick={() => setPending({ ...DEFAULT_FILTERS })}
            >
              {t("feed.filterReset")}
            </button>
            <button
              className="primary-btn"
              id="filter-apply"
              type="button"
              data-el="feed-filter-apply"
              onClick={() => onApply({ ...pending })}
            >
              {t("feed.filterApplyCount", { count: matchCount })}
            </button>
          </div>
        </div>
      </div>
    </SheetPortal>
  );
}
