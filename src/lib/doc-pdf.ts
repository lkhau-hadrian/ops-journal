// Save as PDF (#108): a running doc, or some of its sections, with Lannon's ink drawn in, into
// ~/Documents/remarkable/<Department>/<project or department>/ so the reMarkable flow keeps
// working. Each section is laid out as the reader shows it (screen styles, the column's width),
// so the ink lands where it was drawn. The sections then run on as one ribbon, a divider between
// them, cut into Letter-shaped pages where no line of text or picture is crossed (#124): a short
// section shares a page with the one before, and a picture too tall for what's left of a page is
// split rather than pushed to the next one. A whole doc prints as it reads: chapter 1's summary
// as the cover, then its contents (the five chapters and their entries, each with its page
// number and a link to it), then every chapter under its own heading. Runs from `ops doc pdf`
// (the app calls that), never inside the Next server. Server only.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { addPdf, asWritten, readDoc, readInk, sectionHtml, slugOf } from "./docs.ts";
import { DEPARTMENTS } from "./departments.ts";
import { DOC_W, HEX, STICKY, arrowCurve, linePath, strokeOutline, type Ink, type StrokePt } from "./doc-ink.ts";
import { findBlock, fingerprint, placeOn, refind, type BlockBox, type View } from "./ink-anchor.ts";
import { inkKit, type RangeRects } from "./ink-blocks.ts";
import { LIBRARY_ROOT } from "./library.ts";
import { lookOf, withSkin } from "./doc-skin.ts";
import { expandLive } from "./plan-live.ts";
import { SUMMARY_ID, esc, forReading, outline, pagesOf, withKit, withOpenWaiting, type Chapter } from "./doc-kit.ts";

/** A section's rule in the reader, in doc units: ink is anchored to the page, x from the rule's outer edge. */
export const BORDER = 1;
const PAGE_W = DOC_W - 2 * BORDER, PAGE_H = Math.round(PAGE_W * 11 / 8.5); // Letter's shape

/** The reMarkable folder for a department: the one already there (Legal, EnterpriseApps, Nexus…), else its name. */
// Mission Control isn't a department on the board: its reports have always been filed under EnterpriseApps.
const HOMES: Record<string, [string, string]> = { mc: ["entapps", "ops-journal"] };
/** Where a doc's PDFs go under the reMarkable folder: its department's folder, and its project's (or the department's) topic. */
export function pdfFolder(dept: string, project?: string, root = LIBRARY_ROOT): [string, string] {
  return !project && HOMES[dept] ? [deptFolder(HOMES[dept][0], root), HOMES[dept][1]] : [deptFolder(dept, root), slugOf(project ?? dept)];
}

export function deptFolder(dept: string, root = LIBRARY_ROOT): string {
  const want = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const d = DEPARTMENTS.find((x) => x.id === dept);
  const names = [dept, d?.name ?? "", ...(d?.tags ?? []), dept === "entapps" ? "enterpriseapps" : ""].filter(Boolean).map(want);
  try {
    const hit = fs.readdirSync(root, { withFileTypes: true }).find((e) => e.isDirectory() && names.includes(want(e.name)));
    if (hit) return hit.name;
  } catch {}
  return (d?.name ?? dept).replace(/[^A-Za-z0-9]+/g, "");
}

/**
 * One section's ink as an overlay on its own page. With `view` (gh#218: the page's blocks, as this
 * PDF lays it out, in section space) each mark is placed by its block, as the reader places it: on
 * the same words as the screen at 1038 px, wherever this page's layout puts them, and a mark drawn
 * in the middle panel too. One whose words are gone, or with no room beside them, isn't printed over
 * other words. Without a view (its blocks couldn't be read) a mark goes where it was drawn.
 */
export function inkOverlay(marks: Ink[], sid: string, height: number, view?: View): string {
  const dx = -BORDER;
  const svg: string[] = [], notes: string[] = [];
  const at = (s: string) => (s === sid && view ? view : null);
  const place = (m: Ink): (Ink & { bands?: StrokePt[][] }) | null => {
    if (!view) return m;
    const r = placeOn(m, at);
    return r?.at === "mark" ? (r.bands ? { ...r.mark, bands: r.bands } : r.mark) : null;
  };
  const pts = (ps: StrokePt[]) => ps.map(([x, y, p]) => [x + dx, y, p] as StrokePt);
  for (const m0 of [...marks].sort((a, b) => a.z - b.z)) {
    if (m0.kind === "arrow") {
      if (m0.from.s !== sid) continue;
      // An arrow to another section is drawn on the page it starts from, pointing off the page edge.
      const both = m0.to.s === sid, m = place(both ? m0 : { ...m0, to: { ...m0.from } });
      if (!m || m.kind !== "arrow") continue;
      const p = { x: m.from.x + dx, y: m.from.y }, end = both ? { x: m.to.x + dx, y: m.to.y } : { x: p.x + 40, y: height - 4 };
      const c = arrowCurve(p, end);
      svg.push(`<g stroke="${HEX[m.color]}" stroke-width="2.6" fill="none" stroke-linecap="round"><path d="${c.d}"/><path d="${c.head}"/></g>`);
      continue;
    }
    if (m0.s !== sid) continue;
    const m = place(m0);
    if (!m || m.kind === "arrow") continue;
    if (m.kind === "pen") for (const b of m.bands ?? [m.pts]) svg.push(`<path d="${strokeOutline(pts(b), m.w)}" fill="${HEX[m.color]}"/>`);
    else if (m.kind === "hl") for (const b of m.bands ?? [m.pts]) svg.push(`<path d="${linePath(pts(b))}" stroke="${HEX[m.color]}" stroke-width="${m.w}" stroke-linecap="round" stroke-linejoin="round" fill="none" opacity=".38"/>`);
    if (!("box" in m)) continue;
    if (m.kind === "rect") svg.push(`<rect x="${m.box.x + dx}" y="${m.box.y}" width="${m.box.w}" height="${m.box.h}" stroke="${HEX[m.color]}" stroke-width="2.6" fill="none"/>`);
    else if (m.kind === "ellipse") svg.push(`<ellipse cx="${m.box.x + dx + m.box.w / 2}" cy="${m.box.y + m.box.h / 2}" rx="${m.box.w / 2}" ry="${m.box.h / 2}" stroke="${HEX[m.color]}" stroke-width="2.6" fill="none"/>`);
    else {
      const f = m.box.w / 240; // a note's words scale with its box, as on screen
      notes.push(`<div style="position:absolute;left:${m.box.x + dx}px;top:${m.box.y}px;width:${m.box.w}px;height:${m.box.h}px;box-sizing:border-box;padding:${12 * f}px ${14 * f}px;background:${STICKY[m.color]};color:#1b2333;font:${15 * f}px/1.4 -apple-system,system-ui,sans-serif;white-space:pre-wrap;overflow:hidden;border:1px solid rgba(16,23,37,.25);z-index:2147483647">${esc(m.text)}</div>`);
    }
  }
  if (!svg.length && !notes.length) return "";
  return `<div data-mc-ink style="position:absolute;left:0;top:0;width:${PAGE_W}px;height:${height}px;pointer-events:none;z-index:2147483646">`
    + `<svg xmlns="http://www.w3.org/2000/svg" width="${PAGE_W}" height="${height}" viewBox="0 0 ${PAGE_W} ${height}" style="position:absolute;left:0;top:0;overflow:visible">${svg.join("")}</svg>${notes.join("")}</div>`;
}

/** The ink kit's own source, run in the PDF's page, as the reader's frames run it (lib/ink-blocks.ts). */
const KIT = `(${inkKit.toString()})(${fingerprint.toString()},${refind.toString()})`;
/** A section's page as this PDF lays it out: its blocks, and its word-marks' words, in section space (past the rule). */
async function pageView(page: import("playwright").Page, marks: Ink[], sid: string, h: number): Promise<View | undefined> {
  const raw = await page.evaluate(`${KIT}.blocks(document.body, 2000)`).catch(() => null) as BlockBox[] | null;
  if (!Array.isArray(raw)) return undefined;
  const blocks = raw.map((b) => ({ ...b, x: b.x + BORDER }));
  const asks = marks.flatMap((i) => (i.kind !== "arrow" && i.s === sid && i.at?.r ? [{ id: i.id, k: findBlock(i.at, blocks)?.b.k ?? i.at.k, r: i.at.r, w: i.at.w }] : []));
  const got = asks.length ? (await page.evaluate(`${KIT}.rects(document.body, ${JSON.stringify(asks)})`).catch(() => []) as RangeRects[]) : [];
  return { top: 0, w: PAGE_W, h, u: 1, f: 1, x0: BORDER, blocks, rects: Object.fromEntries(got.map((g) => [g.id, g.rects.map((b) => ({ ...b, x: b.x + BORDER }))])) };
}


// ---- the ribbon, cut into pages --------------------------------------------------------------

/** A stretch of the ribbon, `i` its number: a page with the rows a page may end in, or a heading (a divider, a chapter's) that is never cut and stays with what follows it. */
export type Part = { i: number; h: number; divider?: boolean; gaps?: [number, number][] };
/** What a page shows of one part: rows `from`–`to` of it, `y` down the page. */
export type Slice = { i: number; divider?: boolean; from: number; to: number; y: number };
export type Sheet = { slices: Slice[]; len: number; scale: number };
const STRETCH = 1.02; // a page may hold 2% more than its height, shrunk to fit: nobody sees it, and a line is never left over
const LAST = 1.05;    // the last page takes a little more still, rather than leave a sliver for a page of its own
const HEAD = 140;     // a divider stays with the top of its section

/**
 * Cuts the ribbon into pages. A page ends at a section's start when that is in the page's last
 * quarter; else at the last free row in its last eighth; else, when one unbroken thing (a tall
 * picture) fills all of that, exactly a page down, splitting it. So no page but the last is
 * ever more than a quarter empty.
 */
export function paginate(parts: Part[], pageH: number): Sheet[] {
  const tops: number[] = [], cuts: number[] = [], edges: number[] = [];
  let total = 0;
  for (const [k, p] of parts.entries()) {
    tops.push(total);
    if (p.divider && !parts[k - 1]?.divider) edges.push(total); // a chapter's heading and its first divider are one heading
    else for (const [a, b] of p.gaps ?? []) if ((a + b) / 2 >= (parts[k - 1]?.divider ? HEAD : 1) && b <= p.h) cuts.push(total + (a + b) / 2);
    total += p.h;
  }
  const lastIn = (list: number[], lo: number, hi: number) => list.findLast((c) => c >= lo && c <= hi);
  const sheets: Sheet[] = [];
  for (let y = 0; y < total - 0.5;) {
    const limit = y + pageH * STRETCH;
    let end = total;
    if (total > y + pageH * LAST) {
      end = lastIn(edges, y + pageH * 0.75, limit) ?? lastIn(cuts, y + pageH * 0.875, limit) ?? y + pageH;
      let k = parts.findIndex((p, j) => p.divider && end > tops[j] && end < tops[j] + p.h); // never through a heading
      while (k > 0 && parts[k - 1].divider && tops[k - 1] > y) k--;
      if (k >= 0) end = tops[k] > y ? tops[k] : tops[k] + parts[k].h;
    }
    const slices = parts.flatMap((p, j) => (tops[j] < end && tops[j] + p.h > y ? [{ i: p.i, divider: p.divider, from: Math.max(y, tops[j]) - tops[j], to: Math.min(end, tops[j] + p.h) - tops[j], y: Math.max(y, tops[j]) - y }] : []));
    sheets.push({ slices, len: end - y, scale: Math.min(1, pageH / (end - y)) });
    y = end;
  }
  return sheets;
}

/** In the page: where its content ends (as the reader's frame measures it), and the rows no line of text or picture crosses. */
function measure(): { h: number; gaps: [number, number][] } {
  const b = document.body, c = getComputedStyle(b), px = (v: string) => parseFloat(v) || 0;
  let low = 0;
  for (const k of b.children) { const r = k.getBoundingClientRect(); if (r.height && r.bottom > low) low = r.bottom; }
  low += scrollY + px(c.paddingBottom) + px(c.borderBottomWidth) + px(c.marginBottom);
  const h = Math.ceil(Math.max(low, document.compatMode === "CSS1Compat" ? document.documentElement.getBoundingClientRect().height : 0));
  const busy = new Uint8Array(h + 1);
  const mark = (top: number, bottom: number) => { const a = Math.max(0, Math.floor(top + scrollY)), z = Math.min(h, Math.ceil(bottom + scrollY)); if (z > a) busy.fill(1, a, z); };
  const range = document.createRange(), walk = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (!n.nodeValue?.trim()) continue;
    range.selectNodeContents(n);
    // A line's own ink, not its whole box: the space between two lines stays free to cut in.
    for (const r of range.getClientRects()) if (r.width && r.height) mark(r.top + r.height * 0.15, r.bottom - r.height * 0.15);
  }
  for (const el of document.querySelectorAll("img,svg,canvas,video,hr,button,input,select,textarea")) { const r = el.getBoundingClientRect(); if (r.width && r.height) mark(r.top, r.bottom); }
  // A heading or a caption stays with what it heads: the rows down to the next ink aren't free either.
  for (const el of document.querySelectorAll("h1,h2,h3,h4,h5,h6,figcaption,summary")) {
    const r = el.getBoundingClientRect();
    let y = Math.ceil(r.bottom + scrollY);
    while (y < h && !busy[y]) y++;
    if (r.height && y < h && y - r.bottom - scrollY < 160) mark(r.top, y - scrollY);
  }
  const gaps: [number, number][] = [];
  for (let y = 0, a = -1; y <= h; y++) { if (y < h && !busy[y]) { if (a < 0) a = y; } else if (a >= 0) { if (y - a >= 2) gaps.push([a, y]); a = -1; } }
  return { h, gaps };
}

const DIV_H = 72, CH_H = 96, HOST = "http://mc-doc.invalid";
// As the reader lays a page out, its lazy pictures loaded with it.
const AS_READ = `<style>html{position:relative!important}html,body{min-height:0!important;height:auto!important;overflow:hidden!important}</style><script>document.querySelectorAll('img[loading="lazy"]').forEach(function(i){i.loading="eager"})</script>`;
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" }).replace(",", "");

type Item = { id: string; title: string; label: string; html: string; h: number; gaps: [number, number][] };
/** What the ribbon is made of: a section's page (a frame), the divider above it, a chapter's heading, the contents. */
type Piece = Omit<Part, "i"> & ({ kind: "page" | "divider"; item: number } | { kind: "chapter"; c: Chapter } | { kind: "contents" });
/** A line of the contents: a chapter, a project's sub-heading, or an entry; `to` is the piece it opens. */
type Line = { kind: "chapter" | "project" | "entry"; text: string; n?: number; to?: number };
const TOC = { top: 30, head: 56, chapter: 38, project: 26, entry: 28, bottom: 34 }; // each line's height, so the contents' own height is known before any page number is

/** The doc's ribbon: the cover, the contents, then each chapter's heading and entries; or just the sections asked for. */
function ribbon(m: Parameters<typeof outline>[0], items: Item[], whole: boolean): { pieces: Piece[]; lines: Line[] } {
  const pieces: Piece[] = [], lines: Line[] = [];
  const at = (id: string) => items.findIndex((it) => it.id === id);
  const page = (i: number, divider: boolean) => { if (divider) pieces.push({ kind: "divider", item: i, h: DIV_H, divider: true }); pieces.push({ kind: "page", item: i, h: items[i].h, gaps: items[i].gaps }); return pieces.length - (divider ? 2 : 1); };
  if (!whole) { items.forEach((_, i) => page(i, i > 0)); return { pieces, lines }; }
  let contents = -1;
  for (const c of outline(m)) {
    const first = c.id === "stand";
    if (!first) pieces.push({ kind: "chapter", c, h: CH_H, divider: true });
    lines.push({ kind: "chapter", n: c.n, text: c.title, to: first ? 0 : pieces.length - 1 });
    for (const g of c.groups.length ? c.groups : [{ project: "", sections: c.sections }]) {
      if (g.project) lines.push({ kind: "project", text: g.project });
      for (const s of g.sections) {
        const cover = s.id === SUMMARY_ID;
        lines.push({ kind: "entry", text: cover ? "Summary and timeline" : s.title, to: page(at(s.id), !cover) });
        if (cover) { contents = pieces.length; pieces.push({ kind: "contents", h: 0 }); }
      }
    }
  }
  // The contents' height and the rows it may be cut at, from its lines.
  let y = TOC.top + TOC.head;
  const gaps: [number, number][] = [];
  for (const l of lines) { gaps.push([y - 1, y + 1]); y += TOC[l.kind]; }
  Object.assign(pieces[contents], { h: y + TOC.bottom, gaps });
  return { pieces, lines };
}

/** The pages as one document: each a window on its sections' own pages (frames), shifted to the rows it shows, with the headings and the contents drawn here. */
function sheetsHtml(sheets: Sheet[], pieces: Piece[], lines: Line[], items: Item[]): string {
  const pageOf = (i: number) => sheets.findIndex((s) => s.slices.some((c) => c.i === i && c.from === 0)) + 1;
  const line = (l: Line) => l.kind === "project" ? `<p>${esc(l.text)}</p>`
    : `<a class="${l.kind === "chapter" ? "c" : "e"}" href="#p${l.to}">${l.n ? `<i>${l.n}</i>` : ""}<span>${esc(l.text)}</span><u></u><b>${pageOf(l.to!)}</b></a>`;
  const contents = `<h2>Contents</h2>${lines.map(line).join("")}`;
  const slice = (c: Slice) => {
    const p = pieces[c.i];
    if (p.kind === "divider") return `<div class="dv" id="p${c.i}" style="top:${c.y}px"><span>${esc(items[p.item].label)}</span><b>${esc(items[p.item].title)}</b></div>`;
    if (p.kind === "chapter") return `<div class="ch" id="p${c.i}" style="top:${c.y}px"><i>${p.c.n}</i><div><b>${esc(p.c.title)}</b><em>${p.c.sections.length ? `${p.c.sections.length} entr${p.c.sections.length === 1 ? "y" : "ies"}` : "Nothing here yet"}</em></div></div>`;
    const inner = p.kind === "contents" ? `<div class="toc" style="top:${-c.from}px;height:${p.h}px">${contents}</div>` : `<iframe scrolling="no" src="${HOST}/s/${p.item}" style="top:${-c.from}px;height:${items[p.item].h}px"></iframe>`;
    return `<div class="sl"${c.from === 0 ? ` id="p${c.i}"` : ""} style="top:${c.y}px;height:${c.to - c.from}px">${inner}</div>`;
  };
  const mono = `"JetBrains Mono",ui-monospace,monospace`;
  return `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@500;600;700&family=JetBrains+Mono:wght@700&display=swap"><style>
@page{size:${PAGE_W}px ${PAGE_H}px;margin:0}html,body{margin:0;background:#fff;font-family:"DM Sans",system-ui,sans-serif;color:#111}
.pg{position:relative;width:${PAGE_W}px;height:${PAGE_H}px;overflow:hidden;break-after:page}.in{position:absolute;left:0;top:0;width:100%;transform-origin:50% 0}
.sl{position:absolute;left:0;width:100%;overflow:hidden}.sl iframe,.toc{position:absolute;left:0;width:100%;border:0;box-sizing:border-box}
.dv{position:absolute;left:0;right:0;height:${DIV_H}px;box-sizing:border-box;padding:15px 24px 0;border-top:3px solid #f3a000;background:#f3f3f3}
.dv span,.ch em,.toc p,.toc i,.toc a b{font:700 11px ${mono};letter-spacing:.1em;text-transform:uppercase;color:#14406f}.dv span{display:block}
.dv b{display:block;margin-top:5px;font-size:20px;line-height:1.2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ch{position:absolute;left:0;right:0;height:${CH_H}px;box-sizing:border-box;display:flex;align-items:center;gap:18px;padding:10px 24px 0;background:#fff;border-bottom:2px solid #111}
.ch i{min-width:38px;font:700 46px/1 ${mono};color:#f3a000}.ch b{display:block;font-size:30px;line-height:1.15}.ch em{font-style:normal;color:#676765}
.toc{padding:${TOC.top}px 48px 0;background:#f3f3f3}.toc h2{margin:0;height:${TOC.head}px;font-size:26px;line-height:40px}
.toc a{display:flex;align-items:center;gap:10px;color:inherit;text-decoration:none;white-space:nowrap}.toc a span{overflow:hidden;text-overflow:ellipsis}
.toc u{flex:1;min-width:24px;border-bottom:1px dotted #999;transform:translateY(4px)}.toc a b{color:#111;font-size:12px;letter-spacing:0}
.toc .c{height:${TOC.chapter}px;font-size:17px;font-weight:700}.toc i{width:20px;font-size:13px;font-style:normal}.toc .e{height:${TOC.entry}px;padding-left:30px;font-size:15px;font-weight:500;color:#333}
.toc p{margin:0;height:${TOC.project}px;padding-left:30px;line-height:${TOC.project + 6}px}
</style></head><body>${sheets.map((s) => `<div class="pg"><div class="in" style="height:${s.len}px;transform:scale(${s.scale})">${s.slices.map(slice).join("")}</div></div>`).join("")}</body></html>`;
}

/**
 * Renders the doc (or the sections named, in doc order) to one PDF with its ink, and records it
 * on the doc. Returns where it went.
 */
export async function docPdf(dept: string, doc: string, opts: { sections?: string[]; root?: string; ink?: boolean } = {}): Promise<{ path: string; sections: number; pages: number }> {
  const m = readDoc(dept, doc);
  if (!m) throw new Error(`no doc ${dept}/${doc}`);
  const want = opts.sections?.length ? new Set(opts.sections) : null;
  const secs = pagesOf(m).filter((s) => !want || want.has(s.id));
  if (!secs.length) throw new Error("nothing to print: no sections");
  const ink = opts.ink === false ? [] : readInk(dept, doc).shapes;
  const root = opts.root ?? LIBRARY_ROOT;
  const dir = path.join(root, ...pdfFolder(m.dept, m.project, root));
  fs.mkdirSync(dir, { recursive: true });
  const today = new Date().toLocaleDateString("en-CA");
  const base = `${today}-${slugOf(secs.length === 1 && want ? secs[0].title : m.title)}`;
  let out = path.join(dir, `${base}.pdf`);
  for (let i = 2; fs.existsSync(out); i++) out = path.join(dir, `${base}-${i}.pdf`);

  // Printed in the doc's look; a navy doc prints light, for paper and e-ink.
  const look = lookOf(m.look) === "hadrian-navy" ? "hadrian" : lookOf(m.look);
  // Each page as the reader shows it (#150); the summary's tickets print open, and the ink is placed on its blocks (gh#218).
  const shown = (sid: string) => { const raw = expandLive(sectionHtml(dept, doc, sid) ?? ""), html = withKit(sid === SUMMARY_ID ? withOpenWaiting(raw, m) : raw); return asWritten(dept, doc, sid) ? html : forReading(html, sid === SUMMARY_ID, true); }; // tickets open: ink on its rows is placed by block (gh#218)
  const items: Item[] = secs.map((s) => ({ id: s.id, title: s.title, label: [day(s.added), s.project, s.key, s.by].filter(Boolean).join(" · "), html: withSkin(shown(s.id), look) + AS_READ, h: 0, gaps: [] }));

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mc-doc-pdf-"));
  const { chromium } = await import("playwright");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: PAGE_W, height: PAGE_H } });
    await page.emulateMedia({ media: "screen" }); // print what the reader shows, so the ink lines up
    for (const it of items) {
      await page.setContent(it.html, { waitUntil: "load", timeout: 20_000 }).catch(() => {});
      await page.evaluate(() => document.fonts.ready).catch(() => {});
      await page.waitForTimeout(200);
      // Measured in a window as tall as the page itself, which is what its frame will be on the sheet.
      await page.setViewportSize({ width: PAGE_W, height: Math.max(200, (await page.evaluate(measure)).h) });
      Object.assign(it, await page.evaluate(measure));
      // Where this page's blocks are, laid out as it prints: each mark is placed on its own (gh#218).
      const view = ink.length ? await pageView(page, ink, it.id, it.h) : undefined;
      await page.setViewportSize({ width: PAGE_W, height: PAGE_H });
      // The ink goes on top, anchored to the page's own corner whatever the body is.
      const over = inkOverlay(ink, it.id, it.h, view);
      if (over) it.html += `${over}<script>document.documentElement.appendChild(document.currentScript.previousElementSibling)</script>`;
    }
    const { pieces, lines } = ribbon(m, items, !want);
    const sheets = paginate(pieces.map((p, i) => ({ i, h: p.h, divider: p.divider, gaps: p.gaps })), PAGE_H);
    // One document for the whole doc, so a line of the contents can link to its page.
    await page.route(`${HOST}/**`, (r) => {
      const [, kind, n] = new URL(r.request().url()).pathname.split("/");
      return r.fulfill({ contentType: "text/html; charset=utf-8", body: kind === "s" ? items[Number(n)].html : sheetsHtml(sheets, pieces, lines, items) });
    });
    await page.goto(`${HOST}/doc`, { waitUntil: "load", timeout: 120_000 }).catch(() => {});
    for (const f of page.frames()) await f.evaluate(() => document.fonts.ready).catch(() => {});
    await page.waitForTimeout(200);
    await page.pdf({ path: path.join(tmp, "doc.pdf"), width: `${PAGE_W}px`, height: `${PAGE_H}px`, printBackground: true, margin: { top: "0", right: "0", bottom: "0", left: "0" } });
    fs.copyFileSync(path.join(tmp, "doc.pdf"), out);
  } finally {
    await browser.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  if (!fs.existsSync(out) || fs.statSync(out).size < 2000) throw new Error(`the PDF didn't render (${out})`);
  const pages = (fs.readFileSync(out).toString("latin1").match(/\/Type\s*\/Page[^s]/g) ?? []).length;
  addPdf(dept, doc, out, secs.length);
  return { path: out, sections: secs.length, pages };
}
