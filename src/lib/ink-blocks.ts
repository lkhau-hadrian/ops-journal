// Where a page's blocks are (gh#190, docs/ink-at-every-size.md §2): each paragraph, row, card,
// picture and data-ink box, with its key, fingerprint and box; the words under a stroke; where
// those words are now. `inkKit` is self-contained (no imports, nothing from this module's scope),
// so its own source runs in the page, as doc-pdf's `measure` does: the frame's helper carries it
// (v2/src/lib/doc-frame.ts) with fingerprint and refind (ink-anchor.ts). Coordinates are the
// page's own CSS px. The clean* functions check what a frame reports: the reader trusts none of it.
import { INK_KEY, type Box } from "./doc-ink.ts";
import type { BlockBox } from "./ink-anchor.ts";

/** The words under a stroke: its block, characters [a, b) of that block's text, the words, their first line's box, and the block's line height. */
export type Words = { k: string; r: [number, number]; w: string; rect: Box; lh: number };
/** Where a mark's words are now: asked by its block's key as found now, range and words; answered with a box per line, and the range now when an edit moved them. */
export type RangeAsk = { id: string; k: string; r: [number, number]; w?: string }; export type RangeRects = { id: string; rects: Box[]; r?: [number, number] };
/** A stroke to find words under: its left and right ends and its middle height; `under` when it may sit just below its line (a pen mark, not a highlight). */
export type WordsAsk = { x1: number; x2: number; y: number; under?: boolean };
export type InkKit = {
  blocks: (root: Element, cap?: number) => BlockBox[];
  textOf: (el: Element) => string;
  chars: (el: Element) => { text: string; at: [Node, number][] };
  words: (root: Element, q: WordsAsk) => Words | null;
  rects: (root: Element, list: RangeAsk[]) => RangeRects[];
};

export function inkKit(fp: (text: string) => string, refind: (text: string, w: string, near: number) => [number, number] | null): InkKit {
  const BLOCK = /^(p|li|dt|dd|h[1-6]|tr|blockquote|pre|figure|figcaption|caption|summary|article|img|svg|canvas)$/;
  const PIC = /^(img|svg|canvas)$/;
  const CARD = /(^|\s)(panel|card|change|dec|ask|article)(\s|$)/;
  const KEY = /^[\w#:>./@-]{1,200}$/;
  const SKIP = /^(script|style|noscript|template|head|title|meta|link|base)$/;
  const WORD = /[0-9A-Za-z_\u00C0-\u024F'\u2019-]/;
  const SPACE = /\s/;
  // Where words part though no space is written: between cells, items, paragraphs.
  const SEP = /^(td|th|tr|li|dt|dd|p|div|br|h[1-6]|blockquote|pre|figcaption|caption|summary|section|article|header|footer|ul|ol|table|thead|tbody|tfoot|details|figure|text|tspan)$/; // an svg's lines too (a plan box's id, title, state)
  const tag = (el: Element) => String(el.tagName).toLowerCase();
  const r1 = (n: number) => Math.round(n * 10) / 10;
  const view = (el: Element) => el.ownerDocument.defaultView as Window;
  // What the app put in the page (the helper, the PDF's ink): never a block, never counted.
  const ours = (el: Element) => el.getAttribute("data-mc-doc") !== null || el.getAttribute("data-mc-ink") !== null;

  // Every element under root, in order, with its key: its data-ink, else its own #id, else its path from the nearest one, as tag:index among same-tag siblings.
  const walk = (root: Element, fn: (el: Element, key: string, inSvg: boolean) => boolean | void) => {
    const ids: Record<string, 1> = {};
    const go = (parent: Element, path: string, inSvg: boolean): boolean => {
      const kids = parent.children, seen: Record<string, number> = {};
      for (let i = 0; i < kids.length; i++) {
        const el = kids[i], t = tag(el);
        if (ours(el)) continue;
        const n = seen[t] = seen[t] === undefined ? 0 : seen[t] + 1;
        if (SKIP.test(t)) continue;
        const ink = el.getAttribute("data-ink"), id = el.getAttribute("id");
        let key = (path ? path + ">" : "") + t + ":" + n;
        if (ink && KEY.test(ink)) key = ink;
        else if (id && KEY.test("#" + id) && !ids["#" + id]) { key = "#" + id; ids[key] = 1; }
        if (fn(el, key, inSvg) === false) return false;
        // A folded <details> shows only its summary: what's inside is no block until it's opened (gh#213).
        if (t === "details" && el.getAttribute("open") === null) { const s = el.children; for (let j = 0; j < s.length; j++) if (tag(s[j]) === "summary" && fn(s[j], key + ">summary:0", inSvg) === false) return false; continue; }
        if (!go(el, key, inSvg || t === "svg")) return false;
      }
      return true;
    };
    go(root, "", false);
  };

  // An element's text as the reader sees it: its text nodes (no script or style), whitespace collapsed, trimmed.
  const raw = (el: Node): string => {
    let s = "";
    const k = el.childNodes;
    for (let i = 0; i < k.length; i++) {
      const c = k[i];
      if (c.nodeType === 3) s += (c as Text).data;
      else if (c.nodeType === 1 && !SKIP.test(tag(c as Element)) && !ours(c as Element)) s += SEP.test(tag(c as Element)) ? " " + raw(c) + " " : raw(c);
    }
    return s;
  };
  const textOf = (el: Element) => raw(el).replace(/\s+/g, " ").trim();
  // The same text, with the text node and offset each character came from (a collapsed space: where
  // its run began; a parting between blocks: just after the character before it).
  const chars = (el: Element) => {
    let text = "", gap: [Node, number] | null = null, last: [Node, number] | null = null;
    const at: [Node, number][] = [];
    const part = () => { if (text && !gap && last) gap = [last[0], last[1] + 1]; };
    const go = (n: Node) => {
      const k = n.childNodes;
      for (let i = 0; i < k.length; i++) {
        const c = k[i];
        if (c.nodeType === 1) {
          if (SKIP.test(tag(c as Element)) || ours(c as Element)) continue;
          const sep = SEP.test(tag(c as Element));
          if (sep) part();
          go(c);
          if (sep) part();
          continue;
        }
        if (c.nodeType !== 3) continue;
        const d = (c as Text).data;
        for (let j = 0; j < d.length; j++) {
          if (SPACE.test(d.charAt(j))) { if (text && !gap) gap = [c, j]; continue; }
          if (gap) { text += " "; at.push(gap); gap = null; }
          text += d.charAt(j); at.push([c, j]); last = [c, j];
        }
      }
    };
    go(el);
    return { text, at };
  };
  const lineH = (el: Element) => {
    const c = view(el).getComputedStyle(el), lh = parseFloat(c.lineHeight);
    return r1(lh > 0 ? lh : (parseFloat(c.fontSize) || 16) * 1.2);
  };
  // A picture's fingerprint: what it shows, not its (empty) text, so one picture is never taken for another.
  const sig = (el: Element, t: string) => {
    if (t === "img") { const s = el.getAttribute("src") || ""; return "img " + (el.getAttribute("alt") || "") + " " + s.length + " " + s.slice(0, 120) + s.slice(-120); }
    if (t === "svg") return "svg " + (el.getAttribute("viewBox") || "") + " " + textOf(el);
    return t + " " + (el.getAttribute("width") || "") + "x" + (el.getAttribute("height") || "");
  };

  // The page's blocks, each with its element. A card taller than 80% of the page is a wrapper, not a block.
  const scan = (root: Element, cap: number) => {
    const out: { el: Element; b: BlockBox }[] = [], w = view(root), sx = w.scrollX || 0, sy = w.scrollY || 0;
    const pageH = root.getBoundingClientRect().height;
    walk(root, (el, key, inSvg) => {
      if (out.length >= cap) return false;
      const t = tag(el), ink = el.getAttribute("data-ink") === key;
      if (inSvg && !ink) return;
      const card = !ink && !BLOCK.test(t) && CARD.test(el.getAttribute("class") || "");
      if (!ink && !card && !BLOCK.test(t)) return;
      if (!KEY.test(key)) return;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || (card && r.height > 0.8 * pageH)) return;
      const pic = PIC.test(t), text = t === "img" ? "" : textOf(el);
      if (!pic && !text && !ink) return;
      const first = t === "tr" && el.children.length ? textOf(el.children[0]) : "";
      // A data-ink box is known by its key (step:S2 is S2 whatever the Planner calls it next revision, gh#216).
      const b: BlockBox = { k: key, t: fp(ink ? "ink " + key : pic ? sig(el, t) : text), q: (t === "img" ? el.getAttribute("alt") || "" : first || text).slice(0, 80), x: r1(r.left + sx), y: r1(r.top + sy), w: r1(r.width), h: r1(r.height) };
      if (pic) b.pic = 1; else b.lh = lineH(el);
      out.push({ el, b });
    });
    return out;
  };
  // The innermost block a node is in.
  const inner = (list: { el: Element; b: BlockBox }[], n: Node) => {
    let best: { el: Element; b: BlockBox } | null = null;
    for (let i = 0; i < list.length; i++) if (list[i].el.contains(n) && (!best || list[i].b.w * list[i].b.h < best.b.w * best.b.h)) best = list[i];
    return best;
  };
  const caretAt = (d: Document, x: number, y: number): { n: Node; o: number } | null => {
    const dd = d as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null; caretRangeFromPoint?: (x: number, y: number) => Range | null };
    if (dd.caretPositionFromPoint) { const p = dd.caretPositionFromPoint(x, y); return p ? { n: p.offsetNode, o: p.offset } : null; }
    if (dd.caretRangeFromPoint) { const r = dd.caretRangeFromPoint(x, y); return r ? { n: r.startContainer, o: r.startOffset } : null; }
    return null;
  };
  // A caret as a character of the block's text: the first at or after it in its node.
  const indexOf = (m: { at: [Node, number][] }, n: Node, o: number) => {
    let last = -1;
    for (let i = 0; i < m.at.length; i++) if (m.at[i][0] === n) { if (m.at[i][1] >= o) return i; last = i; }
    return last >= 0 ? last + 1 : -1;
  };
  // Characters [a, b)'s boxes in page px, one per line.
  const lines = (root: Element, m: { at: [Node, number][] }, a: number, b: number): Box[] => {
    const d = root.ownerDocument, w = view(root), sx = w.scrollX || 0, sy = w.scrollY || 0, rg = d.createRange();
    rg.setStart(m.at[a][0], m.at[a][1]);
    rg.setEnd(m.at[b - 1][0], m.at[b - 1][1] + 1);
    const cr = rg.getClientRects(), out: Box[] = [];
    for (let i = 0; i < cr.length; i++) {
      const c = cr[i], l = out[out.length - 1];
      if (!c.width || !c.height) continue;
      if (!l || Math.abs(c.top + sy + c.height / 2 - (l.y + l.h / 2)) >= Math.min(c.height, l.h) / 2) { out.push({ x: c.left + sx, y: c.top + sy, w: c.width, h: c.height }); continue; }
      const x = Math.min(l.x, c.left + sx), y = Math.min(l.y, c.top + sy); // the same line: one box
      l.w = Math.max(l.x + l.w, c.right + sx) - x; l.h = Math.max(l.y + l.h, c.bottom + sy) - y; l.x = x; l.y = y;
    }
    return out.map((b) => ({ x: r1(b.x), y: r1(b.y), w: r1(b.w), h: r1(b.h) }));
  };
  const trim = (text: string, a: number, b: number): [number, number] => { // [a, b) without spaces at its ends
    while (a < b && text.charAt(a) === " ") a++;
    while (b > a && text.charAt(b - 1) === " ") b--;
    return [a, b];
  };
  const wordsOn = (root: Element, list: { el: Element; b: BlockBox }[], q: WordsAsk, y: number): Words | null => {
    const w = view(root), sx = w.scrollX || 0, sy = w.scrollY || 0, d = root.ownerDocument;
    const a = caretAt(d, q.x1 - sx, y - sy), b = caretAt(d, q.x2 - sx, y - sy);
    if (!a || !b) return null;
    const blk = inner(list, a.n);
    if (!blk || blk !== inner(list, b.n) || blk.b.pic) return null;
    const m = chars(blk.el);
    let i = indexOf(m, a.n, a.o), j = indexOf(m, b.n, b.o);
    if (i < 0 || j < 0) return null;
    if (i > j) { const t = i; i = j; j = t; }
    while (i > 0 && WORD.test(m.text.charAt(i - 1))) i--;
    while (j < m.text.length && WORD.test(m.text.charAt(j))) j++;
    const r = trim(m.text, i, Math.min(j, m.text.length));
    if (r[0] >= r[1]) return null;
    const rs = lines(root, m, r[0], r[1]);
    // The browser gives the nearest caret, however far: the words must be under the stroke itself.
    let under = false;
    for (let n = 0; n < rs.length; n++) if (y >= rs[n].y && y <= rs[n].y + rs[n].h && rs[n].x <= q.x2 && rs[n].x + rs[n].w >= q.x1) under = true;
    return under ? { k: blk.b.k, r, w: m.text.slice(r[0], r[1]), rect: rs[0], lh: blk.b.lh || rs[0].h } : null;
  };
  // The words under a stroke. A pen mark in the top of a line, or under nothing, may be an underline of the line above: that is tried too.
  const words = (root: Element, q: WordsAsk): Words | null => {
    const list = scan(root, 2000);
    const hit = wordsOn(root, list, q, q.y);
    if (!q.under || (hit && q.y > hit.rect.y + 0.3 * hit.rect.h)) return hit;
    let lh = hit ? hit.lh : 0;
    if (!lh) for (let i = 0; i < list.length; i++) { const b = list[i].b; if (b.lh && q.y >= b.y && q.y <= b.y + b.h + b.lh) lh = b.lh; }
    const up = wordsOn(root, list, q, q.y - (lh || 24) / 2);
    return up || hit;
  };
  // Where marks' words are now: by their block's key, at their range, else (the block was edited) where their words are found again.
  const rects = (root: Element, asks: RangeAsk[]): RangeRects[] => {
    const list = scan(root, 2000), out: RangeRects[] = [];
    for (let i = 0; i < asks.length; i++) {
      const q = asks[i];
      let e: { el: Element; b: BlockBox } | null = null;
      for (let j = 0; j < list.length; j++) if (list[j].b.k === q.k) { e = list[j]; break; }
      if (!e || e.b.pic || !q.r || q.r.length !== 2) { out.push({ id: q.id, rects: [] }); continue; }
      const m = chars(e.el);
      let a = q.r[0], b = q.r[1];
      if (q.w && m.text.slice(a, a + q.w.length).toLowerCase() !== q.w.toLowerCase()) {
        const f = refind(m.text, q.w, a);
        if (!f) { out.push({ id: q.id, rects: [] }); continue; }
        b = f[0] + (b - a); a = f[0];
      }
      const r = trim(m.text, Math.max(0, a), Math.min(b, m.text.length));
      if (r[0] >= r[1]) { out.push({ id: q.id, rects: [] }); continue; }
      const one: RangeRects = { id: q.id, rects: lines(root, m, r[0], r[1]) };
      if (r[0] !== q.r[0] || r[1] !== q.r[1]) one.r = r;
      out.push(one);
    }
    return out;
  };
  return { blocks: (root, cap) => scan(root, cap || 2000).map((x) => x.b), textOf, chars, words, rects };
}

// ---- what the reader takes from a frame -------------------------------------------------------

const num = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const r1 = (n: number) => Math.round(n * 10) / 10;
const box = (b: unknown): Box | null => {
  const o = b as Box;
  return o && num(o.x) && num(o.y) && num(o.w) && num(o.h) && o.w >= 0 && o.h >= 0 ? { x: r1(o.x), y: r1(o.y), w: r1(o.w), h: r1(o.h) } : null;
};
const range = (r: unknown): [number, number] | null => (Array.isArray(r) && r.length === 2 && Number.isInteger(r[0]) && Number.isInteger(r[1]) && r[0] >= 0 && r[0] < r[1] ? [r[0], r[1]] : null);

/** A frame's blocks, checked: a bad one is dropped, at most `cap` kept. */
export function cleanBlocks(raw: unknown, cap = 2000): BlockBox[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, cap).flatMap((x): BlockBox[] => {
    const o = x as BlockBox, b = box(o);
    if (!b || !b.w || !b.h || typeof o.k !== "string" || !INK_KEY.test(o.k) || typeof o.t !== "string" || !/^[0-9a-f]{8}$/.test(o.t)) return [];
    const out: BlockBox = { k: o.k, t: o.t, q: typeof o.q === "string" ? o.q.slice(0, 80) : "", ...b };
    if (o.pic === 1) out.pic = 1;
    else if (num(o.lh) && o.lh > 0) out.lh = r1(o.lh);
    return [out];
  });
}
/** A frame's answer to "words", checked; null for none. */
export function cleanWords(raw: unknown): Words | null {
  const o = raw as Words, r = o && range(o.r), rect = o && box(o.rect);
  if (!o || !r || !rect || !rect.w || !rect.h || typeof o.k !== "string" || !INK_KEY.test(o.k) || typeof o.w !== "string" || !o.w) return null;
  return { k: o.k, r, w: o.w.slice(0, 60), rect, lh: num(o.lh) && o.lh > 0 ? r1(o.lh) : rect.h };
}
/** A frame's answer to "rects", checked, by mark: each mark's line boxes, and its range now when it moved. */
export function cleanRects(raw: unknown): Record<string, { rects: Box[]; r?: [number, number] }> {
  const out: Record<string, { rects: Box[]; r?: [number, number] }> = {};
  if (!Array.isArray(raw)) return out;
  for (const x of raw.slice(0, 500)) {
    const o = x as RangeRects;
    if (!o || typeof o.id !== "string" || !o.id || o.id.length > 40 || !Array.isArray(o.rects)) continue;
    const rects = o.rects.slice(0, 40).flatMap((b) => { const c = box(b); return c && c.w && c.h ? [c] : []; }), r = range(o.r);
    out[o.id] = r ? { rects, r } : { rects };
  }
  return out;
}
