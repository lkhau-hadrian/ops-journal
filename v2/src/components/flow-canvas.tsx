"use client";
// The flow map's canvas (gh#389): the plane under the map's pan and zoom. Every wire in its
// parent's colour, the pulses riding them, and the cards, each saying in one glance who it is,
// whether it's working, waiting on you or stuck, and what it's on. The map (flow-map.tsx) keeps
// the state; the canvas draws it, and hands its drags, wheels and pinches back as view changes.
import * as React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Flow, Message, Seat, Ticket } from "@v2/lib/flow";
import { initials, peopleOf, personColor } from "@v2/lib/people";
import { MAX_CARD, MIN_CARD, route, type Pt, type Size } from "@v2/lib/flow-layout";
import { pathOf, wireKey, wires } from "@v2/lib/flow-wires";
import { builderSlot, dotWord, prReady, seatLit, type Lit } from "@v2/lib/status-dot";
import { clamp, colorOf, LEVEL, shortDay, type Pulse, type Replay, type View } from "@v2/lib/flow-ui";
import { planLine } from "@/lib/plan";
import { progressParts, type Progress } from "@/lib/built";
import { PlanStrip } from "./plan-view";
import { StatusDot } from "./status-dot";
import { VerifyMark } from "./verify-mark";
import { EpicCard } from "./mc-epic";
import { NowLines } from "./now-line";

/** Everyone's colour on this map (colorsFor), so no two owners share one. */
export const Colors = React.createContext<Map<string, string> | undefined>(undefined);

// A seat's state on its card or panel: its LED and the word beside it (gh#200). none: no session yet, an empty slot.
/** Its plan waits on Lannon (gh#207): the card reads needs you, whatever its window is doing, unless it's stuck (gh#346). */
const planWaits = (s: Seat) => !!s.verify && !s.stuck;
export const St = ({ s, none }: { s: Seat; none?: boolean }) => <><StatusDot state={none ? null : s.state} stuck={s.stuck} ready={prReady(s.pr)} />{dotWord(none ? null : s.state, s.stuck, prReady(s.pr))}</>;
/** A Builder's state slot (gh#399): with its window closed, its item in plain words ("waiting for the Reviewer"), never NOT RUNNING beside an item at work. */
const BuilderSt = ({ s, none }: { s: Seat; none?: boolean }) => { const b = builderSlot(none ? null : s.state, s.stuck, s.item, prReady(s.pr)); return <span title={b.word}><StatusDot dot={b.dot} />{b.word}</span>; };
/** Parked on his word (gh#436, gh#451): the slot reads Parked, and a question waits as "parked, answer later". */
const Parked = ({ s }: { s: Seat }) => <span title={`Parked: "${s.parked}"`}><StatusDot dot="off" />{s.state === "waiting" || planWaits(s) ? "parked, answer later" : "parked"}</span>;
/** A task lead's ticket built outside the floor (gh#399), with its window closed: the line replaces NOT RUNNING. */
/** Its task line without the item's words when the state slot already says them (a Builder with its window closed). */
const taskLine = (s: Seat) => (s.item && s.state === "off" && !s.stuck ? s.task.replace(` · ${s.item}`, "") : s.task);
const outsideOnly = (s: Seat) => !!s.outside && s.state === "off" && !planWaits(s) && !s.stuck;
// What a leaf's state word means, on hover (gh#194).
const STATE_TIP: Record<Seat["state"] | "none", string> = {
  working: "Its window is open and it wrote in the last 90 seconds",
  waiting: "Its window is open and it ended its turn on a question for you",
  idle: "Its window is open; it's quiet",
  off: "Not running: it has a session, but its window is closed",
  none: "No session yet: nothing has been started on it",
};
const edgeKey = (a: string, b: string) => `${a}>${b}`;
function isUnder(id: string, top: string, parentOf: (id: string) => string | null) { let c = parentOf(id); while (c) { if (c === top) return true; c = parentOf(c); } return false; }

type Drag = { kind: "pan" | "card" | "size"; id?: string; sx: number; sy: number; ox: number; oy: number; moved: boolean; sub?: { id: string; p: Pt }[]; size?: Size };
type Grip = (e: React.PointerEvent, id: string, kind: string) => void;

/** The wires, the pulses and the cards; `under` is drawn between the wires and the cards (the workshop's lower layer). */
export function FlowCanvas({ view, seats, byId, messages, parentOf, pos, sizeOf, sel, hover, focus, lighting, pulses, resized, folded, shut, foldOf, fit, setResized, setMeasured, onDown, onGrip, bind, under }: {
  view: View; seats: Seat[]; byId: Map<string, Seat>; messages: Message[]; parentOf: (id: string) => string | null; pos: (id: string) => Pt; sizeOf: (id: string, kind: string) => Size;
  sel: string | null; hover: string | null; focus: string | null; lighting: Lit | null; pulses: Pulse[]; resized: Record<string, Size>; folded: Set<string>; shut: (s: Seat) => boolean; foldOf: (s: Seat) => void; fit: () => void;
  setResized: React.Dispatch<React.SetStateAction<Record<string, Size>>>; setMeasured: React.Dispatch<React.SetStateAction<Record<string, number>>>;
  onDown: (e: React.PointerEvent, id?: string) => void; onGrip: Grip; bind: (id: string) => React.HTMLAttributes<HTMLDivElement>; under: React.ReactNode;
}) {
  // ── what's lit: the selected card's traffic, or a message picked in the feed ──
  const lastMsgBetween = useMemo(() => {
    const m = new Map<string, Message>();
    for (const x of messages) { const p = route(x.from, x.to, parentOf); for (let i = 1; i < p.length; i++) m.set(edgeKey(p[i - 1], p[i]), x); }
    return m;
  }, [messages, parentOf]);
  const focused = focus ? messages.find((m) => m.id === focus) ?? null : null;
  const litPath = useMemo(() => (focused ? new Set(route(focused.from, focused.to, parentOf)) : null), [focused, parentOf]);
  // Every wire, routed together (gh#380): elbows round the cards, one bus per parent. Pulses ride the same points.
  const routed = useMemo(() => wires(seats, pos, sizeOf), [seats, pos, sizeOf]);
  // A picked message lights its route; else the card under the mouse (or the picked one) lights its path to the root and its children, and the rest fade.
  const near = hover ?? sel;
  const litWire = useMemo(() => {
    if (litPath) return (p: string, c: string) => litPath.has(p) && litPath.has(c);
    if (!near) return null;
    const up = new Set<string>();
    for (let c: string | null = near; c; c = parentOf(c)) up.add(c);
    return (p: string, c: string) => p === near || (up.has(p) && up.has(c));
  }, [litPath, near, parentOf]);
  // Each wire's look, in its parent's colour (one bus, one colour): solid for a running seat, dashed for one not running yet, lit on focus; drawn quiet first, so a solid wire covers the dashed one it shares a bus with.
  const edges = seats.filter((s) => s.parent && byId.has(s.parent)).map((s) => {
    const p = byId.get(s.parent!)!, lit = !!litWire?.(p.id, s.id), live = !!(s.live && p.live);
    const busy = lastMsgBetween.has(edgeKey(p.id, s.id)) || lastMsgBetween.has(edgeKey(s.id, p.id));
    return { s, p, lit, live, busy, fade: !!litWire && !lit, order: lit ? 9 : (litWire ? 0 : 2) + (live ? 3 : 0) + (busy ? 1 : 0) };
  }).sort((a, b) => a.order - b.order);

  return (
    <>
      <svg className="fm-svg" width="100%" height="100%">
        <defs>
          <pattern id="fm-dots" width={22 * view.k} height={22 * view.k} patternUnits="userSpaceOnUse" x={view.x % (22 * view.k)} y={view.y % (22 * view.k)}>
            <circle cx={1} cy={1} r={1} className="fm-dot" />
          </pattern>
          <filter id="fm-glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="3.5" /></filter>
        </defs>
        <rect width="100%" height="100%" fill="url(#fm-dots)" />
        <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
          {edges.map(({ s, p, lit, live, busy, fade }) => (
            <path key={wireKey(p.id, s.id)} d={pathOf(routed.get(wireKey(p.id, s.id)) ?? [])} className={`fm-wire${lit ? " lit" : ""}${fade ? " fade" : ""}${busy ? " used" : ""}${live ? "" : " cold"}`} style={{ "--c": colorOf(p) } as React.CSSProperties} />
          ))}
          {pulses.map((p) => <PulseDot key={p.id} p={p} routed={routed} byId={byId} />)}
        </g>
      </svg>

      {under}
      <div className="fm-cards" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
        {(() => { const nowIds = new Set(seats.filter((x) => x.now).map((x) => x.id)); return seats.map((s) => {
          const p = pos(s.id), c = sizeOf(s.id, s.kind);
          const hot = pulses.some((x) => x.m.to === s.id && performance.now() - x.t0 > x.dur * 0.85 && performance.now() - x.t0 < x.dur + 400);
          const dim = (!!litPath && !litPath.has(s.id)) || (!!lighting && seatLit(s) !== lighting);
          return (
            <div key={s.id} data-seat={s.id} className={`fm-card k-${s.kind} s-${s.parked ? "parked" : planWaits(s) ? "waiting" : s.state}${s.stuck ? " stuck" : ""}${s.now ? " now" : ""}${!s.now && s.live && !s.parked && s.parent && nowIds.has(s.parent) ? " now-crew" : ""}${sel === s.id ? " sel" : ""}${hot ? " hot" : ""}${dim ? " dim" : ""}${resized[s.id] ? " sized" : ""}`}
              style={{ left: p.x - c.w / 2, top: p.y - c.h / 2, width: c.w, height: c.h, "--c": colorOf(s) } as React.CSSProperties}
              onPointerDown={(e) => onDown(e, s.id)} {...bind(s.id)}
              onDoubleClick={(e) => { e.stopPropagation(); if (s.kind === "project" && !resized[s.id]) { foldOf(s); setTimeout(fit, 0); return; } setResized((r) => { const n = { ...r }; delete n[s.id]; return n; }); }}
              title={resized[s.id] ? "Double-click to snap back to its text" : s.kind === "project" ? (folded.has(s.id) ? "Double-click to show its task leads" : "Double-click to fold its task leads away") : undefined}>
              <Measured id={s.id} onHeight={(h) => setMeasured((m) => (m[s.id] === h ? m : { ...m, [s.id]: h }))} fixed={false}>
                {s.epic ? <EpicCard s={s} folded={shut(s)} onFold={() => foldOf(s)} pr={s.pr && <PrChip pr={s.pr} />} /> : <Card s={s} folded={folded.has(s.id)} />}
              </Measured>
              <span className="fm-grip" onPointerDown={(e) => onGrip(e, s.id, s.kind)} aria-label="Resize" title="Drag to resize · double-click the card to snap back" />
            </div>
          );
        }); })()}
      </div>
    </>
  );
}

/** The zoom buttons, Fit and Reset layout, and the legend, floating over the board's foot. */
export function CanvasTools({ k, zoom, fit, laidOut, reset }: { k: number; zoom: (f: number) => void; fit: () => void; laidOut: boolean; reset: () => void }) {
  return (
    <>
      <div className="fm-tools" onPointerDown={(e) => e.stopPropagation()}>
        <button type="button" onClick={() => zoom(1.2)} aria-label="Zoom in">+</button>
        <span>{Math.round(k * 100)}%</span>
        <button type="button" onClick={() => zoom(1 / 1.2)} aria-label="Zoom out">−</button>
        <button type="button" onClick={fit} title="Fit everything on screen">Fit</button>
        {laidOut && <button type="button" onClick={reset} title="Put every card back where it belongs, at its own size, and fit">Reset layout</button>}
      </div>
      <ul className="fm-legend" onPointerDown={(e) => e.stopPropagation()}>
        <li><i className="fm-lg down" />down: asks, orders, hand-offs</li>
        <li><i className="fm-lg up" />up: reports, answers, work done</li>
        <li className="quiet" title="Pinch or ⌘-scroll to zoom · two fingers to pan · drag a card · ⌥-drag moves a branch · double-click a card to snap its size back">?</li>
      </ul>
    </>
  );
}

// ── pan and zoom ──────────────────────────────────────────────────────────
/** Zoom about a point on the board; and the board's wheel (pan, or ⌘/ctrl to zoom) and Safari's pinch, once the board exists. */
export function usePanZoom(wrap: React.RefObject<HTMLDivElement | null>, setView: React.Dispatch<React.SetStateAction<View>>, ready: boolean) {
  const zoomAt = (f: number, sx: number, sy: number) => setView((v) => { const k = clamp(v.k * f, 0.15, 2.5); return { k, x: sx - ((sx - v.x) * k) / v.k, y: sy - ((sy - v.y) * k) / v.k }; });
  useEffect(() => {
    const el = wrap.current; if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top);
      else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    // Safari: a two-finger pinch arrives as gesture events with a running scale.
    let lastScale = 1;
    const onGestureStart = (e: Event) => { e.preventDefault(); lastScale = 1; };
    const onGestureChange = (e: Event) => {
      e.preventDefault();
      const g = e as Event & { scale: number; clientX: number; clientY: number };
      const r = el.getBoundingClientRect();
      zoomAt(g.scale / lastScale, g.clientX - r.left, g.clientY - r.top);
      lastScale = g.scale;
    };
    el.addEventListener("gesturestart", onGestureStart, { passive: false });
    el.addEventListener("gesturechange", onGestureChange, { passive: false });
    return () => { el.removeEventListener("wheel", onWheel); el.removeEventListener("gesturestart", onGestureStart); el.removeEventListener("gesturechange", onGestureChange); };
    // Re-run once the board exists: on first render the map shows "Reading…" and wrap is
    // null, so an effect that ran only on mount never attached (zoom was dead until now).
  }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps
  return zoomAt;
}

/** The board's pointer: drag the plane to pan, a card to move it (⌥ brings everything under it), its corner to resize it; a press that didn't move is a tap. */
export function useDrag({ seats, pos, sizeOf, parentOf, view, setView, setMoved, setResized, tookPress, onTap }: {
  seats: Seat[]; pos: (id: string) => Pt; sizeOf: (id: string, kind: string) => Size; parentOf: (id: string) => string | null; view: View;
  setView: React.Dispatch<React.SetStateAction<View>>; setMoved: React.Dispatch<React.SetStateAction<Record<string, Pt>>>; setResized: React.Dispatch<React.SetStateAction<Record<string, Size>>>;
  tookPress: () => boolean; onTap: (d: Drag) => void;
}) {
  const drag = useRef<Drag | null>(null);
  // The corner handle: drag it to resize the card; the card's centre stays where its
  // top-left was, so it grows down and to the right.
  const sizeDown: Grip = (e, id, kind) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    const p = pos(id), z = sizeOf(id, kind);
    drag.current = { kind: "size", id, sx: e.clientX, sy: e.clientY, ox: p.x, oy: p.y, moved: false, size: z };
  };
  const down = (e: React.PointerEvent, id?: string) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    if (id) {
      const p = pos(id);
      // Dragging a card with ⌥ held brings everything under it along.
      const sub = e.altKey ? seats.filter((s) => isUnder(s.id, id, parentOf)).map((s) => ({ id: s.id, p: pos(s.id) })) : undefined;
      drag.current = { kind: "card", id, sx: e.clientX, sy: e.clientY, ox: p.x, oy: p.y, moved: false, sub };
    } else drag.current = { kind: "pan", sx: e.clientX, sy: e.clientY, ox: view.x, oy: view.y, moved: false };
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current; if (!d) return;
    const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
    if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
    if (d.kind === "pan") setView((v) => ({ ...v, x: d.ox + dx, y: d.oy + dy }));
    else if (d.kind === "size" && d.moved) {
      const w = clamp(d.size!.w + dx / view.k, MIN_CARD.w, MAX_CARD.w), h = clamp(d.size!.h + dy / view.k, MIN_CARD.h, MAX_CARD.h);
      setResized((r) => ({ ...r, [d.id!]: { w, h } }));
      setMoved((m) => ({ ...m, [d.id!]: { x: d.ox - d.size!.w / 2 + w / 2, y: d.oy - d.size!.h / 2 + h / 2 } }));
    }
    else if (d.moved) setMoved((m) => {
      const n = { ...m, [d.id!]: { x: d.ox + dx / view.k, y: d.oy + dy / view.k } };
      for (const s of d.sub ?? []) n[s.id] = { x: s.p.x + dx / view.k, y: s.p.y + dy / view.k };
      return n;
    });
  };
  const up = () => {
    const d = drag.current; drag.current = null;
    if (tookPress()) return;
    if (d && !d.moved && d.kind !== "size") onTap(d);
  };
  return { down, move, up, sizeDown, cancel: () => (drag.current = null) };
}

// ── pulses: live arrivals, or a replay ────────────────────────────────────
/** Each message the map hasn't seen yet travels its wire; Replay walks a clock across the window and fires every message whose time passes. */
export function usePulses(flow: Flow | null, messages: Message[], parentOf: (id: string) => string | null) {
  const [pulses, setPulses] = useState<Pulse[]>([]);
  const seen = useRef<Set<string> | null>(null);
  const [replay, setReplay] = useState<Replay | null>(null);
  const fired = useRef(0);
  const fire = useCallback((list: Message[], dur = 1600) => {
    const t0 = performance.now();
    setPulses((p) => [...p.filter((x) => performance.now() - x.t0 < x.dur), ...list.map((m, i) => ({ id: `p${++fired.current}`, m, path: route(m.from, m.to, parentOf), t0: t0 + i * 90, dur }))]);
  }, [parentOf]);
  // Live: a message the map hasn't seen yet travels its wire.
  useEffect(() => {
    if (!flow || replay) return;
    const ids = new Set(flow.messages.map((m) => m.id));
    if (seen.current === null) { seen.current = ids; return; }
    const fresh = messages.filter((m) => !seen.current!.has(m.id));
    seen.current = ids;
    if (fresh.length) fire(fresh.slice(-40));
  }, [flow, messages, replay, fire]);
  // Replay: walk a clock across the window; every message whose time passes fires.
  useEffect(() => {
    if (!replay?.playing) return;
    let raf = 0, last = performance.now();
    const tick = (t: number) => {
      const dt = t - last; last = t;
      setReplay((r) => {
        if (!r || !r.playing) return r;
        const next = Math.min(r.to, r.t + dt * r.speed);
        const due = messages.filter((m) => { const ms = Date.parse(m.ts); return ms > r.t && ms <= next; });
        if (due.length) fire(due.slice(-30), 1400);
        return { ...r, t: next, playing: next < r.to };
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [replay?.playing, messages, fire]); // eslint-disable-line react-hooks/exhaustive-deps
  const startReplay = () => {
    if (!messages.length) return;
    const from = Date.parse(messages[0].ts) - 1000, to = Date.parse(messages.at(-1)!.ts) + 1000;
    setReplay({ from, to, t: from, speed: Math.max(60, (to - from) / 45_000), playing: true }); // the window in ~45s
  };
  // Animation clock for pulses.
  const [, setFrame] = useState(0);
  useEffect(() => {
    if (!pulses.length) return;
    let raf = 0;
    const tick = () => {
      const t = performance.now();
      setPulses((p) => { const keep = p.filter((x) => t - x.t0 < x.dur); return keep.length === p.length ? p : keep; });
      setFrame((f) => f + 1);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [pulses.length]);
  return { pulses, replay, setReplay, fire, startReplay, seen };
}

// Reports how tall a card's words are, so the card can grow to fit them. Off while the
// card is hand-sized (then the words wrap or clip to the size you chose).
function Measured({ id, onHeight, fixed, children }: { id: string; onHeight: (h: number) => void; fixed: boolean; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  // The latest onHeight, read by the observer: the map hands a fresh one every frame while
  // pulses animate, and re-observing on each one looped setState (gh#127).
  const cb = useRef(onHeight);
  useEffect(() => { cb.current = onHeight; });
  useEffect(() => {
    const el = ref.current; if (!el || fixed) return;
    // offsetHeight is unscaled (the canvas zoom is a CSS transform), so no correction needed.
    const report = () => cb.current(el.offsetHeight + 22); // + the card's padding
    report();
    const ro = new ResizeObserver(report);
    ro.observe(el);
    return () => ro.disconnect();
  }, [id, fixed]);
  return <div ref={ref} className="fm-c-body">{children}</div>;
}

// What a card says, in one glance: who it is, whether it's working, waiting on you or
// stuck, what it's on. A task lead leads with its ticket's title and shows its sub-tasks as a
// strip of boxes (done, in progress, to do) and a due badge; an agent leads with the
// sub-task it holds.
function Card({ s, folded }: { s: Seat; folded: boolean }) {
  if (s.kind === "project" && s.project) return <ProjectCard s={s} folded={folded} />;
  if (s.issue) return <IssueCard s={s} />;
  if (s.kind === "director" && s.dept === "mc") return <McCard s={s} />;
  if ((s.kind === "builder" || s.kind === "reviewer") && s.seat) return <SeatCard s={s} />;
  if (s.kind === "planner") return <PlannerCard s={s} />;
  const crew = s.kind === "worker" || s.kind === "session";
  const subs = s.subtasks?.filter((x) => !x.requirement) ?? [];
  return (
    <>
      <div className="fm-c-row">
        <span className="fm-c-lvl">{LEVEL[s.kind]}</span>
        {s.now && <span className="fm-c-nowb" title="Its project's ticket working right now, from the floor's seats and loops">Now</span>}
        {s.parked ? <span className="fm-c-st s-parked"><Parked s={s} /></span>
          : outsideOnly(s) || (s.now && !s.live) ? null : <span className={`fm-c-st s-${s.stuck ? "stuck" : planWaits(s) ? "waiting" : s.item && s.state === "off" ? "item" : s.state}`}>{s.kind !== "you" && (planWaits(s) ? <><StatusDot dot="waiting" />needs you</> : s.kind === "builder" ? <BuilderSt s={s} /> : s.kind === "manager" && !s.chat ? <><StatusDot dot="none" />not started</> : <St s={s} />)}</span>}
      </div>
      {s.now && <div className="fm-c-nowl" title={`${s.now.step} · waiting on: ${s.now.waits}`}>{s.now.step} · waiting on: {s.now.waits}</div>}
      {s.outside && <div className="fm-c-outside" title={`No Mission Control seat made these, facts from gh: ${s.outside.list}`}>{s.outside.word}</div>}
      {s.kind === "manager" ? (
        <>
          {s.verify && <VerifyMark v={s.verify} rev />}
          <div className="fm-c-name wrap">{s.ticket && <Owner name={s.ticket.owner} />}{s.task}</div>
          <div className="fm-c-key">{s.order && <Step o={s.order} />}{s.title}{s.auto && <span className="fm-c-auto" title="Auto mode: it runs to PRs ready without stopping for Lannon">Auto</span>}{s.ticket && <span className="fm-c-jira" title="Jira's status for the ticket, not what its agent is doing (the light above)">Jira: {s.ticket.status}</span>}{s.ticket?.done && <span className="fm-c-done">✓ done</span>}{s.ticket && !s.ticket.done && <DueBadge t={s.ticket} />}</div>
          {s.order && s.order.by === "links" && s.order.waitsOn.length > 0 && <div className="fm-c-after">after {s.order.waitsOn.join(", ")}</div>}
        </>
      ) : crew && s.subtask ? (
        <>
          <div className="fm-c-name wrap">{s.subtask.title}</div>
          <div className="fm-c-key">{s.title} · <span className={`fm-sub s-${s.subtask.status}`}>{s.subtask.key}</span></div>
        </>
      ) : (
        <>
          <div className="fm-c-name">{s.title}</div>
          <div className={`fm-c-task${crew ? " one" : ""}`}>{taskLine(s)}</div>
        </>
      )}
      {s.pr && <PrChip pr={s.pr} />}
      {s.kind === "manager" && s.plan && <PlanChip plan={s.plan} />}
      {s.kind === "manager" && s.loop && <div className="fm-c-loop" title={s.loop.onLoop ? "Its build loop: what has shipped, and what waits" : "Its agents, read as a build loop (they still run the old commands)"}>{[`${s.loop.merged} merged`, `${s.loop.closed} closed`, s.loop.queued.length ? `${s.loop.queued.length} queued` : null].filter(Boolean).join(" · ")}</div>}
      {s.kind === "manager" && s.progress && <Built p={s.progress} subs={subs} />}
      {s.kind === "manager" && s.overhead && <div className={`fm-c-lean${s.overhead.pct.mc >= 30 ? " hot" : ""}`} title="Where its item time went (gh#509): building (Builder and Reviewer at work), waiting on Mission Control (seats down, holds, refused commands, dialogs) or on people (Lannon's word, the PR waiting on CodeRabbit and the PM's merge). From the crew log, GitHub and the MC stops on record.">{s.overhead.line}</div>}
      {s.kind !== "manager" && s.state === "working" && !s.stuck && <div className="fm-c-doing">{s.doing}</div>}
      {s.kind !== "manager" && s.state === "waiting" && s.ask && <div className="fm-c-ask">“{s.ask}”</div>}
    </>
  );
}

// A project (a Jira epic) is its project manager's seat: PROJECT MANAGER and its state (not
// running until Lannon starts one), the epic's name and dates, how many of its tickets are
// open, and the worst of them. "No project" is a group, not an agent: no state line.
function ProjectCard({ s, folded }: { s: Seat; folded: boolean }) {
  const p = s.project!;
  const worst = [p.blocked && `${p.blocked} blocked`, p.late && `${p.late} late${p.lateDays ? ` · worst ${p.lateDays}d` : ""}`, p.waiting && `${p.waiting} waiting`].filter(Boolean).join(" · ") || (p.open ? "on time" : "");
  return (
    <>
      <div className="fm-c-row">
        <span className="fm-c-lvl">{p.epic ? "Project manager" : "No project"}</span>
        {p.epic && <span className={`fm-c-st s-${s.stuck ? "stuck" : s.state}`}><St s={s} /></span>}
        {folded && <span className="fm-c-fold">folded</span>}
      </div>
      <div className="fm-c-name wrap">{p.epic ? s.title : s.task}</div>
      <div className="fm-c-key">
        {p.epic && <>{p.epic} · </>}{p.planEnd ? `${p.planStart ? `${shortDay(p.planStart)} – ` : "due "}${shortDay(p.planEnd)}` : p.epic ? "no end date" : ""}
      </div>
      <div className="fm-c-proj">
        <b>{p.open} open</b>{worst && <span className={p.blocked ? "bad" : p.late ? "late" : p.waiting ? "wait" : undefined}>{worst}</span>}
      </div>
      {p.owners.length > 0 && <People owners={p.owners} />}
      {p.now && <NowLines line={p.now} compact />}
    </>
  );
}

// A leaf's open pull request, one line: its number, and who it waits on (the PRs page's lanes).
function PrChip({ pr }: { pr: NonNullable<Seat["pr"]> }) {
  const mark = pr.waits.on === "you" ? "→ you" : pr.waits.on === "ci" ? "● checks" : pr.ci === "failure" ? "✕ checks" : pr.review === "changes" ? "changes" : pr.draft ? "draft" : "agent";
  return <div className={`fm-c-pr on-${pr.waits.on}`} title={`PR #${pr.number} · ${pr.waits.why} · +${pr.size.add} −${pr.size.del} lines`}><b>PR #{pr.number}</b><span>{mark}</span>{pr.size.over && <em className="fm-c-big">over 600 lines</em>}</div>;
}

// Mission Control's own branch head: its project manager (ops lead mc), over the app's
// GitHub issues. Not running until Lannon starts it, like a director.
function McCard({ s }: { s: Seat }) {
  return (
    <>
      <div className="fm-c-row">
        <span className="fm-c-lvl">Director · Mission Control</span>
        <span className={`fm-c-st s-${s.stuck ? "stuck" : s.state}`} title={s.stuck ?? STATE_TIP[s.chat ? s.state : "none"]}><St s={s} /></span>
      </div>
      <div className="fm-c-name">{s.title}</div>
      <div className="fm-c-task one">{s.task}</div>
      <Doing s={s} />
      {/* The master blueprint (gh#261): its version, opened in a tab of its own. */}
      {s.blueprint && <a className="fm-c-bp" href="/blueprint" target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()} title={`Read at ${s.blueprint.commit}${s.blueprint.at ? `, ${s.blueprint.at}` : ""}`}>Blueprint v{s.blueprint.version} ↗</a>}
    </>
  );
}

// One of Mission Control's GitHub issues in the task lead's slot (gh#248), to hand to an agent:
// its number and title, its labels, and its Builder's state once a session has worked on it.
function IssueCard({ s }: { s: Seat }) {
  const i = s.issue!;
  const b = i.builder ?? null;
  return (
    <>
      <div className="fm-c-row">
        <span className="fm-c-lvl">Task lead · #{i.number}</span>
        <span className={`fm-c-st s-${b ?? "off"}`}><StatusDot state={b === "stuck" ? "working" : b} stuck={b === "stuck"} ready={prReady(s.pr)} />{b ? `Builder ${dotWord(b === "stuck" ? "working" : b, b === "stuck", prReady(s.pr))}` : dotWord(null)}</span>
      </div>
      {s.verify && <VerifyMark v={s.verify} />}
      <div className="fm-c-name wrap">{i.assignee ? <Owner name={i.assignee} /> : null}{i.title}</div>
      {i.labels.length > 0 && <div className="fm-c-labels">{i.labels.slice(0, 3).map((l) => <span key={l}>{l}</span>)}</div>}
      {s.pr && <PrChip pr={s.pr} />}
      {s.plan && <PlanChip plan={s.plan} />}
      <Doing s={s} />
    </>
  );
}

// A planned ticket's plan on its card: the strip of its steps and the line that says where it stands.
// A task lead's bar (gh#491): what's built first, merged on GitHub or on the floor, or Done in Jira;
// Jira's own count after it in grey when the two disagree. Each box is a sub-task, filled once built.
function Built({ p, subs }: { p: Progress; subs: NonNullable<Seat["subtasks"]> }) {
  const w = progressParts(p);
  const tip = subs.length ? `${p.built} of ${p.total} sub-tasks built (merged on GitHub or on the floor, or Done in Jira)${w.jira ? `; Jira has ${p.jira} Done` : ""}` : `${p.built} of ${p.total} plan steps merged`;
  return (
    <div className="fm-c-subs" title={tip}>
      {subs.map((x) => <i key={x.key} className={`s-${x.built ? "done" : x.status}`} />)}
      <span>{w.built}{w.jira && <em> · {w.jira}</em>}</span>
    </div>
  );
}

function PlanChip({ plan }: { plan: NonNullable<Seat["plan"]> }) {
  return <div className="fm-c-plan" title={`${plan.summary || "Its plan"} · click for the plan`}><PlanStrip plan={plan} /><span className={`fm-c-pl s-${plan.status}`}>{planLine(plan)}</span></div>;
}

// What a running seat is doing, or what it asks you.
function Doing({ s }: { s: Seat }) {
  return <>{s.state === "working" && !s.stuck && <div className="fm-c-doing">{s.doing}</div>}{s.state === "waiting" && s.ask && <div className="fm-c-ask">“{s.ask}”</div>}</>;
}

// Where a ticket falls in its project's order: a small step number before its key (tickets
// that can run side by side share one). From Jira's Blocks links: green when it can start
// now; muted when the project has no links yet and the number is only its planned-date order.
// The detail (what it waits on, what it unblocks) is in the tooltip and the project's panel.
export function Step({ o }: { o: NonNullable<Seat["order"]> }) {
  const tip = o.by === "roadmap" ? `Step ${o.step} on its approved roadmap${o.waitsOn.length ? `, after ${o.waitsOn.join(", ")}` : ""}${o.unblocks.length ? ` · then ${o.unblocks.join(", ")}` : ""}`
    : o.by === "dates" ? `Step ${o.step} by planned date: no Blocks links between this project's tickets in Jira yet`
    : `Step ${o.step}${o.ready ? ": can start now" : `: after ${o.waitsOn.join(", ")}`}${o.unblocks.length ? ` · unblocks ${o.unblocks.join(", ")}` : ""}`;
  return <i className={`fm-step${o.by === "dates" ? " guess" : o.ready ? " ready" : ""}`} title={tip}>{o.step}</i>;
}

// Who a ticket belongs to: its Jira assignee, as initials on that person's colour (the same
// colour on every card). An unassigned ticket shows an empty dashed circle, so it stands out.
export function Owner({ name, size }: { name: string; size?: "s" }) {
  const who = name.trim();
  const colors = React.useContext(Colors);
  return who
    ? <i className={`fm-who${size ? ` ${size}` : ""}`} style={{ "--who": personColor(who, colors) } as React.CSSProperties} title={`${who}'s ticket`} aria-label={`Owner: ${who}`}>{initials(who)}</i>
    : <i className={`fm-who none${size ? ` ${size}` : ""}`} title="No one owns this ticket in Jira yet" aria-label="Unassigned">?</i>;
}

// A project's people: a circle each, most tickets first, with how many they hold.
function People({ owners }: { owners: string[] }) {
  const ps = peopleOf(owners);
  const shown = ps.slice(0, 4), more = ps.length - shown.length;
  return (
    <div className="fm-c-people" title={ps.map((x) => `${x.name || "Unassigned"}: ${x.n}`).join("\n")}>
      {shown.map((x) => <span key={x.name || "-"}><Owner name={x.name} size="s" />{x.n > 1 && <b>{x.n}</b>}</span>)}
      {more > 0 && <em>+{more}</em>}
    </div>
  );
}

// A seat, a leaf under its task lead: BUILDER or REVIEWER, its state (from its window and
// session, never from the card), the item it's on with its stage, who fills it, and for how
// long. Click → its chat (the card's pick opens it, like any card).
function SeatCard({ s }: { s: Seat }) {
  const v = s.seat!;
  const since = v.since ? agoShort(v.since) : null;
  const [key, ...rest] = taskLine(s).split(" · ");
  return (
    <>
      <div className="fm-c-row">
        <span className="fm-c-lvl">{LEVEL[s.kind]}</span>
        {s.parked ? <span className="fm-c-st s-parked"><Parked s={s} /></span>
          : <span className={`fm-c-st s-${s.stuck ? "stuck" : s.item && s.state === "off" ? "item" : s.state}`}>{s.kind === "builder" ? <BuilderSt s={s} none={v.state === "off" && !v.session} /> : <St s={s} none={v.state === "off" && !v.session} />}</span>}
      </div>
      <div className="fm-c-item">{s.subtask ? <><span className="mono">{key}</span>{rest.length > 0 && <span className="fm-c-stage">{rest.join(" · ")}</span>}</> : <span className="fm-c-free">{s.task}</span>}</div>
      <div className="fm-c-who">{v.agent ?? (v.session ? "its session" : "no session yet")}{since ? ` · ${since}` : ""}</div>
    </>
  );
}

// A big ticket's Planner (gh#174): it draws the plan; Lannon approves it before any Builder exists.
function PlannerCard({ s }: { s: Seat }) {
  return (
    <>
      <div className="fm-c-row">
        <span className="fm-c-lvl">Planner</span>
        {s.parked ? <span className="fm-c-st s-parked"><Parked s={s} /></span> : <span className={`fm-c-st s-${s.stuck ? "stuck" : s.state}`}><St s={s} /></span>}
      </div>
      <div className="fm-c-item"><span className="fm-c-free">{s.task}</span></div>
      {s.plan && s.plan.revision > 0 && <div className="fm-c-who">{s.plan.steps.length} step{s.plan.steps.length === 1 ? "" : "s"}{s.plan.warnings ? ` · ${s.plan.warnings} warning${s.plan.warnings === 1 ? "" : "s"}` : ""}</div>}
    </>
  );
}
const agoShort = (iso: string) => { const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000)); return m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`; };

// The ticket's timing in two words, on the card: late is bold, due soon plain.
function DueBadge({ t }: { t: Ticket }) {
  if (!t.due) return <span className="fm-due none">no date</span>;
  const today = dayMs(new Date().toISOString()), d = Math.round((dayMs(t.due) - today) / DAY_MS);
  if (d < 0) return <span className="fm-due late">{-d}d late</span>;
  if (d === 0) return <span className="fm-due soon">due today</span>;
  if (d === 1) return <span className="fm-due soon">due tomorrow</span>;
  if (d <= 7) return <span className="fm-due">due {new Date(dayMs(t.due)).toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" })}</span>;
  return <span className="fm-due">due {shortD(dayMs(t.due))}</span>;
}

const DAY_MS = 86_400_000;
const dayMs = (d: string) => Date.parse(d.slice(0, 10) + "T00:00:00Z");
const shortD = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

// One message travelling its wires: a dot along each hop of the tree path, with a short
// glowing tail. Down is the seat's own colour; up is drawn hollow, so the two read apart
// without a second hue.
function PulseDot({ p, routed, byId }: { p: Pulse; routed: Map<string, Pt[]>; byId: Map<string, Seat> }) {
  const t = (performance.now() - p.t0) / p.dur;
  if (t < 0 || t > 1 || p.path.length < 2) return null;
  const hops = p.path.length - 1;
  const h = Math.min(hops - 1, Math.floor(t * hops));
  const u = t * hops - h;
  const a = p.path[h], b = p.path[h + 1];
  const A = byId.get(a), B = byId.get(b);
  if (!A || !B) return null;
  // Walk the same path the wire draws: parent → child, reversed when travelling up.
  const parentFirst = B.parent === a;
  const [P, C] = parentFirst ? [A, B] : [B, A];
  const d = pathOf(routed.get(wireKey(P.id, C.id)) ?? []);
  if (!d) return null;
  const pt = onCurve(d, parentFirst ? u : 1 - u);
  const tail = onCurve(d, clamp(parentFirst ? u - 0.12 : 1 - u + 0.12, 0, 1));
  const c = colorOf(byId.get(p.m.from)?.dept ? byId.get(p.m.from) : byId.get(p.m.to));
  return (
    <g className={`fm-pulse ${p.m.dir}`} style={{ "--c": c } as React.CSSProperties}>
      <line x1={tail.x} y1={tail.y} x2={pt.x} y2={pt.y} className="fm-p-tail" />
      <circle cx={pt.x} cy={pt.y} r={9} className="fm-p-glow" filter="url(#fm-glow)" />
      <circle cx={pt.x} cy={pt.y} r={5.5} className="fm-p-core" />
    </g>
  );
}

// A point a fraction u along a wire, measured on the wire's own path.
const probe = new Map<string, SVGPathElement>();
function onCurve(d: string, u: number): Pt {
  let el = probe.get(d);
  if (!el) {
    if (probe.size > 400) { for (const x of probe.values()) x.remove(); probe.clear(); }
    let host = document.getElementById("fm-probe");
    if (!host) { host = document.createElementNS("http://www.w3.org/2000/svg", "svg") as unknown as HTMLElement; host.id = "fm-probe"; host.setAttribute("style", "position:absolute;width:0;height:0;overflow:hidden"); document.body.append(host); }
    el = document.createElementNS("http://www.w3.org/2000/svg", "path");
    el.setAttribute("d", d);
    host.append(el);
    probe.set(d, el);
  }
  const p = el.getPointAtLength(el.getTotalLength() * clamp(u, 0, 1));
  return { x: p.x, y: p.y };
}
