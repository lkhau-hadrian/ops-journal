"use client";
// The drawer on the right of a map or a board (gh#75): the chat and the side panel as one
// column, sized by dragging its one left edge. The side panel folds into a strip of icons; on
// a laptop-width screen it folds by itself while a chat is open, so the chat and the map both
// keep room to read. A running doc (#108) can slide out too, left of the chat: doc, chat, both or
// neither, each with its own width. Sizes and the fold are kept per browser, per page. Layout is Tailwind;
// the look (rules, paper, ink) stays in globals.css under .dr-*.
import { useEffect, useState } from "react";

const ICON = {
  inbox: "M3 12h4l1.5 2.5h3L13 12h4M3 12l2-8h10l2 8v5H3z",
  feed: "M3 4h14v10H8l-4 3v-3H3zM6 8h8M6 11h5",
  gantt: "M3 5h8M6 10h10M4 15h6",
  windows: "M3 4h14v12H3zM3 7.5h14",
  details: "M3 3h14v14H3zM10 9v5M10 6v1",
  doc: "M5 2h7l4 4v12H5zM12 2v4h4M8 10h5M8 13h5",
};
export type DrawerTab = { id: string; label: string; icon: keyof typeof ICON; n?: number };
export type DrawerToggle = { label: string; icon: keyof typeof ICON; on: boolean; onClick: () => void };
type Saved = { chat: number; side: number; doc: number; fold: "auto" | "open" | "shut" };
const DEF: Saved = { chat: 560, side: 360, doc: 640, fold: "auto" };
const NARROW = 1600; // below this a chat folds the side panel (a 15" MacBook is 1440–1512)
const WIDE = 2300; // below this, a doc and a chat together fold the side panel
const DOC_MIN = 480; // a doc is never narrower than this: the map gives way before the doc does
const RAIL = 44;
const clamp = (v: number, lo: number, hi: number) => Math.round(Math.max(lo, Math.min(hi, v)));

/** `name` adds `<name>-chat` and `<name>-side` to the two parts; `room` is what the page left of it always keeps. */
export function Drawer({ id, name, chat, side, doc, toggle, tabs, tab, onTab, room, onResize }: {
  id: string; name: string; chat: React.ReactNode; side: React.ReactNode; tabs: DrawerTab[]; tab?: string; onTab?: (id: string) => void; room: number; onResize?: () => void;
  /** A running doc's panel, left of the chat; toggle is its button on the folded strip. */
  doc?: React.ReactNode; toggle?: DrawerToggle;
}) {
  const key = `mc-v3-drawer-${id}`;
  const [s, setS] = useState<Saved>(() => { try { return { ...DEF, ...JSON.parse(localStorage.getItem(key) ?? "{}") }; } catch { return DEF; } });
  useEffect(() => { try { localStorage.setItem(key, JSON.stringify(s)); } catch { /* storage blocked: sizes last for this visit */ } }, [key, s]);
  const [vw, setVw] = useState(() => (typeof window === "undefined" ? 1920 : window.innerWidth));
  useEffect(() => { const on = () => setVw(window.innerWidth); on(); window.addEventListener("resize", on); return () => window.removeEventListener("resize", on); }, []);

  // With the doc and the chat both open the side panel folds on anything but a very wide screen.
  const folded = s.fold === "shut" || (s.fold === "auto" && ((!!chat || !!doc) && vw < NARROW || (!!chat && !!doc && vw < WIDE)));
  const sideW = folded ? RAIL : clamp(s.side, 280, Math.min(640, vw - room));
  const chatW = chat ? clamp(s.chat, 400, Math.max(400, vw - room - sideW)) : 0;
  const docW = doc ? clamp(s.doc, DOC_MIN, Math.max(DOC_MIN, vw - room - sideW - chatW)) : 0;
  const later = () => { if (onResize) window.setTimeout(onResize, 0); };
  const setFold = (fold: Saved["fold"]) => { setS((c) => ({ ...c, fold })); later(); };

  // Dragging the edge left widens the chat when one is open, else the side panel.
  const grab = (e: React.PointerEvent) => {
    e.preventDefault(); e.stopPropagation();
    const part = chat ? "chat" : "side", x0 = e.clientX, w0 = chat ? chatW : sideW;
    const move = (ev: PointerEvent) => setS((c) => ({ ...c, [part]: part === "chat"
      ? clamp(w0 + x0 - ev.clientX, 400, Math.max(400, window.innerWidth - room - sideW))
      : clamp(w0 + x0 - ev.clientX, 280, Math.min(640, window.innerWidth - room)) }));
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); later(); };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
  };
  const grabDoc = (e: React.PointerEvent) => {
    e.preventDefault(); e.stopPropagation();
    const x0 = e.clientX, w0 = docW;
    const move = (ev: PointerEvent) => setS((c) => ({ ...c, doc: clamp(w0 + x0 - ev.clientX, DOC_MIN, Math.max(DOC_MIN, window.innerWidth - room - sideW - chatW)) }));
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); later(); };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
  };

  return (
    <div className="dr relative flex min-h-0 flex-none" style={{ width: docW + chatW + sideW }}>
      {doc && (
        <div className={`dr-doc ${name}-doc relative min-h-0 min-w-0 flex-none`} style={{ width: docW }}>
          <span className="dr-grip absolute inset-y-0 -left-1 z-[5] w-2 cursor-col-resize touch-none" onPointerDown={grabDoc} onDoubleClick={() => { setS((c) => ({ ...c, doc: DEF.doc })); later(); }}
            role="separator" aria-orientation="vertical" aria-label="Drag to size the doc" title="Drag to size · double-click to reset" />
          {doc}
        </div>
      )}
      <div className="relative flex min-h-0 min-w-0 flex-1">
      {(chat || !folded) && (
        <span className="dr-grip absolute inset-y-0 -left-1 z-[5] w-2 cursor-col-resize touch-none" onPointerDown={grab} onDoubleClick={() => { setS((c) => ({ ...c, chat: DEF.chat, side: DEF.side })); later(); }}
          role="separator" aria-orientation="vertical" aria-label="Drag to size the drawer" title="Drag to size · double-click to reset" />
      )}
      {chat && <div className={`dr-chat ${name}-chat relative min-h-0 min-w-0 flex-1`}>{chat}</div>}
      {folded ? (
        <nav className="dr-rail flex flex-none flex-col items-stretch gap-0.5 py-2" style={{ width: RAIL }} aria-label="Side panel, folded">
          <button type="button" onClick={() => setFold("open")} aria-label="Open the side panel" title="Open the side panel">«</button>
          {toggle && (
            <button type="button" className={`flex flex-col items-center justify-center gap-1${toggle.on ? " on" : ""}`} onClick={() => { toggle.onClick(); later(); }} aria-label={toggle.label} aria-pressed={toggle.on} title={toggle.label}>
              <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="square" aria-hidden="true"><path d={ICON[toggle.icon]} /></svg>
            </button>
          )}
          {tabs.map((t) => (
            <button key={t.id} type="button" className={`flex flex-col items-center justify-center gap-1${tab === t.id ? " on" : ""}`} onClick={() => { onTab?.(t.id); setFold("open"); }} aria-label={t.label} title={t.label}>
              <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="square" aria-hidden="true"><path d={ICON[t.icon]} /></svg>
              {!!t.n && <b>{t.n}</b>}
            </button>
          ))}
        </nav>
      ) : (
        <aside className={`dr-side ${name}-side relative flex min-h-0 flex-none flex-col`} style={{ width: sideW }}>
          <button type="button" className="dr-fold absolute right-1 top-2 z-[2]" onClick={() => setFold("shut")} aria-label="Fold the side panel into icons" title="Fold the side panel into icons">»</button>
          {side}
        </aside>
      )}
      </div>
    </div>
  );
}
