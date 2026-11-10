"use client";
// One project. Its tickets with where each came from, its journal across
// tickets, and the rules and terms the reader holds the builder to. The margin
// holds what is on you and what is live; changelog and README are folded.
import { useState } from "react";
import { Scannable } from "./scannable";
import { useRouter } from "next/navigation";
import { useOps } from "./ops-provider";
import { Topbar, StagePill } from "./bits";
import { Journal } from "./journal";
import { Changelog } from "./changelog";
import { Fold } from "./ticket-view";
import { Tracker } from "./pm/tracker";
import { sourceForProject } from "@/lib/pm/sources";
import { sourceLink } from "@/lib/source";
import { loopStep, openFlags } from "@/lib/loop";
import { fmtDur, fmtK, isRunning, sumUsage, ticketDuration, weighted } from "@/lib/format";

const STAGES = ["ticket", "branch", "work", "commit", "PR", "review", "merge", "done"] as const;
const TABS = ["Tickets", "Gantt", "Journal", "Rules & terms"] as const;
export type ProjectTab = (typeof TABS)[number];
const firstSentence = (s: string) => { const m = s.match(/^[^.!?]*[.!?]/); return m ? m[0].trim() : s; };

export function ProjectView({ projectId, readme, initialTab }: { projectId: string; readme: string | null; initialTab?: ProjectTab }) {
  const router = useRouter();
  const { state, now, project: post, projectOf } = useOps();
  const [tab, setTabState] = useState<ProjectTab>(initialTab ?? "Tickets");
  // The tab rides in the URL (?tab=gantt) so a project's Gantt can be linked and reloaded.
  const setTab = (k: ProjectTab) => { setTabState(k); router.replace(`/project/${projectId}${k === "Tickets" ? "" : `?tab=${encodeURIComponent(k.toLowerCase())}`}`, { scroll: false }); };
  const [rule, setRule] = useState(""); const [term, setTerm] = useState(""); const [def, setDef] = useState("");
  const p = projectOf[projectId];
  if (!p) return <div className="p-5 text-mut">No such project.</div>;
  const tickets = state.tickets.filter((t) => t.project_id === projectId);
  const open = tickets.filter((t) => t.status === "open"); const running = tickets.filter(isRunning);
  const weekAgo = now - 7 * 864e5;
  const tokensWeek = tickets.reduce((a, t) => a + weighted(sumUsage(t.segments.filter((s) => +new Date(s.started_at) > weekAgo))), 0);
  const blocked = open.filter((t) => t.waiting_on.length > 0); const flags = tickets.flatMap((t) => openFlags(t).map((f) => ({ t, f })));
  const changelog = tickets.flatMap((t) => t.changelog.map((c) => ({ ...c, text: `${t.id} · ${c.text}` })));
  const entries = tickets.flatMap((t) => t.journal.map((e) => ({ ...e, ticket_id: t.id, ticket_title: t.title })));
  const byStage = Object.fromEntries(STAGES.map((s) => [s, tickets.filter((t) => loopStep(t) === s).length]));
  const pid = { id: p.id };
  // A project with a tracker source (legal, people ops) gets a Gantt tab: that source's tracker, full width.
  const roadmap = sourceForProject(p.name);
  const tabs = TABS.filter((k) => k !== "Gantt" || roadmap);
  const gantt = tab === "Gantt" && roadmap;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <Topbar left={<><span className="inline-block h-3 w-3" style={{ background: p.color }} /><span className="text-[19px] font-semibold">{p.name}</span></>} right={<span className="mono text-[15px] text-mut">{tickets.length} ticket{tickets.length === 1 ? "" : "s"}</span>} />
      <div className="flex shrink-0 items-center gap-x-4 border-b border-line px-6 py-2 text-[16px] text-mut">
        <span className="mono text-[15px]">{open.length} open</span>
        {running.length > 0 && <span className="mono text-[15px] text-red">{running.length} running</span>}
        {blocked.length > 0 && <span className="mono text-[15px] text-amber">{blocked.length} waiting on you</span>}
        <span className="mono text-[15px]">{fmtK(tokensWeek)} wt this week</span>
        <span className="mono text-[15px]">{fmtDur(tickets.reduce((a, t) => a + ticketDuration(t), 0))} logged</span>
        <span className="mono ml-auto text-[15px] text-faint">{STAGES.slice(0, 7).filter((s) => byStage[s]).map((s) => `${s} ${byStage[s]}`).join(" · ")}</span>
      </div>
      {gantt && <>
        <div className="tabs shrink-0">{tabs.map((k) => <button key={k} onClick={() => setTab(k)} className={tab === k ? "on" : ""}>{k}</button>)}</div>
        <div className="min-h-0 flex-1 overflow-y-auto"><Tracker source={roadmap.id} /></div>
      </>}
      {!gantt && <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_300px]">
        <div className="flex min-h-0 flex-col border-r border-line">
          <div className="tabs shrink-0">{tabs.map((k) => <button key={k} onClick={() => setTab(k)} className={tab === k ? "on" : ""}>{k}</button>)}</div>
          <div className="flex flex-col gap-3 overflow-y-auto px-6 py-4">
            {tab === "Tickets" && <table className="t"><thead><tr><th>Ticket</th><th>Source</th><th>Stage</th><th className="text-right">Time</th><th className="text-right">Tokens</th><th>Last entry</th></tr></thead><tbody>
              {[...tickets].sort((a, b) => (isRunning(b) ? 1 : 0) - (isRunning(a) ? 1 : 0) || a.id.localeCompare(b.id)).map((t) => { const s = sourceLink(t); return (
                <tr key={t.id} onClick={() => router.push(`/ticket/${t.id}`)} className={`cursor-pointer hover:bg-soft ${t.status === "closed" ? "opacity-50" : ""}`}>
                  <td><span className={`mr-2 inline-block h-2 w-2 ${isRunning(t) ? "bg-red pulse" : "border border-line"}`} /><span className="mono mr-2 text-mut">{t.id}</span><Scannable text={t.title} /></td>
                  <td className="mono text-[15px]">{s ? <a href={s.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="hover:underline">{s.label} ↗</a> : <span className="text-faint">here</span>}</td>
                  <td><StagePill step={loopStep(t)} blocked={t.waiting_on.length > 0} /></td>
                  <td className="num text-right">{fmtDur(ticketDuration(t))}</td>
                  <td className="num text-right">{fmtK(weighted(sumUsage(t.segments)))}</td>
                  <td className="max-w-72 truncate text-mut"><Scannable text={t.journal.at(-1)?.headline ?? "—"} /></td>
                </tr>); })}
            </tbody></table>}
            {tab === "Journal" && <Journal entries={entries} limit={30} showTicket />}
            {tab === "Rules & terms" && <>
              <div className="lbl">Working agreements · {p.agreements.length}</div>
              <p className="m-0 text-[15.5px] text-mut">The reader checks the builder against these. A broken one becomes a flag on the ticket.</p>
              <ol className="m-0 list-none p-0">{p.agreements.map((r, i) => <li key={r} className="flex items-baseline gap-3 border-b border-line-soft py-1.5"><span className="mono text-green">A{i + 1}</span><span className="flex-1">{r}</span><button onClick={() => post({ ...pid, action: "unagree", rule: r })} className="text-mut hover:text-red">×</button></li>)}</ol>
              <form onSubmit={(e) => { e.preventDefault(); if (rule.trim()) { post({ ...pid, action: "agree", rule: rule.trim() }); setRule(""); } }} className="flex gap-2"><input value={rule} onChange={(e) => setRule(e.target.value)} placeholder="add an agreement" className="field flex-1" /><button className="btn">Add</button></form>
              <div className="lbl mt-5">Glossary · {p.glossary.length}</div>
              {p.glossary.length === 0 && <p className="m-0 text-mut">Empty. The heartbeat proposes terms a newcomer would not know.</p>}
              <table className="t"><tbody>{[...p.glossary].sort((a, b) => a.term.localeCompare(b.term)).map((g) => <tr key={g.term}><td className="w-40 font-semibold">{g.term}</td><td className="text-text">{g.def}{g.added_by === "model" && <span className="pill ml-2">proposed</span>}</td><td className="w-6 text-right"><button onClick={() => post({ ...pid, action: "unterm", term: g.term })} className="text-mut hover:text-red">×</button></td></tr>)}</tbody></table>
              <form onSubmit={(e) => { e.preventDefault(); if (term.trim() && def.trim()) { post({ ...pid, action: "term", term: term.trim(), def: def.trim() }); setTerm(""); setDef(""); } }} className="flex gap-2"><input value={term} onChange={(e) => setTerm(e.target.value)} placeholder="term" className="field w-40" /><input value={def} onChange={(e) => setDef(e.target.value)} placeholder="definition" className="field flex-1" /><button className="btn">Add</button></form>
            </>}
          </div>
        </div>
        <aside className="flex min-h-0 flex-col overflow-y-auto">
          {(blocked.length > 0 || flags.length > 0) && <div className="border-b border-line px-[18px] py-3.5">
            <span className="lbl text-amber">Your moves</span>
            <div className="mt-2 flex flex-col gap-2 text-[16.5px] leading-[1.45]">{blocked.flatMap((t) => t.waiting_on.map((w) => <div key={t.id + w}><a href={`/ticket/${t.id}`} className="mono mr-1.5 text-[14px] text-mut hover:text-ink">{t.id}</a><Scannable text={firstSentence(w)} /></div>))}</div>
            {flags.length > 0 && <div className="mono mt-2 text-[15px] text-mut">{flags.length} thing{flags.length === 1 ? "" : "s"} to watch, on their tickets</div>}
          </div>}
          {running.map((t) => <div key={t.id} className="border-b border-line px-[18px] py-3.5"><span className="lbl text-red">● Live · {t.id}</span><a href={`/ticket/${t.id}`} className="mt-1 block text-[17px] font-semibold text-ink hover:underline"><Scannable text={t.title} /></a>{t.where_we_are && <p className="m-0 mt-1.5 text-[16px] leading-[1.5] text-text"><Scannable text={firstSentence(t.where_we_are)} /></p>}</div>)}
          <Fold title="Changelog" count={changelog.length}><Changelog events={changelog} limit={40} /></Fold>
          <Fold title="Founding document" count={readme ? "README" : undefined}>{readme ? <pre className="m-0 max-h-[60vh] overflow-y-auto whitespace-pre-wrap font-sans text-[15.5px] leading-relaxed text-text">{readme}</pre> : <p className="m-0 text-[15.5px] text-mut">No README or PRD found in the project repo.</p>}</Fold>
          <div className="mono mt-auto truncate px-[18px] py-2.5 text-[14px] text-faint" title={p.repo}>{p.repo ?? (p.jira ? `jira:${p.jira.project}${p.jira.board ? ` board ${p.jira.board}` : ""}` : "no repo path")}</div>
        </aside>
      </div>}
    </div>
  );
}
