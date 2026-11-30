"use client";
// The Workshop's agent graph (gh#193 §3.2), drawn as the template draws it (docs/ticket-workshop-wireframes.html,
// gh#346), the template's however big the plan (gh#356, plan-agents.ts agentView): the task lead and the
// Planner, a lane per Builder slot, the shared Reviewer and You at the merge, with the template's wires only;
// a plan's checks are the Reviewer's words, never boxes. Each box has its name and two plain lines (workshop.ts nodeLook), dashed until it
// starts and tinted by its state in the blueprint's classes (gh#272); the task lead carries Plan to
// verify and the needs-you dot while a plan waits. Each wire is labelled with what it carries, clear of
// every box and label. Left to right on a page, top to bottom in the middle panel, two boxes at the kick-off.
// Memoized (gh#395): it draws again only when a prop changes, and routes its wires again only when its boxes,
// wires or direction do. Client component: pure helpers only.
import { memo, useId, useMemo } from "react";
import { layoutAgents } from "@v2/lib/plan-layout";
import type { NodeLook } from "@v2/lib/workshop";
import { agentView, type AgentEdge, type AgentNode } from "@/lib/plan-agents";
import { BpDefs, bpId, bpRefs } from "./blueprint";

/** A line cut to what its box can hold, at about `px` per character. */
const fit = (t: string, w: number, px: number) => { const n = Math.floor(w / px); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

const NONE: string[] = [];

export const AgentGraph = memo(function AgentGraph({ nodes, edges, looks, dir, ticket, lit = NONE, picked = null, tip, onHover, onPick }: {
  nodes: AgentNode[]; edges: AgentEdge[]; looks: Record<string, NodeLook>; dir: "lr" | "tb" | "kick"; ticket: string; lit?: string[]; picked?: string | null;
  tip?: (n: AgentNode) => string; onHover?: (node: string | null) => void; onPick?: (node: string) => void;
}) {
  // The template's boxes and wires only (agentView): no check, no fail, pass or change asked back; the kick-off's return unlabelled.
  const { v, l, at } = useMemo(() => {
    const v = agentView({ nodes, edges }), shown = v.edges.map((e) => (dir === "kick" && e.back ? { ...e, label: "" } : e));
    const l = layoutAgents(v.nodes, shown, dir);
    return { v, l, at: new Map(l.boxes.map((b) => [b.id, b])) };
  }, [nodes, edges, dir]);
  const id = bpId(useId()), ref = bpRefs(id), on = new Set(lit);
  const H = dir === "kick" ? l.h + 22 : l.h;
  return (
    <div className="wk-g bp-svgf bp-ground">
      <svg className="bp-svg" viewBox={`0 0 ${l.w} ${H}`} style={{ minWidth: Math.round(l.w * 0.7), maxWidth: l.w }} role="group" aria-label={`The agents on ${ticket} and what they hand each other`}>
        <BpDefs id={id} />
        {l.edges.map((e) => <path key={`${e.from}>${e.to}`} d={e.d} className={`bp-wire${e.back ? " back" : ""}${looks[e.from]?.st === "new" || looks[e.to]?.st === "new" ? " new" : ""}${on.has(e.from) && on.has(e.to) ? " lit" : ""}`} markerEnd={ref.arrow} />)}
        {v.nodes.map((n) => {
          const b = at.get(n.id), k = looks[n.id];
          if (!b || !k) return null;
          const pick = onPick ? () => onPick(n.id) : undefined;
          return (
            <g key={n.id} className={`bp-part wk-an st-${k.st}${on.has(n.id) ? " lit" : ""}${picked === n.id ? " sel" : ""}${pick ? " click" : ""}`} transform={`translate(${b.x} ${b.y})`}
              tabIndex={pick ? 0 : undefined} role={pick ? "button" : undefined} aria-label={`${n.label}: ${k.s}${k.verify ? `, ${k.verify}` : k.s2 ? `, ${k.s2}` : ""}`}
              onMouseEnter={() => onHover?.(n.id)} onMouseLeave={() => onHover?.(null)} onFocus={() => onHover?.(n.id)} onBlur={() => onHover?.(null)} onClick={pick}
              onKeyDown={pick ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(); } } : undefined}>
              <title>{tip?.(n) ?? `${n.label}: ${k.s}${k.s2 ? ` · ${k.s2}` : ""}`}</title>
              <rect width={b.w} height={b.h} />
              <text x={9} y={17} className="bp-t">{fit(n.label, b.w - (k.st === "new" ? 40 : 18), 6.6)}</text>
              <text x={9} y={33} className="bp-s">{fit(k.s, b.w - 18, 5.2)}</text>
              {k.verify ? <text x={9} y={49} className="bp-st wk-dw">● {fit(k.verify, b.w - 30, 5.6)}</text> : k.s2 && <text x={9} y={49} className="bp-s2">{fit(k.s2, b.w - 18, 5)}</text>}
              {k.dot && <circle className="bp-led waiting wk-dot" cx={b.w} cy={0} r={7}><title>Needs you</title></circle>}
              {k.st === "new" && <text x={b.w - 8} y={17} textAnchor="end" className="bp-new">new</text>}
            </g>
          );
        })}
        {/* The labels last, haloed over the wires they cross; the layout keeps each clear of every box and label (plan-layout.test.ts). */}
        {l.edges.map((e) => e.label && e.at && <text key={`${e.from}>${e.to}`} x={e.at.x} y={e.at.y} textAnchor={e.anchor ?? "middle"} className="bp-wl">{e.label}</text>)}
        {dir === "kick" && <text x={8} y={H - 8} className="bp-wl">The Builders, the Reviewer and any checks are the Planner&apos;s to propose.</text>}
      </svg>
    </div>
  );
});
