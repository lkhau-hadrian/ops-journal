// docs/trim-audit.html (gh#402): the audit's rows as one table, heaviest first, each with its suggested mark and why,
// the purposes from docs/core.md, and the method. One self-contained file in the blueprint look (blueprint-render.ts's
// frame and tokens, #272's bp-sec heads): it sorts and filters in the page, and reads whole without its script. Pure.
import { BP_PAGE_CSS } from "../../v2/src/lib/blueprint.ts";
import type { Purpose, Row } from "./audit.ts";
import type { Size } from "./audit-measure.ts";

export type AuditMeta = {
  at: string; sha: string; dirty: boolean; ms: number; seconds: number; atOnce: number; usageDays: number; usageFrom: string | null;
  v1Served: boolean; v1LastRun: string | null; shared: { v1: Size | null; v2: Size | null }; mapped: boolean; coverage: number | null;
  samples: Record<string, string>; notes: string[]; load?: { avg: number; cores: number };
};

const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const n = (x: number) => x.toLocaleString("en-US");
/** Lannon reads times in Pacific. */
const pt = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const kb = (b: number) => `${n(Math.round(b / 1024))} KB`;
const KIND: Record<string, string> = { page: "Page", tab: "Tab", panel: "Panel", api: "API route", poll: "Poll", job: "Heartbeat job" };
const PARTS = [["client", "client JS"], ["main", "main thread"], ["calls", "calls"], ["code", "own code"], ["model", "model"]] as const;

function bar(r: Row, max: number) {
  const w = r.weight;
  const segs = PARTS.filter(([k]) => w[k] > 0).map(([k, label]) => `<i class="w-${k}" style="width:${((w[k] / max) * 100).toFixed(2)}%" title="${label}: ${w[k]}"></i>`).join("");
  return `<div class="wt"><b>${w.total}</b><span class="wbar" aria-hidden="true">${segs}</span></div>`;
}

function facts(r: Row): string {
  const li: string[] = [];
  li.push(`<li><span>Entry</span><span><code>${esc(r.entry)}</code></span></li>`);
  if (r.route) li.push(`<li><span>Route</span><span><code>${esc(r.route)}</code>${r.methods?.length ? ` <span class="quiet">${esc(r.methods.join(" "))}</span>` : ""}</span></li>`);
  if (r.what) li.push(`<li><span>Does</span><span>${esc(r.what)}</span></li>`);
  if (r.every) li.push(`<li><span>Every</span><span><code>${esc(r.every)}</code>${r.everyMs ? ` <span class="quiet">(steady ${n(r.everyMs)} ms${r.fastMs && r.fastMs !== r.everyMs ? `, ${n(r.fastMs)} ms while busy` : ""})</span>` : ""}</span></li>`);
  if (r.calls?.length) li.push(`<li><span>Calls</span><span>${r.calls.map((c) => `<code>${esc(c)}</code>`).join(" ")}</span></li>`);
  if (r.shows) li.push(`<li><span>Shows</span><span><code>${esc(r.shows)}</code></span></li>`);
  li.push(`<li><span>Reaches</span><span>${n(r.files)} files, ${n(r.lines)} lines</span></li>`);
  li.push(`<li><span>Only it</span><span>${r.own.length ? `${n(r.own.length)} files, ${n(r.ownLines)} lines${r.ownPkgs.length ? `; packages ${r.ownPkgs.map((p) => `<code>${esc(p)}</code>`).join(" ")}` : ""}` : "nothing: its code is shared"}</span></li>`);
  if (r.js) li.push(`<li><span>JS</span><span>first load ${kb(r.js.first.raw)} (${kb(r.js.first.gz)} gzip); only this page ${kb(r.js.own.raw)}</span></li>`);
  if (r.idle) li.push(`<li><span>Idle</span><span>${r.idle.status === null ? `not measured: ${esc(r.idle.why)}` : `<code>${esc(r.idle.url)}</code> answered ${r.idle.status}; ${Object.entries(r.idle.byPath).sort((a, b) => b[1] - a[1]).map(([p, c]) => `<code>${esc(p)}</code>×${c}`).join(" ") || "no calls"}${r.idle.prefetches ? `; ${r.idle.prefetches} router prefetches` : ""}${r.idle.assets ? `; ${r.idle.assets} assets (fonts, images)` : ""}`}</span></li>`);
  if (r.serverMs != null) li.push(`<li><span>Answer</span><span>median ${n(r.serverMs)} ms as the idle pages saw it</span></li>`);
  if (r.pages?.length) li.push(`<li><span>On pages</span><span>${r.pages.map((p) => `<code>${esc(p)}</code>`).join(" ")}</span></li>`);
  if (r.from.length) li.push(`<li><span>${r.kind === "panel" ? "Rendered by" : r.kind === "api" ? "Called from" : r.kind === "poll" ? "In" : "Linked from"}</span><span>${r.from.slice(0, 12).map((f) => `<code>${esc(f)}</code>`).join(" ")}${r.from.length > 12 ? ` <span class="quiet">and ${r.from.length - 12} more</span>` : ""}</span></li>`);
  return `<ul class="facts">${li.join("")}</ul>`;
}

const cell = (v: number | null | undefined, unit = "", sort?: number) => `<td class="num" data-v="${sort ?? v ?? -1}">${v == null ? '<span class="quiet">—</span>' : `${n(v)}${unit}`}</td>`;

export function renderAudit(rows: Row[], core: Purpose[], m: AuditMeta): string {
  const max = Math.max(1, ...rows.map((r) => r.weight.total));
  const count = (f: (r: Row) => boolean) => rows.filter(f).length;
  const marks = { core: count((r) => r.mark === "core"), lighter: count((r) => r.mark === "lighter"), cut: count((r) => r.mark === "cut") };
  const kinds = Object.keys(KIND).map((k) => [k, count((r) => r.kind === k)] as const);
  const purposes = [...core.map((p) => ({ id: p.id, name: p.name, what: p.what, rs: rows.filter((r) => r.core === p.id) })), { id: "", name: "None of them", what: "Rows core.md maps to no purpose: where cuts come from.", rs: rows.filter((r) => !r.core) }];
  const unmeasured = rows.filter((r) => r.idle && r.idle.status === null);
  const body = rows.map((r) => {
    const p = core.find((x) => x.id === r.core);
    const reached = r.kind === "job" ? "heartbeat" : r.nav ? "nav" : r.from.length ? String(r.from.length) : "none";
    return `<tr data-kind="${r.kind}" data-mark="${r.mark}" data-app="${r.app}" data-q="${esc(`${r.id} ${r.name} ${r.why} ${p?.name ?? ""}`.toLowerCase())}">
<td data-v="${r.weight.total}">${bar(r, max)}</td>
<td data-v="${{ cut: 0, lighter: 1, core: 2 }[r.mark]}"><span class="mk mk-${r.mark}">${r.mark}</span></td>
<td class="what" data-v="${esc(r.name)}"><details><summary><span class="kind">${KIND[r.kind]} · ${r.app}</span> <b>${esc(r.name)}</b>${r.route && r.route !== r.name ? ` <code>${esc(r.route)}</code>` : ""}</summary>${facts(r)}</details></td>
<td class="why">${esc(r.why)}</td>
<td data-v="${esc(p?.id ?? "9")}">${p ? esc(p.name) : '<span class="quiet">none</span>'}</td>
${cell(r.clientKB, " KB")}${cell(r.idle?.mainMs ?? null, " ms")}${cell(r.perMin, r.perMinFrom === "nominal" ? "*" : "")}${cell(r.ownLines)}
${cell(r.hits ? r.hits.browser : null)}
<td data-v="${reached === "nav" ? 999 : reached === "none" ? 0 : reached === "heartbeat" ? 500 : reached}">${reached === "none" ? '<span class="quiet">none</span>' : esc(reached)}</td>
<td data-v="${esc(r.changed)}" class="nowrap">${esc(r.changed)}</td></tr>`;
  }).join("\n");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Trim Audit</title>
<meta name="description" content="Every page, tab, panel, API route, poll and heartbeat job in Mission Control, by weight, each with a suggested mark for Lannon to decide.">
<style>
:root {
  --paper: #f4f6f9; --sheet: #ffffff; --sheet-2: #f7f8fa; --ink: #172033; --ink-2: #536075; --ink-3: #8a94a4;
  --rule: #dce1e9; --rule-soft: #e8ebf0; --bar: #5b73dc; --bar-soft: #dfe6ff; --ok: #398d68; --ok-soft: #e7f6ef;
  --late: #c84a3f; --late-soft: #fbe9e7; --sess: #9b4dff; --sess-soft: #f2e9ff; --plan: #b8860b; --plan-soft: #fbf3dc;
  --nav: #101725; --nav-2: #1a2333; --nav-ink: #dce4f0; --nav-mut: #8a96aa; --nav-rule: #263045; --now: #3456d1;
  --f-body: -apple-system, system-ui, "Segoe UI", sans-serif; --f-mono: ui-monospace, Menlo, monospace;
  color-scheme: light;
}
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) {
  --paper: #0f141d; --sheet: #161c27; --sheet-2: #1b2230; --ink: #e6ebf3; --ink-2: #aeb8c8; --ink-3: #7f8a9c; --rule: #2a3344; --rule-soft: #222a39;
  --bar: #7b93f2; --bar-soft: #273252; --ok: #4fb286; --ok-soft: #173126; --late: #f08a82; --late-soft: #3a1f1d; --sess: #b98aff; --sess-soft: #2a1f3f; --plan: #e8c04f; --plan-soft: #352c12; --now: #7b93f2;
  --nav: #0b1019; --nav-2: #141b28; --nav-rule: #222b3c; color-scheme: dark;
} }
:root[data-theme="dark"] {
  --paper: #0f141d; --sheet: #161c27; --sheet-2: #1b2230; --ink: #e6ebf3; --ink-2: #aeb8c8; --ink-3: #7f8a9c; --rule: #2a3344; --rule-soft: #222a39;
  --bar: #7b93f2; --bar-soft: #273252; --ok: #4fb286; --ok-soft: #173126; --late: #f08a82; --late-soft: #3a1f1d; --sess: #b98aff; --sess-soft: #2a1f3f; --plan: #e8c04f; --plan-soft: #352c12; --now: #7b93f2;
  --nav: #0b1019; --nav-2: #141b28; --nav-rule: #222b3c; color-scheme: dark;
}
:root[data-theme="light"] { color-scheme: light; }
${BP_PAGE_CSS}
* { box-sizing: border-box; }
html { scroll-behavior: smooth; }
@media (prefers-reduced-motion: reduce) { html { scroll-behavior: auto; } }
body { margin: 0; background: var(--paper); color: var(--ink); font: 14px/1.5 var(--f-body); -webkit-font-smoothing: antialiased; display: grid; grid-template-columns: 220px minmax(0, 1fr); min-height: 100vh; }
a { color: var(--now); text-decoration: none; } a:hover { text-decoration: underline; }
code { font: 12px var(--f-mono); color: var(--ink-2); overflow-wrap: anywhere; }
h1, h2, h3, h4, p, ul { margin: 0; }
:focus-visible { outline: 2px solid var(--now); outline-offset: 2px; }
.quiet { color: var(--ink-3); }
.num { font-variant-numeric: tabular-nums; text-align: right; white-space: nowrap; }
.nowrap { white-space: nowrap; }
.rail { position: sticky; top: 0; height: 100vh; overflow-y: auto; background: var(--nav); color: var(--nav-ink); display: flex; flex-direction: column; border-right: 1px solid var(--nav-rule); }
.brand { padding: 18px 18px 16px; border-bottom: 1px solid var(--nav-rule); }
.brand b { display: block; font-size: 14px; color: #fff; }
.brand span { display: block; margin-top: 2px; font: 12px var(--f-mono); color: var(--nav-mut); }
.rail nav { display: flex; flex-direction: column; padding: 10px 0; }
.rail nav a { display: flex; justify-content: space-between; padding: 7px 18px; color: var(--nav-ink); font-size: 13.5px; border-left: 2px solid transparent; }
.rail nav a span { color: var(--nav-mut); font: 12px var(--f-mono); }
.rail nav a:hover { background: var(--nav-2); text-decoration: none; }
.rail .foot { margin-top: auto; padding: 14px 18px 18px; border-top: 1px solid var(--nav-rule); font-size: 12px; color: var(--nav-mut); display: grid; gap: 10px; }
.theme { display: flex; border: 1px solid var(--nav-rule); }
.theme button { flex: 1; padding: 5px 0; background: transparent; border: 0; color: var(--nav-mut); font: 12px var(--f-body); cursor: pointer; }
.theme button + button { border-left: 1px solid var(--nav-rule); }
.theme button[aria-pressed="true"] { background: var(--nav-ink); color: var(--nav); }
.ws { min-width: 0; padding: 32px clamp(16px, 3vw, 44px) 80px; display: grid; gap: 36px; align-content: start; }
.ws > * { min-width: 0; }
.eyebrow { font-size: 12px; letter-spacing: .08em; text-transform: uppercase; color: var(--ink-3); }
h1 { font-size: clamp(24px, 2.2vw, 30px); line-height: 1.15; letter-spacing: -.015em; margin-top: 6px; }
.lede { max-width: 80ch; color: var(--ink-2); font-size: 15.5px; margin-top: 10px; }
h2 { font-size: 13px; letter-spacing: .06em; text-transform: uppercase; color: var(--ink-2); }
.stats { display: flex; flex-wrap: wrap; border: 1px solid var(--rule); background: var(--sheet); margin-top: 18px; }
.stats div { padding: 10px 18px; border-right: 1px solid var(--rule); min-width: 110px; }
.stats div:last-child { border-right: 0; }
.stats b { display: block; font-size: 22px; font-variant-numeric: tabular-nums; }
.stats span { font-size: 12px; color: var(--ink-3); }
.stats .s-cut b { color: var(--late); } .stats .s-lighter b { color: var(--plan); } .stats .s-core b { color: var(--ok); }
.warn { border: 1px solid var(--rule); border-left: 3px solid var(--plan); background: var(--sheet); padding: 10px 14px; margin-top: 14px; max-width: 100ch; color: var(--ink-2); }
.purposes { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); border: 1px solid var(--rule); border-bottom: 0; }
.purposes .bp-sec { border-right: 1px solid var(--rule); }
.purposes h3 { font-size: 14px; } .purposes p { font-size: 13px; color: var(--ink-2); margin-top: 4px; }
.purposes .pm { margin-top: 8px; font-size: 12px; color: var(--ink-3); font-variant-numeric: tabular-nums; }
.tools { display: flex; flex-wrap: wrap; gap: 10px 14px; align-items: center; padding: 10px 12px; background: var(--sheet); border: 1px solid var(--rule); border-bottom: 0; position: sticky; top: 0; z-index: 2; }
.seg { display: inline-flex; flex-wrap: wrap; border: 1px solid var(--rule); }
.seg button { border: 0; border-right: 1px solid var(--rule); background: var(--sheet); color: var(--ink); padding: 4px 9px; cursor: pointer; font: 12.5px var(--f-body); }
.seg button:last-child { border-right: 0; }
.seg button:hover { background: var(--sheet-2); }
.seg button[aria-pressed="true"] { background: var(--ink); color: var(--sheet); }
.tools input { font: 13px var(--f-body); padding: 4px 8px; border: 1px solid var(--rule); background: var(--sheet); color: var(--ink); min-width: 200px; flex: 1; max-width: 320px; }
.tools .shown { font-size: 12px; color: var(--ink-3); margin-left: auto; }
.legend { display: flex; flex-wrap: wrap; gap: 4px 14px; font-size: 12px; color: var(--ink-2); padding: 8px 12px; border: 1px solid var(--rule); border-bottom: 0; background: var(--sheet); }
.legend i { display: inline-block; width: 10px; height: 10px; margin-right: 5px; vertical-align: -1px; }
.scroll { overflow-x: auto; border: 1px solid var(--rule); background: var(--sheet); }
table { border-collapse: collapse; width: 100%; min-width: 1320px; font-size: 13px; }
th { position: sticky; top: 0; background: var(--sheet-2); text-align: left; font-weight: 600; font-size: 12px; color: var(--ink-2); border-bottom: 1px solid var(--rule); padding: 0; white-space: nowrap; }
th button { all: unset; display: block; padding: 7px 10px; cursor: pointer; width: 100%; box-sizing: border-box; }
th button:focus-visible { outline: 2px solid var(--now); outline-offset: -2px; }
th.num button { text-align: right; }
th[aria-sort="descending"] button::after { content: " ↓"; } th[aria-sort="ascending"] button::after { content: " ↑"; }
td { border-bottom: 1px solid var(--rule-soft); padding: 7px 10px; vertical-align: top; }
tr:hover td { background: var(--sheet-2); }
.wt { display: grid; grid-template-columns: 34px 90px; gap: 6px; align-items: center; }
.wt b { font-variant-numeric: tabular-nums; text-align: right; font-size: 13px; }
.wbar { display: flex; height: 8px; background: var(--rule-soft); }
.wbar i, .legend i { display: block; }
.w-client { background: var(--bar); } .w-main { background: var(--sess); } .w-calls { background: var(--plan); } .w-code { background: var(--ink-3); } .w-model { background: var(--late); }
.mk { display: inline-block; font: 600 11px var(--f-mono); text-transform: uppercase; letter-spacing: .04em; padding: 1px 6px; border: 1px solid; }
.mk-core { color: var(--ok); background: var(--ok-soft); } .mk-lighter { color: var(--plan); background: var(--plan-soft); } .mk-cut { color: var(--late); background: var(--late-soft); }
td.what { min-width: 280px; max-width: 420px; }
td.what summary { cursor: pointer; list-style: none; } td.what summary::-webkit-details-marker { display: none; }
td.what summary b::before { content: "▸ "; color: var(--ink-3); font-weight: 400; } td.what details[open] summary b::before { content: "▾ "; }
td.what .kind { font-size: 11.5px; color: var(--ink-3); display: block; }
td.what summary code { display: block; }
td.why { min-width: 260px; max-width: 380px; color: var(--ink-2); }
.facts { list-style: none; padding: 8px 0 2px; display: grid; gap: 4px; font-size: 12.5px; }
.facts li { display: grid; grid-template-columns: 78px minmax(0, 1fr); gap: 8px; }
.facts li > span:first-child { color: var(--ink-3); }
.method { display: grid; gap: 0; border: 1px solid var(--rule); border-bottom: 0; }
.method p, .method li { max-width: 92ch; color: var(--ink-2); font-size: 13.5px; }
.method ul { padding-left: 18px; display: grid; gap: 4px; }
.method h4 { font-size: 13px; color: var(--ink); }
@media (max-width: 860px) {
  body { grid-template-columns: 1fr; }
  .rail { position: static; height: auto; }
  .rail nav { flex-direction: row; flex-wrap: wrap; padding: 6px 8px; } .rail nav a { padding: 5px 10px; border-left: 0; } .rail nav a span { display: none; }
  .ws { padding: 22px 16px 60px; }
  .tools { position: static; } .tools .shown { margin-left: 0; }
  .stats div { min-width: 33%; }
}
@media print { .rail, .tools { display: none; } body { display: block; } .scroll { overflow: visible; } details { open: true; } }
</style>
</head>
<body>
<aside class="rail">
  <div class="brand"><b>Mission Control</b><span>Trim audit · ${esc(m.sha.slice(0, 7))}</span></div>
  <nav aria-label="Sections">
    <a href="#summary">Summary</a>
    <a href="#purposes">What MC is for <span>${core.length}</span></a>
    <a href="#rows">Every row <span>${rows.length}</span></a>
    <a href="#method">Method</a>
  </nav>
  <div class="foot">
    <div class="theme" role="group" aria-label="Theme"><button type="button" data-t="auto" aria-pressed="true">Auto</button><button type="button" data-t="light" aria-pressed="false">Light</button><button type="button" data-t="dark" aria-pressed="false">Dark</button></div>
    <span>Written by <code>ops audit</code> ${esc(pt(m.at))} PT in ${Math.round(m.ms / 1000)} s${m.load ? `, peak load ${m.load.avg} on ${m.load.cores} cores` : ""}.</span>
  </div>
</aside>
<main class="ws">
<section id="summary">
  <p class="eyebrow">TRIM-1 · gh#402 · for Lannon to decide</p>
  <h1>Everything Mission Control runs, by weight</h1>
  <p class="lede">Each page, tab, panel, API route, poll and heartbeat job, weighed by the client JavaScript only it ships, the main-thread time and calls it costs while open, and the code only it holds. Each has a suggested mark and one line of why. The marks are suggestions: nothing is cut in this issue.</p>
  <div class="stats">
    <div><b>${rows.length}</b><span>rows</span></div>
    <div class="s-core"><b>${marks.core}</b><span>core</span></div>
    <div class="s-lighter"><b>${marks.lighter}</b><span>lighter</span></div>
    <div class="s-cut"><b>${marks.cut}</b><span>cut</span></div>
    ${kinds.map(([k, c]) => `<div><b>${c}</b><span>${KIND[k].toLowerCase()}${c === 1 ? "" : "s"}</span></div>`).join("")}
  </div>
  ${m.usageDays < 7 ? `<p class="warn">The hit counter has ${m.usageDays} day${m.usageDays === 1 ? "" : "s"} of v2 use so far${m.usageFrom ? ` (since ${esc(m.usageFrom)})` : ""}. A v2 row is marked cut only after 7 days with at most one browser hit. Until then, rows with no core purpose are marked lighter and say so. Run <code>ops audit</code> again after a week.</p>` : ""}
  ${m.v1Served ? "" : `<p class="warn">v1 (the :3002 app) isn't served: nothing listens on :3002${m.v1LastRun ? `, and its <code>.next</code> in the live checkout was last written ${esc(m.v1LastRun)}` : ""}. That absence is the usage evidence behind every v1 cut. v1 has no hit counter.</p>`}
  ${m.dirty ? `<p class="warn">The checkout had uncommitted changes: code facts are read at ${esc(m.sha.slice(0, 7))}, and the numbers come from a build of the checkout as it was.</p>` : ""}
</section>

<section id="purposes" aria-labelledby="ph">
  <div class="bp-sec-h"><h2 id="ph">What MC is for</h2><span class="bp-note">from docs/core.md (a draft): each row maps to one of these, or to none</span></div>
  <div class="purposes">${purposes.map((p) => `<div class="bp-sec"><h3>${p.id ? `${esc(p.id)}. ` : ""}${esc(p.name)}</h3><p>${esc(p.what)}</p><p class="pm">${p.rs.length} rows · weight ${n(Math.round(p.rs.reduce((a, r) => a + r.weight.total, 0)))} · ${p.rs.filter((r) => r.mark === "cut").length} cut, ${p.rs.filter((r) => r.mark === "lighter").length} lighter</p></div>`).join("")}</div>
</section>

<section id="rows" aria-labelledby="rh">
  <div class="bp-sec-h"><h2 id="rh">Every row, heaviest first</h2><span class="bp-note">Open a row for its files, calls and links; click a column head to sort.</span></div>
  <div class="tools" role="group" aria-label="Filter rows">
    <div class="seg" data-f="mark" aria-label="Mark"><button type="button" data-v="" aria-pressed="true">All marks</button><button type="button" data-v="core" aria-pressed="false">Core</button><button type="button" data-v="lighter" aria-pressed="false">Lighter</button><button type="button" data-v="cut" aria-pressed="false">Cut</button></div>
    <div class="seg" data-f="kind" aria-label="Kind"><button type="button" data-v="" aria-pressed="true">All kinds</button>${Object.keys(KIND).map((k) => `<button type="button" data-v="${k}" aria-pressed="false">${KIND[k]}</button>`).join("")}</div>
    <div class="seg" data-f="app" aria-label="App"><button type="button" data-v="" aria-pressed="true">All</button><button type="button" data-v="v2" aria-pressed="false">v2</button><button type="button" data-v="v1" aria-pressed="false">v1</button><button type="button" data-v="heartbeat" aria-pressed="false">Heartbeat</button></div>
    <input type="search" placeholder="Find a row, file or reason" aria-label="Find a row">
    <span class="shown" aria-live="polite">${rows.length} of ${rows.length} rows</span>
  </div>
  <div class="legend" aria-label="Weight parts">Weight, in points: ${PARTS.map(([k, l]) => `<span><i class="w-${k}"></i>${l}</span>`).join("")}<span class="quiet">* calls a minute as written in code, not seen</span></div>
  <div class="scroll">
  <table>
    <thead><tr>
      <th aria-sort="descending"><button type="button" data-c="0">Weight</button></th><th><button type="button" data-c="1">Mark</button></th><th><button type="button" data-c="2" data-t="s">What</button></th><th>Why</th><th><button type="button" data-c="4" data-t="s">For</button></th>
      <th class="num"><button type="button" data-c="5">Client JS</button></th><th class="num"><button type="button" data-c="6">Main thread / ${m.seconds} s</button></th><th class="num"><button type="button" data-c="7">Calls / min</button></th><th class="num"><button type="button" data-c="8">Own lines</button></th><th class="num"><button type="button" data-c="9">Hits (${m.usageDays} d)</button></th><th><button type="button" data-c="10">Reached</button></th><th><button type="button" data-c="11" data-t="s">Changed</button></th>
    </tr></thead>
    <tbody>
${body}
    </tbody>
  </table>
  </div>
</section>

<section id="method" aria-labelledby="mh">
  <div class="bp-sec-h"><h2 id="mh">Method</h2><span class="bp-note">how each number was read</span></div>
  <div class="method">
    <div class="bp-sec"><h4>Production builds, never :3010</h4><ul>
      <li>Both apps built with <code>next build</code> from the checkout${m.dirty ? " (with its uncommitted changes)" : ""} into scratch folders under <code>v2/.perf</code>, with <code>MC_AUDIT_MAPS=1</code> (browser source maps on; nothing else changes), then started with <code>next start</code> on free ports. This is <code>ops perf</code>'s server (src/lib/perf-app.ts).</li>
      <li>Both apps ran against one scratch copy of <code>~/.ops</code>, with no tokens, secrets or webhooks, with actions off and Jira pointed at a closed port. Pages that need Jira draw from the board caches in that copy. The real <code>~/.ops</code> was only read.</li>
      <li>Sample keys filled the routes with params: ${Object.entries(m.samples).map(([k, v]) => `<code>${esc(k)}</code> = <code>${esc(v)}</code>`).join(", ") || "none"}.</li></ul></div>
    <div class="bp-sec"><h4>Client JavaScript</h4><ul>
      <li>A page's first load: the build's <code>build-manifest.json</code> root files plus its <code>page_client-reference-manifest.js</code> entry chunks (layout and page), raw bytes with gzip beside. Lazy chunks are left out. Shared by every v2 page: ${m.shared.v2 ? `${kb(m.shared.v2.raw)} (${kb(m.shared.v2.gz)} gzip)` : "—"}; v1: ${m.shared.v1 ? `${kb(m.shared.v1.raw)} (${kb(m.shared.v1.gz)} gzip)` : "—"}.</li>
      <li>A page's Client JS column is the chunks only it loads, from the manifests. Everyone else's is its own share. Every chunk's source map gives each source file's generated bytes, and a row's share is the bytes of the files only it reaches, plus the packages only those files import. ${m.mapped ? `The maps account for ${m.coverage ?? "—"}% of the client JavaScript.` : "This build had no source maps, so the column is empty."}</li></ul></div>
    <div class="bp-sec"><h4>Idle in Chromium</h4><ul>
      <li>Each page, and each tab with a URL, was opened in headless Chromium at 1440×900, loaded, given 3 s to settle, then left idle for ${m.seconds} s, ${m.atOnce} at a time, each in its own context. A page that hasn't loaded within 40 s is left out of its batch and tried once more, 4 at a time, with 120 s to load.</li>
      <li>Calls a minute: every read in that window (fetch, xhr, a document, a stream), counted per path. Router prefetches, assets (fonts, images) and the build's static files are counted apart and left out. An API route's figure is its busiest idle page's. A poll's is what its routes received on its pages; where none of its pages was open, it's the rate written in code, marked *.</li>
      <li>Main thread: one Chromium trace per batch (<code>devtools.timeline</code>, <code>toplevel</code>). This is the sum of top-level <code>RunTask</code> thread time on each renderer's <code>CrRendererMain</code>, matched to its page by a <code>performance.mark</code> each page writes once the trace runs. Performance metrics' <code>TaskDuration</code> is the fallback when a renderer can't be matched.</li>
      ${unmeasured.length ? `<li>Not measured: ${unmeasured.map((r) => `<code>${esc(r.id)}</code> (${esc(r.idle!.why)})`).join("; ")}.</li>` : ""}
      <li>Tabs switched by a click (no URL), panels, API routes and heartbeat jobs aren't opened alone. Their numbers come from the pages that hold or call them. Jobs aren't timed, because they act on live windows.</li></ul></div>
    <div class="bp-sec"><h4>Code, links and usage</h4><ul>
      <li>Files and lines come from the import graph at <code>${esc(m.sha.slice(0, 7))}</code> (<code>ops imports</code>). "Only it" is what that row reaches that nothing else reaches once the row is gone, counting every page, route, layout, the proxy and the CLI as roots. Tests don't count.</li>
      <li>Reached: for a page or tab, the files whose path literals link to it, with the nav counted apart. For a panel, the files that import it. For a route, the files that call it, including the heartbeat's curl to :3010. Changed is the newest commit date among the row's own files.</li>
      <li>Hits come from <code>~/.ops/usage</code>, the v2 app's hit counter (<code>ops usage</code>): browser hits only, over the last ${m.usageDays} counted day${m.usageDays === 1 ? "" : "s"}. A panel's or poll's hits are its pages' hits.</li></ul></div>
    <div class="bp-sec"><h4>Weight and marks</h4><ul>
      <li>Weight, in points: 1 per 10 KB of client JS only the row ships, 1 per 100 ms of main thread per idle minute, 1 per call a minute, 1 per 500 lines only it holds, and 5 for a job whose code reaches <code>claude -p</code> each beat.</li>
      <li><b>core</b>: it serves a purpose in core.md and isn't heavy. <b>lighter</b>: it serves a purpose but is heavy, meaning top quarter by weight with weight ≥ 3, or ≥ 12 calls a minute, or ≥ 1 s of main thread, or ≥ 100 KB of its own JS. Rows with no purpose whose usage can't yet rule them out are also lighter.</li>
      <li><b>cut</b>: no purpose, and usage shows it unused. For v2, that means at most one browser hit over 7 or more counted days. For v1, it means nothing serves v1. A heartbeat job has no hits, so it's never marked cut.</li></ul></div>
    ${m.notes.length ? `<div class="bp-sec"><h4>Notes from this run</h4><ul>${m.notes.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>` : ""}
  </div>
</section>
</main>
<script>
const root = document.documentElement;
function setTheme(t) { if (t === "auto") root.removeAttribute("data-theme"); else root.setAttribute("data-theme", t); document.querySelectorAll(".theme button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.t === t))); try { localStorage.setItem("bp-theme", t); } catch {} }
let saved = "auto"; try { saved = localStorage.getItem("bp-theme") || "auto"; } catch {}
setTheme(saved);
document.querySelectorAll(".theme button").forEach((b) => b.addEventListener("click", () => setTheme(b.dataset.t)));
const tbody = document.querySelector("tbody"), all = [...tbody.rows], shown = document.querySelector(".shown"), q = document.querySelector('.tools input');
const f = { mark: "", kind: "", app: "" };
function apply() {
  const s = q.value.trim().toLowerCase(); let k = 0;
  for (const r of all) { const on = (!f.mark || r.dataset.mark === f.mark) && (!f.kind || r.dataset.kind === f.kind) && (!f.app || r.dataset.app === f.app) && (!s || r.dataset.q.includes(s)); r.hidden = !on; if (on) k++; }
  shown.textContent = k + " of " + all.length + " rows";
}
document.querySelectorAll(".seg[data-f]").forEach((g) => g.addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; f[g.dataset.f] = b.dataset.v; g.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b))); apply(); }));
q.addEventListener("input", apply);
document.querySelectorAll("th button").forEach((b) => b.addEventListener("click", () => {
  const th = b.parentElement, c = Number(b.dataset.c), str = b.dataset.t === "s", down = th.getAttribute("aria-sort") !== "descending";
  document.querySelectorAll("th").forEach((x) => x.removeAttribute("aria-sort")); th.setAttribute("aria-sort", down ? "descending" : "ascending");
  const val = (r) => { const v = r.cells[c].dataset.v; return str ? v : Number(v); };
  all.sort((a, b) => { const x = val(a), y = val(b); const d = str ? String(x).localeCompare(String(y)) : x - y; return down ? -d : d; });
  for (const r of all) tbody.appendChild(r);
}));
</script>
</body>
</html>
`;
}
