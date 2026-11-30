"use client";
// The build loop under a task lead's card: two seat chips (Builder, Reviewer), a four-station
// ring (Build → Review → Fix → PR) with the current item lit at its station, the queue, and
// how many items have merged. The marker moves along the ring when the item's stage changes
// between polls, and leaves it when the item merges; that is the data moving. Reads only the
// summary the flow already carries (types and pure helpers from build-loop, nothing of node).
import { useEffect, useRef, useState } from "react";
import { STAGES, type LoopSummary, type SeatState, type Stage } from "@/lib/build-loop";

const SEAT_WORD: Record<SeatState, string> = { live: "working", waiting: "asking you", idle: "idle", "dead-auth": "logged out", ended: "session ended", off: "off" };
// The ring's four stations on a 56px square: top, right, bottom, left.
const RING = 64, R = 20, CX = RING / 2, CY = RING / 2;
const AT: Record<Stage, { x: number; y: number }> = { build: { x: CX, y: CY - R }, review: { x: CX + R, y: CY }, fix: { x: CX, y: CY + R }, pr: { x: CX - R, y: CY } };
// The stations' initials, just outside the ring (B top, R right, F bottom, P left); the full name is the tooltip.
const LBL: Record<Stage, { dx: number; dy: number; anchor: "start" | "middle" | "end" }> = { build: { dx: 0, dy: -7, anchor: "middle" }, review: { dx: 7, dy: 3.5, anchor: "start" }, fix: { dx: 0, dy: 13, anchor: "middle" }, pr: { dx: -7, dy: 3.5, anchor: "end" } };

export function LoopWidget({ loop, onChat }: { loop: LoopSummary; onChat?: (chat: { ticketId: string; segmentId: string }, label: string) => void }) {
  const cur = loop.current;
  const stage = cur?.stage ?? null;
  // The marker eases from its last station to the new one; a merge sends it off the ring.
  const prev = useRef<Stage | null>(stage);
  const [left, setLeft] = useState(false);
  useEffect(() => {
    if (prev.current && !stage) { setLeft(true); const t = window.setTimeout(() => setLeft(false), 700); prev.current = stage; return () => window.clearTimeout(t); }
    prev.current = stage;
  }, [stage]);
  const at = stage ? AT[stage] : left ? { x: CX - R - 14, y: CY } : null;
  return (
    <div className="lw" aria-label="Build loop">
      <div className="lw-seats">
        {(["builder", "reviewer"] as const).map((role) => {
          const s = loop.seats[role];
          const name = role === "builder" ? "Builder" : "Reviewer";
          const open = s.chat && onChat ? () => onChat(s.chat!, s.agent ? `${s.agent} · ${name}` : name) : undefined;
          return (
            <span key={role} role={open ? "button" : undefined} tabIndex={open ? 0 : undefined} className={`lw-seat s-${s.state}${open ? " clickable" : ""}`} title={`${s.agent ? `${s.agent} · ` : ""}${name}: ${SEAT_WORD[s.state]}${s.lastSaid ? ` · ${s.lastSaid}` : ""}${open ? " · click to open its chat" : ""}`}
              onPointerDown={open ? (e) => e.stopPropagation() : undefined} onClick={open ? (e) => { e.stopPropagation(); open(); } : undefined}>
              <i /><b>{name}</b>
              <span className="lw-seat-st">{s.agent ? `${s.agent} · ` : ""}{SEAT_WORD[s.state]}{s.item ? ` · ${s.item}` : ""}</span>
            </span>
          );
        })}
      </div>
      <div className="lw-row">
        <svg className="lw-ring" width={RING} height={RING} viewBox={`0 0 ${RING} ${RING}`} aria-hidden>
          <circle cx={CX} cy={CY} r={R} className="lw-track" />
          {STAGES.map((st) => <g key={st.id}><title>{st.label}</title><circle cx={AT[st.id].x} cy={AT[st.id].y} r={4} className={`lw-st${stage === st.id ? " lit" : ""}`} /><text x={AT[st.id].x + LBL[st.id].dx} y={AT[st.id].y + LBL[st.id].dy} className={`lw-lbl${stage === st.id ? " lit" : ""}`} textAnchor={LBL[st.id].anchor}>{st.label[0]}</text></g>)}
          {at && <circle cx={at.x} cy={at.y} r={6.5} className={`lw-mark${left ? " gone" : ""}`} />}
        </svg>
        <div className="lw-side">
          <div className="lw-cur">
            {cur ? <><b className="mono">{cur.key}</b> <span>{STAGES.find((s) => s.id === cur.stage)?.label}{cur.round > 1 ? ` · round ${cur.round}` : ""}{cur.pr ? ` · PR #${cur.pr.number}` : ""}</span></> : <span className="quiet">{loop.onLoop ? "branch free" : "nothing in flight"}</span>}
            {!loop.onLoop && <span className="lw-old" title="Its agents still run the old per-agent commands; the loop takes over once they finish">old path</span>}
          </div>
          <div className="lw-queue">
            {loop.queued.length ? <>{loop.queued.slice(0, 4).map((k) => <span key={k} className="mono">{k}</span>)}{loop.queued.length > 4 && <span className="quiet">+{loop.queued.length - 4}</span>}</> : <span className="quiet">queue empty</span>}
          </div>
          <div className="lw-merged">{loop.merged} merged{loop.closed ? ` · ${loop.closed} closed` : ""}</div>
        </div>
      </div>
    </div>
  );
}
