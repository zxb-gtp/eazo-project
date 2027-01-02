"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { SheetPortal } from "@/components/layout/sheet-portal";
import { fetchTracksPage } from "@/lib/api/tracks";
import {
  DEFAULT_FILTERS,
  filterDemoTracks,
  type DemoTrack,
  type FeedFilterState,
  type FeedSort,
  type FilterBucket,
} from "@/lib/tracks/demo-track";
import type { GenreFilter, MoodFilter, PlayFilter, VocalFilter } from "@/lib/tracks/genre-mood";
import {
  GENRE_LABEL_KEYS,
  MOOD_LABEL_KEYS,
  PLAY_LABEL_KEYS,
  VOCAL_LABEL_KEYS,
  toFeedApiFilters,
} from "@/lib/community/feed-filter-options";

interface FeedFilterSheetProps {
  open: boolean;
  filters: FeedFilterState;
  query: string;
  sort: FeedSort;
  tracks: readonly DemoTrack[];
  onApply: (next: FeedFilterState) => void;
  onClose: () => void;
}

interface PillOption<T extends string> {
  value: T;
  label: string;
}

function FilterPillGroup<T extends string>(props: {
  label: string;
  hint?: string;
  value: T;
  options: readonly PillOption<T>[];
  onSelect: (v: T) => void;
  id?: string;
  groupEl: string;
  dataPrefix: string;
  groupStyle?: CSSProperties;
}) {
  const { label, hint, value, options, onSelect, id, groupEl, dataPrefix, groupStyle } = props;
  return (
    <div className="filter-group" style={groupStyle}>
      <label>
        {label}
        {hint ? (
          <>
            {" "}
            <small>{hint}</small>
          </>
        ) : null}
      </label>
      <div className="opt-pills" id={id} data-el={groupEl}>
        {options.map((opt) => (
          <button
            key={opt.value}
            type="button"
            data-value={opt.value}
            data-el={`${dataPrefix}-${opt.value}`}
            className={value === opt.value ? "active" : undefined}
            aria-pressed={value === opt.value ? "true" : "false"}
            onClick={() => onSelect(opt.value)}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function FeedFilterSheet(props: FeedFilterSheetProps) {
  if (!props.open) return null;
  return <FilterSheetInner {...props} />;
}

function FilterSheetInner({ filters, query, sort, tracks, onApply, onClose }: FeedFilterSheetProps) {
  const { t } = useTranslation();
  const [pending, setPending] = useState<FeedFilterState>(() => ({ ...filters }));
  const [serverCount, setServerCount] = useState<number | null>(null);
  const countSeqRef = useRef(0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Debounced server-side match count so Apply button reflects total matches across ALL pages, not just loaded ones.
  useEffect(() => {
    const seq = ++countSeqRef.current;
    const timer = window.setTimeout(() => {
      void fetchTracksPage({
        filters: toFeedApiFilters(pending, sort, query),
        limit: 1,
        cursor: null,
      })
        .then((res) => {
          if (seq === countSeqRef.current) setServerCount(res.total);
        })
        .catch(() => {
          if (seq === countSeqRef.current) setServerCount(null);
        });
    }, 160);
    return () => window.clearTimeout(timer);
  }, [pending, sort, query]);

  const localFallback = filterDemoTracks(tracks, pending, query, sort).length;
  const matchCount = serverCount ?? localFallback;
  const isPure = (pending.play ?? "all") === "pure";

  const allLabel = t("feed.filterAll");
  const toPills = <T extends string>(dict: Record<T, string>, values: readonly T[]): PillOption<T>[] =>
    values.map((value) => ({ value, label: value === "all" ? allLabel : t(dict[value]) }));

  const modeOptions: PillOption<FeedFilterState["mode"]>[] = [
    { value: "all", label: allLabel },
    { value: "lane", label: t("feed.modeLane") },
    { value: "trackless", label: t("feed.modeTrackless") },
    { value: "ring", label: t("feed.modeRing") },
  ];
  const diffOptions: PillOption<FilterBucket>[] = [
    { value: "all", label: allLabel },
    { value: "low", label: t("feed.filterDiffLow") },
    { value: "mid", label: t("feed.filterDiffMid") },
    { value: "high", label: t("feed.filterDiffHigh") },
  ];
  const bpmOptions: PillOption<FilterBucket>[] = [
    { value: "all", label: allLabel },
    { value: "low", label: t("feed.filterBpmLow") },
    { value: "mid", label: t("feed.filterBpmMid") },
    { value: "high", label: t("feed.filterBpmHigh") },
  ];

  const genreOptions = toPills(GENRE_LABEL_KEYS, [
    "all", "rock", "guofeng", "electronic", "pop", "hiphop", "rnb", "folk", "jazz", "lofi", "light",
  ] as GenreFilter[]);
  const vocalOptions = toPills(VOCAL_LABEL_KEYS, ["all", "vocal", "instrumental"] as VocalFilter[]);
  const moodOptions = toPills(MOOD_LABEL_KEYS, [
    "all", "hotblood", "heal", "emo", "rain", "retro", "romance",
  ] as MoodFilter[]);
  const playOptions = toPills(PLAY_LABEL_KEYS, ["all", "playable", "pure"] as PlayFilter[]);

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
        <div className="sheet filter-sheet">
          <div className="sheet-handle"></div>
          <div className="sheet-head" style={{ marginBottom: 10 }}>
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

          <div className="filter-sheet-body" id="filter-sheet-body" data-el="feed-filter-sheet-body">
            <FilterPillGroup
              label={t("feed.filterGenre")}
              hint={t("feed.filterGenreHint")}
              value={pending.genre ?? "all"}
              options={genreOptions}
              onSelect={(genre) => setPending((p) => ({ ...p, genre }))}
              id="filter-genre"
              groupEl="feed-filter-group-genre"
              dataPrefix="feed-filter-genre"
            />
            <FilterPillGroup
              label={t("feed.filterVocals")}
              hint={t("feed.filterVocalsHint")}
              value={pending.vocals ?? "all"}
              options={vocalOptions}
              onSelect={(vocals) => setPending((p) => ({ ...p, vocals }))}
              id="filter-vocals"
              groupEl="feed-filter-group-vocals"
              dataPrefix="feed-filter-vocals"
            />
            <FilterPillGroup
              label={t("feed.filterMood")}
              value={pending.mood ?? "all"}
              options={moodOptions}
              onSelect={(mood) => setPending((p) => ({ ...p, mood }))}
              id="filter-mood"
              groupEl="feed-filter-group-mood"
              dataPrefix="feed-filter-mood"
            />
            <FilterPillGroup
              label={t("feed.filterPlay")}
              value={pending.play ?? "all"}
              options={playOptions}
              onSelect={(play) => setPending((p) => ({ ...p, play }))}
              id="filter-play"
              groupEl="feed-filter-group-play"
              dataPrefix="feed-filter-play"
            />

            <div id="filter-chart-params" hidden={isPure} data-el="feed-filter-chart-params">
              <FilterPillGroup
                label={t("feed.filterGroupMode")}
                hint={t("feed.filterGroupModeHint")}
                value={pending.mode}
                options={modeOptions}
                onSelect={(mode) => setPending((p) => ({ ...p, mode }))}
                id="filter-mode"
                groupEl="feed-filter-group-mode"
                dataPrefix="feed-filter-mode"
              />
              <FilterPillGroup
                label={t("feed.filterGroupDiff")}
                hint={t("feed.filterGroupDiffHint")}
                value={pending.difficulty}
                options={diffOptions}
                onSelect={(difficulty) => setPending((p) => ({ ...p, difficulty }))}
                id="filter-difficulty"
                groupEl="feed-filter-group-difficulty"
                dataPrefix="feed-filter-difficulty"
              />
            </div>

            <p className="filter-pure-note" id="filter-pure-note" hidden={!isPure}>
              {t("feed.filterPureNote")}
            </p>

            <FilterPillGroup
              label={t("feed.filterGroupBpm")}
              value={pending.bpm}
              options={bpmOptions}
              onSelect={(bpm) => setPending((p) => ({ ...p, bpm }))}
              id="filter-bpm"
              groupEl="feed-filter-group-bpm"
              dataPrefix="feed-filter-bpm"
              groupStyle={{ marginBottom: 2 }}
            />
          </div>

          <div className="sheet-actions filter-sheet-footer">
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
              disabled={matchCount === 0}
              onClick={() => onApply({ ...pending })}
            >
              {matchCount > 0 ? t("feed.filterApplyCount", { count: matchCount }) : t("feed.filterApplyNone")}
            </button>
          </div>
        </div>
      </div>
    </SheetPortal>
  );
}
