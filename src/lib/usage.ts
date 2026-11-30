// The route hit counter (gh#402): one line per request the v2 app serves, appended to ~/.ops/usage/YYYY-MM-DD.ndjson
// by its proxy (v2/src/proxy.ts), and `ops usage` reading those days back as counts per route. Local only: a path
// without its query, the method, the time, whether a browser or a tool asked. A write never blocks or fails a
// request: it is queued, and any error is dropped. Server only, node:fs and nothing of the store's.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const usageDir = (env: Record<string, string | undefined> = process.env) => path.join(env.OPS_HOME ?? path.join(os.homedir(), ".ops"), "usage");
/** One hit: when, the method, the path, who asked (a browser, or a tool such as curl or a headless test), and the kind
 *  of Next request it was (a client navigation's RSC read, or a prefetch). */
export type Hit = { t: string; m: string; p: string; a: "browser" | "tool"; k?: "rsc" | "prefetch" };

const pad = (n: number) => String(n).padStart(2, "0");
/** The machine's local date: a day file is the day as Lannon lived it, not UTC's. */
export const dayOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

let made = "";
/** Appends one hit, without waiting: the folder is made once per process, the write goes to the thread pool, an error is dropped. */
export function recordHit(method: string, url: string, h: { ua?: string | null; rsc?: string | null; prefetch?: string | null }, at = new Date(), dir = usageDir()): void {
  try {
    const p = url.split("?")[0].split("#")[0] || "/";
    const hit: Hit = { t: at.toISOString(), m: method, p, a: /Mozilla/.test(h.ua ?? "") && !/Headless/.test(h.ua ?? "") ? "browser" : "tool", ...(h.prefetch ? { k: "prefetch" as const } : h.rsc === "1" ? { k: "rsc" as const } : {}) };
    const file = path.join(dir, `${dayOf(at)}.ndjson`), line = JSON.stringify(hit) + "\n";
    const write = () => fs.appendFile(file, line, () => {});
    if (made === dir) return write();
    fs.mkdir(dir, { recursive: true }, (e) => { if (!e) { made = dir; write(); } });
  } catch { /* a counter never costs a request */ }
}

/** The hits of the last `days` days (today and the days before), and which of those days have a file. */
export function readHits(days: number, dir = usageDir(), now = new Date()): { hits: Hit[]; days: string[] } {
  const hits: Hit[] = [], seen: string[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = dayOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i));
    let raw: string;
    try { raw = fs.readFileSync(path.join(dir, `${d}.ndjson`), "utf8"); } catch { continue; }
    seen.push(d);
    for (const l of raw.split("\n")) { if (!l) continue; try { hits.push(JSON.parse(l) as Hit); } catch { /* a torn line */ } }
  }
  return { hits, days: seen };
}

/** A route's pattern as a matcher: [x] one segment, [...x] and [[...x]] the rest. */
export function routeMatcher(pattern: string): RegExp {
  const body = pattern.split("/").filter(Boolean).map((s) => /^\[\[?\.\.\./.test(s) ? "(?:/.+)?" : /^\[.+\]$/.test(s) ? "/[^/]+" : `/${s.replace(/[.*+?^${}()|\\]/g, "\\$&")}`).join("");
  return new RegExp(`^${body || "/"}/?$`);
}

/** The pattern a path is, from the given ones (a literal segment beats a [param]), else the path itself. */
export function routeOf(p: string, patterns: string[]): string {
  const hits = patterns.filter((x) => routeMatcher(x).test(p));
  if (!hits.length) return p;
  const rank = (x: string) => x.split("/").map((s) => (s.startsWith("[") ? (s.includes("...") ? 2 : 1) : 0));
  return hits.sort((a, b) => { const ra = rank(a), rb = rank(b); for (let i = 0; i < Math.max(ra.length, rb.length); i++) { const d = (ra[i] ?? 3) - (rb[i] ?? 3); if (d) return d; } return 0; })[0];
}

export type UsageRow = { route: string; browser: number; tool: number; rsc: number; prefetch: number; last: string };
/** Counts per route: browser and tool hits apart, a client navigation's reads and prefetches counted among them and also shown alone. */
export function summarise(hits: Hit[], patterns: string[]): UsageRow[] {
  const by = new Map<string, UsageRow>();
  for (const h of hits) {
    const route = routeOf(h.p, patterns), r = by.get(route) ?? { route, browser: 0, tool: 0, rsc: 0, prefetch: 0, last: "" };
    r[h.a === "browser" ? "browser" : "tool"]++;
    if (h.k) r[h.k]++;
    if (h.t > r.last) r.last = h.t;
    by.set(route, r);
  }
  return [...by.values()].sort((a, b) => b.browser - a.browser || b.tool - a.tool || a.route.localeCompare(b.route));
}
