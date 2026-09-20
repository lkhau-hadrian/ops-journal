"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useOps } from "./ops-provider";
import { Topbar, StagePill, Stat } from "./bits";
import { Journal } from "./journal";
import { Changelog } from "./changelog";
import { loopStep, openFlags } from "@/lib/loop";
import { fmtDur, fmtK, isRunning, sumUsage, ticketDuration, weighted } from "@/lib/format";
const STAGES = ["ticket", "branch", "work", "commit", "PR", "review", "merge", "done"] as const;
const TABS = ["Program map", "Journal", "Changelog", "Agreements", "Glossary", "Founding document"] as const;
export function ProjectView({ projectId, readme }: { projectId: string; readme: string | null }) {
  const router = useRouter();
  const { state, now, project: post, projectOf } = useOps();
  const [tab, setTab] = useState<(typeof TABS)[number]>("Program map");
  const [rule, setRule] = useState(""); const [term, setTerm] = useState(""); const [def, setDef] = useState("");
  const p = projectOf[projectId];
  if (!p) return <div className="p-5 text-mut">No such project.</div>;
  const tickets = state.tickets.filter((t) => t.project_id === projectId);
  const open = tickets.filter((t) => t.status === "open"); const running = tickets.filter(isRunning); const prs = tickets.flatMap((t) => t.prs);
  const weekAgo = now - 7 * 864e5;
  const tokensWeek = tickets.reduce((a, t) => a + weighted(sumUsage(t.segments.filter((s) => +new Date(s.started_at) > weekAgo))), 0);
  const blocked = open.filter((t) => t.waiting_on.length > 0); const flags = tickets.flatMap((t) => openFlags(t).map((f) => ({ t, f })));
  const changelog = tickets.flatMap((t) => t.changelog.map((c) => ({ ...c, text: `${t.id} · ${c.text}` })));
  const entries = tickets.flatMap((t) => t.journal.map((e) => ({ ...e, ticket_id: t.id, ticket_title: t.title })));
  const byStage = Object.fromEntries(STAGES.map((s) => [s, tickets.filter((t) => loopStep(t) === s).length]));
  const pid = { id: p.id };
  return (
    <div className="flex h-full min-h-0 flex-col">
      <Topbar left={<><span className="inline-block h-3 w-3 border border-ink" style={{ background: p.color }} /><span className="text-[14px] font-bold">{p.name}</span>{p.repo && <span className="mono truncate text-[11.5px] text-mut">{p.repo}</span>}</>} right={<span className="mono text-[11.5px] text-mut">{tickets.length} tickets · {prs.filter((x) => x.state === "open").length} PRs open · {prs.filter((x) => x.state === "merged").length} merged</span>} />
      <div className="flex shrink-0 border-b border-line">
        <div className="flex flex-1 border-r border-line"><Stat k="Open" v={open.length} /><Stat k="Running" v={running.length} tone={running.length ? "var(--red)" : undefined} /><Stat k="Blocked on you" v={blocked.length} tone={blocked.length ? "var(--amber)" : undefined} /><Stat k="Weighted · 7d" v={fmtK(tokensWeek)} /><Stat k="Time logged" v={fmtDur(tickets.reduce((a, t) => a + ticketDuration(t), 0))} /></div>
        <div className="flex items-center gap-1 px-4">{STAGES.slice(0, 7).map((s) => <span key={s} className={`pill ${byStage[s] ? "ink" : ""}`}>{s} {byStage[s]}</span>)}</div>
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-[1fr_380px]">
        <div className="flex min-h-0 flex-col border-r border-line">
          <div className="tabs shrink-0">{TABS.map((k) => <button key={k} onClick={() => setTab(k)} className={tab === k ? "on" : ""}>{k}</button>)}</div>
          <div className="flex flex-col gap-3 overflow-y-auto px-5 py-3">
            {tab === "Program map" && <table className="t"><thead><tr><th>Ticket</th><th>Stage</th><th>PRs</th><th className="text-right">Time</th><th className="text-right">Weighted</th><th>Last entry</th></tr></thead><tbody>
              {[...tickets].sort((a, b) => (isRunning(b) ? 1 : 0) - (isRunning(a) ? 1 : 0) || a.id.localeCompare(b.id)).map((t) => <tr key={t.id} onClick={() => router.push(`/ticket/${t.id}`)} className={`cursor-pointer hover:bg-soft ${t.status === "closed" ? "opacity-50" : ""}`}><td><span className={`mr-2 inline-block h-2 w-2 rounded-full ${isRunning(t) ? "bg-red pulse" : "border border-line"}`} /><span className="mono mr-2 text-mut">{t.id}</span>{t.title}</td><td><StagePill step={loopStep(t)} blocked={t.waiting_on.length > 0} /></td><td className="mono">{t.prs.map((x) => <span key={x.number} className={`mr-1 ${x.state === "merged" ? "text-green" : x.state === "open" ? "text-violet" : "text-red"}`}>#{x.number}</span>)}</td><td className="num text-right">{fmtDur(ticketDuration(t))}</td><td className="num text-right">{fmtK(weighted(sumUsage(t.segments)))}</td><td className="max-w-72 truncate text-mut">{t.journal.at(-1)?.headline ?? "—"}</td></tr>)}
            </tbody></table>}
            {tab === "Journal" && <Journal entries={entries} limit={30} showTicket />}
            {tab === "Changelog" && <Changelog events={changelog} limit={100} />}
            {tab === "Agreements" && <><p className="m-0 text-[12px] text-mut">The reader checks the builder against these. A broken one becomes a flag on the ticket.</p><ol className="m-0 list-none p-0">{p.agreements.map((r, i) => <li key={r} className="flex items-baseline gap-3 border-b border-line-soft py-1.5"><span className="mono text-green">A{i + 1}</span><span className="flex-1">{r}</span><button onClick={() => post({ ...pid, action: "unagree", rule: r })} className="text-mut hover:text-red">×</button></li>)}</ol><form onSubmit={(e) => { e.preventDefault(); if (rule.trim()) { post({ ...pid, action: "agree", rule: rule.trim() }); setRule(""); } }} className="flex gap-2"><input value={rule} onChange={(e) => setRule(e.target.value)} placeholder="add an agreement" className="field flex-1" /><button className="btn">Add</button></form></>}
            {tab === "Glossary" && <>{p.glossary.length === 0 && <p className="m-0 text-mut">Empty. The heartbeat proposes terms a newcomer would not know.</p>}<table className="t"><tbody>{[...p.glossary].sort((a, b) => a.term.localeCompare(b.term)).map((g) => <tr key={g.term}><td className="w-40 font-semibold">{g.term}</td><td className="text-text">{g.def}{g.added_by === "model" && <span className="pill ml-2">proposed</span>}</td><td className="w-6 text-right"><button onClick={() => post({ ...pid, action: "unterm", term: g.term })} className="text-mut hover:text-red">×</button></td></tr>)}</tbody></table><form onSubmit={(e) => { e.preventDefault(); if (term.trim() && def.trim()) { post({ ...pid, action: "term", term: term.trim(), def: def.trim() }); setTerm(""); setDef(""); } }} className="flex gap-2"><input value={term} onChange={(e) => setTerm(e.target.value)} placeholder="term" className="field w-40" /><input value={def} onChange={(e) => setDef(e.target.value)} placeholder="definition" className="field flex-1" /><button className="btn">Add</button></form></>}
            {tab === "Founding document" && (readme ? <pre className="m-0 whitespace-pre-wrap border border-line bg-soft p-3 font-sans text-[12.5px] leading-relaxed">{readme}</pre> : <p className="m-0 text-mut">No README or PRD found in the project repo.</p>)}
          </div>
        </div>
        <aside className="flex min-h-0 flex-col overflow-y-auto">
          {running.map((t) => <div key={t.id} className="panel"><span className="lbl text-red">● Live · {t.id}</span><a href={`/ticket/${t.id}`} className="font-semibold hover:underline">{t.title}</a>{t.where_we_are && <p className="m-0 leading-relaxed text-text">{t.where_we_are}</p>}</div>)}
          {(blocked.length > 0 || flags.length > 0) && <div className="panel"><span className="lbl text-amber">Your moves</span>{blocked.flatMap((t) => t.waiting_on.map((w) => <div key={t.id + w}><a href={`/ticket/${t.id}`} className="mono mr-2 text-mut">{t.id}</a>{w}</div>))}{flags.map(({ t, f }) => <div key={t.id + f.id}><a href={`/ticket/${t.id}`} className="mono mr-2 text-mut">{t.id} {f.id}</a>{f.text}</div>)}</div>}
          <div className="panel"><span className="lbl">Agreements · {p.agreements.length}</span>{p.agreements.map((r, i) => <div key={r} className="text-[12px]"><span className="mono mr-2 text-green">A{i + 1}</span>{r}</div>)}</div>
          <div className="panel"><span className="lbl">Glossary · {p.glossary.length}</span>{[...p.glossary].sort((a, b) => a.term.localeCompare(b.term)).map((g) => <div key={g.term} className="text-[12px]"><b>{g.term}</b> <span className="text-mut">{g.def}</span></div>)}</div>
        </aside>
      </div>
    </div>
  );
}
