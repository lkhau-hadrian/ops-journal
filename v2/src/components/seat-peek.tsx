"use client";
// The hover peek on a seat card (gh#201): at a glance, what the seat is on. Its LED and how long
// it's been at it, what it's on in one plain line, its last four steps, its work so far (files,
// lines, branch, PR), its question or why it's stuck, and its tokens and turns, with Open terminal
// and Chat. It opens after 300 ms of hover, on keyboard focus, or a long-press on the pad, and
// closes on leave or Esc. It sits beside its card, never over it, inside the map at any zoom, and
// follows the card when the map pans. The extra lines come from /api/seat/<id>/peek, only on hover.
// The map wires it with usePeek: bind(id) on each card, tookPress() in its tap, node in the board.
import * as React from "react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Seat } from "@v2/lib/flow";
import { dotWord, prReady } from "@v2/lib/status-dot";
import { placePeek, type PeekData } from "@v2/lib/peek-read";
import { StatusDot } from "./status-dot";
import { AskOptions } from "./ask-options";

const OPEN_MS = 300, CLOSE_MS = 150, PRESS_MS = 500, W = 320;
type Slot = "terminal" | "chat";

const span = (ms: number) => { const m = Math.max(1, Math.round(ms / 60_000)); return m < 60 ? `${m} min` : m < 1440 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}` : `${Math.round(m / 1440)} d`; };
const hm = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "numeric", minute: "2-digit" });
const big = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));
/** Seats with a peek: every agent on the map; not you, and not a "No project" group. */
const peeks = (s: Seat | undefined) => !!s && s.kind !== "you" && !(s.kind === "project" && !s.project?.epic && !s.epic); // a Mission Control epic's PM peeks too (gh#248)

export function usePeek({ wrap, byId, onOpen, onToast }: { wrap: React.RefObject<HTMLDivElement | null>; byId: Map<string, Seat>; onOpen: (id: string, slot: Slot) => void; onToast: (t: string) => void }) {
  const [id, setId] = useState<string | null>(null);
  const timer = useRef(0), press = useRef<{ x: number; y: number; t: number } | null>(null), took = useRef(false);
  const later = (fn: () => void, ms: number) => { window.clearTimeout(timer.current); timer.current = window.setTimeout(fn, ms); };
  const close = useCallback(() => { window.clearTimeout(timer.current); setId(null); }, []);
  const keep = useCallback(() => window.clearTimeout(timer.current), []);
  const leave = useCallback(() => later(() => setId(null), CLOSE_MS), []);
  useEffect(() => {
    if (!id) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    // A tap or click anywhere but the peek and its card closes it (the pad has no "leave").
    const down = (e: PointerEvent) => { const t = e.target as Element | null; if (!t?.closest(".pk") && !t?.closest(`[data-seat="${CSS.escape(id)}"]`)) close(); };
    window.addEventListener("keydown", key); window.addEventListener("pointerdown", down, true);
    return () => { window.removeEventListener("keydown", key); window.removeEventListener("pointerdown", down, true); };
  }, [id, close]);
  const bind = (sid: string): React.HTMLAttributes<HTMLDivElement> => !peeks(byId.get(sid)) ? {} : {
    tabIndex: 0,
    onPointerEnter: (e) => { if (e.pointerType === "mouse" && !e.buttons) later(() => setId(sid), id ? 0 : OPEN_MS); },
    onPointerLeave: (e) => { if (e.pointerType === "mouse") { if (id === sid) leave(); else window.clearTimeout(timer.current); } },
    onFocus: (e) => { if (e.currentTarget.matches(":focus-visible")) setId(sid); },
    onBlur: (e) => { if (!(e.relatedTarget as Element | null)?.closest(".pk")) leave(); },
    onKeyDown: (e) => { if (e.key === "Escape") close(); },
    // A drag or a click hides it; a held finger on the pad opens it (and the tap that ends it is not a pick).
    onPointerDownCapture: (e) => {
      if (e.pointerType === "mouse") { close(); return; }
      press.current = { x: e.clientX, y: e.clientY, t: window.setTimeout(() => { took.current = true; setId(sid); }, PRESS_MS) };
    },
    onPointerMoveCapture: (e) => { const p = press.current; if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 8) { window.clearTimeout(p.t); press.current = null; } },
    onPointerUpCapture: () => { if (press.current) window.clearTimeout(press.current.t); press.current = null; },
  };
  /** True once after a long-press opened the peek: the map skips that tap's pick. */
  const tookPress = () => { const t = took.current; took.current = false; return t; };
  const s = id ? byId.get(id) : undefined;
  const node = s ? <Peek key={s.id} s={s} wrap={wrap} onEnter={keep} onLeave={leave} onClose={close} onOpen={(slot) => { close(); onOpen(s.id, slot); }} onToast={onToast} /> : null;
  return { bind, tookPress, node };
}

function Peek({ s, wrap, onEnter, onLeave, onClose, onOpen, onToast }: { s: Seat; wrap: React.RefObject<HTMLDivElement | null>; onEnter: () => void; onLeave: () => void; onClose: () => void; onOpen: (slot: Slot) => void; onToast: (t: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [d, setD] = useState<PeekData | null>(null);
  const [err, setErr] = useState(false);
  const chat = s.chat;
  // The extra lines, read when it opens and every 10 s while it stays open (the route caches as long).
  useEffect(() => {
    if (!chat) return;
    let alive = true;
    const load = async () => {
      const r = await fetch(`/api/seat/${encodeURIComponent(s.id)}/peek?ticket=${encodeURIComponent(chat.ticketId)}&segment=${encodeURIComponent(chat.segmentId)}`, { cache: "no-store" }).catch(() => null);
      if (!alive) return;
      if (r?.ok) { setD(await r.json()); setErr(false); } else setErr(true);
    };
    void load();
    const t = window.setInterval(load, 10_000);
    return () => { alive = false; window.clearInterval(t); };
  }, [s.id, chat?.ticketId, chat?.segmentId]); // eslint-disable-line react-hooks/exhaustive-deps
  // Beside its card, every frame it's open: the map pans and zooms under it without telling it.
  useLayoutEffect(() => {
    let f = 0;
    const tick = () => {
      const el = box.current, w = wrap.current, card = w?.querySelector<HTMLElement>(`[data-seat="${CSS.escape(s.id)}"]`);
      if (el && w && card) {
        const b = w.getBoundingClientRect(), c = card.getBoundingClientRect(), top = (w.querySelector<HTMLElement>(".fm-top")?.offsetHeight ?? 0) + 8;
        const p = placePeek({ x: c.left - b.left, y: c.top - b.top, w: c.width, h: c.height }, { left: 8, top, right: b.width - 8, bottom: b.height - 8 }, { w: el.offsetWidth, h: el.offsetHeight });
        el.style.transform = `translate(${Math.round(p.x)}px, ${Math.round(p.y)}px)`;
        el.style.visibility = p.side === "none" ? "hidden" : "visible";
        el.dataset.side = p.side;
      }
      f = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(f);
  }, [s.id, wrap]);

  const ready = prReady(s.pr);
  const now = Date.now();
  const when = s.stuck ? null
    : s.state === "working" && (d?.since ?? d?.lastAt) ? `${span(now - Date.parse((d.since ?? d.lastAt)!))} on this`
    : s.state === "waiting" && d?.lastAt ? `asked ${span(now - Date.parse(d.lastAt))} ago`
    : s.state === "idle" && d?.lastAt ? `quiet for ${span(now - Date.parse(d.lastAt))}` : null;
  const on = d?.on || s.lastSaid || s.task;
  const name = s.kind === "project" && s.project?.epic ? `${s.project.epic} project manager` : s.epic ? `${s.task} project manager` : s.subtask?.title ?? (s.kind === "manager" ? s.task : s.title);
  return (
    <div ref={box} className="pk" role="dialog" aria-label={`${name}: at a glance`} style={{ width: W }}
      onPointerEnter={onEnter} onPointerLeave={(e) => { if (e.pointerType === "mouse") onLeave(); }} onPointerDown={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()}
      onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
      <div className={`pk-st${s.stuck ? " stuck" : ""}`}>
        <StatusDot state={chat || s.live ? s.state : null} stuck={s.stuck} ready={ready} />
        <b>{s.stuck ? "stuck" : dotWord(chat || s.live ? s.state : null, null, ready)}</b>{when && <span> · {when}</span>}
      </div>
      <div className="pk-name">{name}</div>
      <p className="pk-on">{on}</p>
      {s.stuck && <p className="pk-stuck">{s.stuck}</p>}
      {!s.stuck && s.question && <div className="pk-ask"><AskOptions ask={s.question.ask} ticketKey={s.question.key} subtask={s.question.subtask} agent={s.question.agent} onToast={onToast} /></div>}
      {!s.stuck && !s.question && s.ask && <p className="pk-ask"><b>Asking you:</b> {s.ask}</p>}
      {d && d.steps.length > 0 && (
        <ol className="pk-steps" aria-label="Its last steps, newest first">
          {d.steps.map((x, i) => <li key={i}><time dateTime={x.ts}>{hm(x.ts)}</time><span>{x.what}</span></li>)}
        </ol>
      )}
      {chat && !d && !err && <p className="pk-quiet">Reading its last steps…</p>}
      {!chat && <p className="pk-quiet">No session has worked on it yet.</p>}
      {(d?.work || d?.branch || s.pr) && (
        <dl className="pk-work">
          {d?.work && <><dt>Work</dt><dd>{d.work.files ? <>{d.work.files} file{d.work.files === 1 ? "" : "s"} · <span className="add">+{d.work.add}</span> <span className="del">−{d.work.del}</span></> : "nothing changed yet"}</dd></>}
          {d?.branch && <><dt>Branch</dt><dd className="mono">{d.branch}</dd></>}
          {s.pr && <><dt>PR</dt><dd><a href={s.pr.url} target="_blank" rel="noreferrer">#{s.pr.number}</a> · {s.pr.waits.why}</dd></>}
        </dl>
      )}
      {chat && (
        <footer className="pk-f">
          <span>{d ? `${big(d.tokens)} tokens · ${d.turns} turn${d.turns === 1 ? "" : "s"}` : ""}</span>
          {s.live && <button type="button" onClick={() => onOpen("terminal")}>Open terminal</button>}
          <button type="button" className="pri" onClick={() => onOpen("chat")}>Chat</button>
        </footer>
      )}
    </div>
  );
}
