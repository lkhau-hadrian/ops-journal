// The blueprint's two pages (gh#261, docs/blueprint-stays-current.md §2.1): blueprint.html, the
// picture to click, and blueprint.md, the reading version, both from blueprint.json alone. The
// HTML is one self-contained file in the look of docs/ticket-workshop-wireframes.html (#272's
// shared bp-* styles replace its own block once they land). Pure: no fs, no network.
import { layoutDesign } from "../../v2/src/lib/plan-layout.ts";
import { changedParts, type Blueprint, type Machine, type Part, type Version } from "./blueprint.ts";

const esc = (s: unknown) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const code = (s: string) => esc(s).replace(/`([^`]+)`/g, "<code>$1</code>");
const n = (x: number) => x.toLocaleString("en-US");
const pl = (k: number, w: string) => `${k} ${w}${k === 1 ? "" : "s"}`;
const short = (p: string) => p.replace(/^src\/lib\//, "lib/").replace(/^v2\/src\//, "v2/");
const lines = (p: Part) => p.files.reduce((a, f) => a + f.loc, 0);
const KIND: Record<string, string> = { file: "file", module: "module", route: "server", ui: "screen", store: "store", cli: "command", seat: "seats", external: "outside" };
const LAYERS = [["runs", "Runs it"], ["screens", "Screens"], ["work", "The work"], ["keeps", "Keeps it"]] as const;
const W = 150, H = 52;
const two = (s: string, max: number) => { if (s.length <= max) return [s]; const w = s.split(" "); let a = ""; while (w.length && (a + " " + w[0]).trim().length <= max) a = (a + " " + w.shift()).trim(); return [a, w.join(" ")]; };

/** A machine as one strip in the code's state order (plan-layout.ts layoutMachine's arcs, without its reachability reorder). */
function stripOf(m: Machine) {
  const SW = 100, SH = 30, GAP = 112, ARC = 26, PAD = 12, row = m.states;
  const span = (v: { from: string; to: string }) => Math.abs(row.indexOf(v.to) - row.indexOf(v.from));
  const over = m.moves.filter((v) => row.indexOf(v.to) > row.indexOf(v.from) && span(v) > 1);
  const top = PAD + 14 + (over.length ? ARC * Math.min(3, Math.max(...over.map(span))) : 0);
  const states = row.map((id, i) => ({ id, x: PAD + i * (SW + GAP), y: top, w: SW, h: SH }));
  const at = Object.fromEntries(states.map((b) => [b.id, b]));
  let lowest = top + SH; const moves: (Machine["moves"][number] & { d: string; at: { x: number; y: number }; back: boolean })[] = [];
  for (const v of m.moves) {
    const a = at[v.from], b = at[v.to], k = Math.min(3, Math.max(1, span(v))), x1 = a.x + a.w / 2, x2 = b.x + b.w / 2;
    if (row.indexOf(v.to) > row.indexOf(v.from)) {
      if (span(v) === 1) moves.push({ ...v, d: `M${a.x + a.w},${a.y + SH / 2} L${b.x},${b.y + SH / 2}`, at: { x: (a.x + a.w + b.x) / 2, y: a.y + SH / 2 - 7 }, back: false });
      else { const peak = a.y - ARC * k; moves.push({ ...v, d: `M${x1},${a.y} C${x1},${peak} ${x2},${peak} ${x2},${a.y}`, at: { x: (x1 + x2) / 2, y: peak + ARC * 0.25 * k - 2 }, back: false }); }
    } else { const y = a.y + SH, low = y + ARC * k + 4; lowest = Math.max(lowest, low); moves.push({ ...v, d: `M${x1},${y} C${x1},${low} ${x2},${low} ${x2},${y}`, at: { x: (x1 + x2) / 2, y: low - ARC * 0.25 * k + 8 }, back: true }); }
  }
  return { states, moves, w: states[states.length - 1].x + SW + PAD, h: lowest + PAD + 6 };
}

const prLinks = (v: Version) => (v.prs ?? []).map((n) => `<a href="https://github.com/lkhau-hadrian/ops-journal/pull/${n}">#${n}</a>`).join(" ");
const byOf = (v: Version) => (Array.isArray(v.by) ? v.by : [v.by]).join(", ");
/** One version in the History: when, whose, which PRs, its line, and what it added and took away. */
function histItem(v: Version): string {
  const a = v.added, r = v.removed, chip = (t: string, add: boolean) => `<span${add ? ' class="add"' : ""}>${esc(t)}</span>`;
  const chips = [...(a?.parts ?? []).map((p) => chip(`+ part ${p}`, true)), a?.files.length ? chip(`+ ${pl(a.files.length, "file")}`, true) : "", a?.links.length ? chip(`+ ${pl(a.links.length, "link")}`, true) : "",
    ...(r?.parts ?? []).map((p) => chip(`− part ${p}`, false)), r?.files.length ? chip(`− ${pl(r.files.length, "file")}`, false) : "", r?.links.length ? chip(`− ${pl(r.links.length, "link")}`, false) : ""].join("");
  return `<li id="v${v.version}"><div class="hist-h"><b>v${v.version}</b><span>${esc(v.at)}</span><code>${esc(v.commit)}</code><span>${esc(byOf(v))}</span>${v.prs?.length ? `<span>${pl(v.prs.length, "PR")}: ${prLinks(v)}</span>` : ""}</div><p>${code(v.what)}</p>${chips ? `<p class="hist-k">${chips}</p>` : ""}</li>`;
}

/** blueprint.html and blueprint.md for one version. */
export function renderBlueprint(bp: Blueprint): { html: string; md: string } {
const P = Object.fromEntries(bp.parts.map((p) => [p.id, p]));
const O = Object.fromEntries(bp.outside.map((p) => [p.id, p]));
const nameOf = (id: string) => (P[id] ?? O[id])?.label ?? id;
const S = bp.stats;
const laid = layoutDesign(bp.design.parts, bp.design.links);
// ── the map: hand-placed, by layer ──
const POS: Record<string, [number, number, number?]> = Object.fromEntries([...bp.parts, ...bp.outside].map((p) => [p.id, p.at ?? [0, 0]]));
const BANDS: [string, number, number][] = [["Runs it", 16, 82], ["Screens", 112, 82], ["The work", 208, 166], ["Keeps it", 396, 82]];
const box = (id: string) => { const [x, y, w] = POS[id]; return { x, y, w: w ?? W, h: H }; };
const mapParts = [...bp.parts, ...bp.outside].map((p) => {
  const b = box(p.id), [t1, t2] = two(p.label, 20);
  const ext = !P[p.id];
  return `<g class="bp-part${ext ? " ext" : ""} k-${p.kind}" data-id="${p.id}" tabindex="0" role="button" aria-label="${esc(p.label)}" transform="translate(${b.x} ${b.y})">
    <rect class="bp-box" width="${b.w}" height="${b.h}"/>${p.kind === "store" ? `<line class="bp-store" x1="0" y1="4" x2="${b.w}" y2="4"/>` : ""}${p.kind === "ui" ? `<line class="bp-ui" x1="0" y1="4" x2="${b.w}" y2="4"/><line class="bp-ui" x1="0" y1="7" x2="${b.w}" y2="7"/>` : ""}
    <text class="bp-t" x="10" y="${t2 ? 18 : 24}">${esc(t1)}</text>${t2 ? `<text class="bp-t" x="10" y="31">${esc(t2)}</text>` : ""}
    ${ext ? "" : `<text class="bp-id" x="10" y="${b.h - 7}">${p.id}</text>`}<text class="bp-k" x="${b.w - 8}" y="${b.h - 7}" text-anchor="end">${ext ? "outside" : `${P[p.id].files.length} ${P[p.id].files.length === 1 ? "file" : "files"}`}</text>
    <g class="bp-badge" transform="translate(${b.w - 8} -9)"><rect x="-22" y="0" width="22" height="16"/><text x="-11" y="12" text-anchor="middle"></text></g>
  </g>`;
}).join("\n");

const machineSvg = (m: Machine) => { const l = stripOf(m);
  const id = m.of.replace(/\W+/g, "");
  return `<figure class="mach bp-frame"><figcaption class="bp-sec-h"><h4>${esc(m.of)}</h4><span class="quiet">${m.states.length} states · ${m.moves.length} moves</span><span class="src">${esc(m.source)}</span></figcaption>${m.note ? `<p class="mnote">${esc(m.note)}</p>` : ""}
  <div class="scroll bp-ground"><svg class="pv fit" viewBox="0 0 ${l.w} ${l.h}" style="max-width:${l.w}px" role="img" aria-label="States of ${esc(m.of)}: ${esc(m.states.join(", "))}">
  <defs><marker id="mh-${id}" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L8,4 L0,8 z" class="bp-ahead"/></marker></defs>
  ${l.moves.map((v) => `<path d="${v.d}" class="bp-wire${v.back ? " back" : ""}" marker-end="url(#mh-${id})"/><text x="${v.at.x}" y="${v.at.y}" text-anchor="middle" class="bp-wl">${esc(v.on)}</text>`).join("")}
  ${l.states.map((b) => `<g class="bp-state${b.id === m.start ? " start" : ""}" transform="translate(${b.x} ${b.y})"><rect width="${b.w}" height="${b.h}" class="bp-box"/><text x="${b.w / 2}" y="${b.h / 2 + 4}" text-anchor="middle" class="bp-sid">${esc(b.id)}</text></g>`).join("")}
  </svg></div></figure>`;
};

const designSvg = (() => {
  const at = Object.fromEntries(laid.boxes.map((b) => [b.id, b]));
  return `<svg class="pv" viewBox="0 0 ${laid.w} ${laid.h}" width="${laid.w}" height="${laid.h}" role="img" aria-label="The design drawn by plan-layout.ts">
  <defs><marker id="pv-d" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L8,4 L0,8 z" class="bp-ahead"/></marker></defs>
  ${laid.edges.map((e) => `<path d="${e.d}" class="bp-wire${e.back ? " back" : ""}" marker-end="url(#pv-d)"/>`).join("")}
  ${bp.design.parts.map((p) => { const b = at[p.id]; const [t1, t2] = two(p.label, 20); return `<g class="bp-dpart" transform="translate(${b.x} ${b.y})"><rect width="${b.w}" height="${b.h}" class="bp-box"/><text x="8" y="${t2 ? 15 : 20}" class="bp-dt">${esc(t1)}</text>${t2 ? `<text x="8" y="27" class="bp-dt">${esc(t2)}</text>` : ""}<text x="${b.w - 6}" y="${b.h - 5}" text-anchor="end" class="bp-k">${KIND[p.kind]}</text></g>`; }).join("")}
  </svg>`;
})();

// ── the beat, in the heartbeat's own order (src/cli/heartbeat.ts tick) ──
const BEAT = bp.beat ?? [];

// ── epics × parts matrix ──
const order = (p: { layer?: string; at?: [number, number, number?] }) => [LAYERS.findIndex(([k]) => k === p.layer), p.at?.[1] ?? 0, p.at?.[0] ?? 0];
const partOrder = [...bp.parts].sort((a, b) => { const x = order(a), y = order(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; }).map((p) => p.id);
const ABBR: Record<string, string> = Object.fromEntries(bp.parts.map((p) => [p.id, p.abbr ?? p.label.split(" ")[0]]));
const openCount: Record<string, number> = Object.fromEntries(partOrder.map((p) => [p, 0]));
for (const e of bp.epics) for (const s of e.subs) if (s.state === "open") for (const p of s.parts) openCount[p]++;
const maxOpen = Math.max(...Object.values(openCount));
const matrix = `<table class="mx">
<thead><tr><th class="mx-n" scope="col">Sub-issue</th>${partOrder.map((p) => `<th scope="col" class="mx-p" title="${esc(nameOf(p))}"><span>${ABBR[p]}</span></th>`).join("")}</tr></thead>
${bp.epics.map((e) => `<tbody data-epic="${e.n}"><tr class="mx-epic"><th colspan="${partOrder.length + 1}" scope="rowgroup"><a href="https://github.com/lkhau-hadrian/ops-journal/issues/${e.n}">#${e.n}</a> ${esc(e.short)} <span>${e.subs.filter((s) => s.state === "open").length} open of ${e.subs.length}</span></th></tr>
${e.subs.map((s) => `<tr class="${s.state}"><th scope="row" class="mx-n"><a href="https://github.com/lkhau-hadrian/ops-journal/issues/${s.n}">#${s.n}</a> <b>${esc(s.code)}</b> ${esc(s.title)}${s.state === "closed" ? ' <em>closed</em>' : ""}</th>${partOrder.map((p) => { const i = s.parts.indexOf(p); return `<td>${i === 0 ? '<i class="c main" title="main part"></i>' : i > 0 ? '<i class="c"></i>' : ""}</td>`; }).join("")}</tr>`).join("\n")}</tbody>`).join("\n")}
<tfoot><tr><th scope="row" class="mx-n">Open sub-issues on each part</th>${partOrder.map((p) => `<td><span class="heat" style="--h:${(openCount[p] / maxOpen).toFixed(2)}">${openCount[p]}</span></td>`).join("")}</tr></tfoot>
</table>`;

const board = new Set(bp.board ?? []);
const hotRows = bp.hot_files.map((h) => `<tr><td><code>${esc(h.path)}</code>${h.new ? ' <em class="new">planned</em>' : ""}${board.has(h.path) ? ' <em class="board">on the board</em>' : ""}</td><td>${esc(nameOf(h.part))}</td><td class="num">${h.open.length}</td><td class="num">${h.subs.length}</td><td>${h.subs.map((x) => `<a href="https://github.com/lkhau-hadrian/ops-journal/issues/${x}">${h.open.includes(x) ? `<b>#${x}</b>` : `#${x}`}</a>`).join(" ")}</td><td>${h.epics.map((x) => `#${x}`).join(" ")}</td><td class="num">${h.commits_30d}</td><td class="num">${h.loc == null ? "–" : n(h.loc)}</td></tr>`).join("\n");

const partSection = (p: Part) => {
  const out = bp.links.filter((l) => l.from === p.id), inn = bp.links.filter((l) => l.to === p.id);
  const subs = (p.touched_by ?? []).filter((t) => t.state === "open");
  return `<article class="part" id="part-${p.id}">
  <header><h3>${esc(p.label)}</h3><span class="kind">${KIND[p.kind]}</span><span class="facts">${pl(p.files.length, "file")} · ${n(lines(p))} lines · ${pl(p.tests.length, "test")}</span></header>
  <p>${code(p.what)}</p>
  <div class="part-cols">
   <div><h4>Rules it keeps</h4><ul>${p.rules.map((r) => `<li>${code(r)}</li>`).join("")}</ul>
   ${p.owns.length ? `<h4>What it owns in ~/.ops</h4><p class="owns">${p.owns.map((o) => `<code>${esc(o.replace("~/.ops/", ""))}</code>`).join(" ")}</p>` : ""}</div>
   <div><h4>Links</h4><ul class="lk">${out.map((l) => `<li><b>${esc(l.label)}</b> ${esc(nameOf(l.to))}: ${code(l.why)}</li>`).join("")}${inn.map((l) => `<li class="in">${esc(nameOf(l.from))} <b>${esc(l.label)}</b> it</li>`).join("")}</ul>
   <h4>Open work on it</h4><p class="subs">${subs.length ? subs.map((t) => `<a href="https://github.com/lkhau-hadrian/ops-journal/issues/${t.n}">${esc(t.code)}</a>`).join(" ") : '<span class="quiet">None.</span>'}</p></div>
  </div></article>`;
};

const fileIndex = bp.parts.map((p) => `<details class="fi" id="files-${p.id}"><summary><b>${esc(p.label)}</b> <span>${pl(p.files.length, "file")} · ${pl(p.tests.length, "test")}</span></summary>
<div class="fi-cols"><ul>${p.files.map((f) => `<li><code>${esc(f.path)}</code><span class="num">${n(f.loc)}</span></li>`).join("")}</ul>
<ul class="fi-t">${p.tests.map((t) => `<li><code>${esc(t)}</code></li>`).join("")}</ul></div></details>`).join("\n");

const minorRows = bp.minor_links.map((m) => `<tr><td>${esc(nameOf(m.from))} → ${esc(nameOf(m.to))}</td><td class="num">${m.imports}</td><td><code>${esc(short(m.via[0].split(" → ")[0]))}</code> → <code>${esc(short(m.via[0].split(" → ")[1]))}</code></td></tr>`).join("\n");

const data = {
  parts: Object.fromEntries([...bp.parts.map((p) => [p.id, { label: p.label, kind: KIND[p.kind], what: p.what, rules: p.rules, owns: p.owns, files: p.files.length, lines: lines(p), tests: p.tests.length, subs: p.touched_by }]), ...bp.outside.map((p) => [p.id, { label: p.label, kind: "outside", what: p.what, ext: true }])]),
  links: bp.links.map(({ from, to, label, why }) => ({ from, to, label, why })),
  epics: bp.epics.map((e) => ({ n: e.n, short: e.short, what: e.what, on_main: e.on_main, subs: e.subs.map(({ n, code, title, state, parts }) => ({ n, code, title, state, parts })) })),
  pos: Object.fromEntries(Object.keys(POS).map((id) => [id, box(id)])),
  changed: changedParts(bp),
  versions: bp.history.map(({ version, at, what }) => ({ version, at, what })),
};

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Mission Control Blueprint</title>
<meta name="description" content="The whole app's system design, read from the code on main at ${bp.read_from.commit}: its parts, how they connect, how things move, and where each epic lands.">
<style>
:root {
  --paper: #f4f6f9; --sheet: #ffffff; --sheet-2: #f7f8fa; --ink: #172033; --ink-2: #536075; --ink-3: #8a94a4;
  --rule: #dce1e9; --rule-soft: #e8ebf0; --bar: #5b73dc; --bar-soft: #dfe6ff; --ok: #398d68; --ok-soft: #e7f6ef;
  --late: #c84a3f; --late-soft: #fbe9e7; --sess: #9b4dff; --sess-soft: #f2e9ff; --plan: #b8860b;
  --nav: #101725; --nav-2: #1a2333; --nav-ink: #dce4f0; --nav-mut: #8a96aa; --nav-rule: #263045;
  --now: var(--bar); --lit: var(--bar); --lit-soft: var(--bar-soft);
  --f-body: -apple-system, system-ui, "Segoe UI", sans-serif; --f-mono: ui-monospace, Menlo, monospace;
  color-scheme: light;
}
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) {
  --paper: #0f141d; --sheet: #161c27; --sheet-2: #1b2230; --ink: #e6ebf3; --ink-2: #aeb8c8; --ink-3: #7f8a9c; --rule: #2a3344; --rule-soft: #222a39;
  --bar: #7b93f2; --bar-soft: #273252; --ok: #4fb286; --ok-soft: #173126; --late: #f08a82; --late-soft: #3a1f1d; --sess: #b98aff; --sess-soft: #2a1f3f; --plan: #e8c04f;
  --nav: #0b1019; --nav-2: #141b28; --nav-rule: #222b3c; color-scheme: dark;
} }
:root[data-theme="dark"] {
  --paper: #0f141d; --sheet: #161c27; --sheet-2: #1b2230; --ink: #e6ebf3; --ink-2: #aeb8c8; --ink-3: #7f8a9c; --rule: #2a3344; --rule-soft: #222a39;
  --bar: #7b93f2; --bar-soft: #273252; --ok: #4fb286; --ok-soft: #173126; --late: #f08a82; --late-soft: #3a1f1d; --sess: #b98aff; --sess-soft: #2a1f3f; --plan: #e8c04f;
  --nav: #0b1019; --nav-2: #141b28; --nav-rule: #222b3c; color-scheme: dark;
}
:root[data-theme="light"] { color-scheme: light; }
* { box-sizing: border-box; }
html { scroll-behavior: smooth; scroll-padding-top: 16px; }
@media (prefers-reduced-motion: reduce) { html { scroll-behavior: auto; } * { transition: none !important; } }
body { margin: 0; background: var(--paper); color: var(--ink); font: 14px/1.5 var(--f-body); -webkit-font-smoothing: antialiased; display: grid; grid-template-columns: 220px minmax(0, 1fr); min-height: 100vh; }
a { color: var(--now); text-decoration: none; } a:hover { text-decoration: underline; }
code { font: 12.5px var(--f-mono); color: var(--ink-2); overflow-wrap: anywhere; }
h1, h2, h3, h4, p, ul, figure { margin: 0; }
:focus-visible { outline: 2px solid var(--now); outline-offset: 2px; }
.num { font-variant-numeric: tabular-nums; text-align: right; }
.quiet { color: var(--ink-3); }

/* rail */
.rail { position: sticky; top: 0; height: 100vh; overflow-y: auto; background: var(--nav); color: var(--nav-ink); display: flex; flex-direction: column; border-right: 1px solid var(--nav-rule); }
.brand { padding: 18px 18px 16px; border-bottom: 1px solid var(--nav-rule); }
.brand b { display: block; font-size: 14px; font-weight: 700; color: #fff; letter-spacing: .01em; }
.brand span { display: block; margin-top: 2px; font: 12px var(--f-mono); color: var(--nav-mut); }
.rail nav { display: flex; flex-direction: column; padding: 10px 0; }
.rail nav a { display: flex; justify-content: space-between; gap: 8px; padding: 7px 18px; color: var(--nav-ink); font-size: 13.5px; border-left: 2px solid transparent; }
.rail nav a span { color: var(--nav-mut); font: 12px var(--f-mono); }
.rail nav a:hover { background: var(--nav-2); text-decoration: none; }
.rail nav a.at { border-left-color: var(--lit-2); background: var(--nav-2); color: #fff; }
.rail .foot { margin-top: auto; padding: 14px 18px 18px; border-top: 1px solid var(--nav-rule); font-size: 12px; color: var(--nav-mut); display: grid; gap: 10px; }
.theme { display: flex; border: 1px solid var(--nav-rule); }
.theme button { flex: 1; padding: 5px 0; background: transparent; border: 0; color: var(--nav-mut); font: 12px var(--f-body); cursor: pointer; }
.theme button + button { border-left: 1px solid var(--nav-rule); }
.theme button[aria-pressed="true"] { background: var(--nav-ink); color: var(--nav); }

/* workspace */
.ws { min-width: 0; padding: 32px clamp(20px, 3vw, 48px) 80px; display: grid; gap: 44px; align-content: start; max-width: 1640px; }
.top { display: grid; gap: 14px; }
.eyebrow { font-size: 12px; letter-spacing: .08em; text-transform: uppercase; color: var(--ink-3); }
h1 { font-size: clamp(26px, 2.2vw, 32px); line-height: 1.15; font-weight: 700; letter-spacing: -.015em; text-wrap: balance; }
.lede { max-width: 78ch; color: var(--ink-2); font-size: 16px; }
.stats { display: flex; flex-wrap: wrap; border: 1px solid var(--rule); background: var(--sheet); }
.stats div { padding: 10px 18px; border-right: 1px solid var(--rule); }
.stats div:last-child { border-right: 0; }
.stats b { display: block; font-size: 20px; font-weight: 650; font-variant-numeric: tabular-nums; }
.stats span { font-size: 12.5px; color: var(--ink-3); }
section { display: grid; gap: 16px; min-width: 0; }
section > header { display: grid; gap: 4px; border-bottom: 1px solid var(--rule); padding-bottom: 10px; }
h2 { font-size: 20px; font-weight: 700; letter-spacing: -.01em; }
section > header p { color: var(--ink-2); max-width: 90ch; }
.sheet { background: var(--sheet); border: 1px solid var(--rule); }
.scroll { overflow-x: auto; }

/* ── blueprint look: docs/ticket-workshop-wireframes.html (#272 makes this a shared bp-* set; swap to it once it lands) ── */
.bp-ground { background-color: var(--paper); background-image: radial-gradient(var(--rule) 1px, transparent 1px); background-size: 22px 22px; }
.bp-frame { background: var(--sheet); border: 1px solid var(--rule); min-width: 0; }
.bp-sec-h { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; padding: 10px 14px; border-bottom: 1px solid var(--rule); background: var(--sheet); }
.bp-sec-h h4 { margin: 0; font-size: 12px; text-transform: uppercase; letter-spacing: .06em; color: var(--ink-2); font-weight: 650; }
.bp-sec-h .quiet { font-size: 12px; }
.bp-sec-h .src { font: 11.5px var(--f-mono); color: var(--ink-3); }
svg text { font-family: var(--f-body); }
.bp-wire { fill: none; stroke: var(--ink-3); stroke-width: 1.2; }
.bp-wire.back { stroke-dasharray: 4 3; }
.bp-wire.lit { stroke: var(--ink); stroke-width: 2; }
.bp-ahead { fill: var(--ink-3); } .bp-ahead.lit { fill: var(--ink); }
.bp-wl { font-size: 10.5px; font-style: italic; fill: var(--ink-3); paint-order: stroke; stroke: var(--sheet); stroke-width: 4px; stroke-linejoin: round; }
.bp-wl.lit { fill: var(--ink); font-weight: 600; }
.bp-id { font: 10px var(--f-mono); fill: var(--ink-3); }

/* the map */
.mapwrap { display: grid; grid-template-columns: minmax(0, 1fr) clamp(300px, 22vw, 380px); }
.map { min-width: 0; border-right: 1px solid var(--rule); display: grid; grid-template-rows: auto auto 1fr auto; }
.seg-row { display: flex; flex-wrap: wrap; gap: 6px 10px; align-items: center; padding: 10px 14px; border-bottom: 1px solid var(--rule); }
.seg-row > span { font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: var(--ink-3); }
.seg { display: inline-flex; flex-wrap: wrap; border: 1px solid var(--rule); }
.seg button { border: 0; border-right: 1px solid var(--rule); background: var(--sheet); color: var(--ink); padding: 5px 10px; cursor: pointer; font: 13px var(--f-body); }
.seg button:last-child { border-right: 0; }
.seg button b { font: 600 12px var(--f-mono); margin-right: 5px; }
.seg button:hover { background: var(--sheet-2); }
.seg button[aria-pressed="true"] { background: var(--ink); color: var(--sheet); }
.stage { overflow-x: auto; padding: 8px 6px 4px; }
.stage svg { display: block; width: 100%; min-width: 760px; max-width: 1280px; margin: 0 auto; height: auto; }
.bp-band rect { fill: none; stroke: var(--rule); }
.bp-band text, .bp-out-h { fill: var(--ink-2); font-size: 11px; font-weight: 650; letter-spacing: .06em; text-transform: uppercase; }
.bp-out { fill: none; stroke: var(--rule); }
#edges .bp-wire { opacity: .45; }
#edges .bp-wire.lit { opacity: 1; }
#edges .bp-wire.off { opacity: .07; }
.bp-part { cursor: pointer; }
.bp-box { fill: var(--sheet); stroke: var(--ink-3); stroke-width: 1; }
.bp-part.ext .bp-box { fill: var(--paper); stroke: var(--ink-3); stroke-dasharray: 1 2.5; }
.bp-store, .bp-ui { stroke: var(--ink-3); stroke-width: 1; fill: none; }
.bp-t { fill: var(--ink); font-size: 12.5px; font-weight: 650; }
.bp-k { fill: var(--ink-3); font: 10px var(--f-mono); }
.bp-part.ext .bp-t { fill: var(--ink-2); font-weight: 500; }
.bp-badge { display: none; } .bp-badge rect { fill: var(--bar); } .bp-badge text { fill: var(--sheet); font: 700 10.5px var(--f-mono); }
.bp-part:hover .bp-box { stroke: var(--ink); }
.bp-part:focus { outline: none; } .bp-part:focus-visible .bp-box { stroke: var(--bar); stroke-width: 2.5; }
.bp-part.sel .bp-box { stroke: var(--ink); stroke-width: 2.5; }
.bp-part.nb .bp-box { stroke: var(--ink); stroke-width: 1.5; }
.bp-part.dim .bp-box { stroke: var(--rule); } .bp-part.dim .bp-t, .bp-part.dim .bp-k, .bp-part.dim .bp-id { fill: var(--ink-3); opacity: .55; } .bp-part.dim .bp-ui, .bp-part.dim .bp-store { stroke: var(--rule); }
.bp-part.since .bp-box { stroke: var(--bar); stroke-width: 1.5; stroke-dasharray: 5 3; } /* changed since the version picked: #272's "new" */
.hist { list-style: none; margin: 0; padding: 0; border-top: 1px solid var(--rule); }
.hist li { background: var(--sheet); border: 1px solid var(--rule); border-top: 0; padding: 12px 16px; display: grid; gap: 6px; }
.hist-h { display: flex; flex-wrap: wrap; gap: 4px 14px; align-items: baseline; font-size: 13px; color: var(--ink-2); }
.hist-h b { font: 650 15px var(--f-mono); color: var(--ink); }
.hist li > p { max-width: 90ch; }
.hist-k { display: flex; flex-wrap: wrap; gap: 6px; }
.hist-k span { font: 11.5px var(--f-mono); border: 1px solid var(--rule); padding: 1px 6px; color: var(--ink-2); }
.hist-k span.add { border-color: var(--bar); color: var(--ink); }
em.board { font-style: normal; font-size: 11px; color: var(--bar); border: 1px solid currentColor; padding: 0 4px; }
.bp-part.lit1 .bp-box { fill: var(--bar-soft); stroke: var(--bar); }
.bp-part.lit2 .bp-box { fill: var(--bar-soft); stroke: var(--bar); stroke-width: 2; }
.bp-part.lit1 .bp-badge, .bp-part.lit2 .bp-badge { display: inline; }
.legend { display: flex; flex-wrap: wrap; gap: 6px 16px; padding: 8px 14px 10px; font-size: 12px; color: var(--ink-3); border-top: 1px solid var(--rule); background: var(--sheet); }
.legend i { display: inline-block; width: 18px; height: 11px; border: 1px solid var(--ink-3); vertical-align: -1px; margin-right: 5px; background: var(--sheet); }
.legend i.ui { box-shadow: inset 0 3px 0 var(--sheet), inset 0 4px 0 var(--ink-3); } .legend i.st { box-shadow: inset 0 3px 0 var(--sheet), inset 0 4px 0 var(--ink-3); } .legend i.ex { border-style: dotted; background: var(--paper); }
.legend i.lt { background: var(--bar-soft); border-color: var(--bar); }
.panel { padding: 18px 20px; display: grid; gap: 12px; align-content: start; font-size: 14px; max-height: 720px; overflow-y: auto; }
.panel h3 { font-size: 17px; }
.panel .kind { font: 11.5px var(--f-mono); color: var(--ink-3); }
.panel p { color: var(--ink-2); }
.panel h4 { font-size: 11.5px; letter-spacing: .08em; text-transform: uppercase; color: var(--ink-3); font-weight: 600; margin-top: 4px; }
.panel ul { padding-left: 16px; display: grid; gap: 5px; color: var(--ink-2); }
.panel .lk { list-style: none; padding: 0; }
.panel .lk li { border-left: 2px solid var(--rule); padding-left: 9px; }
.panel .lk b { color: var(--lit); font-weight: 600; }
.panel .lk button { font: inherit; font-weight: 600; color: var(--ink); background: none; border: 0; padding: 0; cursor: pointer; text-decoration: underline; text-decoration-color: var(--rule); text-underline-offset: 3px; }
.panel .sub { display: grid; grid-template-columns: 50px 1fr; gap: 2px 8px; }
.panel .sub b { font: 600 12px var(--f-mono); }
.panel .sub.closed { color: var(--ink-3); }
.hint { color: var(--ink-3); font-size: 13.5px; }

/* parts reference */
.parts { display: grid; grid-template-columns: repeat(auto-fill, minmax(560px, 1fr)); gap: 0; border-top: 1px solid var(--rule); border-left: 1px solid var(--rule); }
.part { background: var(--sheet); border-right: 1px solid var(--rule); border-bottom: 1px solid var(--rule); padding: 18px 20px; display: grid; gap: 10px; align-content: start; }
.part header { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 12px; }
.part h3 { font-size: 16.5px; }
.part .kind { font: 11.5px var(--f-mono); color: var(--ink-3); border: 1px solid var(--rule); padding: 0 6px; }
.part .facts { margin-left: auto; font-size: 12.5px; color: var(--ink-3); font-variant-numeric: tabular-nums; }
.part > p { color: var(--ink-2); max-width: 80ch; }
.part-cols { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; font-size: 13.5px; }
.part h4 { font-size: 11.5px; letter-spacing: .08em; text-transform: uppercase; color: var(--ink-3); font-weight: 600; margin: 6px 0 4px; }
.part ul { padding-left: 16px; display: grid; gap: 4px; color: var(--ink-2); }
.part .lk { list-style: none; padding: 0; }
.part .lk b { color: var(--lit); font-weight: 600; }
.part .lk li.in { color: var(--ink-3); }
.part .owns { display: flex; flex-wrap: wrap; gap: 4px 10px; }
.part .subs { display: flex; flex-wrap: wrap; gap: 4px 10px; font: 12.5px var(--f-mono); }

/* beat */
.beat { list-style: none; padding: 0; counter-reset: b; border-top: 1px solid var(--rule); }
.beat li { counter-increment: b; display: grid; grid-template-columns: 44px 150px minmax(0, 1fr) minmax(0, 300px); gap: 14px; padding: 10px 14px; border-bottom: 1px solid var(--rule); background: var(--sheet); align-items: baseline; }
.beat li::before { content: counter(b, decimal-leading-zero); font: 12px var(--f-mono); color: var(--ink-3); }
.beat b { font-weight: 600; }
.beat p { color: var(--ink-2); }
.beat code { font-size: 12px; }

/* machines */
.mnote { font-size: 13px; color: var(--ink-2); max-width: 90ch; }
.machs { display: grid; grid-template-columns: 1fr; gap: 16px; }
.mach { display: grid; }
.mach .mnote { max-width: none; padding: 8px 14px; border-bottom: 1px solid var(--rule); background: var(--sheet); }
.mach .scroll { padding: 6px 8px; }
.bp-state .bp-box { fill: var(--sheet); stroke: var(--ink-3); }
.bp-state.start .bp-box { stroke: var(--ink); stroke-width: 1.5; }
.bp-sid { font: 600 11px var(--f-mono); fill: var(--ink); }
svg.pv { display: block; max-width: none; } svg.pv.fit { width: 100%; min-width: 760px; height: auto; }
.bp-dt { fill: var(--ink); font-size: 11.5px; font-weight: 650; }

/* matrix */
.mxwrap { overflow-x: auto; }
.mx { border-collapse: collapse; width: 100%; min-width: 1060px; background: var(--sheet); border: 1px solid var(--rule); font-size: 13px; }
.mx th, .mx td { border-bottom: 1px solid var(--rule-soft); }
.mx thead th { position: sticky; top: 0; background: var(--sheet); border-bottom: 1px solid var(--rule); font-weight: 600; font-size: 12px; color: var(--ink-2); padding: 8px 4px; }
.mx .mx-n { text-align: left; font-weight: 400; padding: 6px 12px; width: 44%; }
.mx .mx-p { width: 3.7%; }
.mx td { text-align: center; border-left: 1px solid var(--rule-soft); padding: 0; }
.mx tbody tr:not(.mx-epic):hover { background: var(--sheet-2); }
.mx .mx-epic th { text-align: left; padding: 12px 12px 6px; font-size: 13.5px; font-weight: 650; background: var(--sheet-2); border-bottom: 1px solid var(--rule); }
.mx .mx-epic span { font-weight: 400; color: var(--ink-3); margin-left: 8px; font-size: 12.5px; }
.mx .mx-n a { font: 12px var(--f-mono); }
.mx .mx-n b { font: 600 12px var(--f-mono); margin-right: 4px; }
.mx tr.closed .mx-n, .mx tr.closed .c { opacity: .55; }
.mx em { font-style: normal; font-size: 11px; color: var(--ok); border: 1px solid currentColor; padding: 0 4px; margin-left: 4px; }
.c { display: inline-block; width: 12px; height: 12px; border: 1px solid var(--ink-3); vertical-align: middle; }
.c.main { background: var(--bar-soft); border-color: var(--bar); border-width: 1.5px; }
.mx tfoot th, .mx tfoot td { border-top: 1px solid var(--rule); padding: 8px 4px; font-weight: 600; }
.heat { display: inline-block; min-width: 26px; padding: 2px 0; font: 600 12px var(--f-mono); background: color-mix(in srgb, var(--lit) calc(var(--h) * 85%), transparent); color: var(--ink); }
.mxnote { display: flex; flex-wrap: wrap; gap: 6px 18px; font-size: 12.5px; color: var(--ink-3); }
.mxnote .c { width: 10px; height: 10px; margin-right: 4px; }

/* tables */
.tbl { width: 100%; border-collapse: collapse; background: var(--sheet); border: 1px solid var(--rule); font-size: 13.5px; }
.tbl th { text-align: left; font-size: 12px; font-weight: 600; color: var(--ink-3); padding: 8px 12px; border-bottom: 1px solid var(--rule); white-space: nowrap; }
.tbl th.num { text-align: right; }
.tbl td { padding: 7px 12px; border-bottom: 1px solid var(--rule-soft); vertical-align: top; }
.tbl td a { font: 12px var(--f-mono); }
em.new { font-style: normal; font-size: 11px; color: var(--plan); border: 1px solid currentColor; padding: 0 4px; }

/* file index */
.fis { border-top: 1px solid var(--rule); }
.fi { background: var(--sheet); border: 1px solid var(--rule); border-top: 0; }
.fi summary { padding: 10px 14px; cursor: pointer; display: flex; gap: 12px; align-items: baseline; }
.fi summary span { color: var(--ink-3); font-size: 12.5px; }
.fi-cols { display: grid; grid-template-columns: 1fr 1fr; gap: 0 24px; padding: 4px 14px 14px; }
.fi ul { list-style: none; padding: 0; display: grid; gap: 1px; }
.fi li { display: flex; justify-content: space-between; gap: 12px; padding: 2px 0; border-bottom: 1px dotted var(--rule-soft); }
.fi li span { font: 12px var(--f-mono); color: var(--ink-3); }
.fi-t li code { color: var(--ink-3); }
.two { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 24px; align-items: start; }
.prose { display: grid; gap: 10px; color: var(--ink-2); max-width: 80ch; }
.prose ul, .prose ol { padding-left: 18px; display: grid; gap: 6px; }
.prose pre { margin: 0; padding: 10px 12px; background: var(--sheet); border: 1px solid var(--rule); overflow-x: auto; font: 12.5px/1.5 var(--f-mono); color: var(--ink); }
details.render > summary { cursor: pointer; padding: 10px 14px; background: var(--sheet); border: 1px solid var(--rule); font-weight: 600; }
details.render > div { border: 1px solid var(--rule); border-top: 0; background: var(--sheet); padding: 12px; overflow-x: auto; }

@media (max-width: 1240px) { .mapwrap { grid-template-columns: 1fr; } .map { border-right: 0; border-bottom: 1px solid var(--rule); } .panel { max-height: none; } .beat li { grid-template-columns: 36px 130px minmax(0, 1fr); } .beat li code { grid-column: 3; } }
@media (max-width: 860px) {
  body { grid-template-columns: 1fr; }
  .rail { position: static; height: auto; }
  .rail nav { flex-direction: row; flex-wrap: wrap; padding: 6px 8px; } .rail nav a { padding: 5px 10px; border-left: 0; } .rail nav a span { display: none; }
  .rail .foot { margin-top: 0; }
  .ws { padding: 22px 16px 60px; }
  .parts { grid-template-columns: 1fr; } .part-cols, .fi-cols, .two { grid-template-columns: 1fr; }
  .beat li { grid-template-columns: 30px 1fr; } .beat li p, .beat li code { grid-column: 2; }
  .stats div { flex: 1 1 40%; border-bottom: 1px solid var(--rule); }
}
</style>
</head>
<body>
<aside class="rail" aria-label="Sections">
  <div class="brand"><b>Mission Control blueprint</b><span>v${bp.version} · main @ ${bp.read_from.commit}</span></div>
  <nav>
    <a href="#picture">The picture <span>${S.parts}</span></a>
    <a href="#parts">The parts <span>${S.source_files}</span></a>
    <a href="#beat">How a beat runs <span>${BEAT.length}</span></a>
    <a href="#machines">How things move <span>${bp.machines.length}</span></a>
    <a href="#epics">Epics on the parts <span>${S.sub_issues}</span></a>
    <a href="#hot">Hot files <span>${bp.hot_files.length}</span></a>
    <a href="#history">History <span>v${bp.version}</span></a>
    <a href="#files">Every file <span>${S.files}</span></a>
    <a href="#current">Keeping it true</a>
  </nav>
  <div class="foot">
    <div class="theme" role="group" aria-label="Theme"><button type="button" data-t="auto">Auto</button><button type="button" data-t="light">Light</button><button type="button" data-t="dark">Dark</button></div>
    <span>Read from the code on ${bp.read_from.date}. Facts from git and gh; the words are a reading of them.</span>
  </div>
</aside>
<main class="ws">
  <div class="top">
    <span class="eyebrow">System design · gh#257 · version ${bp.version}</span>
    <h1>Mission Control, as it is built today</h1>
    <p class="lede">Mission Control is a local app with no database. Every fact sits in a JSON file under <code>~/.ops</code>. Two runners change those files: the <b>heartbeat</b>, which reads transcripts, git and gh every 10 minutes, and the <b><code>ops</code> CLI</b>, which every seat, skill and app button goes through. The rest of the app is the work they drive (the build loop, plans, the reporting chain, docs, terminals) and the screens that draw it. This page places every file in one part, shows what reads, writes and calls what, and maps each open epic onto the parts it changes.</p>
    <div class="stats">
      <div><b>${S.parts}</b><span>parts</span></div>
      <div><b>${n(S.source_files)}</b><span>source files · ${n(S.lines)} lines</span></div>
      <div><b>${S.test_files}</b><span>test files and fixtures</span></div>
      <div><b>${S.links}</b><span>links between parts</span></div>
      <div><b>${S.ops_commands}</b><span>ops commands</span></div>
      <div><b>${S.epics}</b><span>open epics</span></div>
      <div><b>${S.open_sub_issues}<small style="font-size:13px;font-weight:400;color:var(--ink-3)"> / ${S.sub_issues}</small></b><span>sub-issues open</span></div>
    </div>
  </div>

  <section id="picture">
    <header><h2>The picture</h2><p>Each box is a part: the files that do one job. Click a part to light its links and read what it does. Click an epic to see where its open sub-issues land; the number on a box counts them.</p></header>
    <div class="bp-frame mapwrap">
      <div class="map">
        <div class="bp-sec-h"><h4>System map</h4><span class="quiet">${S.parts} parts · ${S.links} links · 5 outside systems</span><span class="src">main @ ${bp.read_from.commit}</span></div>
        <div class="seg-row chips"><span>Light an epic</span><div class="seg" role="group" aria-label="Light an epic's parts">${bp.epics.map((e) => `<button type="button" data-epic="${e.n}" aria-pressed="false" title="${esc(e.title)}"><b>#${e.n}</b>${esc(e.short)}</button>`).join("")}<button type="button" data-clear aria-pressed="false">Clear</button></div></div>
        ${bp.history.length > 1 ? `<div class="seg-row"><span>Changed since</span><div class="seg" role="group" aria-label="Outline the parts changed since a version">${bp.history.slice(0, -1).map((v) => `<button type="button" data-since="${v.version}" aria-pressed="false" title="${esc(`v${v.version}, ${v.at}`)}"><b>v${v.version}</b>${esc(v.at)}</button>`).join("")}</div></div>` : ""}
        <div class="stage bp-ground">
          <svg id="mapsvg" viewBox="0 0 960 480" role="group" aria-label="Mission Control's parts in four layers, with the outside systems on the right">
            <defs><marker id="mk" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L8,4 L0,8 z" class="bp-ahead"/></marker><marker id="mk-on" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L8,4 L0,8 z" class="bp-ahead lit"/></marker></defs>
            ${BANDS.map(([t, y, h]) => `<g class="bp-band"><rect x="0" y="${y}" width="776" height="${h}"/><text x="12" y="${y + 20}">${t}</text></g>`).join("")}
            <rect class="bp-out" x="786" y="18" width="174" height="460"/><text class="bp-out-h" x="790" y="12">Outside</text>
            <g id="edges"></g>
            ${mapParts}
            <g id="labels"></g>
          </svg>
        </div>
        <div class="legend"><span><i></i>module</span><span><i class="ui" style="box-shadow: inset 0 3px 0 var(--sheet), inset 0 4px 0 var(--ink-3), inset 0 6px 0 var(--sheet), inset 0 7px 0 var(--ink-3)"></i>screen</span><span><i class="st"></i>store</span><span><i class="lt"></i>lit by an epic</span><span><i class="ex"></i>outside the three folders</span><span>Lines run from the part that acts to the part it acts on.</span></div>
      </div>
      <div class="panel" id="panel" aria-live="polite"></div>
    </div>
  </section>

  <section id="parts">
    <header><h2>The parts</h2><p>${S.parts} parts. The issue named eleven: store, CLI, heartbeat, build loop and crew, plans, docs and ink, app server, flow map, terminal, Jira tracker, inbox and pings. Four more came out of the code: the <b>reporting chain</b> (chain, reports, Report on…, the digest), <b>PRs and scoreboard</b>, the <b>ticket page</b>, and the <b>V1 desk helpers</b>, which V2 barely touches. Lines and tests are counted per part.</p></header>
    <div class="parts">${bp.parts.map(partSection).join("\n")}</div>
  </section>

  <section id="beat">
    <header><h2>How a beat runs</h2><p>The heartbeat's tick, in its own order (<code>src/cli/heartbeat.ts</code>), every 10 minutes and again when the machine wakes from sleep. Each step is a try of its own, so one failing never stops the rest.</p></header>
    <ol class="beat">${BEAT.map(([t, d, f, p]) => `<li><b>${t}</b><p>${esc(d)} <span class="quiet">· ${esc(nameOf(p))}</span></p><code>${esc(f)}</code></li>`).join("")}</ol>
  </section>

  <section id="machines">
    <header><h2>How things move</h2><p>The four state machines the code keeps, with the states in the code's own order. They're drawn the way <code>plan-layout.ts</code> draws a plan's machines: a move forward runs along or over the row, and a move back arcs under it, dashed.</p></header>
    <div class="machs">${bp.machines.map((m) => machineSvg(m)).join("\n")}</div>
  </section>

  <section id="epics">
    <header><h2>Epics on the parts</h2><p>Every sub-issue of every open epic, and the parts its named files sit in (the files it says it changes or adds). This is what each epic's PM is handed: its rows, and where they cross another epic's.</p></header>
    <div class="mxnote"><span><i class="c main"></i>main part</span><span><i class="c"></i>also touches</span><span>Closed sub-issues are faded. The bottom row counts open sub-issues per part.</span></div>
    <div class="mxwrap">${matrix}</div>
    <div class="prose"><p><b>Open issues outside an epic:</b> ${bp.loose_issues.map((l) => `<a href="https://github.com/lkhau-hadrian/ops-journal/issues/${l.n}">#${l.n}</a> ${esc(l.title)} (${l.parts.map(nameOf).join(", ")})`).join("; ")}.</p></div>
  </section>

  <section id="hot">
    <header><h2>Hot files</h2><p>Files that many epics share: named by three or more sub-issues of the open epics, or by two or more of those epics. The ones a sub-issue still holds open come first, because two Builders on one at once means a merge fight. This list is the seed for 257-2's hot-file board, where a PM can't start a step on a file another ticket holds without the Director's word. Commits are the 30 days before this version&#39;s commit, from <code>git log</code>.</p></header>
    <div class="scroll"><table class="tbl"><thead><tr><th>File</th><th>Part</th><th class="num">Open</th><th class="num">All</th><th>Sub-issues (open in bold)</th><th>Epics</th><th class="num">Commits, 30 days</th><th class="num">Lines</th></tr></thead><tbody>${hotRows}</tbody></table></div>
  </section>

  <section id="history">
    <header><h2>History</h2><p>Each version is the blueprint read again from the code after PRs merged, by <code>ops blueprint fold</code>: what each one added and took away, newest first. On the map, <b>Changed since</b> outlines the parts changed after a version.</p></header>
    <ol class="hist">${[...bp.history].reverse().map(histItem).join("")}</ol>
  </section>

  <section id="files">
    <header><h2>Every file</h2><p>All ${S.files} files under <code>src/lib</code>, <code>src/cli</code> and <code>v2/src</code> on main, each in exactly one part: ${S.source_files} source files on the left, with their line counts, and ${S.test_files} tests and fixtures on the right, filed with the part they test.</p></header>
    <div class="fis">${fileIndex}</div>
    <details class="render"><summary>Other imports between parts (${bp.minor_links.length} pairs, not drawn)</summary><div><p class="hint" style="margin-bottom:8px">Imports between parts that the picture leaves out: mostly shared helpers (status LED, department lists, the store's atomic write) and types. Each row shows the first import found.</p><table class="tbl"><thead><tr><th>From → to</th><th class="num">Imports</th><th>First one</th></tr></thead><tbody>${minorRows}</tbody></table></div></details>
  </section>

  <section id="current">
    <header><h2>Keeping it true</h2><p>The blueprint is read from the code, so a check can say whether it still matches.</p></header>
    <div class="two">
      <div class="prose">
        <p><b>What's in <code>blueprint.json</code>:</b> <code>design</code> is #174's design picture exactly (<code>parts</code>, <code>links</code>, <code>machines</code>), and passes <code>checkPlan</code>'s shape rules, so <code>DesignPicture</code> in <code>plan-view.tsx</code> can draw it as it draws any plan. Beside it: each part's files, tests, rules and owned files; each link's reason and the files that carry it; the epics with their sub-issues; the hot files; and <code>history</code>.</p>
        <p><b>Check it against the code:</b> <code>ops blueprint check</code> says <code>"ok": true</code> while every file under the three folders is in exactly one part, every link's parts and files are there, and every machine's states are still in its source. Otherwise it names each mismatch.</p>
        <p><b>Fold a change in:</b> <code>ops blueprint fold --by gh#N --what "…" --change &lt;plan's blueprint change&gt; --assign &lt;file&gt;=&lt;part&gt;</code> makes the next version. It refuses while any new file has no part, and offers the likely one. <code>ops blueprint show --since &lt;n&gt;</code> says what each version since then added.</p>
        <p><b>How it grows (257-4):</b> an epic's plan proposes its blueprint change (parts added, links changed); on merge the Director folds it in as a new version with a <code>history</code> line, and the weekly report says what changed in the architecture.</p>
      </div>
      <div class="prose">
        <p><b>Its versions</b> are under <a href="#history">History</a>: v${bp.version} is the newest, read at <code>${esc(bp.read_from.commit)}</code> on ${esc(bp.read_from.date)}.</p>
        <p><b>What it leaves out:</b> V1's own pages and components (<code>src/app</code>, <code>src/components</code>), the skills, <code>agents/*.md</code> and <code>scripts/</code> sit outside the three folders. They appear only as the outside boxes the links land on.</p>
      </div>
    </div>
    <details class="render"><summary>The same design as the plan renderer lays it out (plan-layout.ts layoutDesign)</summary><div class="bp-ground">${designSvg}</div></details>
  </section>
</main>
<script>
const D = ${JSON.stringify(data)};
const NS = "http://www.w3.org/2000/svg";
const svg = document.getElementById("mapsvg"), edgesG = document.getElementById("edges"), labG = document.getElementById("labels"), panel = document.getElementById("panel");
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const code = (s) => esc(s).replace(/\`([^\`]+)\`/g, "<code>$1</code>");
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const pairs = new Set(D.links.map((l) => l.from + ">" + l.to));
// wires: leave the side facing the other box, at the point nearest it
function wire(l) {
  const A = D.pos[l.from], B = D.pos[l.to];
  const ac = { x: A.x + A.w / 2, y: A.y + A.h / 2 }, bc = { x: B.x + B.w / 2, y: B.y + B.h / 2 };
  const dx = bc.x - ac.x, dy = bc.y - ac.y;
  const two = pairs.has(l.to + ">" + l.from) ? (l.from < l.to ? -7 : 7) : 0;
  let a, b, ca, cb;
  if (Math.abs(dy) > 40 && (Math.abs(dx) < Math.abs(dy) * 2.6 || A.w > 300 || B.w > 300)) {
    const down = dy > 0;
    const ax = clamp(bc.x, A.x + 18, A.x + A.w - 18) + two, bx = clamp(ac.x, B.x + 18, B.x + B.w - 18) + two;
    a = { x: ax, y: down ? A.y + A.h : A.y }; b = { x: bx, y: down ? B.y : B.y + B.h };
    const k = Math.max(26, Math.abs(b.y - a.y) / 2);
    ca = { x: a.x, y: a.y + (down ? k : -k) }; cb = { x: b.x, y: b.y + (down ? -k : k) };
  } else {
    const right = dx > 0;
    const ay = clamp(bc.y, A.y + 12, A.y + A.h - 12) + two, by = clamp(ac.y, B.y + 12, B.y + B.h - 12) + two;
    a = { x: right ? A.x + A.w : A.x, y: ay }; b = { x: right ? B.x : B.x + B.w, y: by };
    const k = Math.max(30, Math.abs(b.x - a.x) / 2);
    ca = { x: a.x + (right ? k : -k), y: a.y }; cb = { x: b.x + (right ? -k : k), y: b.y };
    if (Math.abs(dy) < 5 && Math.abs(dx) > A.w + 60) { const lift = (l.from < l.to ? -1 : 1) * 34; ca.y += lift; cb.y += lift; a.y = A.y + (lift < 0 ? 10 : A.h - 10); b.y = B.y + (lift < 0 ? 10 : B.h - 10); }
  }
  return "M" + a.x + "," + a.y + " C" + ca.x + "," + ca.y + " " + cb.x + "," + cb.y + " " + b.x + "," + b.y;
}
const edgeEls = D.links.map((l) => {
  const p = document.createElementNS(NS, "path");
  p.setAttribute("d", wire(l)); p.setAttribute("class", "bp-wire"); p.setAttribute("marker-end", "url(#mk)");
  p.dataset.from = l.from; p.dataset.to = l.to;
  const t = document.createElementNS(NS, "title"); t.textContent = D.parts[l.from].label + " " + l.label + " " + D.parts[l.to].label; p.appendChild(t);
  edgesG.appendChild(p); return p;
});
const partEls = [...svg.querySelectorAll(".bp-part")];
const boxes = Object.values(D.pos);
const inBox = (x, y) => boxes.some((b) => x > b.x - 4 && x < b.x + b.w + 4 && y > b.y - 4 && y < b.y + b.h + 4);
let placed = [];
function label(path, text) {
  const len = path.getTotalLength();
  for (const t of [0.5, 0.4, 0.6, 0.3, 0.7, 0.22, 0.78]) {
    const pt = path.getPointAtLength(len * t), w = text.length * 6.2 + 10;
    const r = { x: pt.x - w / 2, y: pt.y - 8, w, h: 16 };
    const hits = inBox(r.x, r.y) || inBox(r.x + r.w, r.y) || inBox(r.x, r.y + r.h) || inBox(r.x + r.w, r.y + r.h) || inBox(pt.x, pt.y);
    const clash = placed.some((q) => r.x < q.x + q.w && r.x + r.w > q.x && r.y < q.y + q.h && r.y + r.h > q.y);
    if (!hits && !clash) { placed.push(r); const g = document.createElementNS(NS, "g"); g.setAttribute("class", "bp-wl-g"); g.innerHTML = '<text class="bp-wl lit" x="' + pt.x + '" y="' + (pt.y + 4) + '" text-anchor="middle">' + esc(text) + "</text>"; labG.appendChild(g); return; }
  }
}
function reset() { placed = []; labG.innerHTML = ""; pressSince(null); edgeEls.forEach((e) => { e.setAttribute("class", "bp-wire"); e.setAttribute("marker-end", "url(#mk)"); }); partEls.forEach((p) => { p.classList.remove("sel", "nb", "dim", "lit1", "lit2", "since"); p.querySelector(".bp-badge text").textContent = ""; }); }
const linkLine = (l, out) => '<li>' + (out ? "<b>" + esc(l.label) + '</b> <button type="button" data-go="' + l.to + '">' + esc(D.parts[l.to].label) + "</button>" : '<button type="button" data-go="' + l.from + '">' + esc(D.parts[l.from].label) + "</button> <b>" + esc(l.label) + "</b> it") + (out ? '<br><span class="quiet">' + code(l.why) + "</span>" : "") + "</li>";
function showPart(id) {
  reset(); pressEpic(null);
  const P = D.parts[id], nb = new Set([id]);
  edgeEls.forEach((e, i) => { const l = D.links[i]; const on = l.from === id || l.to === id; e.setAttribute("class", "bp-wire " + (on ? "lit" : "off")); if (on) { e.setAttribute("marker-end", "url(#mk-on)"); edgesG.appendChild(e); nb.add(l.from); nb.add(l.to); } });
  edgeEls.forEach((e, i) => { const l = D.links[i]; if (l.from === id || l.to === id) label(e, l.label); });
  partEls.forEach((p) => { const pid = p.dataset.id; p.classList.toggle("sel", pid === id); p.classList.toggle("nb", pid !== id && nb.has(pid)); p.classList.toggle("dim", !nb.has(pid)); });
  const out = D.links.filter((l) => l.from === id), inn = D.links.filter((l) => l.to === id);
  const open = (P.subs || []).filter((s) => s.state === "open");
  panel.innerHTML = '<span class="kind">' + esc(P.kind) + (P.ext ? "" : " · " + P.files + (P.files === 1 ? " file" : " files") + " · " + P.lines.toLocaleString() + " lines · " + P.tests + (P.tests === 1 ? " test" : " tests")) + "</span><h3>" + esc(P.label) + "</h3><p>" + code(P.what) + "</p>"
    + (P.rules ? "<h4>Rules it keeps</h4><ul>" + P.rules.map((r) => "<li>" + code(r) + "</li>").join("") + "</ul>" : "")
    + (out.length ? "<h4>It acts on</h4><ul class=\\"lk\\">" + out.map((l) => linkLine(l, true)).join("") + "</ul>" : "")
    + (inn.length ? "<h4>Acted on by</h4><ul class=\\"lk\\">" + inn.map((l) => linkLine(l, false)).join("") + "</ul>" : "")
    + (P.ext ? "" : "<h4>Open sub-issues on it (" + open.length + ")</h4>" + (open.length ? open.map((s) => { const e = D.epics.find((x) => x.subs.some((y) => y.n === s.n)), sub = e.subs.find((y) => y.n === s.n); return '<div class="sub"><b>' + esc(sub.code) + "</b><span>" + esc(sub.title) + "</span></div>"; }).join("") : '<p class="hint">None.</p>') + '<p><a href="#files-' + id + '">Its files</a> · <a href="#part-' + id + '">Its entry</a></p>');
}
function pressEpic(n) { document.querySelectorAll(".chips [data-epic]").forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.epic) === n))); }
function showEpic(n) {
  reset(); pressEpic(n);
  const E = D.epics.find((e) => e.n === n), count = {};
  for (const s of E.subs) if (s.state === "open") for (const p of s.parts) count[p] = (count[p] || 0) + 1;
  partEls.forEach((p) => { const c = count[p.dataset.id] || 0; p.classList.toggle("lit1", c > 0 && c < 3); p.classList.toggle("lit2", c >= 3); p.classList.toggle("dim", c === 0); p.querySelector(".bp-badge text").textContent = c || ""; });
  edgeEls.forEach((e, i) => { const l = D.links[i]; e.setAttribute("class", "bp-wire" + (count[l.from] && count[l.to] ? "" : " off")); });
  panel.innerHTML = '<span class="kind">epic · ' + E.subs.filter((s) => s.state === "open").length + " open of " + E.subs.length + '</span><h3><a href="https://github.com/lkhau-hadrian/ops-journal/issues/' + n + '">#' + n + "</a> " + esc(E.short) + "</h3><p>" + esc(E.what) + "</p><h4>On main already</h4><p>" + code(E.on_main) + "</p><h4>Sub-issues and their parts</h4>"
    + E.subs.map((s) => '<div class="sub ' + s.state + '"><b>' + esc(s.code) + "</b><span>" + esc(s.title) + '<br><span class="quiet">' + (s.parts.length ? s.parts.map((p) => esc(D.parts[p].label)).join(" · ") : "docs only") + (s.state === "closed" ? " · closed" : "") + "</span></span></div>").join("");
}
function pressSince(n) { document.querySelectorAll("[data-since]").forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.since) === n))); }
function showSince(n) {
  reset(); pressEpic(null); pressSince(n);
  const vs = D.versions.filter((v) => v.version > n), changed = new Set(vs.flatMap((v) => D.changed[v.version] || []));
  partEls.forEach((p) => { p.classList.toggle("since", changed.has(p.dataset.id)); p.classList.toggle("dim", !changed.has(p.dataset.id)); });
  panel.innerHTML = '<span class="kind">since v' + n + " · " + changed.size + " part" + (changed.size === 1 ? "" : "s") + ' changed</span><h3>What changed after v' + n + "</h3>"
    + vs.slice().reverse().map((v) => '<div class="sub"><b>v' + v.version + "</b><span>" + code(v.what) + '<br><span class="quiet">' + esc(v.at) + " · " + ((D.changed[v.version] || []).map((p) => esc(D.parts[p].label)).join(" · ") || "no part changed") + "</span></span></div>").join("")
    + '<p><a href="#history">The whole history</a></p>';
}
function intro() {
  reset(); pressEpic(null);
  panel.innerHTML = '<h3>Pick a part</h3><p class="hint">Click a box, or tab to it and press Enter. Its links light up with their verbs, and this panel says what it does, the rules it keeps and the open work on it.</p><h4>Reading the layers</h4><ul><li><b>Runs it:</b> the heartbeat and the ops CLI change the files; the app server serves the pages.</li><li><b>Screens:</b> what Lannon looks at.</li><li><b>The work:</b> the loop, plans, chain, docs, inbox and terminals.</li><li><b>Keeps it:</b> ~/.ops, and the helpers the V1 desk uses.</li></ul><h4>Two things to know</h4><ul><li>The app never writes a crew, loop or plan file itself: its buttons run this checkout\\'s <code>ops</code>.</li><li>Facts come from transcripts, git and gh; the model writes narrative only.</li></ul>';
}
partEls.forEach((p) => { p.addEventListener("click", () => showPart(p.dataset.id)); p.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); showPart(p.dataset.id); } }); });
panel.addEventListener("click", (e) => { const b = e.target.closest("[data-go]"); if (b) { showPart(b.dataset.go); svg.querySelector('[data-id="' + b.dataset.go + '"]').focus(); } });
document.querySelectorAll(".chips [data-epic]").forEach((b) => b.addEventListener("click", () => b.getAttribute("aria-pressed") === "true" ? intro() : showEpic(Number(b.dataset.epic))));
document.querySelector(".chips [data-clear]").addEventListener("click", intro);
document.querySelectorAll("[data-since]").forEach((b) => b.addEventListener("click", () => b.getAttribute("aria-pressed") === "true" ? intro() : showSince(Number(b.dataset.since))));
document.addEventListener("keydown", (e) => { if (e.key === "Escape") intro(); });
intro();
// theme
const root = document.documentElement;
function setTheme(t) { if (t === "auto") root.removeAttribute("data-theme"); else root.setAttribute("data-theme", t); document.querySelectorAll(".theme button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.t === t))); try { localStorage.setItem("bp-theme", t); } catch {} }
let saved = "auto"; try { saved = localStorage.getItem("bp-theme") || "auto"; } catch {}
const q = new URLSearchParams(location.search).get("theme"); setTheme(q || saved);
document.querySelectorAll(".theme button").forEach((b) => b.addEventListener("click", () => setTheme(b.dataset.t)));
// rail: the section in view
const navs = [...document.querySelectorAll(".rail nav a")];
const io = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) navs.forEach((a) => a.classList.toggle("at", a.getAttribute("href") === "#" + e.target.id)); }, { rootMargin: "-20% 0px -70% 0px" });
document.querySelectorAll("main section[id]").forEach((s) => io.observe(s));
</script>
</body>
</html>
`;

// ── blueprint.md ──
const firstSentence = (s: string) => (s.match(/^.*?[.!?](\s|$)/) ?? [s])[0].trim();
const mdc = (s: unknown) => String(s).replace(/\|/g, "\\|");
const MID = (id: string) => id;
const md: string[] = [];
md.push(`# Mission Control blueprint`, ``,
  `The whole app's system design, read from the code on \`main\` at \`${bp.read_from.commit}\` (${bp.read_from.date}). Version ${bp.version}. Written for gh#258 (257-1): the Director hands each epic's PM its part of this, and it is how the app is learned as it grows.`, ``,
  `- **blueprint.md** (this): the reading version.`,
  `- **blueprint.json**: the data. \`design\` is #174's design-picture shape (\`parts\`, \`links\`, \`machines\`) and passes \`checkPlan\`'s shape rules, so \`plan-view.tsx\`'s \`DesignPicture\` draws it like any plan. Beside it: every part's files, tests, rules and owned \`~/.ops\` files; each link's reason and the files that carry it; the epics; the hot files; \`history\`.`,
  `- **blueprint.html**: the picture, clickable. Open it in a browser.`, ``,
  `**${S.parts} parts · ${n(S.source_files)} source files (${n(S.lines)} lines) · ${S.test_files} tests and fixtures · ${S.links} links · ${S.ops_commands} \`ops\` commands · ${S.epics} open epics · ${S.open_sub_issues} of ${S.sub_issues} sub-issues open.**`, ``,
  `## In one paragraph`, ``,
  `Mission Control is a local app with no database. Every fact sits in a JSON file under \`~/.ops\`. Two runners change those files: the **heartbeat** (\`src/cli/heartbeat.ts\`), which reads transcripts, git and gh every 10 minutes, and the **\`ops\` CLI** (\`src/cli/ops.ts\`), which every seat, skill and app button goes through. The app never writes a crew, loop or plan file itself: its buttons run this checkout's \`ops\`. Facts come from transcripts, git and gh; the model writes narrative only. The rest is the work the runners drive (build loop, plans, reporting chain, docs, terminals) and the screens that draw it.`, ``,
  `## The picture`, ``,
  "```mermaid", "flowchart LR");
const layer: Record<string, string[]> = Object.fromEntries([...LAYERS.map(([k, t]) => [t, partOrder.filter((id) => P[id].layer === k)] as const), ["Outside", bp.outside.map((o) => o.id)]]);
for (const [t, ids] of Object.entries(layer)) { md.push(`  subgraph ${t.replace(/\W/g, "")}["${t}"]`); for (const id of ids) md.push(`    ${MID(id)}${P[id]?.kind === "store" ? `[("${nameOf(id)}")]` : `["${nameOf(id)}"]`}`); md.push(`  end`); }
for (const l of bp.links) md.push(`  ${l.from} -->|${l.label}| ${l.to}`);
md.push("```", ``);
md.push(`## The parts`, ``, `The issue named eleven parts. Four more came out of the code: the reporting chain, PRs and scoreboard, the ticket page, and the V1 desk helpers.`, ``,
  `| Part | Kind | Files | Lines | Tests | What it is | Owns in \`~/.ops\` |`, `|---|---|---:|---:|---:|---|---|`);
for (const p of bp.parts) md.push(`| [${p.label}](#${p.id}) | ${KIND[p.kind]} | ${p.files.length} | ${n(lines(p))} | ${p.tests.length} | ${mdc(firstSentence(p.what))} | ${p.owns.map((o) => `\`${o.replace("~/.ops/", "")}\``).join(" ") || "–"} |`);
md.push(``);
for (const p of bp.parts) {
  const out = bp.links.filter((l) => l.from === p.id), inn = bp.links.filter((l) => l.to === p.id);
  const open = (p.touched_by ?? []).filter((t) => t.state === "open");
  md.push(`### <a id="${p.id}"></a>${p.label}`, ``, p.what, ``, `**Rules it keeps**`, ``, ...p.rules.map((r) => `- ${r}`), ``);
  if (out.length) md.push(`**It acts on**`, ``, ...out.map((l) => `- **${l.label}** ${nameOf(l.to)}: ${l.why} (${l.via.map((v) => `\`${short(v)}\``).join(", ")})`), ``);
  if (inn.length) md.push(`**Acted on by:** ${inn.map((l) => `${nameOf(l.from)} (${l.label})`).join(", ")}.`, ``);
  md.push(`**Open work on it:** ${open.length ? open.map((t) => `${t.code} (#${t.n})`).join(", ") : "none"}.`, ``,
    `<details><summary>${pl(p.files.length, "file")}, ${pl(p.tests.length, "test")}</summary>`, ``, ...p.files.map((f) => `- \`${f.path}\` (${f.loc})`), ``, ...(p.tests.length ? [`Tests and fixtures:`, ``, ...p.tests.map((t) => `- \`${t}\``), ``] : []), `</details>`, ``);
}
md.push(`## How a beat runs`, ``, `The heartbeat's tick, in its own order (\`src/cli/heartbeat.ts\`), every 10 minutes and again when the machine wakes. Each step is its own try, so one failing never stops the rest.`, ``);
BEAT.forEach(([t, d, f, p], i) => md.push(`${i + 1}. **${t}** (${nameOf(p)}): ${d} \`${f}\``));
md.push(``, `## How things move`, ``);
for (const m of bp.machines) md.push(`**${m.of[0].toUpperCase() + m.of.slice(1)}** (\`${m.source}\`): ${m.states.map((s) => `\`${s}\``).join(" → ")}`, ``, ...m.moves.map((v) => `- ${v.from} → ${v.to}: ${v.on}`), ...(m.note ? [``, m.note] : []), ``);
md.push(`## Epics on the parts`, ``, `Every sub-issue of every open epic, and the parts its named files sit in (main part first). Closed ones are struck through.`, ``);
for (const e of bp.epics) {
  md.push(`### #${e.n} ${e.title}`, ``, `${e.what} **On main already:** ${e.on_main}`, ``, `| Sub-issue | Parts | Files it names |`, `|---|---|---|`);
  for (const s of e.subs) { const t = `#${s.n} ${s.code} ${mdc(s.title)}`; md.push(`| ${s.state === "closed" ? `~~${t}~~ (closed)` : t} | ${s.parts.map((x) => nameOf(x)).join(", ") || "docs only"} | ${[...s.files.map((f) => `\`${short(f)}\``), ...(s.new ?? []).map(([f]) => `new \`${short(f)}\``), ...(s.planned ?? []).map((f) => `\`${short(f)}\` (planned)`), ...(s.outside ?? []).map((f) => mdc(f))].join(", ") || "–"} |`); }
  md.push(``);
}
md.push(`**Open issues outside an epic:** ${bp.loose_issues.map((l) => `#${l.n} ${l.title} (${l.parts.map(nameOf).join(", ")})`).join("; ")}.`, ``);
md.push(`## Hot files`, ``, `Files that many epics share: named by three or more sub-issues of the open epics, or by two or more of those epics. Open sub-issues are in bold; two Builders on one of those at once means a merge fight. This is the seed for 257-2's hot-file board. *Planned* files don't exist on main yet; another sub-issue adds them.`, ``,
  `| File | Part | Open | All | Sub-issues | Epics | Commits, 30 days | Lines |`, `|---|---|---:|---:|---|---|---:|---:|`,
  ...bp.hot_files.map((h) => `| \`${h.path}\`${h.new ? " (planned)" : ""} | ${nameOf(h.part)} | ${h.open.length} | ${h.subs.length} | ${h.subs.map((x) => (h.open.includes(x) ? `**#${x}**` : `#${x}`)).join(" ")} | ${h.epics.map((x) => `#${x}`).join(" ")} | ${h.commits_30d} | ${h.loc == null ? "–" : n(h.loc)} |`), ``);
md.push(`## Keeping it true`, ``, `\`ops blueprint check\` says \`"ok": true\` while every file under \`src/lib\`, \`src/cli\` and \`v2/src\` is in exactly one part, every link's parts and files are there, and every machine's states are still in its source; otherwise it names each mismatch. \`ops blueprint fold --by gh#N --what "…" --change <file> --assign <file>=<part>\` makes the next version, refusing while any new file has no part. \`ops blueprint show --since <n>\` says what each version since then added.`, ``,
  `How it grows (257-4): an epic's plan proposes its blueprint change (parts added, links changed); on merge the Director folds it in as a new version with a \`history\` line, and the weekly report says what changed in the architecture.`, ``,
  `**Left out:** V1's own pages and components (\`src/app\`, \`src/components\`), the skills, \`agents/*.md\` and \`scripts/\` sit outside the three folders; they appear only as the outside boxes links land on. ${bp.minor_links.length} smaller import pairs between parts (shared helpers and types) are in \`blueprint.json\` as \`minor_links\`, not drawn.`, ``,
  `## History`, ``, `Newest first. Each version is the blueprint read again from the code after PRs merged (\`ops blueprint fold\`).`, ``,
  ...[...bp.history].reverse().map((h) => `- **v${h.version}** · ${h.at} · ${byOf(h)} · \`${h.commit}\`${h.prs?.length ? ` · PRs ${h.prs.map((x) => `#${x}`).join(" ")}` : ""}: ${h.what}${h.added?.parts.length ? ` New part${h.added.parts.length === 1 ? "" : "s"}: ${h.added.parts.join(", ")}.` : ""}`), ``);
  return { html, md: md.join("\n") };
}
