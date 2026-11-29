// What a page hands over to itself across the one reload an update needs (gh#189): the map's
// pan and zoom, the seat and chat that are open, the side panel, what's half-typed. Written to
// this tab's sessionStorage just before the reload and read once by the reloaded page; an old
// or foreign one is ignored, so an ordinary load still starts the way it always has.
// Client-safe: no node modules.

export const KEEP_MS = 3 * 60_000; // a hand-over older than this is from another visit
const PREFIX = "mc-keep:";
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const session = (): Store | null => { try { return window.sessionStorage; } catch { return null; } };

/** Saves `value` under `name` for the next load of `path` in this tab. False when storage refused it. */
export function keep(name: string, path: string, value: unknown, at = Date.now(), store: Store | null = session()): boolean {
  if (!store) return false;
  try { store.setItem(PREFIX + name, JSON.stringify({ at, path, value })); return true; } catch { return false; }
}

/** The hand-over for `name` on `path`, once: it's removed as it's read. */
export function take<T>(name: string, path: string, now = Date.now(), store: Store | null = session()): T | null {
  if (!store) return null;
  try {
    const raw = store.getItem(PREFIX + name);
    if (raw === null) return null;
    store.removeItem(PREFIX + name);
    const k = JSON.parse(raw) as { at?: number; path?: string; value?: T };
    if (typeof k.at !== "number" || now - k.at > KEEP_MS || now < k.at - 5000 || k.path !== path) return null;
    return k.value ?? null;
  } catch { return null; }
}

/**
 * Fired just before an update reloads the page: anything with state worth keeping writes it now.
 * A save that has to reach the server first (the doc's ink, #210) hands its promise to `wait`,
 * and the reload waits for it, up to HOLD_MS.
 */
export const BEFORE_RELOAD = "mc:before-reload";
export type BeforeReload = CustomEvent<{ wait: (p: Promise<unknown>) => void }>;
export const HOLD_MS = 2500;
/** Whether the saves handed over finished (true) or the wait ran out (false); a failed save still ends the wait. */
export const settle = (waits: Promise<unknown>[], ms = HOLD_MS): Promise<boolean> =>
  Promise.race([Promise.allSettled(waits).then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), ms))]);

/** The reload an update needs, with the view handed over first and the saves it waits on done. */
export async function reloadKeepingView() {
  const waits: Promise<unknown>[] = [];
  window.dispatchEvent(new CustomEvent(BEFORE_RELOAD, { detail: { wait: (p: Promise<unknown>) => { waits.push(p); } } }));
  const path = location.pathname + location.search;
  keep("scroll", path, { y: window.scrollY, boxes: boxesOf(document) });
  await settle(waits);
  location.reload();
}

/** Each scrolling box the page marks with data-keep-scroll="<name>" (the ticket page's tabs), and how far down it is. */
export function boxesOf(d: Pick<Document, "querySelectorAll">): Record<string, number> {
  const out: Record<string, number> = {};
  d.querySelectorAll<HTMLElement>("[data-keep-scroll]").forEach((el) => { const n = el.dataset.keepScroll; if (n && el.scrollTop > 0) out[n] = el.scrollTop; });
  return out;
}

/**
 * After a reload, the window and each marked box back where they were (pages that scroll, not the
 * map). A box's content can arrive a moment later (the plan, the loop are read after the page), so
 * each is tried again until it's tall enough, for up to 4 s, or until he scrolls it himself.
 */
export function restoreScroll() {
  const s = take<{ y: number; boxes?: Record<string, number> }>("scroll", location.pathname + location.search);
  if (!s) return;
  if (s.y > 0) requestAnimationFrame(() => window.scrollTo(0, s.y));
  const left = new Map(Object.entries(s.boxes ?? {})), until = Date.now() + 4000;
  const stop = () => left.clear();
  window.addEventListener("wheel", stop, { once: true, passive: true });
  window.addEventListener("touchstart", stop, { once: true, passive: true });
  window.addEventListener("keydown", stop, { once: true });
  const tick = () => {
    for (const [n, y] of left) {
      const el = document.querySelector<HTMLElement>(`[data-keep-scroll="${CSS.escape(n)}"]`);
      if (!el || el.scrollHeight - el.clientHeight < y) continue;
      el.scrollTop = y;
      left.delete(n);
    }
    if (left.size && Date.now() < until) window.setTimeout(tick, 150);
  };
  tick();
}
