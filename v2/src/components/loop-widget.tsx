"use client";
// The build loop under a task lead's card: two seat chips (Builder, Reviewer), a four-station
// ring (Build → Review → Fix → PR) with the current item lit at its station, the queue, and
// how many items have merged. The marker moves along the ring when the item's stage changes
// between polls, and leaves it when the item merges; that is the data moving. Reads only the
// summary the flow already carries (types and pure helpers from build-loop, nothing of node).
import { useEffect, useRef, useState } from "react";
import { STAGES, type LoopSummary, type SeatState, type Stage } from "@/lib/build-loop";

const SEAT_WORD: Record<SeatState, string> = { live: "working", waiting: "asking you", idle: "idle", "dead-auth": "logged out", off: "off" };
// The ring's four stations on a 56px square: top, right, bottom, left.
const RING = 56, R = 20, CX = RING / 2, CY = RING / 2;
const AT: Record<Stage, { x: number; y: number }> = { build: { x: CX, y: CY - R }, review: { x: CX + R, y: CY }, fix: { x: CX, y: CY + R }, pr: { x: CX - R, y: CY } };

export function LoopWidget({ loop }: { loop: LoopSummary }) {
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
          return (
            <span key={role} className={`lw-seat s-${s.state}`} title={s.lastSaid ? `${role}: ${s.lastSaid}` : role}>
              <i /><b>{role === "builder" ? "Builder" : "Reviewer"}</b>
              <span className="lw-seat-st">{SEAT_WORD[s.state]}{s.item ? ` · ${s.item}` : ""}</span>
            </span>
          );
        })}
      </div>
      <div className="lw-row">
        <svg className="lw-ring" width={RING} height={RING} viewBox={`0 0 ${RING} ${RING}`} aria-hidden>
          <circle cx={CX} cy={CY} r={R} className="lw-track" />
          {STAGES.map((st) => <circle key={st.id} cx={AT[st.id].x} cy={AT[st.id].y} r={4} className={`lw-st${stage === st.id ? " lit" : ""}`} />)}
          {at && <circle cx={at.x} cy={at.y} r={6.5} className={`lw-mark${left ? " gone" : ""}`} />}
        </svg>
        <div className="lw-side">
          <div className="lw-cur">
            {cur ? <><b className="mono">{cur.key}</b> <span>{STAGES.find((s) => s.id === cur.stage)?.label}{cur.round > 1 ? ` · round ${cur.round}` : ""}{cur.pr ? ` · PR #${cur.pr.number}` : ""}</span></> : <span className="quiet">branch free</span>}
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
