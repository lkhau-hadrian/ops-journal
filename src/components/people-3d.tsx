"use client";
// Who it touched, in 3D. You at the centre, the day's tickets on a sphere around you, and
// each ticket's people further out, fanned around it; someone on several tickets sits
// between them with a line to each. Drag to turn it, scroll to zoom, shift-drag (or
// right-drag) to pan, double-click to reset; it turns slowly on its own until you touch
// it. Hover a node to light its connections; click a ticket to filter the page to it.
// Drawn in SVG with its own small projection: no 3D library, text stays crisp, and it
// keeps the Console look.
import { useEffect, useMemo, useRef, useState } from "react";
import type { Day } from "@/lib/day-types";

type Vec = [number, number, number];
type Kind = "you" | "ticket" | "person";
type Node = { id: string; kind: Kind; label: string; sub: string; color: string; p: Vec; tickets: string[] };
type Edge = { a: string; b: string; kind: "spoke" | "worked" | "owes" | "owed"; color: string; ticket: string };
type View = { yaw: number; pitch: number; zoom: number; px: number; py: number };

const W = 1000, H = 600, D = 1500, F = 900;
const HOME: View = { yaw: -0.4, pitch: 0.72, zoom: 0.8, px: 0, py: -40 };
const norm = (v: Vec): Vec => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const add = (a: Vec, b: Vec, k = 1): Vec => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const r1 = (n: number) => Math.round(n * 10) / 10;

function layout(day: Day): { nodes: Node[]; edges: Edge[] } {
  const nodes: Node[] = [{ id: "you", kind: "you", label: "You", sub: "", color: "#e5e7eb", p: [0, 0, 0], tickets: [] }];
  const dirs = new Map<string, Vec>();
  const n = day.tickets.length;
  day.tickets.forEach((t, i) => {
    // A Fibonacci sphere, flattened a little so it still reads as a ring from the front.
    const y = n === 1 ? 0 : 1 - (2 * (i + 0.5)) / n; const r = Math.sqrt(1 - y * y); const th = i * 2.39996;
    const d = norm([Math.cos(th) * r, y * 0.5, Math.sin(th) * r]);
    dirs.set(t.id, d);
    nodes.push({ id: `t:${t.id}`, kind: "ticket", label: t.name, sub: t.id, color: t.color ?? "#9ca3af", p: [d[0] * 400, d[1] * 260, d[2] * 400], tickets: [t.id] });
  });
  const edges: Edge[] = day.tickets.map((t) => ({ a: "you", b: `t:${t.id}`, kind: "spoke", color: t.color ?? "#9ca3af", ticket: t.id }));
  const ticketsOf = new Map<string, string[]>(); const kindOf = new Map<string, Edge["kind"]>();
  for (const l of day.links) {
    if (!dirs.has(l.ticket)) continue;
    const ts = ticketsOf.get(l.person) ?? []; if (!ts.includes(l.ticket)) ts.push(l.ticket); ticketsOf.set(l.person, ts);
    if (l.kind !== "worked" || !kindOf.has(l.person)) kindOf.set(l.person, l.kind);
  }
  // Fan each ticket's people around it in the plane facing out from the centre.
  const group = new Map<string, string[]>();
  for (const [p, ts] of ticketsOf) (group.get(ts[0]) ?? group.set(ts[0], []).get(ts[0])!).push(p);
  for (const [tid, people] of group) {
    const d = dirs.get(tid)!; const up: Vec = Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const u = norm(cross(d, up)), v = cross(d, u);
    people.forEach((name, j) => {
      const th = (2 * Math.PI * j) / people.length + 0.4; const spread = people.length === 1 ? 0.35 : 0.8;
      const ts = ticketsOf.get(name)!;
      const base = ts.length > 1 ? norm(ts.reduce((acc, t) => add(acc, dirs.get(t)!), [0, 0, 0] as Vec)) : d;
      const dir = norm(add(add(base, u, Math.cos(th) * spread), v, Math.sin(th) * spread));
      const k = kindOf.get(name) ?? "worked";
      nodes.push({ id: `p:${name}`, kind: "person", label: name, sub: k === "owed" ? "you owe them" : k === "owes" ? "owes you" : "worked with", color: "#9ca3af", p: [dir[0] * 680, dir[1] * 400, dir[2] * 680], tickets: ts });
    });
  }
  for (const l of day.links) {
    const t = day.tickets.find((x) => x.id === l.ticket); if (!t) continue;
    edges.push({ a: `t:${l.ticket}`, b: `p:${l.person}`, kind: l.kind, color: t.color ?? "#9ca3af", ticket: l.ticket });
  }
  return { nodes, edges };
}

function project(p: Vec, v: View) {
  const cy = Math.cos(v.yaw), sy = Math.sin(v.yaw), cp = Math.cos(v.pitch), sp = Math.sin(v.pitch);
  const x1 = p[0] * cy - p[2] * sy, z1 = p[0] * sy + p[2] * cy;
  const y2 = p[1] * cp - z1 * sp, z2 = p[1] * sp + z1 * cp;
  const s = (F * v.zoom) / (D - z2);
  return { x: W / 2 + v.px + x1 * s, y: H / 2 + v.py - y2 * s, z: z2, k: clamp(s / ((F * v.zoom) / D), 0.7, 1.4) };
}
const boxOf = (n: Node, k: number) => (n.kind === "you" ? { w: 72 * k, h: 36 * k } : n.kind === "ticket" ? { w: (n.label.length * 7.4 + 30) * k, h: 30 * k } : { w: 10 * k, h: 10 * k });

export function People3D({ day, shown, onPick }: { day: Day; shown: Set<string>; onPick: (ticket: string) => void }) {
  const { nodes, edges } = useMemo(() => layout(day), [day]);
  const [view, setView] = useState<View>(HOME);
  const [hover, setHover] = useState<string | null>(null);
  const [spin, setSpin] = useState(true);
  const [dragging, setDragging] = useState(false);
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ x: number; y: number; pan: boolean; moved: number } | null>(null);

  // Turn slowly on its own until you touch it; never with reduced motion.
  useEffect(() => {
    if (!spin || hover || dragging || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let raf = 0; const tick = () => { setView((v) => ({ ...v, yaw: v.yaw + 0.0022 })); raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick); return () => cancelAnimationFrame(raf);
  }, [spin, hover, dragging]);
  // Scroll to zoom: a non-passive listener, so the page doesn't scroll as well.
  useEffect(() => {
    const el = svg.current; if (!el) return;
    const onWheel = (e: WheelEvent) => { e.preventDefault(); setSpin(false); setView((v) => ({ ...v, zoom: clamp(v.zoom * Math.exp(-e.deltaY * 0.0012), 0.5, 2.6) })); };
    el.addEventListener("wheel", onWheel, { passive: false }); return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const P = new Map(nodes.map((n) => [n.id, project(n.p, view)]));
  const near = useMemo(() => { if (!hover) return null; const s = new Set([hover]); for (const e of edges) { if (e.a === hover) s.add(e.b); if (e.b === hover) s.add(e.a); } return s; }, [hover, edges]);
  const nodeOn = (n: Node) => (n.kind === "you" || n.tickets.some((t) => shown.has(t))) && (!near || near.has(n.id));
  const edgeOn = (e: Edge) => shown.has(e.ticket) && (!near || (near.has(e.a) && near.has(e.b) && (e.a === hover || e.b === hover)));
  const fade = (z: number) => 0.35 + 0.65 * clamp((z + 680) / 1360, 0, 1);
  const byNode = new Map(nodes.map((n) => [n.id, n]));

  const down = (e: React.PointerEvent<SVGSVGElement>) => { (e.target as Element).setPointerCapture?.(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, pan: e.shiftKey || e.button === 2, moved: 0 }; setDragging(true); setSpin(false); };
  const move = (e: React.PointerEvent<SVGSVGElement>) => {
    const d = drag.current; if (!d) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y; d.x = e.clientX; d.y = e.clientY; d.moved += Math.abs(dx) + Math.abs(dy);
    const scale = W / (svg.current?.getBoundingClientRect().width || W);
    setView((v) => (d.pan ? { ...v, px: v.px + dx * scale, py: v.py + dy * scale } : { ...v, yaw: v.yaw + dx * 0.008, pitch: clamp(v.pitch + dy * 0.008, -1.45, 1.45) }));
  };
  const up = (e: React.PointerEvent<SVGSVGElement>) => {
    const d = drag.current; drag.current = null; setDragging(false);
    if (d && d.moved < 5) { const t = (e.target as Element).closest("[data-ticket]")?.getAttribute("data-ticket"); if (t) onPick(t); }
  };

  const edgesDrawn = [...edges].sort((p, q) => (P.get(p.a)!.z + P.get(p.b)!.z) - (P.get(q.a)!.z + P.get(q.b)!.z));
  const nodesDrawn = [...nodes].sort((p, q) => P.get(p.id)!.z - P.get(q.id)!.z);
  if (!day.tickets.length) return null;
  return (
    <section className="t2-sec">
      <div className="t2-sh"><span>Who it touched</span><small>Solid means worked with · a dashed arrow points at whoever owes the next move</small></div>
      <div className={`t2-map3 ${dragging ? "grab" : ""}`}>
        <svg ref={svg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="People and tickets connected to your day, in 3D. Drag to turn, scroll to zoom." onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onDoubleClick={() => { setView(HOME); }} onContextMenu={(e) => e.preventDefault()}>
          <defs>
            <marker id="t3-arw" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#9ca3af" /></marker>
          </defs>
          {edgesDrawn.map((e, i) => {
            // An arrow runs from whoever is owed to whoever owes, and stops at the edge of its target.
            const [from, to] = e.kind === "owed" ? [e.b, e.a] : [e.a, e.b];
            const a = P.get(from)!, b = P.get(to)!; const tn = byNode.get(to)!; const { w, h } = boxOf(tn, b.k);
            const dx = b.x - a.x, dy = b.y - a.y; const t = Math.min(1, Math.min((w / 2 + 4) / (Math.abs(dx) || 1e-6), (h / 2 + 4) / (Math.abs(dy) || 1e-6)));
            const on = edgeOn(e), owes = e.kind === "owes" || e.kind === "owed";
            return <line key={i} x1={r1(a.x)} y1={r1(a.y)} x2={r1(b.x - dx * t)} y2={r1(b.y - dy * t)} stroke={owes ? "#9ca3af" : e.color} strokeWidth={e.kind === "spoke" ? 1.8 : 1.4} strokeDasharray={owes ? "5 5" : undefined} markerEnd={owes ? "url(#t3-arw)" : undefined} opacity={(on ? fade((a.z + b.z) / 2) * (e.kind === "spoke" ? 0.7 : 1) : 0.08).toFixed(2)} />;
          })}
          {nodesDrawn.map((n) => {
            const q = P.get(n.id)!; const k = q.k; const o = (nodeOn(n) ? fade(q.z) : 0.14).toFixed(2); const { w, h } = boxOf(n, k);
            const hov = { onPointerEnter: () => !drag.current && setHover(n.id), onPointerLeave: () => setHover(null) };
            if (n.kind === "you") return <g key={n.id} transform={`translate(${r1(q.x)},${r1(q.y)})`} opacity={o} {...hov}><rect x={r1(-w / 2)} y={r1(-h / 2)} width={r1(w)} height={r1(h)} fill="#e5e7eb" /><text y={r1(5.5 * k)} textAnchor="middle" fontSize={r1(16 * k)} fontWeight={800} fill="#17191c">You</text></g>;
            if (n.kind === "ticket") return (
              <g key={n.id} data-ticket={n.sub} className="t3-ticket" transform={`translate(${r1(q.x)},${r1(q.y)})`} opacity={o} {...hov}>
                <rect x={r1(-w / 2)} y={r1(-h / 2)} width={r1(w)} height={r1(h)} fill="#1f2124" stroke={hover === n.id ? "#9ca3af" : "#3a3f47"} />
                <rect x={r1(-w / 2)} y={r1(-h / 2)} width={r1(3.5 * k)} height={r1(h)} fill={n.color} />
                <text y={r1(4.5 * k)} textAnchor="middle" fontSize={r1(13.5 * k)} fontWeight={650} fill="#e5e7eb">{n.label}</text>
              </g>);
            return (
              <g key={n.id} transform={`translate(${r1(q.x)},${r1(q.y)})`} opacity={o} {...hov}>
                <circle r={r1(4.5 * k)} fill="#9ca3af" />
                <text y={r1(-10 * k)} textAnchor="middle" fontSize={r1(14 * k)} fontWeight={650} fill="#e5e7eb">{n.label}</text>
                <text y={r1(17 * k)} textAnchor="middle" fontSize={r1(10.5 * k)} fill="#9ca3af" fontFamily="ui-monospace, Menlo, monospace">{n.sub}</text>
              </g>);
          })}
        </svg>
        <div className="t3-tools">
          <span className="mono">Drag to turn · scroll to zoom · shift-drag to pan · double-click to reset</span>
          <button type="button" className="btn desk-btn" onClick={() => setSpin((s) => !s)} data-pad="t3-spin">{spin ? "Stop turning" : "Turn"}</button>
          <button type="button" className="btn desk-btn" onClick={() => { setView(HOME); setSpin(true); }} data-pad="t3-reset">Reset</button>
        </div>
      </div>
    </section>
  );
}
