"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { FeedFilters, ModeFilter, RangeKey } from "@/lib/community/filter-tracks";

export interface FeedFiltersPanelProps {
  mode: ModeFilter;
  difficulty: RangeKey;
  bpm: RangeKey;
  onChange: (patch: Partial<FeedFilters>) => void;
  onReset: () => void;
}

const BRAND_GRADIENT = "var(--grad)";

interface ChipOption<T extends string> {
  value: T;
  labelKey: string;
}

const MODE_OPTIONS: ChipOption<ModeFilter>[] = [
  { value: "all", labelKey: "feed.modeAll" },
  { value: "lane", labelKey: "feed.modeLane" },
  { value: "trackless", labelKey: "feed.modeTrackless" },
  { value: "ring", labelKey: "feed.modeRing" },
];

const DIFFICULTY_OPTIONS: ChipOption<RangeKey>[] = [
  { value: "all", labelKey: "feed.difficultyAll" },
  { value: "low", labelKey: "feed.difficultyLow" },
  { value: "mid", labelKey: "feed.difficultyMid" },
  { value: "high", labelKey: "feed.difficultyHigh" },
];

const BPM_OPTIONS: ChipOption<RangeKey>[] = [
  { value: "all", labelKey: "feed.bpmAll" },
  { value: "low", labelKey: "feed.bpmLow" },
  { value: "mid", labelKey: "feed.bpmMid" },
  { value: "high", labelKey: "feed.bpmHigh" },
];

function FilterIcon() {
  return (
    <svg
      className="h-3.5 w-3.5 shrink-0"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M4 6h16M7 12h10M10 18h4" />
    </svg>
  );
}

function ChevronIcon({ open }: { open: boolean }) {
  return (
    <svg
      className="h-3 w-3 shrink-0 transition-transform"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ transform: open ? "rotate(180deg)" : "none" }}
      aria-hidden="true"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

interface ChipGroupProps<T extends string> {
  label: string;
  options: readonly ChipOption<T>[];
  value: T;
  onSelect: (value: T) => void;
}

/** 一组横向排列的筛选 chips，永不换行。 */
function ChipGroup<T extends string>({
  label,
  options,
  value,
  onSelect,
}: ChipGroupProps<T>) {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-9 shrink-0 items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--chip-bg)] px-2 py-1 backdrop-blur-xl">
      <span className="mr-0.5 whitespace-nowrap text-[12px] font-semibold text-[var(--muted)]">
        {label}
      </span>
      {options.map((option) => {
        const active = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onSelect(option.value)}
            className={`flex min-h-9 items-center whitespace-nowrap rounded-full px-2.5 text-[12px] font-semibold transition-colors ${
              active ? "text-white" : "text-[var(--muted)]"
            }`}
            style={active ? { background: BRAND_GRADIENT } : undefined}
          >
            {t(option.labelKey)}
          </button>
        );
      })}
    </div>
  );
}

/** 广场筛选面板：默认收起为「筛选」chip，展开后单行横向滚动三组 chips。 */
export function FeedFiltersPanel({
  mode,
  difficulty,
  bpm,
  onChange,
  onReset,
}: FeedFiltersPanelProps) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const active = mode !== "all" || difficulty !== "all" || bpm !== "all";

  return (
    <div className="pointer-events-auto flex flex-col gap-2" data-el="feed-filters">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
        className={`flex min-h-11 w-fit items-center gap-1.5 rounded-full border px-4 text-[12px] font-bold backdrop-blur-xl ${
          active
            ? "border-[var(--primary)] bg-[rgba(230,0,18,.12)] text-[var(--primary)]"
            : "border-[var(--line)] bg-[var(--chip-bg)] text-[var(--ink)]"
        }`}
        data-el="feed-filter-toggle"
      >
        <FilterIcon />
        {active ? t("feed.filterActive") : t("feed.filterToggle")}
        <ChevronIcon open={expanded} />
      </button>

      {expanded && (
        <div
          className="scrollbar-none scroll-edge-fade flex max-h-[132px] items-center gap-2 overflow-x-auto overflow-y-hidden pb-1"
          data-el="feed-filter-chips"
        >
          <ChipGroup
            label={t("feed.modeLabel")}
            options={MODE_OPTIONS}
            value={mode}
            onSelect={(value) => onChange({ mode: value })}
          />
          <ChipGroup
            label={t("feed.difficultyLabel")}
            options={DIFFICULTY_OPTIONS}
            value={difficulty}
            onSelect={(value) => onChange({ difficulty: value })}
          />
          <ChipGroup
            label={t("feed.bpmLabel")}
            options={BPM_OPTIONS}
            value={bpm}
            onSelect={(value) => onChange({ bpm: value })}
          />
          <button
            type="button"
            onClick={onReset}
            className="flex min-h-9 shrink-0 items-center whitespace-nowrap rounded-full border border-[var(--line)] bg-[var(--chip-bg)] px-3 text-[12px] font-semibold text-[var(--muted)] backdrop-blur-xl"
            data-el="feed-filter-reset"
          >
            {t("feed.reset")}
          </button>
        </div>
      )}
    </div>
  );
}
