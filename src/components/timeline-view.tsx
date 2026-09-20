"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useOps } from "./ops-provider";
import { Topbar } from "./bits";
import { Timeline } from "./timeline";
import { isRunning } from "@/lib/format";
export function TimelineView() {
  const router = useRouter(); const { state, now, act, projectOf } = useOps();
  const [range, setRange] = useState<"day" | "week" | "month">("day");
  const running = state.tickets.filter(isRunning); const open = state.tickets.filter((t) => t.status === "open");
  return (
    <>
      <Topbar left={<><span className="text-[14px] font-bold">All tickets</span><span className="mono text-[12px] text-mut">open {open.length} · running {running.length} · projects {state.projects.length}</span></>} right={<div className="seg">{(["day", "week", "month"] as const).map((r) => <button key={r} onClick={() => setRange(r)} className={range === r ? "on" : ""}>{r[0].toUpperCase() + r.slice(1)}</button>)}</div>} />
      <div className="flex flex-col gap-1.5 px-5 py-3.5"><span className="text-[11px] text-mut">One lane per open ticket, grouped by project. Parallel work shows as parallel bars. | commit · | PR · □ entry · ■ stop</span>
        <Timeline tickets={state.tickets} projectOf={projectOf} range={range} now={now} onSelect={(id) => router.push(`/ticket/${id}`)} onStop={(id) => act(id, "stop")} grouped showAll /></div>
    </>
  );
}
