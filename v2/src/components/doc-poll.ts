"use client";
// The doc's stamp, polled (#205, F3): every 4 s while the tab is visible, the flow map's way (the
// next ask goes after the last answer; a hidden tab doesn't ask; back on the tab, it asks now).
// A failed ask (an app swap, #189) backs off from 300 ms to 8 s, as the terminal pane does, and
// never reloads the page. `on` hears each stamp and what changed since the one before.
import { useEffect, useRef } from "react";
import { POLL_MS, stampChange, type DocStamp, type StampChange } from "@v2/lib/doc-stamp";
import { backoff } from "@v2/lib/term-pane";

export function useDocStamp(base: string, on: (st: DocStamp, ch: StampChange) => void) {
  const hear = useRef(on);
  useEffect(() => { hear.current = on; });
  useEffect(() => {
    let alive = true, timer = 0, asking = false, fails = 0, last: DocStamp | null = null;
    const next = (ms: number) => { if (alive) timer = window.setTimeout(tick, ms); };
    const tick = async () => {
      if (document.visibilityState !== "visible") return next(POLL_MS);
      asking = true;
      const st = await fetch(`${base}?stamp=1`, { cache: "no-store" }).then((r) => (r.ok ? (r.json() as Promise<DocStamp>) : null)).catch(() => null);
      asking = false;
      if (!alive) return;
      if (!st || typeof st.doc !== "string") return next(backoff(fails++));
      fails = 0;
      const ch = stampChange(last, st);
      last = st;
      hear.current(st, ch);
      next(POLL_MS);
    };
    const shown = () => { if (document.visibilityState === "visible" && !asking) { window.clearTimeout(timer); void tick(); } };
    document.addEventListener("visibilitychange", shown);
    next(0); // the first stamp, as the doc is read: the base the next ones are read against
    return () => { alive = false; window.clearTimeout(timer); document.removeEventListener("visibilitychange", shown); };
  }, [base]);
}
