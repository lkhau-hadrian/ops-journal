"use client";
// A JSON route, polled under its ETag (gh#395, etag.ts): each ask sends the last ETag back, and a 304 changes
// nothing, so nothing draws while nothing changed. A changed answer keeps every part that didn't change
// (share.ts), so a memoized section that reads only those doesn't draw again. `every` sets the next ask from
// the last answer; a hidden tab doesn't ask, and back on the tab it asks at once, as does `reload` (after his
// own action). A failed ask backs off from 300 ms to 8 s (term-pane.ts). The Workshop first; the map's next.
import { useCallback, useEffect, useRef, useState } from "react";
import { share } from "@v2/lib/share";
import { backoff } from "@v2/lib/term-pane";

/** The last good answer, and the last refusal since it (its status and body; status 0: no answer at all). */
export type Polled<T> = { data: T | null; fail: { status: number; body: { error?: string } & Record<string, unknown> | null } | null };

export function useCachedPoll<T>(url: string, every: (got: Polled<T>) => number): Polled<T> & { reload: () => void } {
  const [got, setGot] = useState<Polled<T>>({ data: null, fail: null });
  const next = useRef(every);
  useEffect(() => { next.current = every; });
  const now = useRef<() => void>(() => {});
  useEffect(() => {
    let alive = true, timer = 0, asking = false, again = false, fails = 0, tag: string | null = null, last: Polled<T> = { data: null, fail: null };
    const keep = (g: Polled<T>) => { const s = share(last, g); if (s !== last) { last = s; setGot(s); } };
    // An ask wanted while one is out (his action landed after it left) goes as soon as that one is back.
    const wait = (ms: number) => { window.clearTimeout(timer); if (alive) timer = window.setTimeout(tick, again ? 0 : ms); again = false; };
    const tick = async () => {
      if (document.visibilityState !== "visible") return wait(next.current(last));
      asking = true;
      const r = await fetch(url, { cache: "no-store", headers: tag ? { "If-None-Match": tag } : {} }).catch(() => null);
      const body = r && r.status !== 304 ? await r.json().catch(() => null) : null;
      asking = false;
      if (!alive) return;
      if (!r) { keep({ data: last.data, fail: { status: 0, body: null } }); return wait(backoff(fails++)); }
      fails = 0;
      if (r.status === 304) return wait(next.current(last));
      if (r.ok && body) { tag = r.headers.get("ETag"); keep({ data: body as T, fail: null }); }
      else { tag = null; keep({ data: last.data, fail: { status: r.status, body } }); }
      wait(next.current(last));
    };
    now.current = () => { if (asking) again = true; else { window.clearTimeout(timer); void tick(); } };
    const shown = () => { if (document.visibilityState === "visible") now.current(); };
    document.addEventListener("visibilitychange", shown);
    void tick();
    return () => { alive = false; window.clearTimeout(timer); document.removeEventListener("visibilitychange", shown); now.current = () => {}; };
  }, [url]);
  const reload = useCallback(() => now.current(), []);
  return { ...got, reload };
}
