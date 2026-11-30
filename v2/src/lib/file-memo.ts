// A read kept until its files change (gh#395): the answer is built again only when one of the paths' mtimes moves,
// or after `maxMs` as a backstop. A folder's mtime moves whenever a file in it is written, since every ~/.ops
// write is a temp file renamed over the old one (atomic.ts), so one stat stands for a scan of every ticket.
// Kept on globalThis, so every route module in the server shares it. The answer is shared: read it, never change it. Server only.
import fs from "node:fs";

type Entry = { sig: string; at: number; value: unknown };
const g = globalThis as unknown as { __mcFileMemo?: Map<string, Entry> };

/** Each path's mtime (or that it's missing), in one line. */
export const mtimes = (paths: string[]) => paths.map((p) => { try { return fs.statSync(p).mtimeMs; } catch { return "-"; } }).join("|");

export function byMtime<T>(name: string, paths: string[], build: () => T, o: { maxMs?: number; now?: () => number } = {}): T {
  const all = (g.__mcFileMemo ??= new Map()), now = (o.now ?? Date.now)(), sig = mtimes(paths);
  const e = all.get(name);
  if (e && e.sig === sig && now - e.at < (o.maxMs ?? 60_000)) return e.value as T;
  const value = build();
  all.set(name, { sig, at: now, value });
  return value;
}

/** Forget every kept read (tests). */
export const forgetFileMemo = () => g.__mcFileMemo?.clear();
