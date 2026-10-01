"use client";
// The Gantt page: every ticket's sessions on one clock, same graphite as the
// desk. The desk's Gantt tab shows the same thing for the ticket you are on;
// this is the standalone page from the sidebar nav.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useOps } from "./ops-provider";
import { Timeline } from "./timeline";
import { isRunning } from "@/lib/format";
export function TimelineView() {
  const router = useRouter(); const { state, now, act, projectOf } = useOps();
  const [range, setRange] = useState<"day" | "week" | "month">("day");
  const running = state.tickets.filter(isRunning); const open = state.tickets.filter((t) => t.status === "open");
  return (
    <div className="desk-page flex h-full min-h-0 flex-col">
      <div className="desk-head">
        <div className="desk-head-row">
          <span className="desk-title">Gantt</span>
          <span className="mono text-[15.5px] text-side-mut">{open.length} open · {running.length} live · {state.projects.length} projects</span>
          <span className="ml-auto"><div className="seg desk-seg-ctl">{(["day", "week", "month"] as const).map((r) => <button key={r} onClick={() => setRange(r)} className={range === r ? "on" : ""}>{r[0].toUpperCase() + r.slice(1)}</button>)}</div></span>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
        <p className="mb-3 text-[15.5px] text-side-mut">One lane per open ticket, grouped by project. A bar is a session; the red line is now. Click a bar or a name to open the ticket.</p>
        <Timeline tickets={state.tickets} projectOf={projectOf} range={range} now={now} onSelect={(id) => router.push(`/ticket/${id}`)} onStop={(id) => act(id, "stop")} grouped showAll />
      </div>
    </div>
  );
}
