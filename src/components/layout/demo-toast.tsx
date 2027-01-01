"use client";

import { useEffect, useState } from "react";

type Listener = (message: string) => void;
const listeners = new Set<Listener>();

/** Shows the Demo-style pill toast inside `.phone` (2.3s auto dismiss). */
export function showDemoToast(message: string): void {
  listeners.forEach((fn) => fn(message));
}

export function DemoToast() {
  const [state, setState] = useState<{ text: string; show: boolean; top: boolean }>({ text: "", show: false, top: false });

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onMsg: Listener = (message) => {
      const cl = document.getElementById("comment-layer");
      const top = Boolean(cl && !cl.hidden);
      setState({ text: message, show: true, top });
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setState((s) => ({ ...s, show: false })), 2300);
    };
    listeners.add(onMsg);
    return () => {
      listeners.delete(onMsg);
      if (timer) clearTimeout(timer);
    };
  }, []);

  return (
    <div
      className={`toast${state.top ? " top" : ""}${state.show ? " show" : ""}`}
      id="toast"
      role="status"
      aria-live="polite"
      data-el="toast"
    >
      {state.text}
    </div>
  );
}
