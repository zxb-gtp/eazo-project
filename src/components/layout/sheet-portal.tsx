"use client";

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * Renders bottom sheets directly inside `.phone` (matching Demo DOM placement),
 * so position:absolute; inset:0 sheets cover status bar, app body and bottom nav
 * and inherit `.mn-root` theme variables and z-index stacking.
 */
export function SheetPortal({ children }: { children: ReactNode }) {
  const [host, setHost] = useState<HTMLElement | null>(null);

  useEffect(() => {
    const id = window.setTimeout(() => {
      const el = document.querySelector<HTMLElement>('[data-el="app-frame"]') || document.body;
      setHost(el);
    }, 0);
    return () => window.clearTimeout(id);
  }, []);

  if (!host) return null;
  return createPortal(children, host);
}
