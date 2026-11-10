"use client";
// The ticket canvas: a Lucidchart-style board for one ticket. A dot grid you can pan
// (drag the background) and zoom (scroll, pinch, or the buttons), the ticket's timeline
// along the top, and its shapes on the plane: the spine of sub-tasks left to right, with
// requirements and sessions attached below the sub-task they belong to. Every shape can
// be dragged; where you put it is remembered on this machine and never changes Jira.
import * as React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { END_H, END_W, STEP_H, STEP_W, xAtTime, type Canvas, type Shape } from "@v2/lib/canvas";

const DAY = 86_400_000;
const fmt = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const fmtISO = (s: string) => fmt(Date.parse(s.slice(0, 10) + "T00:00:00Z"));
const fmtMin = (m: number) => (m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}`);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

type Pt = { x: number; y: number };
type View = { x: number; y: number; k: number }; // screen = world * k + (x, y)

// Shape sizes, by kind, for edge anchors and hit areas.
const size = (s: Shape) => (s.kind === "step" ? { w: STEP_W, h: STEP_H } : s.kind === "start" || s.kind === "end" ? { w: END_W, h: END_H } : s.kind === "req" ? { w: 44, h: 44 } : { w: 30, h: 30 });

export function TicketCanvas({ canvas, ticketKey }: { canvas: Canvas; ticketKey: string }) {
  const storeKey = `mc-v2-canvas:${ticketKey}`;
  const [moved, setMoved] = useState<Record<string, Pt>>(() => {
    try { return JSON.parse(localStorage.getItem(storeKey) ?? "{}"); } catch { return {}; }
  });
  useEffect(() => { try { localStorage.setItem(storeKey, JSON.stringify(moved)); } catch { /* storage blocked: positions last for this visit */ } }, [moved, storeKey]);

  const shapes = useMemo(() => canvas.shapes.map((s) => (moved[s.id] ? { ...s, ...moved[s.id] } : s)), [canvas.shapes, moved]);
  const byId = useMemo(() => new Map(shapes.map((s) => [s.id, s])), [shapes]);
  const [selected, setSelected] = useState<string | null>(null);

  const wrap = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const fit = React.useCallback(() => {
    const el = wrap.current; if (!el) return;
    const xs = shapes.flatMap((s) => [s.x - size(s).w / 2, s.x + size(s).w / 2]);
    const ys = shapes.flatMap((s) => [s.y - size(s).h / 2, s.y + size(s).h / 2]);
    const minX = Math.min(...xs) - 80, maxX = Math.max(...xs) + 80, minY = Math.min(...ys) - 130, maxY = Math.max(...ys) + 90;
    const k = clamp(Math.min(el.clientWidth / (maxX - minX), el.clientHeight / (maxY - minY)), 0.25, 1.6);
    setView({ k, x: (el.clientWidth - (maxX - minX) * k) / 2 - minX * k, y: (el.clientHeight - (maxY - minY) * k) / 2 - minY * k });
  }, [shapes]);
  const fitted = useRef(false);
  useEffect(() => { if (!fitted.current) { fitted.current = true; fit(); } }, [fit]);

  // Zoom around a screen point.
  const zoomAt = (factor: number, sx: number, sy: number) => setView((v) => {
    const k = clamp(v.k * factor, 0.2, 3);
    return { k, x: sx - ((sx - v.x) * k) / v.k, y: sy - ((sy - v.y) * k) / v.k };
  });
  useEffect(() => {
    const el = wrap.current; if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top); // pinch or ⌘-scroll
      else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY })); // two-finger scroll pans
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  // Dragging: the background pans; a shape moves.
  const drag = useRef<{ kind: "pan" | "shape"; id?: string; sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null);
  const down = (e: React.PointerEvent, id?: string) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    if (id) { const s = byId.get(id)!; drag.current = { kind: "shape", id, sx: e.clientX, sy: e.clientY, ox: s.x, oy: s.y, moved: false }; }
    else drag.current = { kind: "pan", sx: e.clientX, sy: e.clientY, ox: view.x, oy: view.y, moved: false };
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current; if (!d) return;
    const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
    if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
    if (d.kind === "pan") setView((v) => ({ ...v, x: d.ox + dx, y: d.oy + dy }));
    else if (d.moved) setMoved((m) => ({ ...m, [d.id!]: { x: d.ox + dx / view.k, y: d.oy + dy / view.k } }));
  };
  const up = () => {
    const d = drag.current; drag.current = null;
    if (d && !d.moved) setSelected(d.kind === "shape" ? d.id! : null);
  };

  // The date axis: one tick a day, labels every day when there's room, else Mondays.
  const days: number[] = [];
  for (let t = canvas.from; t <= canvas.to; t += DAY) days.push(t);
  const X = (ms: number) => xAtTime(canvas.anchors, ms);
  // A day label wherever it has room on screen; ticks for every day.
  const labels: number[] = [];
  for (const d of days) { const sx = X(d) * view.k; if (!labels.length || sx - X(labels[labels.length - 1]) * view.k >= 64) labels.push(d); }
  const sel = selected ? byId.get(selected) ?? null : null;
  const axisY = canvas.top - 60;

  return (
    <div className="cv">
      <div className="cv-board" ref={wrap} onPointerDown={(e) => down(e)} onPointerMove={move} onPointerUp={up} onPointerCancel={() => (drag.current = null)}>
        <svg className="cv-svg" width="100%" height="100%">
          <defs>
            <pattern id="cv-dots" width={24 * view.k} height={24 * view.k} patternUnits="userSpaceOnUse" x={view.x % (24 * view.k)} y={view.y % (24 * view.k)}>
              <circle cx={1} cy={1} r={1} className="cv-dot" />
            </pattern>
            <marker id="cv-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 10 5 0 10z" className="cv-arrowhead" /></marker>
          </defs>
          <rect width="100%" height="100%" fill="url(#cv-dots)" />
          <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
            {/* timeline: day ticks and labels above the spine, today and due as full-height lines */}
            <g className="cv-axis">
              {days.map((d) => <line key={d} x1={X(d)} x2={X(d)} y1={axisY - 12} y2={axisY} />)}
              {labels.map((d) => <text key={d} x={X(d) + 4} y={axisY - 16}>{fmt(d)}</text>)}
              <line x1={X(canvas.from)} x2={X(canvas.to)} y1={axisY} y2={axisY} />
            </g>
            <line className="cv-today" x1={X(canvas.today + DAY / 2)} x2={X(canvas.today + DAY / 2)} y1={axisY} y2={canvas.bottom + 120} />
            <text className="cv-today-t" x={X(canvas.today + DAY / 2) + 6} y={axisY + 16}>Today</text>
            {canvas.due !== null && <line className="cv-due" x1={X(canvas.due + DAY / 2)} x2={X(canvas.due + DAY / 2)} y1={axisY} y2={canvas.bottom + 120} />}

            {canvas.edges.map((e) => {
              const a = byId.get(e.from), b = byId.get(e.to); if (!a || !b) return null;
              return <Connector key={`${e.from}>${e.to}`} a={a} b={b} kind={e.kind} />;
            })}
            {shapes.map((s) => (
              <g key={s.id} transform={`translate(${s.x} ${s.y})`} className={`cv-shape ${s.kind}${selected === s.id ? " sel" : ""}`} onPointerDown={(e) => down(e, s.id)}>
                <ShapeView s={s} />
              </g>
            ))}
          </g>
        </svg>

        <div className="cv-tools" onPointerDown={(e) => e.stopPropagation()}>
          <button type="button" onClick={() => { const r = wrap.current!.getBoundingClientRect(); zoomAt(1.2, r.width / 2, r.height / 2); }} aria-label="Zoom in">+</button>
          <span>{Math.round(view.k * 100)}%</span>
          <button type="button" onClick={() => { const r = wrap.current!.getBoundingClientRect(); zoomAt(1 / 1.2, r.width / 2, r.height / 2); }} aria-label="Zoom out">−</button>
          <button type="button" onClick={fit}>Fit</button>
        </div>
        <div className="cv-new" onPointerDown={(e) => e.stopPropagation()}>
          <LaunchButton k={ticketKey} label="＋ New session" general />
          {Object.keys(moved).length > 0 && <button type="button" onClick={() => { setMoved({}); setTimeout(fit, 0); }}>Reset layout</button>}
        </div>
        <ul className="cv-legend" onPointerDown={(e) => e.stopPropagation()}>
          <li><svg width="26" height="16"><rect x="1" y="2" width="24" height="12" rx="3" className="cv-k start" /></svg>Start / due</li>
          <li><svg width="26" height="16"><rect x="1" y="2" width="24" height="12" rx="6" className="cv-k step" /></svg>Sub-task</li>
          <li><svg width="18" height="18"><path d="M9 1 17 9 9 17 1 9z" className="cv-k req" /></svg>Requirement</li>
          <li><svg width="16" height="16"><rect x="2" y="2" width="12" height="12" rx="2" className="cv-k sess" /></svg>Terminal session</li>
          <li><svg width="26" height="10"><line x1="0" y1="5" x2="26" y2="5" className="cv-k spine" /></svg>Order</li>
        </ul>
      </div>
      {sel && <Inspector s={sel} onClose={() => setSelected(null)} />}
    </div>
  );
}

/** Anchor on the edge of a shape's box, toward a point. */
function anchor(s: Shape, toward: Pt): Pt {
  const { w, h } = size(s);
  const dx = toward.x - s.x, dy = toward.y - s.y;
  if (dx === 0 && dy === 0) return { x: s.x, y: s.y };
  const tx = Math.abs(dx) > 0 ? (w / 2) / Math.abs(dx) : Infinity, ty = Math.abs(dy) > 0 ? (h / 2) / Math.abs(dy) : Infinity;
  const t = Math.min(tx, ty);
  return { x: s.x + dx * t, y: s.y + dy * t };
}

function Connector({ a, b, kind }: { a: Shape; b: Shape; kind: "spine" | "attach" }) {
  const p = anchor(a, b), q = anchor(b, a);
  if (kind === "spine") {
    const mx = (p.x + q.x) / 2;
    return <path className="cv-edge spine" d={`M ${p.x} ${p.y} C ${mx} ${p.y}, ${mx} ${q.y}, ${q.x} ${q.y}`} markerEnd="url(#cv-arrow)" />;
  }
  const my = (p.y + q.y) / 2;
  return <path className="cv-edge attach" d={`M ${p.x} ${p.y} C ${p.x} ${my}, ${q.x} ${my}, ${q.x} ${q.y}`} />;
}

function ShapeView({ s }: { s: Shape }) {
  switch (s.kind) {
    case "start":
    case "end":
      return (
        <>
          <rect x={-END_W / 2} y={-END_H / 2} width={END_W} height={END_H} rx={6} className={`cv-box ${s.kind}${s.done ? " done" : ""}${s.late ? " late" : ""}`} />
          <text className="cv-t" y={-4} textAnchor="middle">{s.label}</text>
          <text className="cv-sub" y={14} textAnchor="middle">{fmtISO(s.sub)}{s.late ? " · late" : ""}</text>
        </>
      );
    case "step":
      return (
        <>
          <rect x={-STEP_W / 2} y={-STEP_H / 2} width={STEP_W} height={STEP_H} rx={14} className={`cv-box step ${s.status}`} />
          <circle cx={-STEP_W / 2 + 20} cy={-STEP_H / 2 + 20} r={11} className={`cv-num ${s.status}`} />
          <text className="cv-num-t" x={-STEP_W / 2 + 20} y={-STEP_H / 2 + 24} textAnchor="middle">{s.step.status === "done" ? "✓" : s.step.order}</text>
          <foreignObject x={-STEP_W / 2 + 38} y={-STEP_H / 2 + 7} width={STEP_W - 46} height={STEP_H - 14}>
            <div className="cv-fo">
              <div className="cv-fo-t">{s.step.title}</div>
              <div className="cv-fo-m">{s.source === "done" ? `Done ${fmtISO(s.date)}` : s.source === "target" ? `Target ${fmtISO(s.date)}` : `No date · around ${fmtISO(s.date)}`}{s.step.sessions.length ? ` · ▣ ${s.step.sessions.length}` : ""}</div>
            </div>
          </foreignObject>
        </>
      );
    case "req":
      return (
        <>
          <path d="M0 -22 22 0 0 22 -22 0z" className={`cv-box req ${s.status}`} />
          {s.status === "done" && <path d="M-7 0 -2 5 7 -5" className="cv-tick" />}
          <foreignObject x={28} y={-22} width={220} height={48}>
            <div className="cv-fo side"><div className="cv-fo-t">{s.step.title}</div><div className="cv-fo-m">requirement · {s.status === "done" ? "met" : "open"}</div></div>
          </foreignObject>
        </>
      );
    case "session":
      return (
        <>
          {s.session.running && <circle r={22} className="cv-live" />}
          <rect x={-15} y={-15} width={30} height={30} rx={5} className={`cv-box sess${s.session.running ? " live" : ""}`} />
          <rect x={-6} y={-6} width={12} height={12} rx={2} className="cv-sess-core" />
          <foreignObject x={22} y={-16} width={200} height={36}>
            <div className="cv-fo side"><div className="cv-fo-t mono">{s.session.label}</div><div className="cv-fo-m">{fmtMin(s.session.activeMin)}{s.session.running ? " · live" : ""}</div></div>
          </foreignObject>
        </>
      );
  }
}

/** Starts a session from the app: POST /api/launch, which opens a badged terminal. */
function useLaunch() {
  const [state, setState] = useState<{ key: string; busy: boolean; msg: string } | null>(null);
  const launch = async (key: string, general = false) => {
    setState({ key, busy: true, msg: "Opening a terminal…" });
    try {
      const r = await fetch("/api/launch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key, general }) });
      const b = await r.json();
      setState({ key, busy: false, msg: r.ok ? `Terminal open in ${String(b.cwd).split("/").pop()} · badged ${b.ticket_id}` : `Couldn't open it: ${b.error}` });
    } catch (e) { setState({ key, busy: false, msg: `Couldn't open it: ${(e as Error).message}` }); }
  };
  return { state, launch };
}

function LaunchButton({ k, label, general = false }: { k: string; label: string; general?: boolean }) {
  const { state, launch } = useLaunch();
  return (
    <>
      <button type="button" className="cv-launch" disabled={state?.busy} onClick={() => launch(k, general)}>{state?.busy ? "Opening…" : label}</button>
      {state && !state.busy && <p className="cv-launch-msg">{state.msg}</p>}
    </>
  );
}

function Inspector({ s, onClose }: { s: Shape; onClose: () => void }) {
  return (
    <aside className="cv-insp">
      <button type="button" className="cv-insp-x" onClick={onClose} aria-label="Close">×</button>
      {s.kind === "step" && <><div className="cv-insp-k">Sub-task {s.step.order} · <span className="mono">{s.step.key}</span></div><h3>{s.step.title}</h3><p>{s.status === "done" ? `Finished ${fmtISO(s.date)}` : s.source === "target" ? `Target ${fmtISO(s.date)}` : `No target date in Jira yet · placed around ${fmtISO(s.date)} so the open sub-tasks share the time left`}</p><p>{s.step.owner || "Unassigned"} · {s.step.sessions.length} session{s.step.sessions.length === 1 ? "" : "s"} · {fmtMin(s.step.activeMin)}</p><LaunchButton k={s.step.key} label="▶ Branch a session from here" /></>}
      {s.kind === "req" && <><div className="cv-insp-k">Requirement · <span className="mono">{s.step.key}</span></div><h3>{s.step.title}</h3><p>{s.status === "done" ? "Met" : "Open"} · {s.step.owner || "Unassigned"}</p><LaunchButton k={s.step.key} label="▶ Branch a session from here" /></>}
      {s.kind === "session" && <><div className="cv-insp-k">Terminal session</div><h3 className="mono">{s.session.label}</h3><p>{fmtISO(s.session.start)} · {fmtMin(s.session.activeMin)}{s.session.running ? " · live now" : ""}</p><p>{s.session.repo ?? "no repo"}{s.session.branch ? ` · ${s.session.branch}` : ""}</p><a href={`http://localhost:3002/ticket/${s.session.ticketId}`}>Open MC {s.session.ticketId} ↗</a></>}
      {(s.kind === "start" || s.kind === "end") && <><div className="cv-insp-k">{s.label}</div><h3>{fmtISO(s.sub)}</h3>{s.late && <p className="late">Past due</p>}</>}
    </aside>
  );
}
