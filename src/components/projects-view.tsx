"use client";
import Link from "next/link";
import { useOps } from "./ops-provider";
import { Topbar } from "./bits";
import { loopStep } from "@/lib/loop";
import { fmtDur, fmtK, isRunning, sumUsage, ticketDuration, weighted } from "@/lib/format";
export function ProjectsView() {
  const { state } = useOps();
  return (
    <>
      <Topbar left={<><span className="text-[14px] font-bold">Projects</span><span className="mono text-[12px] text-mut">{state.projects.length}</span></>} />
      <table className="t mx-5 my-3 w-auto"><thead><tr><th>Project</th><th className="text-right">Open</th><th className="text-right">Running</th><th className="text-right">In review</th><th className="text-right">Time</th><th className="text-right">Weighted</th><th>Repo</th></tr></thead><tbody>
        {state.projects.map((p) => { const ts = state.tickets.filter((t) => t.project_id === p.id); return <tr key={p.id}><td><Link href={`/project/${p.id}`} className="flex items-center gap-2 font-semibold hover:underline"><span className="inline-block h-2.5 w-2.5 border border-ink" style={{ background: p.color }} />{p.name}</Link></td><td className="num text-right">{ts.filter((t) => t.status === "open").length}</td><td className="num text-right">{ts.filter(isRunning).length}</td><td className="num text-right">{ts.filter((t) => loopStep(t) === "review").length}</td><td className="num text-right">{fmtDur(ts.reduce((a, t) => a + ticketDuration(t), 0))}</td><td className="num text-right">{fmtK(ts.reduce((a, t) => a + weighted(sumUsage(t.segments)), 0))}</td><td className="mono text-[11.5px] text-mut">{p.repo ?? "—"}</td></tr>; })}
        {state.projects.length === 0 && <tr><td colSpan={7} className="text-mut">No projects yet. <code>ops project create &lt;name&gt; --repo &lt;path&gt;</code></td></tr>}
      </tbody></table>
    </>
  );
}
