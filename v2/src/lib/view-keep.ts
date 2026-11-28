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

/** Fired just before an update reloads the page: anything with state worth keeping writes it now. */
export const BEFORE_RELOAD = "mc:before-reload";

/** The reload an update needs, with the view handed over first. */
export function reloadKeepingView() {
  window.dispatchEvent(new Event(BEFORE_RELOAD));
  keep("scroll", location.pathname + location.search, { y: window.scrollY });
  location.reload();
}

/** After a reload, the window back where it was (pages that scroll, not the map). */
export function restoreScroll() {
  const s = take<{ y: number }>("scroll", location.pathname + location.search);
  if (s && s.y > 0) requestAnimationFrame(() => window.scrollTo(0, s.y));
}
