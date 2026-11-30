// `ops audit` (gh#402): the inventory read at HEAD, both apps built from the checkout and started on free ports against
// scratch copies of ~/.ops (perf-app.ts, as `ops perf` does), each page and URL tab left idle in Chromium, then
// docs/trim-audit.json and docs/trim-audit.html written. Reads ~/.ops (usage, sample keys), never writes it; never
// touches :3010. Everything it started is stopped and removed, on an error or Ctrl-C too. Server only.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { readCode, type Item } from "./audit-code.ts";
import { idleAll, readBundles, type Bundles, type Idle, type Target } from "./audit-measure.ts";
import { buildRows, parseCore, type Row } from "./audit.ts";
import { renderAudit, type AuditMeta } from "./audit-page.ts";
import { readState } from "./app-release.ts";
import { scratchOps, startApp } from "./perf-app.ts";
import { busy } from "./perf.ts";
import { readHits, summarise } from "./usage.ts";

export const AUDIT_JSON = "docs/trim-audit.json", AUDIT_HTML = "docs/trim-audit.html", CORE_MD = "docs/core.md";
export type AuditOpts = { repo: string; seconds?: number; atOnce?: number; measure?: boolean; log?: (s: string) => void };
export type AuditOut = { rows: Row[]; meta: AuditMeta; json: string; html: string };

const readJson = <T>(f: string): T | null => { try { return JSON.parse(fs.readFileSync(f, "utf8")) as T; } catch { return null; } };

/** Whether anything answers a TCP connect on the port (v1 is :3002). */
const listening = (port: number) => new Promise<boolean>((done) => {
  const s = net.connect({ host: "127.0.0.1", port, timeout: 1000 }, () => { s.destroy(); done(true); });
  s.on("error", () => done(false)); s.on("timeout", () => { s.destroy(); done(false); });
});

/** The last day v1 was built or served from the main checkout: its .next folder's newest top entry. */
function v1LastRun(repo: string): string | null {
  const main = readState()?.repo ?? repo, dir = path.join(main, ".next");
  try { const t = Math.max(...fs.readdirSync(dir).map((f) => fs.statSync(path.join(dir, f)).mtimeMs)); return new Date(t).toISOString().slice(0, 10); } catch { return null; }
}

type Board = { rows?: { key: string; isEpic?: boolean; statusCategory?: string }[] };
/** Real keys from the scratch copy for the routes with params: the budget's ticket, an unplanned one, a doc; v1's ticket, project, standup. */
export function samples(home: string, repo: string): Record<string, string> {
  const s: Record<string, string> = {};
  const budget = readJson<{ keys?: Record<string, string> }>(path.join(repo, "docs", "latency-budget.json"))?.keys ?? {};
  const cache = path.join(home, "cache");
  const boards = (fs.existsSync(cache) ? fs.readdirSync(cache) : []).filter((f) => /^board-.+\.json$/.test(f)).map((f) => ({ dept: f.slice(6, -5), b: readJson<Board>(path.join(cache, f)) }));
  const planned = (k: string) => fs.existsSync(path.join(home, "plans", `${k}.json`));
  const withKey = boards.find((x) => budget.KEY && x.b?.rows?.some((r) => r.key === budget.KEY)) ?? boards.find((x) => x.dept === "legal") ?? boards[0];
  if (withKey) {
    s.dept = withKey.dept;
    const rows = withKey.b?.rows ?? [];
    const key = budget.KEY && rows.some((r) => r.key === budget.KEY) ? budget.KEY : rows.find((r) => !r.isEpic)?.key;
    if (key) s.key = key;
    const plain = rows.find((r) => !r.isEpic && r.statusCategory !== "done" && !planned(r.key))?.key;
    if (plain) s.plain = plain;
  }
  const other = boards.find((x) => x.dept !== "legal" && x.b?.rows?.length);
  if (other) s.otherDept = other.dept;
  const docs = path.join(home, "docs");
  for (const d of ["legal", ...(fs.existsSync(docs) ? fs.readdirSync(docs) : [])]) {
    const doc = fs.existsSync(path.join(docs, d)) && fs.statSync(path.join(docs, d)).isDirectory() ? fs.readdirSync(path.join(docs, d)).find((x) => fs.existsSync(path.join(docs, d, x, "doc.json"))) : undefined;
    if (doc) { s.doc = `${d}/${doc}`; break; }
  }
  const tickets = fs.existsSync(path.join(home, "tickets")) ? fs.readdirSync(path.join(home, "tickets")).filter((f) => f.endsWith(".json")).sort() : [];
  if (tickets.length) s.ticket = tickets.at(-1)!.slice(0, -5);
  const projects = readJson<{ projects?: { id: string }[] } | { id: string }[]>(path.join(home, "projects.json"));
  const p = (Array.isArray(projects) ? projects : projects?.projects ?? [])[0];
  if (p) s.project = p.id;
  const days = fs.existsSync(path.join(home, "standups")) ? fs.readdirSync(path.join(home, "standups")).filter((f) => /^\d{4}-\d\d-\d\d\.json$/.test(f)).sort() : [];
  if (days.length) s.standup = days.at(-1)!.slice(0, -5);
  return s;
}

/** The URL a page or tab is opened at, its params filled from the samples, or why it can't be. */
export function urlOf(it: Item, s: Record<string, string>): { url: string } | { why: string } {
  const at = it.route!.indexOf("?"), route = at < 0 ? it.route! : it.route!.slice(0, at), q = at < 0 ? "" : it.route!.slice(at);
  const fill: Record<string, Record<string, string | undefined>> = {
    v2: { "/approve/[key]": s.key && `/approve/${s.key}`, "/d/[dept]": s.otherDept && `/d/${s.otherDept}`, "/docs/[dept]/[doc]": s.doc && `/docs/${s.doc}`, "/t/[dept]/[key]": s.dept && (!q ? s.key && `/t/${s.dept}/${s.key}` : q === "?tab=loop" || q === "?tab=map" || q === "?tab=writeup" || q === "?view=kickoff" ? s.plain && `/t/${s.dept}/${s.plain}` : s.key && `/t/${s.dept}/${s.key}`) },
    v1: { "/project/[id]": s.project && `/project/${s.project}`, "/standup/[date]": s.standup && `/standup/${s.standup}`, "/ticket/[id]": s.ticket && `/ticket/${s.ticket}`, "/ticket/[id]/notes": s.ticket && `/ticket/${s.ticket}/notes` },
  };
  if (!route.includes("[")) return { url: route + q };
  const u = fill[it.app]?.[route];
  return u ? { url: u + q } : { why: `no sample for ${route} in the scratch ~/.ops` };
}

export async function audit(o: AuditOpts): Promise<AuditOut> {
  const t0 = Date.now(), seconds = o.seconds ?? 30, atOnce = o.atOnce ?? 12;
  // The machine's busiest 1-minute load seen over the run: a busy machine stretches the run and makes noisy numbers.
  let load = os.loadavg()[0];
  const log = (x: string) => { load = Math.max(load, os.loadavg()[0]); o.log?.(x); };
  const code = readCode(o.repo);
  log(`code at ${code.sha.slice(0, 7)}: ${code.items.length} rows from ${code.files} files`);
  const dirty = execFileSync("git", ["-C", o.repo, "status", "--porcelain", "--", "src", "v2/src", "next.config.ts", "v2/next.config.ts"], { encoding: "utf8" }).trim().length > 0;
  let coreMd = "";
  try { coreMd = fs.readFileSync(path.join(o.repo, CORE_MD), "utf8"); } catch { /* no draft yet: every row maps to none */ }
  const core = parseCore(coreMd);
  const patterns = code.items.filter((i) => i.app === "v2" && (i.kind === "page" || i.kind === "api")).map((i) => i.route!);
  const used = readHits(7);
  const usage = summarise(used.hits, patterns);
  const v1Served = await listening(3002);
  const notes: string[] = [];

  const idle = new Map<string, Idle & { url: string }>();
  let v1: Bundles | null = null, v2: Bundles | null = null, s: Record<string, string> = {};
  if (o.measure !== false) {
    const drops: (() => void)[] = [];
    const done = () => { for (const d of drops.splice(0).reverse()) { try { d(); } catch { /* best effort */ } } };
    const quit = () => { done(); process.exit(130); };
    process.once("SIGINT", quit); process.once("SIGTERM", quit);
    try {
      // One scratch copy for both apps: each only reads it, or writes its own scratch state.
      const home = scratchOps();
      drops.push(() => fs.rmSync(home, { recursive: true, force: true }));
      s = samples(home, o.repo);
      log("building v1 and v2 (production, source maps) against scratch copies of ~/.ops");
      const env = { MC_AUDIT_MAPS: "1" };
      const [a1, a2] = await Promise.allSettled([
        startApp(o.repo, o.repo, home, (x) => log(`v1: ${x}`), { app: "v1", env }).then((a) => { drops.push(a.stop); return a; }),
        startApp(o.repo, o.repo, home, (x) => log(`v2: ${x}`), { app: "v2", env }).then((a) => { drops.push(a.stop); return a; }),
      ]);
      if (a2.status === "rejected") throw new Error(`v2 didn't build or start: ${(a2.reason as Error).message}`);
      if (a1.status === "rejected") notes.push(`v1 didn't build or start, so its pages have no build numbers: ${(a1.reason as Error).message}`);
      v2 = readBundles(a2.value.dist);
      if (a1.status === "fulfilled") v1 = readBundles(a1.value.dist);
      const port = { v1: a1.status === "fulfilled" ? a1.value.port : null, v2: a2.value.port };
      const targets: Target[] = [];
      for (const it of code.items.filter((i) => (i.kind === "page" || (i.kind === "tab" && i.route!.includes("?"))) && (i.app === "v1" || i.app === "v2"))) {
        const key = `${it.app} ${it.route}`, u = urlOf(it, s), p = port[it.app as "v1" | "v2"];
        if ("why" in u || p === null) { idle.set(key, { status: null, loadMs: null, calls: 0, perMin: 0, prefetches: 0, assets: 0, byPath: {}, ms: {}, mainMs: null, via: null, why: "why" in u ? u.why : "v1 didn't start", url: "" }); continue; }
        targets.push({ key, url: `http://127.0.0.1:${p}${u.url}` });
      }
      log(`${targets.length} pages and tabs, ${seconds}s idle each, ${atOnce} at a time`);
      const got = await idleAll(targets, { seconds, atOnce, log });
      for (const t of targets) { const g = got.get(t.key); if (g) idle.set(t.key, { ...g, url: t.url.replace(/^http:\/\/127\.0\.0\.1:\d+/, "") }); }
    } finally {
      process.off("SIGINT", quit); process.off("SIGTERM", quit);
      done();
    }
  } else notes.push("Measured without a build (--no-measure): code facts only.");

  // A page that answered with an error was opened but not shown: its numbers are an error page's, so they don't count.
  for (const [k, v] of idle) if (v.status !== null && v.status >= 400) {
    v.why = k.startsWith("v2 /t/") ? `answered ${v.status} at ${v.url}: the ticket page reads the board and the ticket's life cycle from Jira, which the scratch copy can't reach` : `answered ${v.status} at ${v.url} on the scratch copy`;
  }
  if ([...idle].some(([k, v]) => k.startsWith("v2 /t/") && v.status !== null && v.status >= 400)) notes.push("The ticket page and its URL tabs read Jira (the board, then the ticket's life cycle) as they render, and the scratch copy has no Jira, so they answer 404 there. Their rows carry the code's and the build's numbers, not idle ones.");
  notes.push("Jira-backed views (the Gantts, the control room's tickets) draw empty, or from the copy's caches, with Jira closed. Their idle numbers are a floor.");
  const rows = buildRows({ items: code.items, v1, v2, idle, usage, usageDays: used.days.length, core, facts: { v1Served, v1LastRun: v1LastRun(o.repo), days: used.days.length, seconds } });
  const total = (b: Bundles | null) => (b ? Object.values(b.bySource).reduce((a, x) => a + x, 0) : 0);
  const coverage = v2?.mapped ? Math.min(100, Math.round((total(v2) / Math.max(1, v2.totalRaw)) * 100)) : null;
  load = Math.max(load, os.loadavg()[0]);
  const machine = { avg: Math.round(load * 10) / 10, cores: os.cpus().length };
  const noisy = busy(machine);
  if (noisy) notes.push(`The machine was busy (peak 1-minute load ${machine.avg} on ${machine.cores} cores), so this run took longer than usual and its timings may be noisy.`);
  const meta: AuditMeta = {
    at: new Date().toISOString(), sha: code.sha, dirty, ms: Date.now() - t0, seconds, atOnce, usageDays: used.days.length, usageFrom: used.days[0] ?? null,
    v1Served, v1LastRun: v1LastRun(o.repo), shared: { v1: v1?.shared ?? null, v2: v2?.shared ?? null }, mapped: !!v2?.mapped, coverage, samples: s, notes, load: machine,
  };
  const json = JSON.stringify({ about: "The trim audit (gh#402): every row's facts, numbers, weight and suggested mark, written by `ops audit`. docs/trim-audit.html is drawn from this.", meta, core, rows }, null, 1);
  const html = renderAudit(rows, core, meta);
  fs.writeFileSync(path.join(o.repo, AUDIT_JSON), json + "\n");
  fs.writeFileSync(path.join(o.repo, AUDIT_HTML), html);
  return { rows, meta, json, html };
}
