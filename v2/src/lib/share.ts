// Structural sharing (gh#395): a new answer with every part that didn't change taken from the last one, so a part's
// object is the same object while it's the same, and a memoized section that reads only it doesn't draw again.
// When nothing changed at all, the last answer itself comes back. Client-safe.

const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);

export function share<T>(prev: unknown, next: T): T {
  if (Object.is(prev, next)) return next;
  if (Array.isArray(prev) && Array.isArray(next)) {
    let same = prev.length === next.length;
    const out = next.map((v, i) => { const s = share(prev[i], v); if (s !== prev[i]) same = false; return s; });
    return (same ? prev : out) as T;
  }
  if (plain(prev) && plain(next)) {
    const pk = Object.keys(prev), nk = Object.keys(next as Record<string, unknown>);
    let same = pk.length === nk.length;
    const out: Record<string, unknown> = {};
    for (const k of nk) { const s = share(prev[k], (next as Record<string, unknown>)[k]); out[k] = s; if (s !== prev[k] || !(k in prev)) same = false; }
    return (same ? prev : out) as T;
  }
  return next;
}
