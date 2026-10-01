"use client";
import Link from "next/link";
import { useState } from "react";
import { useOps } from "./ops-provider";
import { Topbar } from "./bits";
import { fmtDur, fmtK, isRunning, sumUsage, ticketDuration, weighted } from "@/lib/format";
export function ProjectsView() {
  const { state, project } = useOps();
  const [newP, setNewP] = useState("");
  return (
    <>
      <Topbar left={<><span className="text-[17.5px] font-bold">Projects</span><span className="mono text-[15.5px] text-mut">{state.projects.length}</span></>} />
      <table className="t mx-6 my-4 w-auto"><thead><tr><th>Project</th><th className="text-right">Open</th><th className="text-right">Running</th><th className="text-right">Time</th><th className="text-right">Tokens</th><th>Repo</th></tr></thead><tbody>
        {state.projects.map((p) => { const ts = state.tickets.filter((t) => t.project_id === p.id); return <tr key={p.id}><td><Link href={`/project/${p.id}`} className="flex items-center gap-2 font-semibold hover:underline"><span className="inline-block h-2.5 w-2.5 border border-ink" style={{ background: p.color }} />{p.name}</Link></td><td className="num text-right">{ts.filter((t) => t.status === "open").length}</td><td className="num text-right">{ts.filter(isRunning).length}</td><td className="num text-right">{fmtDur(ts.reduce((a, t) => a + ticketDuration(t), 0))}</td><td className="num text-right">{fmtK(ts.reduce((a, t) => a + weighted(sumUsage(t.segments)), 0))}</td><td className="mono text-[15px] text-mut">{p.repo ?? (p.jira ? `jira:${p.jira.project}${p.jira.board ? ` board ${p.jira.board}` : ""}` : "—")}</td></tr>; })}
        {state.projects.length === 0 && <tr><td colSpan={6} className="text-mut">No projects yet. <code>ops project create &lt;name&gt; --repo &lt;path&gt;</code></td></tr>}
      </tbody></table>
      {/* Project management lives here now, not in the sidebar. Moving a ticket is drag-and-drop between groups in the sidebar. */}
      <form onSubmit={(e) => { e.preventDefault(); if (newP.trim()) { project({ name: newP.trim() }); setNewP(""); } }} className="mx-6 flex items-center gap-2">
        <input value={newP} onChange={(e) => setNewP(e.target.value)} placeholder="new project name" aria-label="New project name" className="h-[26px] w-[240px] border border-line bg-bg px-2 text-[16px] focus:border-ink focus:outline-none" />
        <button className="btn">Add project</button>
        <span className="mono text-[15px] text-mut">then <code>ops project create &lt;name&gt; --repo &lt;path&gt;</code> to point it at a repo</span>
      </form>
    </>
  );
}
