// The Stream Deck bus. A key press arrives as a request from the deck and goes to
// one Mission Control window: the one you used last (focused, clicked, or brought
// to the front). Every window used to hear every press, and each acted on its own
// selector, so one OK clicked a different card in each window and the last focus
// request won: a ticket's terminal would jump to another ticket's. Held on
// globalThis so dev reloads of this module keep the same windows. Server-only.
export const PAD_KEYS = ["up", "down", "left", "right", "select", "back", "star", "digest", "view", "note", "notes", "multi", "cell_above", "cell_below", "delete", "to_standup"] as const;
export type PadKey = (typeof PAD_KEYS)[number];
type Listener = (key: PadKey, id: string) => void;
type Win = { fn: Listener; joined: number };
const g = globalThis as unknown as { __padWins?: Map<string, Win>; __padActive?: { id: string | null } };
const wins = (g.__padWins ??= new Map());
const active = (g.__padActive ??= { id: null });

export function listen(win: string, fn: Listener) {
  wins.set(win, { fn, joined: Date.now() });
  if (!active.id || !wins.has(active.id)) active.id = win;
  return () => { if (wins.get(win)?.fn === fn) wins.delete(win); if (active.id === win) active.id = [...wins.entries()].sort((a, b) => b[1].joined - a[1].joined)[0]?.[0] ?? null; };
}
// A window says "I'm the one in use" when you focus or click it.
export function claimWindow(win: string) { if (wins.has(win)) active.id = win; return active.id === win; }
export function activeWindow() { return active.id; }

let seq = 0;
const claimed = new Set<string>();
export function press(key: PadKey) {
  const id = `${Date.now().toString(36)}-${++seq}`;
  const w = active.id ? wins.get(active.id) : undefined;
  if (w) { w.fn(key, id); return 1; }
  return 0;
}
// Kept for writes that must happen once per press, whatever reaches the server.
export function claim(id: string) { if (claimed.has(id)) return false; claimed.add(id); if (claimed.size > 200) claimed.delete(claimed.values().next().value!); return true; }
