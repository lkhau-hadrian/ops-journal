"use client";
// One running doc on the Docs page (#108): its outline on its left edge, slim, as Google Docs
// shows one, and the doc, each section the page an agent wrote, in a sandboxed frame with its own
// styles. Every doc reads as the same five chapters (#124): the column shows all five in order,
// an empty one too, and the outline lists them with their entries, each a jump with its own
// address. The column is laid out at DOC_W and scaled to the screen, so a section reads the same
// at 1920 and on an iPad. Lannon edits a section's text in place (every save a new version, the
// older ones in its history), moves it among its chapter's entries, deletes and brings it back,
// picks the look its pages wear, draws on it (InkLayer): ink stays where it was drawn, and saves
// it, or one section, as a PDF with the ink drawn in.
// It opens on its brief (#150, DocBrief): what needs him, what's new since he last looked, what's
// at risk, the rest folded. Where the column would be scaled down to small print (the doc beside
// the chat on a laptop) a page is laid out at the pane's own width instead, so it reads at full
// size, ink or no ink (gh#212): each page says where its blocks are, and every mark is hooked on
// the block it was drawn over and placed by that block's box now. Only a page carrying ink from
// before marks were hooked on blocks keeps the width that ink was drawn at, until it's converted.
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Brief, BriefItem, BriefTo, DocHeights, DocMeta, DocRef, DrawnOn, Section } from "@/lib/docs-types";
import { SUMMARY_ID, WAITING_ID, openWaiting, outline, pagesOf, type Chapter } from "@/lib/doc-kit";
import { SuggestBand } from "./suggest-band";
import { LastThursday } from "./last-thursday";
import { LOOKS, LOOK_NAME, lookOf } from "@/lib/doc-skin";
import { DOC_W, type Box, type Ink, type Layout } from "@/lib/doc-ink";
import { boundsOf, convertOld, findBlock, placeAll, wantsWords, withWords, type BlockBox, type Measured, type PageView } from "@/lib/ink-anchor";
import { cleanBlocks, cleanRects, cleanWords, type Words, type WordsAsk } from "@/lib/ink-blocks";
import { InkLayer, InkToolbar, useInk, usePenOn, type Tool } from "./doc-ink-layer";
import { useDocStamp } from "./doc-poll";
import { JUST_NOW_MS, heldFrame, type Frame } from "@v2/lib/doc-stamp";
import { Fold, keyOf, post, useKept, type Rail } from "./docs-tab";
import { BEFORE_RELOAD, keep, take, type BeforeReload } from "@v2/lib/view-keep";

const GAP = 28; // between sections, in doc units
const BORDER = 1; // a section's rule, inside which its band and page sit
const HEAD = 58, SUB = 40; // a chapter's heading and a project's sub-heading inside it, in doc units
type Row = { kind: "chapter"; c: Chapter; top: number } | { kind: "project"; key: string; name: string; top: number } | { kind: "section"; s: Section; top: number; prev?: string; next?: string };
const current = (id: string) => id === SUMMARY_ID || id === WAITING_ID; // the two kept-current pages
const entries = (c: Chapter) => { const n = c.sections.filter((s) => !s.deleted && !current(s.id)).length; return n ? `${n} entr${n === 1 ? "y" : "ies"}` : c.sections.some((s) => current(s.id)) ? "" : "Nothing here yet"; };
const UNSEEN = 480; // a section nobody has opened yet: its placeholder's height until its page says how tall it is
const FLOW_BELOW = 0.8; // a column scaled below this is small print: pages are laid out at the pane's width
const SIDE = 380; // the brief's width beside the doc, when the pane has room for both
const PAGE_W = DOC_W - 2 * BORDER; // a section's page inside its rule: the width ink is drawn at
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/**
 * One doc, with its outline on its left edge. On /docs the outline is a slim column between the
 * docs list and the page; in a narrow window it starts folded and opens over the doc, so it
 * never takes width from the page.
 */
/**
 * In the flow map's drawer (`panel`) the doc is one column: the outline starts folded and opens
 * over the doc, so it never takes width from the page; the doc picker sits on top. `added` bumps
 * when something outside (the chat) added a section.
 */
export function DocReader({ at, rail, reloadRail, panel, onClose, onPick, added = 0, railOpen = true, onRail }: { at: DocRef; rail: Rail | null; reloadRail: () => void; panel?: boolean; onClose?: () => void; onPick?: (r: DocRef) => void; added?: number; railOpen?: boolean; onRail?: () => void }) {
  const router = useRouter();
  const [doc, setDoc] = useState<DocMeta | null>(null);
  const [inkInit, setInkInit] = useState<{ shapes: Ink[]; rev: number } | null>(null);
  const [tool, setTool] = useState<Tool>("read");
  const [inkOn, setInkOn] = useState(true);
  const [navy, setNavy] = useState<string[]>([]); // sections on navy: ink drawn in "ink" shows white there
  const [liveTok, setLiveTok] = useState<Record<string, string>>({}); // a section's live-picture token (lib/plan-live.ts)
  const [pdfMsg, setPdfMsg] = useState("");
  const [err, setErr] = useState("");
  const [heights, setHeights] = useState<Record<string, number>>({});
  const [flowH, setFlowH] = useState<Record<string, number>>({}); // a page laid out at the pane's width: its height there, in screen px
  const [brief, setBrief] = useState<Brief | null>(null);
  const [paneW, setPaneW] = useState(0);
  const [lead, setLead] = useState(0); // the brief above the column, in screen px: every scroll into the column starts below it
  const briefEl = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [inView, setInView] = useState({ section: "", chapter: "" }); // what he's reading, marked in the contents
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  // The outline: a column when there is room for one (open unless he folded it); over the doc in a
  // narrow window, where it starts folded. Each remembers how he left it.
  // On a screen held upright (#150) the doc is one long column and the outline starts folded.
  const roomy = !panel && (typeof window === "undefined" || window.innerWidth > 1100);
  const tall = !panel && typeof window !== "undefined" && window.innerHeight > window.innerWidth;
  const [outlined, setOutlined] = useKept(panel ? "mc-docs-outline-panel" : !roomy ? "mc-docs-outline-narrow" : tall ? "mc-docs-outline-tall" : "mc-docs-outline", roomy && !tall);
  const [showDeleted, setShowDeleted] = useState(false);
  const pane = useRef<HTMLDivElement>(null);
  const base = `/api/docs/${at.dept}/${at.doc}`;

  // Ink from before blocks (gh#213): which page each mark was drawn on, the frames that lay those
  // pages out out of sight, and what each reported.
  const [todo, setTodo] = useState<DrawnOn[] | null>(null);
  const meas = useRef(new Map<string, Window>());
  const [got, setGot] = useState<Record<string, Measured | "failed">>({});
  const load = useCallback(() => fetch(base, { cache: "no-store" }).then(async (r) => { if (!r.ok) throw new Error((await r.json()).error); return r.json(); })
    .then((j: { doc: DocMeta; ink: { shapes: Ink[]; rev: number }; navy?: string[]; heights?: DocHeights; brief?: Brief | null; drawnOn?: DrawnOn[]; live?: Record<string, string> }) => {
      setDoc(j.doc); setNavy(j.navy ?? []); setLiveTok(j.live ?? {}); setInkInit((cur) => cur ?? j.ink); setTodo((cur) => cur ?? j.drawnOn ?? []); setBrief(j.brief ?? null);
      // Each section's last measured height comes with the doc, so it lays out before any frame loads.
      setHeights((cur) => ({ ...Object.fromEntries(Object.entries(j.heights ?? {}).map(([id, v]) => [id, v.h])), ...cur }));
    }).catch((e) => setErr(String(e.message ?? e))), [base]);
  useEffect(() => { load(); post("/api/docs", { action: "state", dept: at.dept, doc: at.doc, opened: true }).then(reloadRail).catch(() => {}); }, [load, at.dept, at.doc, reloadRail]);
  useEffect(() => { if (added) load(); }, [added, load]);

  // Heights: each frame reports where its page's content ends, and the frame is made exactly that
  // tall. The newest version's height is saved with the doc a moment later.
  const measured = useRef<DocHeights>({});
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const on = (e: MessageEvent) => {
      const m = e.data as { mc?: number; t?: string; sid?: string; h?: number; n?: number; w?: number };
      if (!m?.mc || m.t !== "h" || !m.sid || !m.h) return;
      if ([...meas.current.values()].includes(e.source as Window)) return; // a page measured out of sight: not the section's height
      // A page laid out at the pane's width: its height there, never the doc's.
      if (m.w && Math.abs(m.w - PAGE_W) > 1) { setFlowH((cur) => (cur[m.sid!] === m.h ? cur : { ...cur, [m.sid!]: m.h! })); return; }
      setHeights((cur) => (cur[m.sid!] === m.h ? cur : { ...cur, [m.sid!]: m.h! }));
      const s = doc && pagesOf(doc, true).find((x) => x.id === m.sid);
      if (!s || (s.versions.at(-1)?.n ?? 0) !== (m.n ?? 0)) return; // an older version being looked at: not the section's height
      measured.current[s.id] = { h: m.h, n: m.n ?? 0 };
      t ??= setTimeout(save, 1200); // at most this long after a measure, however many more arrive
    };
    const save = () => { t = undefined; const heights = measured.current; measured.current = {}; if (Object.keys(heights).length) post(base, { action: "heights", heights }).catch(() => {}); };
    window.addEventListener("message", on);
    return () => { window.removeEventListener("message", on); clearTimeout(t); save(); };
  }, [doc, base]);

  // The column is DOC_W wide, scaled down to fit the pane.
  useEffect(() => {
    const el = pane.current;
    if (!el) return;
    const ro = new ResizeObserver(() => { setScale(Math.min(1, (el.clientWidth - (el.clientWidth < 900 ? 20 : 32)) / DOC_W)); setPaneW(el.clientWidth); });
    ro.observe(el);
    return () => ro.disconnect();
  }, [!!doc]); // eslint-disable-line react-hooks/exhaustive-deps -- the pane appears once the doc has loaded
  // A wide pane has room for the brief beside the doc, where it stays in view as he reads.
  const side = !panel && paneW >= DOC_W * scale + SIDE + 72;
  useEffect(() => {
    const el = briefEl.current;
    if (side || !el) { setLead(0); return; }
    const ro = new ResizeObserver(() => setLead(el.offsetHeight + 16));
    ro.observe(el);
    return () => ro.disconnect();
  }, [side, !!brief, !!doc]); // eslint-disable-line react-hooks/exhaustive-deps -- the brief appears with the doc

  const look = lookOf(doc?.look);
  const chapters = useMemo(() => (doc ? outline(doc, showDeleted) : []), [doc, showDeleted]);
  // A section's band keeps its size on screen however far the column is scaled down (two rows
  // when the column is narrow), so its buttons stay big enough to press. The layout the ink
  // uses is each section's page, below its band: ink is anchored to the page, not the band.
  const bandPx = DOC_W * scale < 560 ? 64 : 36, band = bandPx / scale;
  const ink = useInk(base, inkInit);
  // A page with ink from before marks were hooked on blocks keeps the width it was drawn at; every other page reflows, pen or no pen.
  const old = useMemo(() => new Set(ink.shapes.flatMap((i) => (i.kind === "arrow" ? [i.from, i.to].filter((e) => !e.at).map((e) => e.s) : i.at ? [] : [i.s]))), [ink.shapes]);
  const reflow = scale < FLOW_BELOW;
  const flows = useCallback((id: string) => reflow && !old.has(id), [reflow, old]);
  // The column, top to bottom: each chapter's heading (all five, always), then its entries, under a
  // project's sub-heading where the doc has several. A section moves only among its own neighbours.
  const { layout, rows, total } = useMemo(() => {
    let y = 0;
    const layout: Layout = [], rows: Row[] = [];
    for (const c of chapters) {
      rows.push({ kind: "chapter", c, top: y }); y += HEAD + GAP;
      for (const g of c.groups.length ? c.groups : [{ project: "", sections: c.sections }]) {
        if (g.project) { rows.push({ kind: "project", key: `${c.id}/${g.project}`, name: g.project, top: y }); y += SUB; }
        const movable = g.sections.filter((s) => !current(s.id));
        for (const s of g.sections) {
          const h = flows(s.id) ? (flowH[s.id] ?? (heights[s.id] ?? UNSEEN) * scale) / scale : heights[s.id] ?? UNSEEN, i = movable.indexOf(s);
          rows.push({ kind: "section", s, top: y, prev: i > 0 ? movable[i - 1].id : undefined, next: i >= 0 ? movable[i + 1]?.id : undefined });
          layout.push({ id: s.id, top: y + BORDER + band, h }); y += BORDER + band + h + BORDER + GAP;
        }
      }
    }
    return { layout, rows, total: Math.max(0, y - GAP) };
  }, [chapters, heights, flowH, flows, scale, band]);
  const chapterOfId = useMemo(() => new Map(chapters.flatMap((c) => c.sections.map((s) => [s.id, c.id] as const))), [chapters]);

  // The doc's stamp, every 4 s while shown (#205): a section with a new version reloads alone (its
  // frame's src carries v=), the page he's reading stays put on screen, another view's ink is
  // folded in, and the band says "Updated · just now" for two minutes.
  const [justNow, setJustNow] = useState<Record<string, { by: string; at: number }>>({});
  const anchor = useRef<{ id: string; top: number; until: number } | null>(null);
  useDocStamp(base, (st, ch) => {
    if (ch.load || ch.updated.length) {
      const r = reading.current, l = r && layout.find((x) => x.id === r.id);
      if (l && pane.current && pane.current.scrollTop > lead) anchor.current = { id: l.id, top: l.top, until: Date.now() + 10_000 };
    }
    if (ch.load) void load();
    if (ch.live) setLiveTok(st.live);
    if (ch.ink) void ink.pull(st.inkRev);
    if (ch.updated.length) { const t = Date.now(); setJustNow((cur) => ({ ...cur, ...Object.fromEntries(ch.updated.map((u) => [u.id, { by: u.by, at: t }])) })); }
  });
  useEffect(() => {
    const ats = Object.values(justNow).map((j) => j.at);
    if (!ats.length) return;
    const t = setTimeout(() => setJustNow((cur) => Object.fromEntries(Object.entries(cur).filter(([, j]) => Date.now() - j.at < JUST_NOW_MS))), Math.max(0, Math.min(...ats) + JUST_NOW_MS - Date.now()) + 50);
    return () => clearTimeout(t);
  }, [justNow]);
  const justHere = useMemo(() => new Map(Object.entries(justNow).map(([id, j]) => [id, `Updated · just now${j.by ? ` · ${j.by}` : ""}`])), [justNow]);
  // A page above the one he's reading grew or shrank with its new version: the scroll moves by as much, so what he reads stays where it was.
  useLayoutEffect(() => {
    const a = anchor.current, el = pane.current;
    if (!a || !el) return;
    if (Date.now() > a.until) { anchor.current = null; return; }
    const l = layout.find((x) => x.id === a.id);
    if (l && l.top !== a.top) { el.scrollTop += (l.top - a.top) * scale; a.top = l.top; }
  }, [layout, scale]);

  // Where each page's blocks are (gh#212, lib/ink-blocks.ts), as its own frame reports them: from
  // no other frame, and checked. Its marks' words are asked for again whenever its blocks change.
  const wins = useRef(new Map<string, Window>());
  const onWin = useCallback((sid: string, w: Window | null) => { if (w) wins.current.set(sid, w); else wins.current.delete(sid); }, []);
  const [pages, setPages] = useState<Record<string, { w: number; list: BlockBox[] }>>({});
  const [lines, setLines] = useState<Record<string, Record<string, Box[]>>>({});
  const asked = useRef(new Map<string, (w: Words | null) => void>());
  useEffect(() => {
    const on = (e: MessageEvent) => {
      const m = e.data as { mc?: number; t?: string; sid?: string; w?: number; list?: unknown; id?: string };
      if (!m?.mc || !m.sid || !e.source) return;
      // A page laid out out of sight to convert old ink: its blocks, at the column's width, moved past the section's rule.
      const job = [...meas.current].find(([, w]) => w === e.source)?.[0];
      if (job) {
        if (m.t === "blocks" && typeof m.w === "number" && Math.abs(m.w - PAGE_W) <= 2) { const list = cleanBlocks(m.list).map((b) => ({ ...b, x: b.x + BORDER })); setGot((cur) => ({ ...cur, [job]: { w: m.w!, h: Math.max(0, ...list.map((b) => b.y + b.h)), blocks: list } })); }
        else if (m.t === "words" && m.id) { const done = asked.current.get(`${job}:${m.id}`); asked.current.delete(`${job}:${m.id}`); done?.(cleanWords(m)); }
        return;
      }
      if (wins.current.get(m.sid) !== e.source) return;
      const sid = m.sid;
      if (m.t === "blocks" && typeof m.w === "number") setPages((cur) => ({ ...cur, [sid]: { w: m.w!, list: cleanBlocks(m.list) } }));
      else if (m.t === "rects") setLines((cur) => ({ ...cur, [sid]: Object.fromEntries(Object.entries(cleanRects(m.list)).map(([id, r]) => [id, r.rects.map((b) => ({ ...b, x: b.x + BORDER }))])) }));
      else if (m.t === "words" && m.id) { const done = asked.current.get(`${sid}:${m.id}`); asked.current.delete(`${sid}:${m.id}`); done?.(cleanWords(m)); }
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, []);
  const askWords = useCallback((w: Window | undefined, key: string, q: WordsAsk) => new Promise<Words | null>((done) => {
    const id = `q${Math.random().toString(36).slice(2, 9)}`;
    if (!w) return done(null);
    asked.current.set(`${key}:${id}`, done);
    setTimeout(() => { if (asked.current.delete(`${key}:${id}`)) done(null); }, 1500);
    w.postMessage({ mc: 1, t: "words", id, ...q }, "*");
  }), []);
  const words = useCallback((sid: string, q: WordsAsk) => askWords(wins.current.get(sid), sid, q), [askWords]);

  // Old ink converts (gh#213): each page a mark from before blocks was drawn on is laid out once, out
  // of sight at the column's width, as it was shown then; its marks are hooked on its blocks (and a
  // stroke over words on those words) and saved in one go, the file kept first as ink.pre-190.json.
  // A page that doesn't report in 10 s leaves its marks as they are, to try again next time.
  const jobOf = (d: DrawnOn) => `${d.s}@${d.v}:${d.as}`;
  const jobs = useMemo(() => [...new Map((todo ?? []).map((d) => [jobOf(d), d])).entries()], [todo]);
  useEffect(() => {
    if (!jobs.length) return;
    const t = setTimeout(() => setGot((cur) => ({ ...cur, ...Object.fromEntries(jobs.filter(([k]) => !cur[k]).map(([k]) => [k, "failed" as const])) })), 10_000);
    return () => clearTimeout(t);
  }, [jobs]);
  const shapesNow = useRef(ink.shapes), converting = useRef(false);
  useEffect(() => { shapesNow.current = ink.shapes; }, [ink.shapes]);
  const setInk = ink.set;
  useEffect(() => {
    if (!todo?.length || !ink.ready || jobs.some(([k]) => !got[k]) || converting.current) return;
    converting.current = true;
    const ready = (k: string) => { const g = got[k]; return g && g !== "failed" ? g : null; };
    const pageOf = (id: string) => (s: string) => { const d = todo.find((x) => x.id === id && x.s === s); return d ? ready(jobOf(d)) : null; };
    void (async () => {
      const out = new Map<string, Ink>(), before = new Map(shapesNow.current.map((i) => [i.id, JSON.stringify(i)]));
      for (const i of shapesNow.current) {
        if (!todo.some((d) => d.id === i.id)) continue;
        let c = convertOld(i, pageOf(i.id));
        if (!c) continue;
        const at = c.kind === "pen" || c.kind === "hl" ? c.at : undefined;
        if (at) {
          const d = todo.find((x) => x.id === i.id)!, b = ready(jobOf(d))?.blocks.find((x) => x.k === at.k);
          if (b && wantsWords(c, b)) {
            const bb = boundsOf(c), w = await askWords(meas.current.get(jobOf(d)), jobOf(d), { x1: bb.x - BORDER, x2: bb.x + bb.w - BORDER, y: bb.y + bb.h / 2, under: c.kind === "pen" });
            if (w && w.k === at.k) c = withWords(c, w.r, w.w, { ...w.rect, x: w.rect.x + BORDER });
          }
        }
        out.set(i.id, c);
      }
      meas.current.clear();
      setTodo([]);
      // Only a mark untouched since it was read is replaced: one he moved meanwhile is converted next time.
      if (out.size) setInk((cur) => cur.map((x) => (out.has(x.id) && before.get(x.id) === JSON.stringify(x) ? out.get(x.id)! : x)), false);
    })();
  }, [todo, jobs, got, ink.ready, askWords, setInk]);
  // Each section's page as the ink sees it: in its own px (a page at the pane's width has 1/scale of
  // a doc unit to a px), its blocks moved past the section's rule, and ready once they're for this width.
  const viewOf = useMemo(() => {
    const at = new Map(layout.map((l) => [l.id, l]));
    return (sid: string): PageView | null => {
      const l = at.get(sid);
      if (!l) return null;
      const u = flows(sid) ? 1 / scale : 1, w = Math.round(PAGE_W / u), p = pages[sid], ready = !!p && Math.abs(p.w - w) <= 2;
      // f: screen px per page px, so a mark shown below 0.4 of the size it was drawn is a tick (gh#214).
      return { top: l.top, w, h: l.h / u, u, f: u * scale, x0: BORDER, ready, blocks: ready ? p.list.map((b) => ({ ...b, x: b.x + BORDER })) : [], rects: lines[sid] };
    };
  }, [layout, flows, scale, pages, lines]);
  const shown = useMemo(() => placeAll(ink.shapes, viewOf), [ink.shapes, viewOf]);
  // A mark named in the address (#m=<id>, from a tick in the middle panel): scrolled to a third of the way down.
  const reveal = useCallback((y: number) => { const el = pane.current; if (el) el.scrollTo({ top: lead + y * scale - el.clientHeight / 3 }); }, [lead, scale]);
  // A page's word-marks, asked where their words are now, once per change of its blocks or its marks.
  const sentRects = useRef(new Map<string, string>());
  useEffect(() => {
    for (const [sid, p] of Object.entries(pages)) {
      const list = ink.shapes.flatMap((i) => (i.kind !== "arrow" && i.s === sid && i.at?.r ? [{ id: i.id, k: findBlock(i.at, p.list.map((b) => ({ ...b, x: b.x + BORDER })))?.b.k ?? i.at.k, r: i.at.r, w: i.at.w }] : []));
      const sig = `${p.w}|${p.list.map((b) => b.t).join(",")}|${JSON.stringify(list)}`;
      if (!list.length || sentRects.current.get(sid) === sig) continue;
      sentRects.current.set(sid, sig);
      wins.current.get(sid)?.postMessage({ mc: 1, t: "rects", list }, "*");
    }
  }, [pages, ink.shapes]);

  // Where he left off: the section in view and the scroll, saved as he reads. The doc opens on its
  // brief (#150); an address naming a chapter or an entry still lands there, and the brief offers
  // the way back to where he left off.
  const restored = useRef(false);
  // An update's reload (#210): the section he was reading, how far into it (doc units from its
  // top: a long section's height is only estimated until its page reports), and the raw scroll,
  // handed over by the page before; it wins over the address, once.
  type Handed = { id: string | null; off: number; top: number };
  const keepAs = `doc:${at.dept}/${at.doc}`;
  const [handed] = useState(() => (typeof window === "undefined" ? null : take<Handed>(keepAs, location.pathname + location.search)));
  // Held there while pages report their heights (until the layout has been still 2 s, at most 10 s), or until he scrolls himself.
  const pin = useRef<(Handed & { until: number; cap: number }) | null>(null);
  const toPin = useCallback(() => {
    const el = pane.current, p = pin.current;
    if (!el || !p) return;
    if (Date.now() > p.until) { pin.current = null; return; }
    p.until = Math.min(p.cap, Date.now() + 2000);
    const l = p.id ? layout.find((x) => x.id === p.id) : null;
    el.scrollTo({ top: l ? lead + (l.top + p.off - 80) * scale : p.top });
  }, [layout, lead, scale]);
  useEffect(() => { toPin(); }, [toPin]);
  useEffect(() => {
    const el = pane.current;
    if (!el) return;
    const mine = () => { pin.current = null; };
    for (const ev of ["wheel", "touchstart", "keydown", "pointerdown"]) el.addEventListener(ev, mine, { passive: true });
    return () => { for (const ev of ["wheel", "touchstart", "keydown", "pointerdown"]) el.removeEventListener(ev, mine); };
  }, [!!doc]); // eslint-disable-line react-hooks/exhaustive-deps -- the pane appears once the doc has loaded
  useEffect(() => {
    const el = pane.current;
    if (!el || !doc || restored.current || !rail) return;
    if (handed) { restored.current = true; pin.current = { ...handed, until: Date.now() + 2000, cap: Date.now() + 10_000 }; toPin(); return; }
    // The address names a chapter (#decisions) or an entry (#s=<id>; a bare id is how links were written before chapters).
    const hash = decodeURIComponent(location.hash.slice(1));
    const target = hash && layout.find((l) => l.id === (hash.startsWith("s=") ? hash.slice(2) : hash));
    const chapter = !target && hash ? rows.find((r) => r.kind === "chapter" && r.c.id === hash) : undefined;
    if (!target && !chapter) { restored.current = true; return; }
    // Wait until the frames above the target have reported their heights.
    const t = setTimeout(() => {
      restored.current = true;
      if (target) el.scrollTo({ top: lead + (target.top - band - BORDER) * scale });
      else if (chapter) el.scrollTo({ top: lead + chapter.top * scale });
    }, 700);
    return () => clearTimeout(t);
  }, [doc, rail, layout, rows, scale, lead, at.dept, at.doc]); // eslint-disable-line react-hooks/exhaustive-deps -- at is a new object on every render of the page above
  const place = rail?.state.places[keyOf(at)];
  // Before an update's reload: his place goes over, and the ink is saved first (the reload waits for it).
  const flushInk = ink.flush;
  useEffect(() => {
    const save = (e: Event) => {
      const el = pane.current, r = reading.current;
      if (el) keep(keepAs, location.pathname + location.search, { id: r && el.scrollTop > lead ? r.id : null, off: r?.off ?? 0, top: el.scrollTop } satisfies Handed);
      (e as BeforeReload).detail?.wait(flushInk());
    };
    window.addEventListener(BEFORE_RELOAD, save);
    return () => window.removeEventListener(BEFORE_RELOAD, save);
  }, [keepAs, lead, flushInk]);
  const leftAt = place?.section && place.section !== SUMMARY_ID ? doc?.sections.find((s) => s.id === place.section && !s.deleted) : undefined;
  const backTo = () => { const l = leftAt && layout.find((x) => x.id === leftAt.id); if (l && pane.current) pane.current.scrollTo({ top: lead + l.top * scale + (place?.scroll ?? 0), behavior: "smooth" }); };
  // Picking up a pen lays the pages out at the ink's width again (or back): the page he was reading stays where it was on screen.
  const reading = useRef<{ id: string; f: number; off: number } | null>(null);
  const wasFlow = useRef<boolean | null>(null);
  useLayoutEffect(() => {
    if (!paneW) return; // the pane's width isn't known yet: nothing has been laid out
    const was = wasFlow.current;
    wasFlow.current = reflow;
    if (was === null || was === reflow) return;
    const r = reading.current, l = r && layout.find((x) => x.id === r.id), el = pane.current;
    if (l && el && el.scrollTop > lead) el.scrollTo({ top: lead + (l.top + r.f * l.h) * scale - 80 });
  }, [reflow, paneW, layout, lead, scale]);
  useEffect(() => {
    const el = pane.current;
    if (!el) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const on = () => {
      const y = (el.scrollTop - lead) / scale + 80;
      const cur = [...layout].reverse().find((l) => l.top - band <= y) ?? layout[0];
      if (cur && el.scrollTop > lead) reading.current = { id: cur.id, f: Math.max(0, Math.min(1, (y - cur.top) / (cur.h || 1))), off: y - cur.top };
      // The chapter whose heading he has passed, and its entry in view (none while he is on an empty chapter's heading).
      const head = [...rows].reverse().find((r) => r.kind === "chapter" && r.top <= y) ?? rows[0];
      const chapter = head?.kind === "chapter" ? head.c.id : "", section = cur && chapterOfId.get(cur.id) === chapter ? cur.id : "";
      setInView((v) => (v.section === section && v.chapter === chapter ? v : { section, chapter }));
      clearTimeout(t);
      t = setTimeout(() => {
        if (!restored.current || !cur) return;
        post("/api/docs", { action: "state", dept: at.dept, doc: at.doc, place: { section: cur.id, scroll: Math.max(0, el.scrollTop - lead - cur.top * scale) } }).catch(() => {});
      }, 900);
    };
    el.addEventListener("scroll", on, { passive: true });
    on();
    return () => { el.removeEventListener("scroll", on); clearTimeout(t); };
  }, [layout, rows, chapterOfId, scale, band, lead, at.dept, at.doc]);

  // To a chapter or an entry, and the address gets its anchor, so a link to it lands in the same place.
  const go = (to: { section?: string; chapter?: string }, y = 0) => {
    const l = to.section ? layout.find((x) => x.id === to.section) : undefined;
    const head = to.chapter ? rows.find((r) => r.kind === "chapter" && r.c.id === to.chapter) : undefined;
    const top = l ? (y ? l.top + y - 12 : l.top - band - BORDER) : head?.top;
    if (top === undefined || !pane.current) return;
    pane.current.scrollTo({ top: lead + top * scale, behavior: "smooth" });
    history.replaceState(null, "", l ? `#s=${l.id}` : `#${to.chapter}`);
    if (!roomy) setOutlined(false); // there the outline lies over the doc: out of the way of what he asked for
  };
  // A link in a page: to another section of the doc (the summary's timeline), or to a heading of its own.
  useEffect(() => {
    const on = (e: MessageEvent) => {
      const m = e.data as { mc?: number; t?: string; sid?: string; id?: string; y?: number; doc?: string };
      if (!m?.mc || !m.sid) return;
      // Another doc (a department's summary lists its projects' docs): "<dept>/<doc>", or "<dept>/<doc>:<section>".
      const to = m.t === "open" ? /^([a-z0-9-]+)\/([a-z0-9-]+)(?::([a-z0-9-]+))?$/.exec(m.doc ?? "") : null;
      if (to) { if (panel) onPick?.({ dept: to[1], doc: to[2] }); else router.push(`/docs/${to[1]}/${to[2]}${to[3] ? `#s=${to[3]}` : ""}`); }
      if (m.t === "goto" && m.id) go({ section: m.id });
      if (m.t === "jump" && typeof m.y === "number") go({ section: m.sid }, flows(m.sid) ? m.y / scale : m.y);
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, [layout, rows, scale, band, lead, flows, panel, onPick, router]); // eslint-disable-line react-hooks/exhaustive-deps -- go reads only these
  // A line of the brief: to its entry or chapter here, or to another doc.
  const open = (to?: BriefTo) => {
    if (!to) return;
    if (to.doc && to.doc !== keyOf(at)) {
      const [dept, d] = to.doc.split("/");
      if (panel) onPick?.({ dept, doc: d }); else router.push(`/docs/${to.doc}${to.section ? `#s=${to.section}` : to.chapter ? `#${to.chapter}` : ""}`);
      return;
    }
    go(to.section ? { section: to.section } : { chapter: to.chapter ?? "stand" });
  };
  const seenAll = () => post("/api/docs", { action: "state", dept: at.dept, doc: at.doc, seen: true }).then(() => { load(); reloadRail(); }).catch(() => {});
  // Done (or Undo) on a Needs you line (#163): off the list at once, then the doc and the rail's count from the server.
  const clear = (i: BriefItem, undo: boolean, note?: string) => {
    if (!i.clear) return Promise.resolve();
    const [dept, d] = i.clear.doc.split("/");
    setBrief((b) => (b ? undo ? { ...b, cleared: b.cleared.filter((x) => x.id !== i.id) } : { ...b, needs: b.needs.filter((x) => x.id !== i.id), cleared: [{ ...i, id: `c:${d}:${i.clear!.what}`, sub: "Done · you, just now", clear: { ...i.clear!, note } }, ...b.cleared] } : b));
    return post(`/api/docs/${dept}/${d}`, { action: undo ? "undone" : "done", what: i.clear.what, note }).catch((e) => setErr(String(e.message ?? e))).finally(() => { load(); reloadRail(); });
  };
  const freshHere = useMemo(() => new Map((brief?.fresh ?? []).flatMap((i) => (!i.to?.doc && i.to?.section ? [[i.to.section, i.tone === "new" ? "New" : "Updated"] as const] : []))), [brief]);
  const act = async (body: Record<string, unknown>) => { try { await post(base, body); await load(); reloadRail(); } catch (e) { alert((e as Error).message); } };
  // Up or down among its own chapter's (and project's) entries: the two swap places in the doc's order.
  const swap = (id: string, other?: string) => {
    const ids = doc!.sections.map((s) => s.id), i = ids.indexOf(id), j = other ? ids.indexOf(other) : -1;
    if (i < 0 || j < 0) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    act({ action: "reorder", ids });
  };
  const pinned = !!rail?.state.pinned.some((r) => r.dept === at.dept && r.doc === at.doc);
  const savePdf = async (sections?: string[]) => {
    await ink.flush();
    setPdfMsg("Making the PDF…");
    try { const r = await post(`${base}/pdf`, { sections }); setPdfMsg(`Saved ${r.path.replace(/^.*\/Documents\//, "~/Documents/")}`); load(); }
    catch (e) { setPdfMsg(`PDF failed: ${(e as Error).message}`); }
  };

  if (err) return <div className="dx-empty">This doc can’t be opened: {err}</div>;
  if (!doc) return <div className="dx-empty">Opening…</div>;
  const deptLabel = rail?.names[doc.dept] ?? doc.dept;
  const deleted = doc.sections.filter((s) => s.deleted).length, live = doc.sections.length - deleted;
  // The outline: the five chapters, numbered, each with its count and its entries indented under it,
  // one line each (the whole title on hover). A chapter folds; an empty one is lighter; what he's reading is marked.
  const outline_ = outlined && (
    <nav className={`dx-outline${panel ? " over" : ""}`} aria-label="Outline">
      <header><b>Outline</b><Fold icon="outline" on label="Fold the outline" onClick={() => setOutlined(false)} /></header>
      <ol className="dx-chs">
        {chapters.map((c) => {
          const wait = c.id === "open" ? openWaiting(doc) : [], mine = wait.filter((w) => /\blannon\b/i.test(w.on)).length;
          const open = !folded[c.id], n = c.sections.filter((s) => !s.deleted && s.id !== WAITING_ID).length + wait.length;
          return (
            <li key={c.id} className={`${c.id === inView.chapter ? "on" : ""}${n ? "" : " none"}`}>
              <div className="dx-chrow">
                <button type="button" className="dx-fold" onClick={() => setFolded((f) => ({ ...f, [c.id]: open }))} aria-expanded={open} aria-label={`${open ? "Fold" : "Unfold"} ${c.title}`}>{c.sections.length ? (open ? "▾" : "▸") : ""}</button>
                <button type="button" className="dx-chgo" onClick={() => go({ chapter: c.id })} title={c.title}><i>{c.n}</i><span>{c.title}</span><em className={mine ? "mine" : ""} title={mine ? `${mine} waiting on Lannon` : undefined}>{n || ""}</em></button>
              </div>
              {open && c.sections.length > 0 && (
                <ol>
                  {(c.groups.length ? c.groups : [{ project: "", sections: c.sections }]).flatMap((g) => [
                    ...(g.project ? [<li key={`p:${g.project}`} className="dx-toc-sub" title={g.project}>{g.project}</li>] : []),
                    ...g.sections.map((s) => { const t = s.id === SUMMARY_ID ? "Summary and timeline" : s.title; return (
                      <li key={s.id} className={`${s.id === inView.section ? "on" : ""}${s.deleted ? " del" : ""}${freshHere.has(s.id) ? " fresh" : ""}`}><button type="button" onClick={() => go({ section: s.id })} title={`${freshHere.has(s.id) ? `${freshHere.get(s.id)} since you last looked · ` : ""}${t} · ${day(s.versions.at(-1)?.at ?? s.added)}`}>{t}</button></li>
                    ); }),
                  ])}
                </ol>
              )}
            </li>
          );
        })}
      </ol>
      {(doc.pdfs ?? []).length > 0 && (
        <>
          <h4>PDFs</h4>
          <ul className="dx-pdfs">{doc.pdfs!.slice(-6).reverse().map((p) => <li key={p.at} title={p.path}>{when(p.at)} · {p.sections} section{p.sections === 1 ? "" : "s"}<br /><span>{p.path.replace(/^.*\/remarkable\//, "")}</span></li>)}</ul>
        </>
      )}
      {deleted > 0 && <button type="button" className="dx-link" onClick={() => setShowDeleted((v) => !v)}>{showDeleted ? "Hide" : "Show"} {deleted} deleted</button>}
      {(doc.pdfs ?? []).length > 0 && (
        <>
          <h4>PDFs</h4>
          <ul className="dx-pdfs">{doc.pdfs!.slice(-6).reverse().map((p) => <li key={p.at} title={p.path}>{when(p.at)} · {p.sections} section{p.sections === 1 ? "" : "s"}<br /><span>{p.path.replace(/^.*\/remarkable\//, "")}</span></li>)}</ul>
        </>
      )}
    </nav>
  );

  return (
    <>
      {!panel && outline_}
      <div className={`dx-main${panel ? " dx-panel" : ""}`}>
        {panel && (
          <div className="dx-ph">
            <Fold icon="outline" on={outlined} label={outlined ? "Fold the outline" : "Open the outline"} onClick={() => setOutlined(!outlined)} />
            <select value={keyOf(at)} onChange={(e) => { const [dept, doc] = e.target.value.split("/"); onPick?.({ dept, doc }); }} aria-label="Which doc">
              {[...new Set((rail?.docs ?? []).map((d) => d.dept))].map((dept) => (
                <optgroup key={dept} label={rail?.names[dept] ?? dept}>
                  {(rail?.docs ?? []).filter((d) => d.dept === dept).map((d) => <option key={d.id} value={`${d.dept}/${d.id}`}>{d.status === "running" ? "● " : "○ "}{d.title}{d.project ? ` · ${d.project.replace(/-/g, " ")}` : ""}{rail?.fresh?.[`${d.dept}/${d.id}`] ? ` · ${rail.fresh[`${d.dept}/${d.id}`]} new` : ""}</option>)}
                </optgroup>
              ))}
              {!(rail?.docs ?? []).some((d) => d.dept === at.dept && d.id === at.doc) && <option value={keyOf(at)}>{at.dept}/{at.doc}</option>}
            </select>
            <a href={`/docs/${at.dept}/${at.doc}`} target="_blank" rel="noreferrer" title="Open the full Docs page">Full view ↗</a>
            {onClose && <button type="button" className="dx-px" onClick={onClose} aria-label="Close the doc">×</button>}
          </div>
        )}
        <header className="dx-head">
          {!panel && (
            <div className="dx-folds">
              <Fold icon="list" on={railOpen} label={railOpen ? "Fold the docs list" : "Open the docs list"} onClick={() => onRail?.()} />
              <Fold icon="outline" on={outlined} label={outlined ? "Fold the outline" : "Open the outline"} onClick={() => setOutlined(!outlined)} />
            </div>
          )}
          <div className="dx-headt">
            <p className="dx-eyebrow">{deptLabel}{doc.project ? ` · ${doc.project.replace(/-/g, " ")}` : ""} · {doc.status === "running" ? "running doc" : `archived ${doc.archived ? day(doc.archived) : ""}`}</p>
            <h1>{doc.title}</h1>
            <p className="dx-sub">
              {live} section{live === 1 ? "" : "s"} · started {day(doc.created)}
              {doc.status === "running" && <span className="dx-cmd"> · agents add here: <code>ops doc append {doc.dept}{doc.id !== doc.dept ? ` --doc ${doc.id.replace(/-\d{8}-\d{4}.*$/, "")}` : ""}</code></span>}
              {doc.source && <> · copied from {doc.source.replace(/^.*\/Documents\//, "~/Documents/")}</>}
            </p>
          </div>
          <div className="dx-acts">
            <button type="button" onClick={() => post("/api/docs", { action: "state", dept: at.dept, doc: at.doc, pin: !pinned }).then(reloadRail)}>{pinned ? "Unpin" : "Pin"}</button>
            <select value={look} aria-label="The look of this doc's pages" title="The look of this doc's pages. Navy prints light." onChange={(e) => { if (ink.shapes.length && !confirm("Your ink was drawn on the current look. Text can sit a little differently in another look, so ink may end up slightly off. Switch anyway?")) return; setHeights({}); act({ action: "set", look: e.target.value }); }}>
              {LOOKS.map((l) => <option key={l} value={l}>{LOOK_NAME[l]}</option>)}
            </select>
            <select value={doc.order} onChange={(e) => act({ action: "set", order: e.target.value })} aria-label="Where new sections go">
              <option value="newest-top">Newest at top</option><option value="newest-bottom">Newest at bottom</option>
            </select>
            <button type="button" onClick={() => savePdf()}>Save as PDF</button>
          </div>
        </header>
        {panel && outline_}
        {pdfMsg && <p className="dx-pdfmsg" role="status">{pdfMsg}</p>}
        <InkToolbar tool={tool} setTool={setTool} inkOn={inkOn} setInkOn={setInkOn} ink={ink} hidden={shown.hidden} />
        <div className={`dx-pane${tool !== "read" ? " drawing" : ""}`} ref={pane}>
         <div className={`dx-read${side ? " side" : ""}`}>
          {brief && !side && <div ref={briefEl} className="dx-brief-top" style={{ width: DOC_W * scale }}><DocBrief brief={brief} onOpen={open} onSeen={seenAll} onClear={clear} leftAt={leftAt?.title} onBack={backTo} /></div>}
          <div className="dx-outer" style={{ width: DOC_W * scale, height: total * scale }}>
            <div className="dx-col" style={{ width: DOC_W, height: total, transform: `scale(${scale})` }}>
              {rows.map((r) => r.kind === "chapter" ? (
                <div key={r.c.id} id={r.c.id} className={`dx-ch${r.c.id === inView.chapter ? " on" : ""}`} style={{ top: r.top, height: HEAD }}><i>{r.c.n}</i><div><b>{r.c.title}</b><em>{entries(r.c)}</em></div></div>
              ) : r.kind === "project" ? (
                <div key={r.key} className="dx-chsub" style={{ top: r.top, height: SUB }}>{r.name}</div>
              ) : (
                <SectionBlock key={r.s.id} s={r.s} top={r.top} band={band} bandPx={bandPx} scale={scale} h={heights[r.s.id]} base={base} look={look} cover={current(r.s.id)} first={!r.prev} last={!r.next}
                  flow={flows(r.s.id) ? flowH[r.s.id] ?? (heights[r.s.id] ?? UNSEEN) * scale : undefined} asDrawn={reflow && old.has(r.s.id)} onWin={onWin} fresh={justHere.get(r.s.id) ?? freshHere.get(r.s.id)} redo={r.s.id === SUMMARY_ID ? `${doc.cleared?.length ?? 0}${doc.cleared?.at(-1)?.at ?? ""}` : liveTok[r.s.id] ?? ""}
                  onMove={(by) => swap(r.s.id, by < 0 ? r.prev : r.next)} onAct={act} onPdf={() => savePdf([r.s.id])} />
              ))}
              <InkLayer ink={ink} layout={layout} height={total} scale={scale} tool={tool} visible={inkOn} navy={navy} viewOf={viewOf} shown={shown} words={words} full={panel ? (id) => `/docs/${at.dept}/${at.doc}#m=${id}` : undefined} reveal={reveal} />
              {jobs.filter(([k]) => !got[k]).map(([k, d]) => (
                <iframe key={k} className="dx-measure" aria-hidden="true" tabIndex={-1} title="" src={`${base}/s/${d.s}?v=${d.v}&as=${d.as}&look=${look}&m=1`}
                  ref={(el) => { if (el?.contentWindow) meas.current.set(k, el.contentWindow); }} style={{ height: (heights[d.s] ?? 6000) + 400 }}
                  sandbox="allow-scripts" referrerPolicy="no-referrer" />
              ))}
            </div>
          </div>
          {brief && side && <aside className="dx-brief-side" style={{ width: SIDE }}><DocBrief brief={brief} onOpen={open} onSeen={seenAll} onClear={clear} leftAt={leftAt?.title} onBack={backTo} /></aside>}
         </div>
        </div>
      </div>
    </>
  );
}

// One section: its header (date, title, who, versions, actions) and its page in a sandboxed frame.
// `flow`: the page is laid out at the pane's own width, this tall on screen; `asDrawn`: it keeps the ink's width while the rest reflow.
// `onWin`: its frame's window, so the reader takes a page's blocks only from that page's own frame.
// `redo`: the summary reloads when what he marked done changes, so its "Waiting on Lannon" box follows (#179);
// a section with a live picture reloads when its plan moves (#192).
function SectionBlock({ s, top, band, bandPx, scale, h, base, look, cover, first, last, flow, asDrawn, fresh, redo, onWin, onMove, onAct, onPdf }: {
  s: Section; top: number; band: number; bandPx: number; scale: number; h?: number; base: string; look: string; cover: boolean; first: boolean; last: boolean; flow?: number; asDrawn?: boolean; fresh?: string; redo: string;
  onWin: (sid: string, w: Window | null) => void;
  onMove: (by: -1 | 1) => void; onAct: (b: Record<string, unknown>) => Promise<void>; onPdf: () => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [editing, setEditing] = useState(false);
  const [history, setHistory] = useState(false);
  const [viewing, setViewing] = useState<number | null>(null);
  const [nonce, setNonce] = useState(0);
  const [loaded, setLoaded] = useState(""); // the page (src) the frame has finished loading
  const newest = s.versions.at(-1)?.n ?? 0; // 0: chapter 1's summary, shown from the doc before its first save
  // look: reload when the doc's look changes; at: when chapter 1's summary is rewritten as the same version.
  const srcOf = (v: number) => `${base}/s/${s.id}?v=${v}&r=${nonce}${redo && `.${encodeURIComponent(redo)}`}${v === newest ? `&at=${encodeURIComponent(s.versions.at(-1)?.at ?? "")}` : ""}&look=${look}`;
  // While he edits this page, or a pen is down on it (#205), it stays as it is: a newer version shows on Save, Cancel or pen-up.
  const pen = usePenOn(base) === s.id, hold = editing || pen, want = srcOf(viewing ?? newest);
  const [kept, setKept] = useState<Frame>({ src: want, n: newest });
  const held = heldFrame(kept, { src: want, n: newest }, hold), src = held.show.src, newer = editing && held.newer;
  useEffect(() => { if (!hold) setKept({ src: want, n: newest }); }, [hold, want, newest]);
  const send = (m: Record<string, unknown>) => frame.current?.contentWindow?.postMessage({ mc: 1, ...m }, "*");
  useEffect(() => { onWin(s.id, frame.current?.contentWindow ?? null); return () => onWin(s.id, null); }, [s.id, onWin]);

  const startEdit = () => { setViewing(null); setKept({ src: srcOf(newest), n: newest }); setEditing(true); setTimeout(() => send({ t: "edit", on: true }), 50); };
  const cancel = () => { setEditing(false); setNonce((n) => n + 1); };
  const save = () => new Promise<void>((done) => {
    const on = (e: MessageEvent) => {
      const m = e.data as { mc?: number; t?: string; sid?: string; html?: string };
      if (e.source !== frame.current?.contentWindow || !m?.mc || m.t !== "html" || m.sid !== s.id) return;
      window.removeEventListener("message", on);
      onAct({ action: "edit", section: s.id, html: m.html }).then(() => { setEditing(false); setNonce((n) => n + 1); done(); });
    };
    window.addEventListener("message", on);
    send({ t: "get" });
  });
  const updates = s.versions.length - 1;
  // A page's ticked steps (lib/doc-kit.ts) are kept here: its sandboxed frame has no storage of its own.
  useEffect(() => {
    const k = `mc-doc-ticks:${base}/${s.id}`;
    const on = (e: MessageEvent) => {
      const m = e.data as { mc?: number; t?: string; ticks?: Record<string, boolean> };
      if (e.source !== frame.current?.contentWindow || !m?.mc) return;
      try {
        if (m.t === "ticks" && m.ticks) localStorage.setItem(k, JSON.stringify(m.ticks));
        if (m.t === "ticks?") frame.current?.contentWindow?.postMessage({ mc: 1, t: "ticks", ticks: JSON.parse(localStorage.getItem(k) ?? "{}") }, "*");
      } catch {}
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, [base, s.id]);

  return (
    <section id={s.id} className={`dx-sec${cover ? " cover" : ""}${s.deleted ? " del" : ""}${editing ? " editing" : ""}`} style={{ top }}>
      <div className="dx-sec-h" style={{ height: band }}>
       <div className={`dx-sec-hi${bandPx > 36 ? " two" : ""}`} style={{ width: (DOC_W - 2 * BORDER) * scale, height: bandPx, transform: `scale(${1 / scale})` }}>
        <div className="dx-sec-t">
          <em title={s.title}>{fresh && <span className="dx-secnew">{fresh}</span>}{cover ? "Kept current" : <>{day(s.added)}{s.key ? ` · ${s.key}` : ""} · {s.by}{s.kind === "living" ? " · living" : ""}</>}{asDrawn && <span className="dx-drawn" title="Your ink is on this page, so it keeps the width you drew at"> · as drawn</span>}</em>
        </div>
        <div className="dx-sec-a">
          {!editing && !s.deleted && <SuggestBand s={s} onAct={onAct} />}
          {updates > 0 && newest > 0 && <button type="button" className="dx-ver" onClick={() => setHistory((v) => !v)} aria-expanded={history}>{s.kind === "living" ? `updated ${updates} time${updates === 1 ? "" : "s"}` : `${s.versions.length} versions`}</button>}
          {updates === 0 && newest > 0 && <button type="button" className="dx-ver" onClick={() => setHistory((v) => !v)} aria-expanded={history}>History</button>}
          {editing ? (
            <><button type="button" className="dx-primary" onClick={save}>Save</button><button type="button" onClick={cancel}>Cancel</button></>
          ) : s.deleted ? (
            <button type="button" onClick={() => onAct({ action: "undelete", section: s.id })}>Bring back</button>
          ) : (
            <>
              {newest > 0 && <button type="button" onClick={startEdit}>Edit</button>}
              {!cover && <button type="button" onClick={() => onMove(-1)} disabled={first} aria-label="Move up">↑</button>}
              {!cover && <button type="button" onClick={() => onMove(1)} disabled={last} aria-label="Move down">↓</button>}
              <button type="button" onClick={onPdf}>PDF</button>
              {!cover && <button type="button" onClick={() => { if (confirm(`Delete “${s.title}” from this doc? Every version is kept and it can be brought back.`)) onAct({ action: "delete", section: s.id }); }}>Delete</button>}
            </>
          )}
        </div>
        {history && (
          <ol className="dx-hist">
            <LastThursday versions={s.versions} viewing={viewing ?? newest} onShow={(n) => setViewing(n === newest ? null : n)} />
            {[...s.versions].reverse().map((v) => (
              <li key={v.n} className={(viewing ?? newest) === v.n ? "on" : ""}>
                <span>v{v.n}{v.tags?.length ? ` · ${v.tags.join(" · ")}` : ""} · {when(v.at)} · {v.by}{v.note ? ` · ${v.note}` : ""}</span>
                <button type="button" onClick={() => setViewing(v.n === newest ? null : v.n)}>{(viewing ?? newest) === v.n ? "Showing" : "Show"}</button>
                {v.n !== newest && <button type="button" onClick={() => { onAct({ action: "restore", section: s.id, version: v.n }); setViewing(null); }}>Restore</button>}
              </li>
            ))}
          </ol>
        )}
        {newer && <p className="dx-viewing" role="status">A newer version arrived (v{newest}). It shows when you save or cancel, and both stay in History.</p>}
        {viewing && !newer && <p className="dx-viewing">Showing version {viewing} of {newest}. <button type="button" onClick={() => setViewing(null)}>Back to the latest</button></p>}
       </div>
      </div>
      {/* One frame either way, so moving between the two widths never reloads the page. */}
      <div className="dx-flow" style={{ height: flow !== undefined ? flow / scale : h ?? UNSEEN }}>
        <iframe ref={frame} src={src} title={s.title} loading="lazy" onLoad={() => setLoaded(src)}
          style={flow !== undefined ? { width: PAGE_W * scale, height: flow, transform: `scale(${1 / scale})` } : { width: "100%", height: h ?? UNSEEN }}
          sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox" referrerPolicy="no-referrer" />
      </div>
      {/* Until its page has loaded a section shows what it is, at its last known height: never an empty block. */}
      {loaded !== src && <div className="dx-skel" style={{ top: band }} aria-hidden="true"><b>{s.title}</b><i /><i /><i /><i /><i /></div>}
    </section>
  );
}

// ---- the brief (#150) -------------------------------------------------------------------------

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dueOf = (ymd: string) => { const d = new Date(`${ymd}T12:00:00`); return `${d.getDate()} ${MON[d.getMonth()]}`; };
const ago = (iso: string) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  return m < 60 ? `${Math.max(1, m)} min ago` : m < 24 * 60 ? `${Math.round(m / 60)} h ago` : `${day(iso)}`;
};
const daysLeft = (ymd: string) => Math.round((Date.parse(`${ymd}T12:00:00`) - Date.parse(`${new Date().toLocaleDateString("en-CA")}T12:00:00`)) / 86_400_000);
const dueWord = (ymd: string) => { const n = daysLeft(ymd); return n < 0 ? `${-n} day${n === -1 ? "" : "s"} late` : n === 0 ? "due today" : n === 1 ? "due tomorrow" : `due in ${n} days`; };
const FIRST = 5; // lines a part shows before "N more"

/**
 * The doc as a leader reads it first: what needs him, what's new since he last looked, what's at
 * risk and when, then everything else folded. One line each; a click opens its detail.
 */
function DocBrief({ brief: b, onOpen, onSeen, onClear, leftAt, onBack }: { brief: Brief; onOpen: (to?: BriefTo) => void; onSeen: () => void; onClear: (i: BriefItem, undo: boolean, note?: string) => Promise<unknown>; leftAt?: string; onBack: () => void }) {
  const [more, setMore] = useState<Record<string, boolean>>({});
  const [rest, setRest] = useKept("mc-docs-brief-rest", false);
  const [all, setAll] = useKept("mc-docs-brief-tickets", false);
  const [gone, setGone] = useKept("mc-docs-brief-cleared", false);
  const list = (key: string, items: BriefItem[], none: string) => {
    if (!items.length) return <p className="dx-bnone">{none}</p>;
    const open = more[key] || items.length <= FIRST + 1, shown = open ? items : items.slice(0, FIRST);
    return (
      <>
        <ul className="dx-blist">{shown.map((i) => <Line key={i.id} i={i} onOpen={onOpen} onClear={i.clear ? onClear : undefined} />)}</ul>
        {!open && <button type="button" className="dx-bmore" onClick={() => setMore((m) => ({ ...m, [key]: true }))}>{items.length - FIRST} more</button>}
      </>
    );
  };
  const since = b.since ? `since you last looked, ${ago(b.since)}` : "this past week";
  return (
    <section className="dx-brief" aria-label="This doc at a glance">
      {b.outlook?.outlook && (
        <p className={`dx-bout o-${b.outlook.outlook.replace(" ", "-")}`}>
          <b>{b.outlook.outlook === "on track" ? "On track" : b.outlook.outlook === "at risk" ? "At risk" : "Blocked"}</b>
          <span>{b.outlook.by}, {ago(b.outlook.at!)}</span>
        </p>
      )}
      <div className="dx-bpart need">
        <h2>Needs you <em>{b.needs.length || ""}</em></h2>
        {list("needs", b.needs, "Nothing is waiting on you.")}
        {b.cleared.length > 0 && (
          <details className="dx-bfold dx-bcleared" open={gone} onToggle={(e) => setGone((e.target as HTMLDetailsElement).open)}>
            <summary>Cleared <em>{b.cleared.length}</em></summary>
            <ul className="dx-blist">{b.cleared.map((i) => <Cleared key={i.id} i={i} onOpen={onOpen} onUndo={() => onClear(i, true)} />)}</ul>
          </details>
        )}
      </div>
      <div className="dx-bpart fresh">
        <h2>New since you last looked <em>{b.fresh.length || ""}</em></h2>
        <p className="dx-bsince">{b.since ? `Added or rewritten ${since}.` : "Added or rewritten this past week. From your next visit, only what's new since."}{b.fresh.length > 0 && b.since && <> <button type="button" className="dx-blink" onClick={onSeen}>Mark all read</button></>}</p>
        {list("fresh", b.fresh, "Nothing new.")}
      </div>
      <div className="dx-bpart risk">
        <h2>At risk <em>{b.risks.length || ""}</em></h2>
        {list("risks", b.risks, "Nothing at risk, and no date in the next week.")}
      </div>
      <details className="dx-bfold" open={rest} onToggle={(e) => setRest((e.target as HTMLDetailsElement).open)}>
        <summary>Everything else{b.others.length ? <em>{b.others.length} waiting on others</em> : null}</summary>
        {b.others.length > 0 ? <ul className="dx-blist">{b.others.map((i) => <Line key={i.id} i={i} onOpen={onOpen} />)}</ul> : <p className="dx-bnone">Nothing is waiting on anyone else.</p>}
      </details>
      {b.tickets.length > 0 && (
        <details className="dx-bfold" open={all} onToggle={(e) => setAll((e.target as HTMLDetailsElement).open)}>
          <summary>All tickets <em>{b.tickets.length} open{b.done ? `, ${b.done} done` : ""}</em></summary>
          <ul className="dx-blist">{b.tickets.map((i) => <Line key={i.id} i={i} onOpen={onOpen} />)}</ul>
          {b.ticketsAt && <p className="dx-bnone">From the board, read {ago(b.ticketsAt)}. The table is in Where things stand, under All tickets.</p>}
        </details>
      )}
      {leftAt && <button type="button" className="dx-blink dx-bback" onClick={onBack}>Back to where you left off: {leftAt}</button>}
    </section>
  );
}

function Line({ i, onOpen, onClear }: { i: BriefItem; onOpen: (to?: BriefTo) => void; onClear?: (i: BriefItem, undo: boolean, note?: string) => Promise<unknown> }) {
  const [noting, setNoting] = useState(false);
  const [note, setNote] = useState("");
  const tag = i.due ? (daysLeft(i.due) < 0 ? "late" : "due") : i.tone === "new" ? "new" : i.tone === "updated" ? "upd" : i.tone === "blocked" ? "late" : i.tone === "risk" ? "due" : "";
  const done = () => { setNoting(false); void onClear?.(i, false, note.trim() || undefined); };
  return (
    <li className={`${tag ? `t-${tag}` : ""}${onClear ? " dx-bclr" : ""}`}>
      <button type="button" onClick={() => onOpen(i.to)} title={[i.text, i.sub].filter(Boolean).join(" · ")}>
        <span className="dx-bt">{i.text}</span>
        <span className="dx-bs">
          {i.due && <b>{dueOf(i.due)}, {dueWord(i.due)}</b>}
          {!i.due && i.tone === "new" && <b>New</b>}
          {!i.due && i.tone === "updated" && <b>Updated</b>}
          {i.sub && <span>{i.sub}</span>}
          {i.when && !i.due && <span>{ago(i.when)}</span>}
        </span>
      </button>
      {onClear && !noting && <button type="button" className="dx-bdone" onClick={() => setNoting(true)} title="Mark done: it leaves Needs you, and whoever said it hears">Done</button>}
      {onClear && noting && (
        <form className="dx-bnote" onSubmit={(e) => { e.preventDefault(); done(); }}>
          <input autoFocus value={note} maxLength={160} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") setNoting(false); }} placeholder="A note, if any: uploaded" aria-label={`A note on what you did: ${i.text}`} />
          <button type="submit" className="dx-bdone on">Mark done</button>
          <button type="button" className="dx-bdone" onClick={() => setNoting(false)}>Cancel</button>
        </form>
      )}
    </li>
  );
}

/** A line he marked done: when, his note, Undo, and a word when its owner's report since still says it. */
function Cleared({ i, onOpen, onUndo }: { i: BriefItem; onOpen: (to?: BriefTo) => void; onUndo: () => void }) {
  const c = i.clear!;
  return (
    <li className="dx-bclr done">
      <button type="button" onClick={() => onOpen(i.to)} title={[i.text, i.sub, c.note].filter(Boolean).join(" · ")}>
        <span className="dx-bt">{i.text}</span>
        <span className="dx-bs">
          <b>{i.sub}</b>
          {c.note && <span>“{c.note}”</span>}
          {c.still && <span className="dx-bstill">still in {c.still}’s report</span>}
        </span>
      </button>
      <button type="button" className="dx-bdone" onClick={onUndo} title="Put it back on Needs you">Undo</button>
    </li>
  );
}
