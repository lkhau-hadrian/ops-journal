// The trim audit (gh#402): its inventory lists every v1 and v2 page, every API route and every heartbeat job the code
// has, and every tab link; links, polls and source-map bytes are read right; docs/core.md parses and maps; a cut is
// suggested only with its usage; the page carries the method.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { JOBS, TABS, pathLiterals, pollsIn, readCode } from "../audit-code.ts";
import { MARK, attribute, mainThreadByKey, sourcePath } from "../audit-measure.ts";
import { buildRows, globMatch, markOf, parseCore, purposeOf, weigh, type Row } from "../audit.ts";
import { renderAudit, type AuditMeta } from "../audit-page.ts";

const REPO = path.join(import.meta.dirname, "..", "..", "..");
const code = readCode(REPO);
const committed = (f: string) => code.items.some((i) => i.entry === f);
const walk = (d: string): string[] => fs.readdirSync(path.join(REPO, d), { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);

test("every v1 and v2 page and every API route at HEAD is a row", () => {
  // The inventory is HEAD's: every page and route file git has there is listed.
  const files = execFileSync("git", ["-C", REPO, "ls-tree", "-r", "--name-only", "HEAD", "--", "src/app", "v2/src/app"], { encoding: "utf8" }).split("\n").filter((f) => /\/(page\.tsx|route\.ts)$/.test(f));
  assert.deepEqual(files.filter((f) => !committed(f)), []);
  assert.ok(code.items.filter((i) => i.kind === "page").length >= 24 && code.items.filter((i) => i.kind === "api").length >= 67);
  assert.ok(code.items.some((i) => i.id === "v2 page /t/[dept]/[key]") && code.items.some((i) => i.id === "v1 page /standup/[date]") && code.items.some((i) => i.id === "v2 api /api/pm/[...path]"));
});

test("every module the heartbeat imports belongs to a job, and every job is a row", () => {
  const hb = fs.readFileSync(path.join(REPO, "src", "cli", "heartbeat.ts"), "utf8");
  const mods = [...hb.matchAll(/^import (?!type)[^;]*from "\.\.\/lib\/([^"]+)";/gm)].map((m) => m[1]);
  const owned = new Set(JOBS.flatMap((j) => j.mods));
  assert.deepEqual(mods.filter((m) => !owned.has(m)), []);
  assert.deepEqual(code.items.filter((i) => i.kind === "job").map((i) => i.name), JOBS.map((j) => j.id));
  const journal = code.items.find((i) => i.id === "heartbeat job journal")!;
  assert.equal(journal.model, true);
});

test("every ?tab= or ?view= a page links to, and every file with role=\"tab\", is in TABS", () => {
  const src = [...walk("src"), ...walk("v2/src")].filter((f) => /\.tsx?$/.test(f) && !f.includes("__tests__"));
  const qs = new Set(src.flatMap((f) => pathLiterals(fs.readFileSync(path.join(REPO, f), "utf8")).pages.filter((p) => p.startsWith("?"))));
  const listed = new Set(TABS.map((t) => t.q).filter(Boolean));
  assert.deepEqual([...qs].filter((q) => !listed.has(q)), []);
  const tabFiles = src.filter((f) => f.endsWith(".tsx") && /role="tab"/.test(fs.readFileSync(path.join(REPO, f), "utf8")));
  assert.deepEqual(tabFiles.filter((f) => !TABS.some((t) => t.shows === f)), []);
});

test("links: a bare / only where a link goes; templates as one segment each; API paths with their port", () => {
  const l = pathLiterals(`const a = s.split("/"); const hrefOf = (id) => (id === "legal" ? "/" : \`/d/\${id}\`);
    <Link href="/">x</Link>; fetch(\`/api/pm-sessions\${q}\`); fetch(\`/api/tickets/\${id}/turns\`); curl("http://localhost:3010/api/prs?cached=1"); const b = \`\${base}?tab=loop\`;`);
  assert.deepEqual(l.pages.sort(), ["/", "/", "/d/x", "?tab=loop"]);
  assert.deepEqual(l.apis, [{ p: "/api/pm-sessions" }, { p: "/api/tickets/x/turns" }, { p: "/api/prs", port: 3010 }]);
});

test("polls: a reading interval with its steady and busy rates; clocks, scrolls and DOM retries aren't polls", () => {
  const ps = pollsIn(`"use client";
const POLL = 60_000;
function A() { useEffect(() => { const t = setInterval(load, waiting ? 3000 : POLL); }, []); const load = async () => { await fetch("/api/lead/x"); }; }
function B() { useEffect(() => { const i = window.setInterval(() => setNow(Date.now()), 1000); }, []); }
function C() { const look = async () => { await fetch("/api/app"); timer = window.setTimeout(look, busy ? 1500 : 30_000); }; }
function D() { const find = () => { if (!el) id = setTimeout(find, 100); }; }
function E() { useEffect(() => { const t = setInterval(() => { if (!stale()) router.refresh(); }, 3000); }, []); }
const es = new EventSource("/api/pad/stream");`);
  assert.deepEqual(ps.map((p) => [p.ms, p.fast, p.calls, p.refresh]), [[60000, 3000, ["/api/lead/x"], false], [30000, 1500, ["/api/app"], false], [3000, 3000, [], true], [0, 0, ["/api/pad/stream"], false]]);
});

test("a source map's bytes go to the file each segment came from, packages by name", () => {
  // Line 0: "abcdefghij" — cols 0-3 from source 0, 4-9 from source 1. Line 1: "xyz" all source 1.
  const into: Record<string, number> = {};
  attribute("abcdefghij\nxyz", { sources: ["turbopack:///[project]/v2/src/a.tsx", "turbopack:///[project]/node_modules/@xterm/xterm/lib/x.js"], mappings: "AAAA,ICAA;AAAA" }, into);
  assert.deepEqual(into, { "v2/src/a.tsx": 4, "node_modules/@xterm/xterm": 9 });
  assert.equal(sourcePath("turbopack:///[project]/src/lib/plan.ts [app-client] (ecmascript)"), "src/lib/plan.ts");
});

test("main thread: top-level tasks on each page's CrRendererMain, thread time first, nested ones once", () => {
  const ev = [
    { name: "thread_name", ph: "M", pid: 7, tid: 1, ts: 0, args: { name: "CrRendererMain" } },
    { name: `${MARK}v2 /flow`, ph: "I", cat: "blink.user_timing", pid: 7, tid: 1, ts: 500 },
    { name: "thread_name", ph: "M", pid: 9, tid: 1, ts: 0, args: { name: "CrRendererMain" } },
    { name: "RunTask", ph: "X", pid: 9, tid: 1, ts: 1000, dur: 50_000 },
    { name: "RunTask", ph: "X", pid: 7, tid: 1, ts: 1000, dur: 5000, tdur: 4000 },
    { name: "RunTask", ph: "X", pid: 7, tid: 1, ts: 2000, dur: 1000 },
    { name: "RunTask", ph: "X", pid: 7, tid: 2, ts: 9000, dur: 9000 },
    { name: "RunTask", ph: "X", pid: 7, tid: 1, ts: 10_000, dur: 3000 },
  ];
  assert.deepEqual([...mainThreadByKey(ev)], [["v2 /flow", 7]]);
});

test("docs/core.md names five or six purposes, each with rows, and maps by id or file", () => {
  const core = parseCore(fs.readFileSync(path.join(REPO, "docs", "core.md"), "utf8"));
  assert.ok(core.length >= 5 && core.length <= 6, `${core.length} purposes`);
  assert.ok(core.every((p) => p.name && p.what && p.rows.length));
  assert.ok(globMatch("v2 api /api/pm/**", "v2 api /api/pm/[...path]") && !globMatch("v2 api /api/pm/**", "v1 api /api/pm/[...path]"));
  assert.ok(globMatch("v2/src/components/workshop*.tsx", "v2/src/components/workshop-deck.tsx") && !globMatch("v2/src/components/workshop*.tsx", "v2/src/components/sub/workshop.tsx"));
  const of = (id: string) => purposeOf(code.items.find((i) => i.id === id)!, core);
  assert.equal(of("v2 page /prs"), "5");
  assert.equal(of("heartbeat job journal"), "6");
  assert.equal(of("v2 page /lab"), null);
  assert.equal(of("v1 page /timeline"), null);
  assert.equal(code.items.filter((i) => i.app === "v2" && i.kind === "poll").filter((i) => !purposeOf(i, core)).length, 0);
});

const row = (o: Partial<Row>): Row => ({ id: "v2 page /x", kind: "page", app: "v2", name: "/x", route: "/x", entry: "v2/src/app/x/page.tsx", files: 1, lines: 10, own: [], ownLines: 10, ownPkgs: [], from: [], nav: false, changed: "",
  clientKB: 1, perMin: 0, hits: { browser: 0, tool: 0, days: 1 }, core: null, weight: { client: 0, main: 0, calls: 0, code: 0, model: 0, total: 0 }, mark: "core", why: "", ...o });
const P = [{ id: "1", name: "See the work", what: "", rows: [] }];
const F = { v1Served: false, v1LastRun: "2026-11-20", days: 1, seconds: 30 };

test("a cut needs its usage: a week of hits for v2, nothing serving v1; jobs are never cut", () => {
  assert.equal(markOf(row({ hits: { browser: 0, tool: 3, days: 2 } }), 5, P, F).mark, "lighter");
  assert.match(markOf(row({ hits: { browser: 0, tool: 3, days: 2 } }), 5, P, F).why, /waits for 7 days/);
  const cut = markOf(row({ hits: { browser: 1, tool: 40, days: 7 } }), 5, P, F);
  assert.equal(cut.mark, "cut"); assert.match(cut.why, /1 browser hit in 7 days/);
  assert.equal(markOf(row({ hits: { browser: 2, tool: 0, days: 7 } }), 5, P, F).mark, "lighter");
  const v1 = markOf(row({ app: "v1", hits: null }), 5, P, F);
  assert.equal(v1.mark, "cut"); assert.match(v1.why, /nothing on :3002/);
  assert.equal(markOf(row({ app: "v1", hits: null }), 5, P, { ...F, v1Served: true }).mark, "lighter");
  assert.equal(markOf(row({ kind: "job", app: "heartbeat", hits: null }), 5, P, { ...F, days: 30 }).mark, "lighter");
  assert.equal(markOf(row({ core: "1", weight: { client: 0, main: 0, calls: 1, code: 0, model: 0, total: 1 } }), 5, P, F).mark, "core");
  const heavy = markOf(row({ core: "1", perMin: 20, weight: { client: 0, main: 0, calls: 20, code: 0, model: 0, total: 20 } }), 5, P, F);
  assert.equal(heavy.mark, "lighter"); assert.match(heavy.why, /20 calls a minute while open/);
});

test("weight is its parts in points, and the page sorts heaviest first with the method on it", () => {
  assert.deepEqual(weigh({ clientKB: 55, idle: { url: "", status: 200, perMin: 4, prefetches: 0, assets: 0, mainMs: 600, via: "trace", byPath: {} }, perMin: 4, ownLines: 1000, model: false }, 30), { client: 5.5, main: 12, calls: 4, code: 2, model: 0, total: 23.5 });
  const rows = buildRows({ items: code.items, v1: null, v2: null, idle: new Map(), usage: [], usageDays: 0, core: parseCore(fs.readFileSync(path.join(REPO, "docs", "core.md"), "utf8")), facts: F });
  assert.equal(rows.length, code.items.length);
  assert.ok(rows.every((r, i) => i === 0 || rows[i - 1].weight.total >= r.weight.total));
  assert.ok(rows.filter((r) => r.mark === "cut").every((r) => r.app === "v1" && /nothing on :3002/.test(r.why)));
  const meta: AuditMeta = { at: "2026-11-30T19:00:00Z", sha: code.sha, dirty: false, ms: 1000, seconds: 30, atOnce: 12, usageDays: 0, usageFrom: null, v1Served: false, v1LastRun: "2026-11-20", shared: { v1: null, v2: null }, mapped: false, coverage: null, samples: {}, notes: [] };
  const html = renderAudit(rows, parseCore(fs.readFileSync(path.join(REPO, "docs", "core.md"), "utf8")), meta);
  assert.match(html, /<title>Trim Audit<\/title>/);
  assert.match(html, /id="method"/);
  assert.match(html, /next build/); assert.match(html, /next start/); assert.match(html, /Chromium trace/); assert.match(html, /CrRendererMain/);
  assert.equal((html.match(/<tr data-kind=/g) ?? []).length, rows.length);
  assert.match(html, /prefers-color-scheme: dark/);
});
