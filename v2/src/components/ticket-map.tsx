"use client";
// The ticket map: a ticket drawn as a subway map on a true calendar.
//
//   calendar   every day the same width; a vertical line for today and for the due date
//   lines      horizontal tracks, one per stream of work that rides together (the manager
//              agent will choose these; the lab ticket sets them by hand). Parallel work
//              is literally parallel lines.
//   stations   a sub-task or requirement: a bar on its line from start to finish/target.
//              Diamonds mark requirements. A thin arrow means "needs this first".
//   rail       sessions and notes, as dots at the moment they happened, along the bottom.
//              Wires run from each dot up to every station it touched.
//
// Three verbs: click a station to start a session on it; drag from a dot to a station to
// wire them (click a wire to remove it); double-click empty space to drop a note.
import * as React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Dot, LabTicket, Station } from "@v2/lib/lab-ticket";

const DAY_W = 132; // px per day, the same for every day
const LANE_H = 92;
const BAR_H = 34;
const TOP = 70; // calendar header height
const RAIL_GAP = 70;
const RAIL_H = 120;
const LEFT = 120; // line names

type View = { x: number; y: number; k: number };
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const fmtMin = (m: number) => (m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}`);

export function TicketMap({ ticket }: { ticket: LabTicket }) {
  // The map is drawn from the browser's clock (today, the now line), so it renders after
  // mount; a server render would disagree with the browser about what "today" is.
  const ready = React.useSyncExternalStore(() => () => {}, () => true, () => false);
  return ready ? <MapBoard ticket={ticket} /> : <div className="tm" />;
}

function MapBoard({ ticket }: { ticket: LabTicket }) {
  const [dots, setDots] = useState<Dot[]>(ticket.dots);
  const [sel, setSel] = useState<{ kind: "station" | "dot"; id: string } | null>(null);
  const [wiring, setWiring] = useState<{ dot: string; x: number; y: number } | null>(null);
  const [hoverStation, setHoverStation] = useState<string | null>(null);
  const nextId = useRef(0); // ids for dots added on the map

  const first = Math.min(ticket.started, ...ticket.stations.map((s) => s.start)) - 1;
  const last = Math.max(ticket.due, ...ticket.stations.map((s) => s.end)) + 2;
  const days = useMemo(() => Array.from({ length: last - first + 1 }, (_, i) => first + i), [first, last]);
  const dx = (d: number) => LEFT + (d - first) * DAY_W; // left edge of a day
  // Stations on the same row that overlap in time stack into sub-rows inside it, so a busy
  // row grows taller instead of its bars getting shorter. Requirements are points, so they
  // only clash when on the same day.
  const subRow = useMemo(() => {
    const out = new Map<string, number>();
    for (const l of ticket.lines) {
      const ends: number[] = [];
      for (const s of ticket.stations.filter((x) => x.line === l.id).sort((a, b) => a.start - b.start || a.end - b.end)) {
        let r = 0;
        while (ends[r] !== undefined && ends[r] >= s.start) r++;
        ends[r] = s.kind === "requirement" ? s.start : s.end;
        out.set(s.id, r);
      }
    }
    return out;
  }, [ticket]);
  const SUB_H = 46;
  const rowsIn = (line: string) => 1 + Math.max(0, ...ticket.stations.filter((s) => s.line === line).map((s) => subRow.get(s.id) ?? 0));
  const laneTop = (line: string) => { let y = TOP + 30; for (const l of ticket.lines) { if (l.id === line) return y; y += Math.max(LANE_H, rowsIn(l.id) * SUB_H + 30); } return y; };
  const laneHeight = (line: string) => Math.max(LANE_H, rowsIn(line) * SUB_H + 30);
  const laneY = (line: string) => laneTop(line) + laneHeight(line) / 2;
  const stationY = (s: Station) => { const n = rowsIn(s.line); return laneY(s.line) + ((subRow.get(s.id) ?? 0) - (n - 1) / 2) * SUB_H; };
  const lanesEnd = laneTop(ticket.lines[ticket.lines.length - 1].id) + laneHeight(ticket.lines[ticket.lines.length - 1].id);
  const railY = lanesEnd + RAIL_GAP - 30;
  const width = dx(last + 1) + 40, height = railY + RAIL_H;
  const D = 15; // half-size of a requirement diamond
  const stationBox = (s: Station) => s.kind === "requirement"
    ? { x: dx(s.start) + DAY_W / 2 - D, w: D * 2, y: stationY(s) - D, h: D * 2 }
    : { x: dx(s.start) + 6, w: Math.max(DAY_W * 0.6, dx(s.end) - dx(s.start) + DAY_W) - 12, y: stationY(s) - BAR_H / 2, h: BAR_H };
  const dotPos = (d: Dot) => ({ x: dx(d.day) + (d.hour / 24) * DAY_W, y: railY + 18 + (d.kind === "note" ? 54 : 0) });
  const wireFrom = (d: Dot) => { const p = dotPos(d); return { x: p.x, y: p.y - (d.kind === "note" ? 10 : 10) }; };
  const color = (line: string) => ticket.lines.find((l) => l.id === line)?.color ?? "#888";
  const byId = new Map(ticket.stations.map((s) => [s.id, s]));

  // pan and zoom, as on the ticket canvas
  const wrap = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const fit = React.useCallback(() => {
    const el = wrap.current; if (!el) return;
    const k = clamp(Math.min(el.clientWidth / width, el.clientHeight / height) * 0.96, 0.3, 1.4);
    setView({ k, x: (el.clientWidth - width * k) / 2, y: (el.clientHeight - height * k) / 2 });
  }, [width, height]);
  useEffect(() => { fit(); }, [fit]);
  useEffect(() => {
    const el = wrap.current; if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        const r = el.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
        setView((v) => { const k = clamp(v.k * Math.exp(-e.deltaY * 0.01), 0.3, 2.5); return { k, x: sx - ((sx - v.x) * k) / v.k, y: sy - ((sy - v.y) * k) / v.k }; });
      } else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);
  const world = (cx: number, cy: number) => { const r = wrap.current!.getBoundingClientRect(); return { x: (cx - r.left - view.x) / view.k, y: (cy - r.top - view.y) / view.k }; };
  const pan = useRef<{ sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null);

  const onDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    pan.current = { sx: e.clientX, sy: e.clientY, ox: view.x, oy: view.y, moved: false };
  };
  // While wiring, the dot holds the pointer, so stations get no hover events: find the
  // station under the pointer from its box instead.
  const stationAt = (p: { x: number; y: number }) => ticket.stations.find((s) => { const b = stationBox(s); return p.x >= b.x - 6 && p.x <= b.x + b.w + 6 && p.y >= b.y - 10 && p.y <= b.y + b.h + 10; })?.id ?? null;
  const onMove = (e: React.PointerEvent) => {
    if (wiring) { const p = world(e.clientX, e.clientY); setWiring({ ...wiring, ...p }); setHoverStation(stationAt(p)); return; }
    const p = pan.current; if (!p) return;
    if (Math.abs(e.clientX - p.sx) + Math.abs(e.clientY - p.sy) > 3) p.moved = true;
    setView((v) => ({ ...v, x: p.ox + e.clientX - p.sx, y: p.oy + e.clientY - p.sy }));
  };
  const onUp = () => {
    if (wiring) {
      if (hoverStation) setDots((ds) => ds.map((d) => (d.id === wiring.dot && !d.touches.includes(hoverStation) ? { ...d, touches: [...d.touches, hoverStation] } : d)));
      setWiring(null); return;
    }
    const p = pan.current; pan.current = null;
    if (p && !p.moved) setSel(null);
  };
  const onDouble = (e: React.MouseEvent) => {
    const p = world(e.clientX, e.clientY);
    const day = Math.floor((p.x - LEFT) / DAY_W) + first;
    const hour = clamp(((p.x - LEFT) / DAY_W - (day - first)) * 24, 0, 23.9);
    const id = `n-new-${++nextId.current}`;
    setDots((ds) => [...ds, { id, kind: "note", label: "Note", text: "New note — click to edit", day, hour, touches: [] }]);
    setSel({ kind: "dot", id });
  };
  const unwire = (dot: string, station: string) => setDots((ds) => ds.map((d) => (d.id === dot ? { ...d, touches: d.touches.filter((t) => t !== station) } : d)));

  const station = sel?.kind === "station" ? byId.get(sel.id) : null;
  const dot = sel?.kind === "dot" ? dots.find((d) => d.id === sel.id) ?? null : null;

  return (
    <div className="tm">
      <div className="tm-board" ref={wrap} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onDoubleClick={onDouble}>
        <svg width="100%" height="100%" className="tm-svg">
          <defs>
            <marker id="tm-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0 10 5 0 10z" className="tm-arrowhead" /></marker>
          </defs>
          <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
            {/* calendar: one column per day, all the same width */}
            {days.map((d) => {
              const date = new Date(); date.setDate(date.getDate() + d);
              const wk = date.getDay() === 0 || date.getDay() === 6;
              return (
                <g key={d}>
                  <rect x={dx(d)} y={TOP} width={DAY_W} height={height - TOP} className={`tm-day${wk ? " wk" : ""}${d === 0 ? " today" : ""}`} />
                  <text x={dx(d) + 10} y={TOP - 30} className={`tm-dow${d === 0 ? " today" : ""}`}>{date.toLocaleDateString("en-GB", { weekday: "short" })}</text>
                  <text x={dx(d) + 10} y={TOP - 10} className={`tm-date${d === 0 ? " today" : ""}`}>{date.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</text>
                </g>
              );
            })}
            <line x1={dx(0) + DAY_W * (new Date().getHours() / 24)} x2={dx(0) + DAY_W * (new Date().getHours() / 24)} y1={TOP} y2={height} className="tm-now" />
            <line x1={dx(ticket.due + 1)} x2={dx(ticket.due + 1)} y1={TOP} y2={height} className="tm-due" />
            <text x={dx(ticket.due + 1) + 6} y={TOP + 16} className="tm-due-t">Due</text>

            {/* lines: one horizontal track per stream of work */}
            {ticket.lines.map((l) => (
              <g key={l.id}>
                <rect x={LEFT - 10} y={laneTop(l.id) + 6} width={width - LEFT - 20} height={laneHeight(l.id) - 12} rx={10} className="tm-band" style={{ fill: l.color }} />
                <rect x={8} y={laneY(l.id) - 14} width={LEFT - 24} height={28} rx={14} className="tm-line-chip" style={{ fill: l.color }} />
                <text x={8 + (LEFT - 24) / 2} y={laneY(l.id) + 5} textAnchor="middle" className="tm-line-name">{l.name}</text>
              </g>
            ))}

            {/* "needs this first" */}
            {ticket.stations.flatMap((s) => (s.needs ?? []).filter((n) => sel?.kind === "station" && (sel.id === s.id || sel.id === n)).map((n) => {
              const a = byId.get(n)!, A = stationBox(a), B = stationBox(s);
              const x1 = A.x + A.w, y1 = A.y + A.h / 2, x2 = B.x, y2 = B.y + B.h / 2;
              const mx = Math.max(x1 + 18, (x1 + x2) / 2);
              return <path key={`${n}>${s.id}`} d={`M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2 - 2} ${y2}`} className={`tm-need${a.line === s.line ? " same" : ""}`} markerEnd="url(#tm-arrow)" />;
            }))}

            {/* wires: from each dot on the rail up to every station it touched */}
            {dots.flatMap((d) => d.touches.map((t) => {
              const s = byId.get(t); if (!s) return null;
              const p = wireFrom(d), b = stationBox(s);
              const tx = s.kind === "requirement" ? b.x + D : clamp(p.x, b.x + 10, b.x + b.w - 10), ty = b.y + b.h;
              const on = sel?.id === d.id || sel?.id === t;
              return (
                <g key={`${d.id}-${t}`} className={`tm-wire-g${on ? " on" : ""}`}>
                  <path d={`M ${p.x} ${p.y} C ${p.x} ${p.y - 60}, ${tx} ${ty + 60}, ${tx} ${ty}`} className={`tm-wire ${d.kind}`} />
                  <path d={`M ${p.x} ${p.y} C ${p.x} ${p.y - 60}, ${tx} ${ty + 60}, ${tx} ${ty}`} className="tm-wire-hit" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); unwire(d.id, t); }}>
                    <title>Click to unwire {d.label} from {s.key}</title>
                  </path>
                </g>
              );
            }))}
            {wiring && (() => { const d = dots.find((x) => x.id === wiring.dot)!; const p = wireFrom(d); return <line x1={p.x} y1={p.y} x2={wiring.x} y2={wiring.y} className="tm-wire live-wire" />; })()}

            {/* stations */}
            {ticket.stations.map((s) => {
              const b = stationBox(s);
              const c = color(s.line);
              const late = s.status !== "done" && s.end < 0;
              return (
                <g key={s.id} className={`tm-st ${s.status}${sel?.id === s.id ? " sel" : ""}${hoverStation === s.id && wiring ? " drop" : ""}`}
                  onPointerDown={(e) => { e.stopPropagation(); }} onClick={(e) => { e.stopPropagation(); setSel({ kind: "station", id: s.id }); }}
                  onPointerEnter={() => setHoverStation(s.id)} onPointerLeave={() => setHoverStation(null)}>
                  {s.kind === "requirement" ? (
                    <>
                      <path d={`M ${b.x + D} ${b.y} l ${D} ${D} -${D} ${D} -${D} -${D} z`} className="tm-bar" style={{ stroke: c, fill: s.status === "done" ? c : "var(--sheet)" }} />
                      {s.status === "done" && <path d={`M ${b.x + D - 6} ${b.y + D} l 4 4 8 -8`} className="tm-tick" />}
                      <foreignObject x={b.x + D * 2 + 8} y={b.y - 4} width={DAY_W * 2 - 30} height={D * 2 + 8}>
                        <div className="tm-st-t req">{s.title}</div>
                      </foreignObject>
                    </>
                  ) : (
                    <>
                      <rect x={b.x} y={b.y} width={b.w} height={BAR_H} rx={BAR_H / 2} className="tm-bar" style={{ stroke: c, fill: s.status === "done" ? c : s.status === "inprogress" ? `color-mix(in srgb, ${c} 22%, var(--sheet))` : "var(--sheet)" }} />
                      <circle cx={b.x + 17} cy={b.y + BAR_H / 2} r={7} className="tm-pin" style={{ fill: s.status === "done" ? "#fff" : c }} />
                      <foreignObject x={b.x + 30} y={b.y - 1} width={Math.max(60, b.w - 36)} height={BAR_H + 2}>
                        <div className={`tm-st-t${s.status === "done" ? " on-fill" : ""}`} title={s.title}>{s.title}</div>
                      </foreignObject>
                    </>
                  )}
                  <text x={s.kind === "requirement" ? b.x + D * 2 + 8 : b.x + 4} y={b.y - 6} className={`tm-st-k${late ? " late" : ""}${(subRow.get(s.id) ?? 0) > 0 && s.kind !== "requirement" ? " inner" : ""}`}>{s.key}{s.status === "done" ? (s.kind === "requirement" ? " · met" : " · done") : late ? " · late" : ""}</text>
                </g>
              );
            })}

            {/* the rail: sessions and notes at the moment they happened */}
            <line x1={LEFT - 10} x2={width - 30} y1={railY + 18} y2={railY + 18} className="tm-rail" />
            <text x={14} y={railY + 22} className="tm-rail-name">Sessions</text>
            <line x1={LEFT - 10} x2={width - 30} y1={railY + 72} y2={railY + 72} className="tm-rail note" />
            <text x={14} y={railY + 76} className="tm-rail-name">Notes</text>
            {dots.map((d) => {
              const p = dotPos(d);
              return (
                <g key={d.id} transform={`translate(${p.x} ${p.y})`} className={`tm-dot ${d.kind}${d.live ? " live" : ""}${sel?.id === d.id ? " sel" : ""}`}
                  onPointerDown={(e) => { e.stopPropagation(); (e.currentTarget as Element).setPointerCapture(e.pointerId); const w = world(e.clientX, e.clientY); setWiring({ dot: d.id, ...w }); }}
                  onPointerMove={(e) => { if (wiring) { e.stopPropagation(); onMove(e); } }}
                  onPointerUp={(e) => { if (wiring) { e.stopPropagation(); const moved = Math.hypot(wiring.x - dotPos(d).x, wiring.y - dotPos(d).y) > 8; onUp(); if (!moved) setSel({ kind: "dot", id: d.id }); } }}
                  onClick={(e) => { e.stopPropagation(); setSel({ kind: "dot", id: d.id }); }}>
                  {d.live && <circle r={17} className="tm-live" />}
                  {d.kind === "session" ? <rect x={-10} y={-10} width={20} height={20} rx={5} /> : <path d="M-11 -9 h22 v14 h-12 l-6 5 v-5 h-4 z" />}
                  <text y={d.kind === "session" ? 26 : 24} textAnchor="middle" className="tm-dot-l">{d.kind === "session" ? d.label.split("-").pop() : "✎"}</text>
                </g>
              );
            })}
          </g>
        </svg>

        <div className="tm-tools" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
          <button type="button" onClick={() => setView((v) => ({ ...v, k: clamp(v.k * 1.2, 0.3, 2.5) }))}>+</button>
          <span>{Math.round(view.k * 100)}%</span>
          <button type="button" onClick={() => setView((v) => ({ ...v, k: clamp(v.k / 1.2, 0.3, 2.5) }))}>−</button>
          <button type="button" onClick={fit}>Fit</button>
        </div>
        <div className="tm-help" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
          <b>Click</b> a station to start a session · <b>Drag</b> from a dot to a station to wire it · <b>Double-click</b> empty space for a note
        </div>
      </div>

      {(station || dot) && (
        <aside className="tm-side" onPointerDown={(e) => e.stopPropagation()}>
          <button type="button" className="tm-x" onClick={() => setSel(null)} aria-label="Close">×</button>
          {station && <StationCard s={station} line={ticket.lines.find((l) => l.id === station.line)!.name} dots={dots.filter((d) => d.touches.includes(station.id))} needs={(station.needs ?? []).map((n) => byId.get(n)!)}
            onStart={() => {
              const n = dots.filter((d) => d.kind === "session").length;
              const id = `d-new-${++nextId.current}`;
              setDots((ds) => [...ds, { id, kind: "session", label: `${ticket.key}-${String.fromCharCode(65 + n)}`, text: `New session on ${station.key}`, day: 0, hour: new Date().getHours() + new Date().getMinutes() / 60, minutes: 0, live: true, touches: [station.id] }]);
              setSel({ kind: "dot", id });
            }} />}
          {dot && <DotCard d={dot} stations={dot.touches.map((t) => byId.get(t)!).filter(Boolean)} onText={(text) => setDots((ds) => ds.map((x) => (x.id === dot.id ? { ...x, text } : x)))} onUnwire={(t) => unwire(dot.id, t)} />}
        </aside>
      )}
    </div>
  );
}

function StationCard({ s, line, dots, needs, onStart }: { s: Station; line: string; dots: Dot[]; needs: Station[]; onStart: () => void }) {
  const mins = dots.reduce((a, d) => a + (d.minutes ?? 0), 0);
  return (
    <>
      <div className="tm-k">{s.kind === "requirement" ? "Requirement" : "Sub-task"} · {s.key} · {line} line</div>
      <h3>{s.title}</h3>
      <p className={`tm-state ${s.status}`}>{s.status === "done" ? "Done" : s.status === "inprogress" ? "In progress" : "Not started"}</p>
      {needs.length > 0 && <p className="tm-p">Needs first: {needs.map((n) => <span key={n.id} className={`tm-chip ${n.status}`}>{n.key}</span>)}</p>}
      <p className="tm-p">{dots.length ? `${dots.filter((d) => d.kind === "session").length} session(s) · ${fmtMin(mins)} · ${dots.filter((d) => d.kind === "note").length} note(s)` : "No sessions yet"}</p>
      <button type="button" className="tm-primary" onClick={onStart}>▶ Start a session here</button>
      <code className="tm-cmd">ops start {s.key}</code>
      <p className="tm-fine">Opens a terminal with this sub-task&apos;s context. The session shows up on the rail, wired here.</p>
    </>
  );
}

function DotCard({ d, stations, onText, onUnwire }: { d: Dot; stations: Station[]; onText: (t: string) => void; onUnwire: (station: string) => void }) {
  return (
    <>
      <div className="tm-k">{d.kind === "session" ? `Terminal session · ${d.label}` : "Note"}{d.live ? " · live" : ""}</div>
      {d.kind === "note" ? <textarea className="tm-note" value={d.text} onChange={(e) => onText(e.target.value)} rows={3} /> : <h3>{d.text}</h3>}
      {d.minutes !== undefined && <p className="tm-p">{fmtMin(d.minutes)} active</p>}
      <p className="tm-p">Touched:</p>
      <ul className="tm-touch">
        {stations.map((s) => <li key={s.id}><span className="mono">{s.key}</span> {s.title}<button type="button" onClick={() => onUnwire(s.id)} aria-label={`Unwire ${s.key}`}>×</button></li>)}
        {stations.length === 0 && <li className="tm-fine">Nothing yet. Drag from this dot to a station to wire it.</li>}
      </ul>
    </>
  );
}
