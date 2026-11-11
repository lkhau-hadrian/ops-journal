// A long chat in pages of exchanges (gh#84). An exchange = one message from you and
// everything the agent said until your next one; anything said before your first message
// belongs to the first exchange. Pure, so the session route and its test share it.

type T = { id: string; role: "user" | "assistant" };

/** The start of each exchange in `turns`, as indices; the first is always 0. */
function starts(turns: T[]): number[] {
  const out = [0];
  turns.forEach((t, i) => { if (i > 0 && t.role === "user") out.push(i); });
  return out;
}

/** The last `n` exchanges of `turns`, and whether anything comes before them. */
export function lastExchanges<X extends T>(turns: X[], n: number): { turns: X[]; more: boolean } {
  const s = starts(turns);
  const from = s.length > n ? s[s.length - n] : 0;
  return { turns: turns.slice(from), more: from > 0 };
}

/** The `n` exchanges before the turn `id` (the page above the one on screen); null if `id` isn't there. */
export function exchangesBefore<X extends T>(turns: X[], id: string, n: number): { turns: X[]; more: boolean } | null {
  const i = turns.findIndex((t) => t.id === id);
  return i < 0 ? null : lastExchanges(turns.slice(0, i), n);
}

/** The turn `id` and everything after it: the newest turn on screen may have grown since it
 *  was read, so it comes back too. Null if `id` isn't there (a prompt sent twice collapses
 *  into its later copy, which has a new id): the caller starts over from the last page. */
export function turnsFrom<X extends T>(turns: X[], id: string): X[] | null {
  const i = turns.findIndex((t) => t.id === id);
  return i < 0 ? null : turns.slice(i);
}

/** `prev` with `tail` (the answer to ?after=) laid over its end. Turns that didn't change
 *  keep their object, and nothing new returns `prev` itself, so a quiet poll redraws nothing. */
export function mergeTail<X extends T>(prev: X[], tail: X[]): X[] {
  if (!tail.length) return prev;
  const at = prev.findLastIndex((t) => t.id === tail[0].id);
  const base = at < 0 ? prev.length : at;
  const next = tail.map((t, k) => { const old = prev[base + k]; return old?.id === t.id && JSON.stringify(old) === JSON.stringify(t) ? old : t; });
  return base + next.length === prev.length && next.every((t, k) => t === prev[base + k]) ? prev : [...prev.slice(0, base), ...next];
}
