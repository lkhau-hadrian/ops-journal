"use client";
// The Workshop's agent graph (gh#193 §3.2): the task lead, the Planner, a lane per Builder slot, the
// shared Reviewer, each check, and You at the merge. Wires in SVG from layoutAgents, each labelled
// with what it carries; nodes are HTML over them, the way the flow map's cards are, so each carries
// its status LED (gh#200's StatusDot) and its state in the step boxes' own words. It fits its frame's width: left to
// right on a page, top to bottom in the middle panel. Client component: pure helpers only.
import { useEffect, useRef, useState } from "react";
import { layoutAgents } from "@v2/lib/plan-layout";
import { nodeDot, type WorkshopData } from "@v2/lib/workshop";
import { StatusDot } from "./status-dot";

export function AgentGraph({ d, dir, lit, picked, fresh = [], onHover, onPick }: { d: WorkshopData; dir: "lr" | "tb"; lit: string[]; picked: string | null; fresh?: string[]; onHover: (node: string | null) => void; onPick: (node: string) => void }) {
  const l = layoutAgents(d.graph.nodes, d.graph.edges, dir);
  const at = new Map(l.boxes.map((b) => [b.id, b]));
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const k = width ? Math.min(1, width / l.w) : 1;
  const on = new Set(lit);
  return (
    <div ref={box} className="wk-g" style={{ height: l.h * k }} role="group" aria-label={`The agents on ${d.key} and what they hand each other`}>
      <div className="wk-g-in" style={{ width: l.w, height: l.h, transform: `scale(${k})` }}>
        <svg className="wk-g-svg" width={l.w} height={l.h} aria-hidden="true">
          <defs><marker id="wk-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L8,4 L0,8 z" className="pv-head" /></marker></defs>
          {l.edges.map((e) => (
            <g key={`${e.from}>${e.to}`}>
              <path d={e.d} className={`pv-wire${e.back ? " back" : ""}${on.has(e.from) && on.has(e.to) ? " lit" : ""}`} markerEnd="url(#wk-arrow)" />
              {e.label && e.at && <text x={e.at.x} y={e.at.y} textAnchor={e.anchor ?? "middle"} className="pv-verb">{e.label}</text>}
            </g>
          ))}
        </svg>
        {d.graph.nodes.map((n) => {
          const b = at.get(n.id)!, a = d.agents[n.id] ?? { state: "idle", word: "" }, seat = d.seats[n.id];
          const dot = nodeDot(n.kind, a.state, seat);
          return (
            <button key={n.id} type="button" className={`wk-node k-${n.kind} st-${a.state.replace(" ", "-")}${on.has(n.id) ? " lit" : ""}${picked === n.id ? " sel" : ""}${fresh.includes(n.id) ? " new" : ""}`}
              style={{ left: b.x, top: b.y, width: b.w, height: b.h }} onMouseEnter={() => onHover(n.id)} onMouseLeave={() => onHover(null)} onFocus={() => onHover(n.id)} onBlur={() => onHover(null)} onClick={() => onPick(n.id)}
              title={seat ? `${n.label}: ${a.word}. Click to open its ${seat.live ? "live terminal" : "session"}` : `${n.label}: ${a.word}`}>
              <span className="wk-n-h"><StatusDot dot={dot} /><b>{n.label}</b>{seat && <i className={`wk-n-term${seat.live ? " live" : ""}`}>{seat.live ? "terminal" : "session"}</i>}{fresh.includes(n.id) && <i className="wk-n-term wk-new">new</i>}</span>
              <span className="wk-n-w">{seat?.live && seat.stuck ? `stuck: ${seat.stuck}` : a.word}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
