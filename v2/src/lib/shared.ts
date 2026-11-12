// One answer for everyone asking at once (gh#89). The flow map polls every few seconds from
// every open tab; building its picture reads every ticket and every live session, so each
// request building its own piled up (26–59 s answers, next-server at 94% CPU) and a chat
// clicked on the map waited behind them. Here a key is built at most once per `ttlMs`: a
// request in that window gets the last answer, and one that arrives while a build is running
// waits on that build instead of starting another. A failed build is forgotten, so the next
// request tries again. Kept on globalThis so every route module in the server shares it.
type Entry<T> = { at: number; value: Promise<T>; done: boolean };
const g = globalThis as unknown as { __mcShared?: Map<string, Entry<unknown>> };

export function shared<T>(key: string, ttlMs: number, build: () => T | Promise<T>, now = Date.now): Promise<T> {
  const all = (g.__mcShared ??= new Map());
  const hit = all.get(key) as Entry<T> | undefined;
  if (hit && (!hit.done || now() - hit.at < ttlMs)) return hit.value;
  // Old answers for other keys (a range nobody's looking at any more) don't stay around.
  for (const [k, e] of all) if (e.done && now() - e.at >= ttlMs) all.delete(k);
  const e: Entry<T> = { at: now(), done: false, value: Promise.resolve() as Promise<T> };
  e.value = (async () => build())().then(
    (v) => { e.done = true; e.at = now(); return v; },
    (err) => { if (all.get(key) === e) all.delete(key); throw err; },
  );
  all.set(key, e);
  return e.value;
}

/**
 * The last answer at once, refreshed behind it (gh#89). The map's Jira reads (the boards, the
 * sub-tasks) are cached for a minute where they live, and the request that found them expired
 * waited on Jira: one map build a minute took 16 s. Here only the very first call waits; after
 * that a call older than `ttlMs` gets the last answer and starts one refresh in the background,
 * which the next call gets. A failed refresh keeps the last answer.
 */
type Kept<T> = { at: number; value: T | undefined; has: boolean; running: Promise<T> | null };
const k = globalThis as unknown as { __mcKept?: Map<string, Kept<unknown>> };

export function kept<T>(key: string, ttlMs: number, build: () => T | Promise<T>, now = Date.now): Promise<T> {
  const all = (k.__mcKept ??= new Map());
  // A key nobody has asked for in a while (sub-tasks of a set of tickets that has changed) goes.
  for (const [x, o] of all) if (x !== key && !o.running && now() - o.at > 60 * ttlMs) all.delete(x);
  const e = (all.get(key) ?? all.set(key, { at: 0, value: undefined, has: false, running: null }).get(key)!) as Kept<T>;
  if (e.has && now() - e.at < ttlMs) return Promise.resolve(e.value as T);
  e.running ??= (async () => build())().then(
    (v) => { e.value = v; e.has = true; e.at = now(); return v; },
    (err) => { if (!e.has) throw err; return e.value as T; },
  ).finally(() => { e.running = null; });
  return e.has ? Promise.resolve(e.value as T) : e.running;
}

/** Forget every answer (tests). */
export const forgetShared = () => { g.__mcShared?.clear(); k.__mcKept?.clear(); };
