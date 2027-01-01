"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";

export interface PlayerPagerOptions {
  /** True while the player layer is open (not closing). */
  isOpen: boolean;
  /** Route is /play/... (rhythm game on top) — gestures disabled. */
  suspended: boolean;
  /** Comment sheet open — disables gestures and cancels active drag. */
  commentsOpen: boolean;
  hasPrev: boolean;
  hasNext: boolean;
  /** Ask the provider to switch to index + dir (dir: +1 next, -1 prev). */
  onSwitch: (dir: 1 | -1) => void;
  /** No neighbour in dir — toast boundary hint + nudge. */
  onBoundary: (dir: 1 | -1) => void;
}

interface DragState {
  active: boolean;
  pointerId: number | null;
  startX: number;
  startY: number;
  lastY: number;
  lastT: number;
  velocity: number;
  axis: "h" | "v" | null;
  offset: number;
  captured: boolean;
}

interface WheelState {
  accum: number;
  resetTimer: number;
  lockUntil: number;
}

function prefersReducedMotion(): boolean {
  return Boolean(
    typeof window !== "undefined" && window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function overlayBlocked(suspended: boolean): boolean {
  for (const id of ["report-layer", "filter-layer", "comment-layer"]) {
    const el = document.getElementById(id);
    if (el && !el.hidden) return true;
  }
  if (suspended) return true;
  const game = (window as unknown as { NeonGame?: { isOpen?: () => boolean } }).NeonGame;
  if (game && typeof game.isOpen === "function" && game.isOpen()) return true;
  return false;
}

/**
 * Reference vertical pager gesture controller (pointer drag + wheel + click suppression),
 * mirroring cancelPagerMotion / snapPagerBack / pagerNudge / completePagerSwipe / pagerStep.
 */
export function usePlayerPager(
  opts: PlayerPagerOptions,
  pagerRef: RefObject<HTMLDivElement | null>,
  trackRef: RefObject<HTMLDivElement | null>
) {
  const latest = useRef(opts);
  useEffect(() => {
    latest.current = opts;
  });

  // The overlay content is portaled into `.phone` one tick after mount (SheetPortal), so the pager
  // node does not exist yet when mount effects run. Track the node via a callback ref + state so the
  // non-passive wheel listener attaches to the real element once it is committed.
  const [pagerEl, setPagerEl] = useState<HTMLDivElement | null>(null);
  const attachPager = useCallback(
    (el: HTMLDivElement | null) => {
      pagerRef.current = el;
      setPagerEl(el);
    },
    [pagerRef]
  );

  const timerRef = useRef(0);
  const busyRef = useRef(false);
  const suppressClickUntilRef = useRef(0);
  const wheelRef = useRef<WheelState>({ accum: 0, resetTimer: 0, lockUntil: 0 });
  const dragRef = useRef<DragState>({
    active: false,
    pointerId: null,
    startX: 0,
    startY: 0,
    lastY: 0,
    lastT: 0,
    velocity: 0,
    axis: null,
    offset: 0,
    captured: false,
  });

  const setTransform = useCallback((offset: number, animate: boolean) => {
    const tr = trackRef.current;
    if (!tr) return;
    tr.style.transition = animate ? "transform .26s cubic-bezier(.22,.8,.25,1)" : "none";
    tr.style.transform = `translate3d(0,${Math.round(offset * 100) / 100}px,0)`;
  }, [trackRef]);

  const hasNeighbor = useCallback((dir: number): boolean => {
    return dir < 0 ? latest.current.hasPrev : latest.current.hasNext;
  }, []);

  const cancelDrag = useCallback(() => {
    const d = dragRef.current;
    if (d.captured && d.pointerId !== null) {
      const p = pagerRef.current;
      if (p) {
        try {
          p.releasePointerCapture(d.pointerId);
        } catch {
          /* ignore */
        }
      }
    }
    d.active = false;
    d.pointerId = null;
    d.axis = null;
    d.captured = false;
    d.offset = 0;
    d.velocity = 0;
  }, [pagerRef]);

  const cancelMotion = useCallback(() => {
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = 0;
    }
    busyRef.current = false;
    cancelDrag();
    setTransform(0, false);
  }, [cancelDrag, setTransform]);

  const snapBack = useCallback(() => {
    busyRef.current = true;
    setTransform(0, true);
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(
      () => {
        timerRef.current = 0;
        busyRef.current = false;
        setTransform(0, false);
      },
      prefersReducedMotion() ? 0 : 270
    );
  }, [setTransform]);

  const nudge = useCallback(
    (dir: number) => {
      if (busyRef.current) return;
      const h = pagerRef.current ? pagerRef.current.clientHeight : 0;
      const d = dir > 0 ? -Math.min(30, h * 0.05) : Math.min(30, h * 0.05);
      busyRef.current = true;
      setTransform(d, true);
      if (timerRef.current) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        setTransform(0, true);
        timerRef.current = window.setTimeout(() => {
          timerRef.current = 0;
          busyRef.current = false;
          setTransform(0, false);
        }, 240);
      }, 130);
    },
    [pagerRef, setTransform]
  );

  const completeSwipe = useCallback(
    (dir: 1 | -1) => {
      if (busyRef.current) return;
      if (!hasNeighbor(dir)) return;
      const h = pagerRef.current ? pagerRef.current.clientHeight : 0;
      suppressClickUntilRef.current = performance.now() + 320;
      busyRef.current = true;
      if (timerRef.current) {
        window.clearTimeout(timerRef.current);
        timerRef.current = 0;
      }
      if (prefersReducedMotion()) {
        setTransform(0, false);
        latest.current.onSwitch(dir);
        busyRef.current = false;
        return;
      }
      setTransform(dir > 0 ? -h : h, true);
      timerRef.current = window.setTimeout(() => {
        timerRef.current = 0;
        setTransform(0, false);
        latest.current.onSwitch(dir);
        busyRef.current = false;
      }, 260);
    },
    [hasNeighbor, pagerRef, setTransform]
  );

  const step = useCallback(
    (dir: 1 | -1) => {
      if (busyRef.current) return;
      if (!hasNeighbor(dir)) {
        latest.current.onBoundary(dir);
        nudge(dir);
        return;
      }
      completeSwipe(dir);
    },
    [completeSwipe, hasNeighbor, nudge]
  );

  const blocked = useCallback((): boolean => {
    return latest.current.commentsOpen || overlayBlocked(latest.current.suspended);
  }, []);

  const onPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      const cur = latest.current;
      if (!cur.isOpen || busyRef.current || blocked()) return;
      const layer = document.getElementById("player-layer");
      if (!layer || layer.classList.contains("closing")) return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      const target = e.target as Element | null;
      if (target && target.closest("button, a, input, textarea, select, label, [data-no-swipe]")) return;
      const d = dragRef.current;
      d.active = true;
      d.pointerId = e.pointerId;
      d.startX = e.clientX;
      d.startY = e.clientY;
      d.lastY = e.clientY;
      d.lastT = performance.now();
      d.velocity = 0;
      d.axis = null;
      d.offset = 0;
      d.captured = false;
    },
    [blocked]
  );

  const onPointerMove = useCallback(
    (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d.active || e.pointerId !== d.pointerId) return;
      if (blocked()) {
        cancelDrag();
        return;
      }
      const dx = e.clientX - d.startX;
      const dy = e.clientY - d.startY;
      if (!d.axis) {
        if (Math.abs(dx) < 7 && Math.abs(dy) < 7) return;
        if (Math.abs(dx) > Math.abs(dy)) {
          d.axis = "h";
          return;
        }
        d.axis = "v";
        const p = pagerRef.current;
        if (p && !d.captured) {
          try {
            p.setPointerCapture(e.pointerId);
            d.captured = true;
          } catch {
            /* ignore */
          }
        }
      }
      if (d.axis !== "v") return;
      if (e.cancelable) e.preventDefault();
      const now = performance.now();
      const dt = Math.max(1, now - d.lastT);
      d.velocity = (e.clientY - d.lastY) / dt;
      d.lastY = e.clientY;
      d.lastT = now;
      let raw = e.clientY - d.startY;
      const h = pagerRef.current ? pagerRef.current.clientHeight : 1;
      if (raw < 0 && !hasNeighbor(1)) raw = Math.max(-64, raw * 0.22);
      else if (raw > 0 && !hasNeighbor(-1)) raw = Math.min(64, raw * 0.22);
      else raw = Math.max(-h * 0.96, Math.min(h * 0.96, raw));
      d.offset = raw;
      setTransform(raw, false);
    },
    [blocked, cancelDrag, hasNeighbor, pagerRef, setTransform]
  );

  const onPointerUp = useCallback(
    (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d.active || e.pointerId !== d.pointerId) return;
      const axis = d.axis;
      const offset = d.offset;
      const velocity = d.velocity;
      const pointerId = d.pointerId;
      const captured = d.captured;
      d.active = false;
      d.pointerId = null;
      d.axis = null;
      d.captured = false;
      d.offset = 0;
      if (captured && pointerId !== null) {
        const p = pagerRef.current;
        if (p) {
          try {
            p.releasePointerCapture(pointerId);
          } catch {
            /* ignore */
          }
        }
      }
      if (axis !== "v") return;
      suppressClickUntilRef.current = performance.now() + 260;
      if (busyRef.current) return;
      const dir: 1 | -1 | 0 = offset < 0 ? 1 : offset > 0 ? -1 : 0;
      const h = pagerRef.current ? pagerRef.current.clientHeight : 1;
      const distThreshold = Math.min(120, Math.max(56, h * 0.16));
      const velThreshold = 0.3;
      if (!dir) {
        snapBack();
        return;
      }
      const flick = dir > 0 ? velocity < -velThreshold : velocity > velThreshold;
      const far = Math.abs(offset) >= distThreshold;
      if (!hasNeighbor(dir)) {
        if (Math.abs(offset) > 16 || Math.abs(velocity) > 0.22) latest.current.onBoundary(dir);
        snapBack();
        return;
      }
      if (far || flick) completeSwipe(dir);
      else snapBack();
    },
    [completeSwipe, hasNeighbor, pagerRef, snapBack]
  );

  const onPointerCancel = useCallback(
    (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d.active || e.pointerId !== d.pointerId) return;
      cancelDrag();
      if (!busyRef.current) snapBack();
    },
    [cancelDrag, snapBack]
  );

  const onWheel = useCallback(
    (e: WheelEvent) => {
      const cur = latest.current;
      if (!cur.isOpen || blocked()) return;
      if (Math.abs(e.deltaY) < Math.abs(e.deltaX)) return;
      e.preventDefault();
      if (busyRef.current) return;
      const now = performance.now();
      const w = wheelRef.current;
      if (now < w.lockUntil) return;
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      w.accum += dy;
      if (w.resetTimer) window.clearTimeout(w.resetTimer);
      w.resetTimer = window.setTimeout(() => {
        w.accum = 0;
        w.resetTimer = 0;
      }, 160);
      if (Math.abs(w.accum) < 32) return;
      const dir: 1 | -1 = w.accum > 0 ? 1 : -1;
      w.accum = 0;
      w.lockUntil = now + 520;
      step(dir);
    },
    [blocked, step]
  );

  // Reset pager motion + wheel state whenever a new track becomes current (switchPlayerToIndex / open).
  const clearWheel = useCallback(() => {
    const w = wheelRef.current;
    if (w.resetTimer) {
      window.clearTimeout(w.resetTimer);
      w.resetTimer = 0;
    }
    w.accum = 0;
    w.lockUntil = 0;
  }, []);

  // Window listeners for drag tracking; pager wheel listener needs passive:false.
  useEffect(() => {
    window.addEventListener("pointermove", onPointerMove, { passive: false });
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
    };
  }, [onPointerMove, onPointerUp, onPointerCancel]);

  useEffect(() => {
    if (!pagerEl) return;
    pagerEl.addEventListener("wheel", onWheel, { passive: false });
    return () => pagerEl.removeEventListener("wheel", onWheel);
  }, [onWheel, pagerEl]);

  // Cancel an active drag the moment an overlay opens (comment sheet) — openComments() calls cancelPagerDrag().
  useEffect(() => {
    if (opts.commentsOpen) cancelDrag();
  }, [opts.commentsOpen, cancelDrag]);

  // Cleanup timers on unmount.
  useEffect(
    () => () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
      timerRef.current = 0;
      const w = wheelRef.current;
      if (w.resetTimer) window.clearTimeout(w.resetTimer);
      w.resetTimer = 0;
      cancelDrag();
    },
    [cancelDrag]
  );

  const shouldSuppressClick = useCallback(() => performance.now() < suppressClickUntilRef.current, []);

  return {
    onPointerDown,
    attachPager,
    setTransform,
    cancelMotion,
    cancelDrag,
    clearWheel,
    shouldSuppressClick,
  };
}
