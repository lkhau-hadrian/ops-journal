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
      <Topbar left={<><span className="text-[15px] font-semibold">Timeline</span><span className="mono text-[12px] text-mut">open {open.length} · running {running.length} · projects {state.projects.length}</span></>} right={<div className="seg">{(["day", "week", "month"] as const).map((r) => <button key={r} onClick={() => setRange(r)} className={range === r ? "on" : ""}>{r[0].toUpperCase() + r.slice(1)}</button>)}</div>} />
      <div className="flex flex-col gap-1.5 px-6 py-4"><span className="text-[12px] text-mut">One lane per open ticket, grouped by project. A bar is a timed segment. <span className="mono text-[11px]">| commit · | PR · □ entry · ■ stop</span></span>
        <Timeline tickets={state.tickets} projectOf={projectOf} range={range} now={now} onSelect={(id) => router.push(`/ticket/${id}`)} onStop={(id) => act(id, "stop")} grouped showAll /></div>
    </>
  );
}
