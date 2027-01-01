import type { ReactNode } from "react";

/** Exact PLAYER_ICON SVG markup from Demo lines 1011-1017 and header icons (874, 879, 882). */

export function PlayerThumbIcon({ liked }: { liked: boolean }): ReactNode {
  return (
    <svg viewBox="0 0 24 24" fill={liked ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M7 10v11H4V10h3Zm0 0 4.2-7a1.6 1.6 0 0 1 2.8 1.4L13 10h5.2a1.8 1.8 0 0 1 1.8 2.2l-1.4 7.1a2 2 0 0 1-2 1.7H7" />
    </svg>
  );
}

export function PlayerHeartIcon({ liked }: { liked: boolean }): ReactNode {
  return (
    <svg viewBox="0 0 24 24" fill={liked ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 20.4s-7.1-4.4-8.8-8.5C1.8 8.4 3.8 5.2 6.9 5.2c1.9 0 3.4 1 4.4 2.8 1-1.8 2.5-2.8 4.4-2.8 3.1 0 5.1 3.2 3.7 6.7-1.7 4.1-8.8 8.5-8.8 8.5Z" />
    </svg>
  );
}

/** Demo ICON.playSmall (used in .player-rec-play badge). */
export function PlayerRecPlayIcon(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M8 5v14l11-7Z" />
    </svg>
  );
}

export function PlayerCommentIcon(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 11.5a7.8 7.8 0 0 1-8 7.6c-1.3 0-2.6-.3-3.7-.9L4 20l1.3-4A7.4 7.4 0 0 1 4.4 11.5 7.8 7.8 0 0 1 12.4 4 7.8 7.8 0 0 1 20 11.5Z" />
      <circle cx="9" cy="11.5" r=".8" fill="currentColor" />
      <circle cx="12.4" cy="11.5" r=".8" fill="currentColor" />
      <circle cx="15.8" cy="11.5" r=".8" fill="currentColor" />
    </svg>
  );
}

export function PlayerShareIcon(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M13.5 5.1v3.7C8.6 9.1 5.5 12 4.5 17c2.4-3 5.4-4.3 9-4.3v3.6l6.4-5.6-6.4-5.6Z" />
    </svg>
  );
}

export function PlayerPlayGlyph(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M8 5.2v13.6a.8.8 0 0 0 1.22.68l10.8-6.8a.8.8 0 0 0 0-1.36L9.22 4.52A.8.8 0 0 0 8 5.2Z" />
    </svg>
  );
}

export function PlayerPauseGlyph(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <rect x="6.5" y="5" width="3.8" height="14" rx="1.2" />
      <rect x="13.7" y="5" width="3.8" height="14" rx="1.2" />
    </svg>
  );
}

export function PlayerMenuGlyph(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
      <path d="M4 6h16M4 12h16M4 18h16" />
    </svg>
  );
}

export function PlayerCoinGlyph(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2.6l2.7 5.5 6.1.9-4.4 4.3 1 6-5.4-2.8L6.6 19.3l1-6-4.4-4.3 6.1-.9L12 2.6z" />
    </svg>
  );
}

export function PlayerSearchGlyph(): ReactNode {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.6-3.6" />
    </svg>
  );
}
