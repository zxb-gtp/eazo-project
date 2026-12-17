"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { SortKey } from "@/lib/community/filter-tracks";

export interface FeedToolbarProps {
  sort: SortKey;
  keyword: string;
  onSortChange: (sort: SortKey) => void;
  onKeywordChange: (kw: string) => void;
}

const BRAND_GRADIENT = "var(--grad)";
const BRAND_GLOW = "0 0 22px rgba(230,0,18,.75), 0 0 42px rgba(255,201,64,.28)";

function SearchIcon() {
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
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.6-3.6" />
    </svg>
  );
}

function CloseIcon() {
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
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}

/** 广场顶栏：品牌 + 「最新/最热」分段 + 可展开的搜索行（受控组件）。 */
export function FeedToolbar({
  sort,
  keyword,
  onSortChange,
  onKeywordChange,
}: FeedToolbarProps) {
  const { t } = useTranslation();
  const [searchOpen, setSearchOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (searchOpen) inputRef.current?.focus();
  }, [searchOpen]);

  const closeSearch = () => {
    onKeywordChange("");
    setSearchOpen(false);
  };

  const toggleSearch = () => {
    if (searchOpen) {
      closeSearch();
      return;
    }
    setSearchOpen(true);
  };

  const sortOptions: Array<{ value: SortKey; labelKey: string }> = [
    { value: "latest", labelKey: "feed.sortLatest" },
    { value: "hot", labelKey: "feed.sortHot" },
  ];

  return (
    <div className="pointer-events-auto flex flex-col gap-2" data-el="feed-toolbar">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 text-[13px] font-extrabold uppercase tracking-[0.08em] text-[var(--ink)] neon-glow-cyan">
          <span
            className="neon-decorative h-3 w-3 rounded-full bg-[var(--primary)]"
            style={{
              boxShadow: BRAND_GLOW,
              animation: "neon-pulse 2s ease-in-out infinite",
            }}
          />
          午夜霓虹
        </div>

        <div className="flex items-center gap-1.5">
          <div
            className="flex min-h-11 items-center gap-0.5 rounded-full border border-[var(--line)] bg-[var(--chip-bg)] p-[3px] backdrop-blur-xl"
            data-el="feed-sort"
          >
            {sortOptions.map((option) => {
              const active = sort === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onSortChange(option.value)}
                  className={`flex min-h-11 items-center rounded-full px-3 text-[12px] font-bold transition-colors ${
                    active ? "text-white" : "text-[var(--muted)]"
                  }`}
                  style={active ? { background: BRAND_GRADIENT } : undefined}
                >
                  {t(option.labelKey)}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={toggleSearch}
            aria-label={searchOpen ? t("feed.searchClose") : t("feed.searchOpen")}
            className="flex h-11 w-11 items-center justify-center rounded-full border border-[var(--line)] bg-[var(--chip-bg)] text-[var(--ink)] backdrop-blur-xl"
            data-el="feed-search-toggle"
          >
            {searchOpen ? <CloseIcon /> : <SearchIcon />}
          </button>
        </div>
      </div>

      {searchOpen && (
        <div
          className="flex min-h-11 items-center gap-2 rounded-[var(--r-input)] border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 backdrop-blur-xl"
          data-el="feed-search-row"
        >
          <SearchIcon />
          <input
            ref={inputRef}
            value={keyword}
            onChange={(event) => onKeywordChange(event.target.value)}
            placeholder={t("feed.searchPlaceholder")}
            aria-label={t("feed.searchPlaceholder")}
            className="min-w-0 flex-1 bg-transparent text-[13px] text-[var(--ink)] outline-none placeholder:text-[var(--muted)] focus-visible:ring-2 focus-visible:ring-[var(--primary)]"
          />
          <button
            type="button"
            onClick={closeSearch}
            aria-label={t("feed.searchClose")}
            className="flex min-h-11 min-w-11 items-center justify-center text-[var(--muted)]"
          >
            <CloseIcon />
          </button>
        </div>
      )}
    </div>
  );
}
