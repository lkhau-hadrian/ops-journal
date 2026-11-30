// The trim audit's rows (gh#402): the inventory (audit-code.ts) joined with the build's numbers and the idle pages
// (audit-measure.ts), the hit counter's days (usage.ts) and docs/core.md's purposes, each row weighed and given a
// suggested mark with one line of why. A cut is suggested only with its usage: a v2 row needs a week of counted
// hits, a v1 row the fact that nothing serves v1. Lannon decides; nothing here changes the app. Pure.
import type { Item } from "./audit-code.ts";
import type { Bundles, Idle, Size } from "./audit-measure.ts";
import { routeOf, type UsageRow } from "./usage.ts";

export type Purpose = { id: string; name: string; what: string; rows: string[] };
export type Mark = "core" | "lighter" | "cut";
export type Weight = { client: number; main: number; calls: number; code: number; model: number; total: number };
export type Row = Item & {
  /** A page's first-load JavaScript and what only it adds (the build manifests); its own files' and packages' bytes (the source maps). */
  js?: { first: Size; own: Size }; clientKB: number | null;
  /** A page or tab left idle: its URL, its answer, its calls a minute and its main thread's ms over the window. */
  idle?: { url: string; status: number | null; perMin: number; prefetches: number; assets: number; mainMs: number | null; via: string | null; byPath: Record<string, number>; why?: string };
  /** Calls a minute: a page's or tab's own, a route's from its busiest idle page, a poll's to its routes. */
  perMin: number | null; perMinFrom?: "measured" | "nominal";
  /** A route's median answer in ms, as the idle pages saw it. */
  serverMs?: number | null;
  /** Browser and tool hits in the counted days. */
  hits: { browser: number; tool: number; days: number } | null;
  core: string | null; weight: Weight; mark: Mark; why: string;
};
export type Facts = { v1Served: boolean; v1LastRun: string | null; days: number; seconds: number };

/** docs/core.md's purposes: each "## N. Name" with its first line, and its `Rows:` patterns. */
export function parseCore(md: string): Purpose[] {
  const out: Purpose[] = [];
  for (const sec of md.split(/^## /m).slice(1)) {
    const head = sec.split("\n")[0].trim(), m = head.match(/^(\d+)\.\s+(.+)$/);
    if (!m) continue;
    const body = sec.split("\n").slice(1).join("\n");
    const what = body.split("\n").map((l) => l.trim()).find((l) => l && !l.startsWith("Rows:")) ?? "";
    const rows = [...(body.match(/^Rows:([\s\S]*?)(?:\n\s*\n|$)/m)?.[1] ?? "").matchAll(/`([^`]+)`/g)].map((x) => x[1]);
    out.push({ id: m[1], name: m[2], what, rows });
  }
  return out;
}

/** A glob over a row's id or entry: `*` within a segment, `**` across them. */
export function globMatch(glob: string, s: string): boolean {
  const re = glob.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*\*/g, "\0").replace(/\*/g, "[^/ ]*").replace(/\0/g, ".*");
  return new RegExp(`^${re}$`).test(s);
}
export const purposeOf = (it: Pick<Item, "id" | "entry">, ps: Purpose[]): string | null => ps.find((p) => p.rows.some((g) => globMatch(g, it.id) || globMatch(g, it.entry)))?.id ?? null;

const kb = (n: number) => Math.round((n / 1024) * 10) / 10;
const r1 = (n: number) => Math.round(n * 10) / 10;
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : null; };

/** The weight, in points: 1 per 10 KB of client JS only it ships, per 100 ms of main thread a minute idle, per call a
 *  minute, per 500 lines only it holds; 5 for a job whose code reaches the model each beat. */
export function weigh(r: Pick<Row, "clientKB" | "idle" | "perMin" | "ownLines" | "model">, seconds: number): Weight {
  const client = r1((r.clientKB ?? 0) / 10), main = r1(((r.idle?.mainMs ?? 0) * (60 / seconds)) / 100), calls = r1(r.perMin ?? 0), code = r1(r.ownLines / 500), model = r.model ? 5 : 0;
  return { client, main, calls, code, model, total: r1(client + main + calls + code + model) };
}

export type Inputs = {
  items: Item[]; v1?: Bundles | null; v2?: Bundles | null;
  idle: Map<string, Idle & { url: string }>;
  usage: UsageRow[]; usageDays: number; core: Purpose[]; facts: Facts;
};

/** Every row, weighed and marked, heaviest first. */
export function buildRows(x: Inputs): Row[] {
  const bySource: Record<string, number> = {};
  for (const b of [x.v1, x.v2]) for (const [k, v] of Object.entries(b?.bySource ?? {})) bySource[k] = Math.max(bySource[k] ?? 0, v);
  const mapped = !!(x.v1?.mapped || x.v2?.mapped);
  const clientOf = (it: Item) => mapped ? kb([...it.own, ...it.ownPkgs.map((p) => `node_modules/${p}`)].reduce((a, f) => a + (bySource[f] ?? 0), 0)) : null;
  const bundleOf = (it: Item) => (it.app === "v1" ? x.v1 : x.v2)?.pages.find((p) => p.route === it.route);
  const usageOf = (route: string) => x.usage.find((u) => u.route === route);
  const pagesOf = (it: Item) => x.items.filter((p) => p.kind === "page" && it.pages?.includes(`${p.app} ${p.route}`));
  const apiPatterns = x.items.filter((i) => i.kind === "api").map((i) => i.route!);
  const v2Patterns = x.items.filter((i) => i.app === "v2" && (i.kind === "api" || i.kind === "page")).map((i) => i.route!);

  // Each route's calls a minute on each idle page, and the answer times seen.
  const routeMin = new Map<string, { page: string; perMin: number }[]>(), routeMs = new Map<string, number[]>();
  for (const [key, id] of x.idle) {
    if (id.status === null || id.status >= 400) continue;
    const app = key.split(" ")[0];
    for (const [p, n] of Object.entries(id.byPath)) {
      const route = `${app} ${routeOf(p.replace(/ \(rsc\)$/, ""), apiPatterns.concat(v2Patterns))}`;
      routeMin.set(route, [...(routeMin.get(route) ?? []), { page: key, perMin: r1(n / (x.facts.seconds / 60)) }]);
      routeMs.set(route, [...(routeMs.get(route) ?? []), ...(id.ms[p] ?? [])]);
    }
  }

  const rows: Row[] = x.items.map((it) => {
    const b = it.kind === "page" ? bundleOf(it) : undefined;
    // A page, and a tab with its own URL (an in-page tab's numbers are its page's).
    const idleKey = it.kind === "page" || (it.kind === "tab" && it.route!.includes("?")) ? `${it.app} ${it.route}` : null;
    const id = idleKey ? x.idle.get(idleKey) : undefined, shown = !!id && id.status !== null && id.status < 400;
    let perMin: number | null = null, perMinFrom: Row["perMinFrom"];
    if (shown) { perMin = id!.perMin; perMinFrom = "measured"; }
    else if (it.kind === "api") { const seen = routeMin.get(`${it.app} ${it.route}`); if (seen) { perMin = Math.max(...seen.map((s) => s.perMin)); perMinFrom = "measured"; } else if (x.idle.size) { perMin = 0; perMinFrom = "measured"; } }
    else if (it.kind === "poll") {
      // What its routes got on each of its pages that was shown idle (0 if it never fired there), the busiest page's;
      // a router refresh's route is the page itself. Only when none of its pages was shown, the rate as written.
      const open = (it.pages ?? []).filter((p) => { const v = x.idle.get(p); return v && v.status !== null && v.status < 400; });
      const routes = [...(it.calls ?? []).filter((c) => c.startsWith("/")).map((c) => `${it.app} ${routeOf(c, apiPatterns)}`)];
      if (open.length) {
        perMin = Math.max(...open.map((p) => r1([...routes, ...(it.calls?.some((c) => !c.startsWith("/")) ? [p] : [])].reduce((a, rt) => a + (routeMin.get(rt) ?? []).filter((s) => s.page === p).reduce((b, s) => b + s.perMin, 0), 0))));
        perMinFrom = "measured";
      } else if (it.everyMs) { perMin = r1(60_000 / it.everyMs); perMinFrom = "nominal"; }
    } else if (it.kind === "job") { perMin = r1(60_000 / (it.everyMs ?? 600_000)); perMinFrom = "nominal"; }
    const u = it.app === "heartbeat" ? undefined : it.kind === "page" || it.kind === "api" ? usageOf(it.route!) : it.kind === "tab" ? usageOf(it.route!.split("?")[0]) : undefined;
    const viaPages = it.kind === "panel" || it.kind === "poll" ? pagesOf(it).map((p) => usageOf(p.route!)).filter(Boolean) as UsageRow[] : [];
    const hits = it.app === "v1" || it.app === "heartbeat" ? null : { browser: (u?.browser ?? 0) + viaPages.reduce((a, v) => a + v.browser, 0), tool: (u?.tool ?? 0) + viaPages.reduce((a, v) => a + v.tool, 0), days: x.usageDays };
    const row = {
      ...it, ...(b ? { js: { first: b.first, own: b.own } } : {}), clientKB: it.kind === "api" || it.kind === "job" || it.kind === "poll" ? null : b ? kb(b.own.raw) : clientOf(it),
      ...(id ? { idle: { url: id.url, status: shown ? id.status : null, perMin: id.perMin, prefetches: id.prefetches, assets: id.assets, mainMs: shown ? id.mainMs : null, via: id.via, byPath: id.byPath, ...(id.why ? { why: id.why } : {}) } } : {}),
      perMin, ...(perMinFrom ? { perMinFrom } : {}),
      ...(it.kind === "api" ? { serverMs: median(routeMs.get(`${it.app} ${it.route}`) ?? []) } : {}),
      hits, core: purposeOf(it, x.core),
    } as Row;
    row.weight = weigh(row, x.facts.seconds);
    return row;
  });
  const totals = rows.map((r) => r.weight.total).sort((a, b) => a - b), p75 = totals[Math.floor(totals.length * 0.75)] ?? 0;
  for (const r of rows) Object.assign(r, markOf(r, p75, x.core, x.facts));
  return rows.sort((a, b) => b.weight.total - a.weight.total || a.id.localeCompare(b.id));
}

/** The heaviest of a row's numbers, said plainly. */
function heaviest(r: Row, seconds: number): string | null {
  const w = r.weight, top = (["client", "main", "calls", "code", "model"] as const).map((k) => [k, w[k]] as const).sort((a, b) => b[1] - a[1])[0];
  if (!top || top[1] <= 0) return null;
  return top[0] === "client" ? `ships ${r.clientKB} KB of client JS only it uses`
    : top[0] === "main" ? `${r.idle?.mainMs} ms of main thread in ${seconds} s idle`
    : top[0] === "calls" ? `${r.perMin} calls a minute${r.perMinFrom === "nominal" ? " (as written)" : " while open"}`
    : top[0] === "code" ? `${r.ownLines.toLocaleString("en-US")} lines only it holds`
    : "its code reaches claude -p each beat";
}

/** The suggested mark and its one line. Cut needs usage: a week of hits for v2, nothing serving v1. Jobs have no hits, so never cut. */
export function markOf(r: Row, p75: number, core: Purpose[], f: Facts): { mark: Mark; why: string } {
  const purpose = core.find((p) => p.id === r.core);
  const heavy = (r.weight.total >= p75 && r.weight.total >= 3) || (r.perMin ?? 0) >= 12 || (r.idle?.mainMs ?? 0) >= 1000 || (r.clientKB ?? 0) >= 100;
  const h = heaviest(r, f.seconds), reached = r.nav ? "in the nav" : r.from.length ? `reached from ${r.from.length} file${r.from.length === 1 ? "" : "s"}` : "nothing links to it";
  const used = r.hits ? `${r.hits.browser} browser hit${r.hits.browser === 1 ? "" : "s"} in ${r.hits.days} day${r.hits.days === 1 ? "" : "s"} counted` : null;
  if (purpose && !heavy) return { mark: "core", why: `For “${purpose.name}”; ${used ?? reached}.` };
  if (purpose) return { mark: "lighter", why: `For “${purpose.name}”, but ${h ?? "heavy"}.` };
  if (r.app === "v1") return f.v1Served ? { mark: "lighter", why: `No core purpose; v1 is being served, so its use can't be ruled out (it has no hit counter).` }
    : { mark: "cut", why: `No core purpose; v1 isn't served (nothing on :3002${f.v1LastRun ? `; its .next last written ${f.v1LastRun}` : ""}), so no use now; ${reached}.` };
  if (r.kind === "job") return { mark: "lighter", why: `No core purpose in core.md; jobs have no hits to judge a cut by${h ? `; ${h}` : ""}.` };
  if (r.hits && r.hits.days >= 7 && r.hits.browser <= 1) return { mark: "cut", why: `No core purpose; ${used}; ${reached}.` };
  return { mark: "lighter", why: `No core purpose in core.md, but only ${used ?? "no hits"} so far: a cut waits for 7 days of hits.` };
}
