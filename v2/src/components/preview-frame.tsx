"use client";
// A page before it goes into a doc (gh#217, 190-8): Report on…, the doc panel's Add and a meeting's
// End show it here. It runs in a frame with scripts but no same-origin, FRAME_CSP as its own meta
// (lib/doc-frame.ts withCspMeta: a meta can only tighten), and the reader's helper, so it says how
// tall it is and where its blocks are. It's laid out at the doc column's width and scaled to the
// box, as a section is in the reader, so a mark drawn on it is on the same words once it's in the
// doc. With `ink`, a pen draws on it; the marks stay here until Add carries them (report-on.ts).
// With `src` instead of `html` it shows a section already in a doc (gh#232: the ticket's write-up in
// the Workshop), from the doc's own section route: the same page, frame, helper and CSP as the doc,
// and with the doc's ink store, that section's marks.
// Until the ink layer for any view lands (gh#216), usePreviewInk keeps them in the page: then they
// can live at /api/ink/report-on/<id> instead, and nothing here but the store changes.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DOC_W, type Ink, type InkColor, type Layout } from "@/lib/doc-ink";
import { placeAll, type BlockBox, type PageView } from "@/lib/ink-anchor";
import { cleanBlocks, cleanWords, type Words, type WordsAsk } from "@/lib/ink-blocks";
import { withCspMeta, withHelper } from "@v2/lib/doc-frame";
import { InkLayer, InkToolbar, type InkStore, type Tool } from "./ink-layer";

const BORDER = 1, PAGE_W = DOC_W - 2 * BORDER; // the reader's: a section's page inside its rule
const UNSEEN = 900; // its height before it says
const FLOW_BELOW = 0.8; // the reader's: a column scaled below this is small print, so the page is laid out at the box's width

/** A preview's marks, kept in the page and saved nowhere: undo and redo as a doc's are. */
export function usePreviewInk(): InkStore {
  const [shapes, setShapes] = useState<Ink[]>([]), [color, setColor] = useState<InkColor>("ink"), [hist, setHist] = useState({ undo: false, redo: false });
  const cur = useRef<Ink[]>([]), past = useRef<Ink[][]>([]), future = useRef<Ink[][]>([]);
  const stacks = () => setHist({ undo: past.current.length > 0, redo: future.current.length > 0 });
  const set = useCallback((next: Ink[] | ((c: Ink[]) => Ink[]), record = true) => {
    const prev = cur.current, val = typeof next === "function" ? next(prev) : next;
    if (val === prev) return;
    if (record) { past.current = [...past.current.slice(-99), prev]; future.current = []; }
    cur.current = val; setShapes(val); stacks();
  }, []);
  const undo = useCallback(() => { const p = past.current.pop(); if (!p) return; future.current.push(cur.current); cur.current = p; setShapes(p); stacks(); }, []);
  const redo = useCallback(() => { const f = future.current.pop(); if (!f) return; past.current.push(cur.current); cur.current = f; setShapes(f); stacks(); }, []);
  const none = useCallback(async () => {}, []);
  return { shapes, status: "saved", ready: true, set, undo, redo, canUndo: hist.undo, canRedo: hist.redo, color, setColor, flush: none, pull: none, base: "preview" };
}

/** The page (`html`, or a section's route as `src`), framed and scaled to its box; `ink` draws on it. `sid`: the section its marks are on. */
export function PreviewFrame({ html, src: url, title, sid = "preview", ink }: { html?: string; src?: string; title: string; sid?: string; ink?: InkStore }) {
  const box = useRef<HTMLDivElement>(null), frame = useRef<HTMLIFrameElement>(null);
  const [boxW, setBoxW] = useState(0), [got, setGot] = useState<{ w: number; h: number } | null>(null), [seen, setSeen] = useState<{ w: number; list: BlockBox[] } | null>(null);
  const [tool, setTool] = useState<Tool>("read"), [inkOn, setInkOn] = useState(true), [over, setOver] = useState(false);
  const doc = useMemo(() => (url ? undefined : withHelper(withCspMeta(html ?? ""), sid, 0)), [url, html, sid]), src = url ?? doc;
  // Scaled down in a narrow box, it's laid out at the box's width instead, as the reader's pages are
  // (u: page px per screen px), so it reads at full size; its marks follow their blocks either way.
  const scale = boxW ? Math.min(1, boxW / DOC_W) : 1, flow = scale < FLOW_BELOW, u = flow ? 1 / scale : 1, fw = Math.round(PAGE_W / u);
  const h = got && Math.abs(got.w - fw) <= 2 ? got.h : 0, blocks = seen && Math.abs(seen.w - fw) <= 2 ? seen.list : null, H = h ? h * u : UNSEEN;
  useEffect(() => { if (!url) setGot(null); setSeen(null); }, [src, url]); // a section's next version keeps its height until it says
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBoxW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Only its own frame's word: its height, where its blocks are at the page's width, and the words under a stroke.
  const asked = useRef(new Map<string, (w: Words | null) => void>());
  useEffect(() => {
    const on = (e: MessageEvent) => {
      const m = e.data as { mc?: number; t?: string; sid?: string; h?: number; w?: number; list?: unknown; id?: string };
      if (!m?.mc || m.sid !== sid || e.source !== frame.current?.contentWindow) return;
      if (m.t === "h" && m.h && typeof m.w === "number") setGot({ w: m.w, h: m.h });
      else if (m.t === "blocks" && typeof m.w === "number") setSeen({ w: m.w, list: cleanBlocks(m.list) });
      else if (m.t === "words" && m.id) { const done = asked.current.get(m.id); asked.current.delete(m.id); done?.(cleanWords(m)); }
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, [sid]);
  const words = useCallback((_s: string, q: WordsAsk) => new Promise<Words | null>((done) => {
    const w = frame.current?.contentWindow, id = `q${Math.random().toString(36).slice(2, 9)}`;
    if (!w) return done(null);
    asked.current.set(id, done);
    setTimeout(() => { if (asked.current.delete(id)) done(null); }, 1500);
    w.postMessage({ mc: 1, t: "words", id, ...q }, "*");
  }), []);
  const layout = useMemo<Layout>(() => [{ id: sid, top: 0, h: H }], [sid, H]);
  const viewOf = useCallback((s: string): PageView | null => (s === sid ? { top: 0, w: fw, h: H / u, u, f: u * scale, x0: BORDER, ready: !!blocks, blocks: (blocks ?? []).map((b) => ({ ...b, x: b.x + BORDER })) } : null), [sid, fw, H, u, scale, blocks]);
  // Only this section's marks: a doc's ink store holds every section's.
  const mine = useMemo(() => (ink?.shapes ?? []).filter((m) => (m.kind === "arrow" ? m.from.s === sid && m.to.s === sid : m.s === sid)), [ink?.shapes, sid]);
  const shown = useMemo(() => placeAll(mine, viewOf), [mine, viewOf]);
  return (
    <div className={`pf${url ? "" : " pf-draft"}`} onPointerEnter={() => setOver(true)} onPointerLeave={() => setOver(false)}>
      {ink && <InkToolbar tool={tool} setTool={setTool} inkOn={inkOn} setInkOn={setInkOn} ink={ink} hidden={shown.hidden} keys={over} />}
      {ink && !url && mine.length > 0 && <p className="pf-note" role="status">{mine.length === 1 ? "1 mark" : `${mine.length} marks`}: saved nowhere yet, they go into the doc with the page</p>}
      <div ref={box} className={`pf-box${tool !== "read" ? " drawing" : ""}`}>
        <div className="dx-outer" style={{ width: DOC_W * scale, height: H * scale }}>
          <div className="dx-col" style={{ width: DOC_W, height: H, transform: `scale(${scale})` }}>
            <iframe ref={frame} title={title} {...(url ? { src: url } : { srcDoc: doc })} sandbox="allow-scripts" referrerPolicy="no-referrer" className="pf-frame" style={flow ? { left: BORDER, width: fw, height: H / u, transform: `scale(${u})`, transformOrigin: "0 0" } : { left: BORDER, width: PAGE_W, height: H }} />
            {ink && <InkLayer ink={ink} layout={layout} height={H} scale={scale} tool={tool} visible={inkOn} viewOf={viewOf} shown={shown} words={words} />}
          </div>
        </div>
      </div>
    </div>
  );
}
