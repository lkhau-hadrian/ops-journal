"use client";
import { useState } from "react";
import { useOps } from "./ops-provider";
import { Topbar, StagePill, Pill } from "./bits";
import { Journal } from "./journal";
import { Changelog } from "./changelog";
import { Conversation } from "./conversation";
import { Timeline } from "./timeline";
import { loopStep, openFlags } from "@/lib/loop";
import { fmtDate, fmtDur, fmtInt, fmtK, fmtTime, isRunning, segDuration, sumUsage, ticketDuration, weighted } from "@/lib/format";

const TABS = ["Conversation", "Where we are", "Journal", "Changelog", "Segments", "PRs", "Context"] as const;
export function TicketView({ id }: { id: string }) {
  const { state, now, act, projectOf } = useOps();
  const [tab, setTab] = useState<(typeof TABS)[number]>("Conversation");
  const [range, setRange] = useState<"day" | "week" | "month">("day");
  const t = state.tickets.find((x) => x.id === id);
  if (!t) return <div className="p-5 text-mut">No ticket {id}.</div>;
  const p = projectOf[t.project_id ?? ""]; const u = sumUsage(t.segments); const running = isRunning(t); const flags = openFlags(t);
  const updated = [...t.journal.map((e) => e.ts), ...t.changelog.map((c) => c.ts)].sort().at(-1);
  const count = (k: (typeof TABS)[number]) => k === "Journal" ? t.journal.length : k === "Changelog" ? t.changelog.length : k === "Segments" ? t.segments.length : k === "PRs" ? t.prs.length : null;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <Topbar left={<><span className="mono text-[12px] text-mut">{t.id}</span><span className="truncate text-[14px] font-bold">{t.title}</span><StagePill step={loopStep(t)} blocked={t.waiting_on.length > 0} />{t.priority && <Pill>{t.priority}</Pill>}{running && <span className="live">LIVE</span>}</>}
        right={<>{running && <button onClick={() => act(t.id, "stop")} className="btn ink">■ Stop</button>}{t.status === "open" ? <button onClick={() => act(t.id, "close")} className="btn">Close</button> : <button onClick={() => act(t.id, "reopen")} className="btn">Reopen</button>}<button onClick={() => act(t.id, "sync")} className="btn" title="re-harvest git + gh">Sync</button></>} />
      <div className="flex shrink-0 border-b border-line">
        <div className="flex-1 border-r border-line px-5 py-3 text-text">{t.context.situation || <span className="text-mut">No situation captured. <code>ops note {t.id} …</code></span>}<div className="mono mt-1.5 text-[11.5px] text-mut">{p ? <a href={`/project/${p.id}`} style={{ color: p.color }}>{p.name}</a> : "unassigned"} · {t.segments.at(-1)?.git_branch ?? "—"} · {t.segments.length} segment{t.segments.length === 1 ? "" : "s"}{t.aliases.length ? " · " + t.aliases.join(", ") : ""}{updated ? ` · updated ${fmtTime(updated)}` : ""}</div></div>
        <div className="grid shrink-0 grid-cols-5">
          {[["Time", fmtDur(ticketDuration(t))], ["Weighted", fmtK(weighted(u))], ["Turns", String(u.turns)], ["Commits", String(t.segments.reduce((a, s) => a + s.commits.length, 0))], ["Flags", String(flags.length)]].map(([k, v]) => <div key={k} className="flex w-[104px] flex-col gap-0.5 border-r border-line-soft px-3 py-2.5 last:border-0"><span className="lbl">{k}</span><span className="num text-[17px] font-semibold leading-none">{v}</span></div>)}
        </div>
      </div>
      <div className="flex shrink-0 flex-col gap-1.5 border-b border-line px-5 py-2.5">
        <div className="flex items-center justify-between"><span className="text-[11px] text-mut">| commit · | PR · □ entry · ■ stop</span><div className="seg">{(["day", "week", "month"] as const).map((r) => <button key={r} onClick={() => setRange(r)} className={range === r ? "on" : ""}>{r[0].toUpperCase() + r.slice(1)}</button>)}</div></div>
        <Timeline tickets={[t]} projectOf={projectOf} range={range} now={now} onSelect={() => {}} onStop={(id) => act(id, "stop")} showAll />
      </div>
      <div className={`grid min-h-0 flex-1 ${tab === "Conversation" ? "grid-cols-1" : "grid-cols-[minmax(0,1fr)_380px]"}`}>
        <div className="flex min-h-0 flex-col border-r border-line">
          <div className="tabs shrink-0">{TABS.map((k) => <button key={k} onClick={() => setTab(k)} className={tab === k ? "on" : ""}>{k}{count(k) !== null ? <span className="ml-1 text-faint">· {count(k)}</span> : null}</button>)}</div>
          {tab === "Conversation" ? <Conversation ticket={t} /> : (
            <div className="flex flex-col gap-3 overflow-y-auto px-5 py-3">
              {tab === "Where we are" && (t.where_we_are ? <div className="border border-line bg-soft px-3 py-2.5 leading-relaxed"><b className="lbl mb-0.5 block">Where we are</b>{t.where_we_are}</div> : <p className="text-mut">The heartbeat writes this after the first window of work.</p>)}
              {tab === "Journal" && <Journal entries={t.journal} />}
              {tab === "Changelog" && <Changelog events={t.changelog} />}
              {tab === "Segments" && <table className="t"><thead><tr><th>Segment</th><th>Branch</th><th>Duration</th><th>Weighted</th><th>Commits</th><th>Ended by</th></tr></thead><tbody>{[...t.segments].reverse().map((s) => <tr key={s.id}><td className="mono num">{fmtDate(s.started_at)} {fmtTime(s.started_at)} – {s.ended_at ? fmtTime(s.ended_at) : <span className="text-red">live</span>}</td><td className="mono">{s.git_branch ?? "—"}</td><td className="num">{fmtDur(segDuration(s, now))}</td><td className="num">{fmtK(weighted(s.usage ?? {}))}</td><td className="num">{s.commits.length}</td><td className="text-mut">{s.stop_reason ?? "—"}</td></tr>)}</tbody></table>}
              {tab === "PRs" && (t.prs.length === 0 ? <p className="text-mut">None matched yet. PRs are matched by the branches this ticket&rsquo;s segments ran on.</p> : <table className="t"><thead><tr><th>PR</th><th>Title</th><th>State</th><th>CI</th><th>Branch</th></tr></thead><tbody>{t.prs.map((pr) => <tr key={pr.number}><td className="mono"><a href={pr.url} target="_blank" className="underline">#{pr.number}</a></td><td>{pr.title}</td><td><Pill kind={pr.state === "merged" ? "green" : pr.state === "open" ? "violet" : "red"}>{pr.state}</Pill></td><td className={pr.ci === "failure" ? "text-red" : pr.ci === "success" ? "text-green" : "text-mut"}>{pr.ci ?? "—"}</td><td className="mono">{pr.branch}</td></tr>)}</tbody></table>)}
              {tab === "Context" && <>
                {t.context.notes.length === 0 && t.context.resources.length === 0 && t.artifacts.length === 0 && <p className="text-mut">Add with <code>ops note {t.id} …</code> or <code>ops artifact {t.id} --file|--link|--note</code>.</p>}
                {t.context.notes.length > 0 && <ul className="m-0 pl-5">{t.context.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
                {t.context.resources.map((r) => <a key={r} href={r} target="_blank" className="block truncate underline">{r}</a>)}
                <div className="grid gap-3 sm:grid-cols-2">{t.artifacts.map((a) => a.kind === "screenshot" ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <a key={a.id} href={`/api/artifact/${t.id}/${a.path}`} target="_blank"><img src={`/api/artifact/${t.id}/${a.path}`} alt={a.label ?? ""} className="border border-line" /></a>
                ) : a.kind === "link" ? <a key={a.id} href={a.url} target="_blank" className="truncate underline">{a.label ?? a.url}</a> : <p key={a.id} className="m-0">{a.label ?? a.text ?? a.path}</p>)}</div>
              </>}
            </div>
          )}
        </div>
        {tab !== "Conversation" && <aside className="flex min-h-0 flex-col overflow-y-auto">
          {(t.waiting_on.length > 0 || flags.length > 0) && <div className="panel"><span className="lbl text-amber">Your moves</span>
            {t.waiting_on.map((w) => <div key={w} className="flex gap-2 leading-snug"><button onClick={() => act(t.id, "resolve", { item: w })} className="chk" aria-label="done">✓</button><span>{w}</span></div>)}
            {flags.map((f) => <div key={f.id} className="flex gap-2 leading-snug"><button onClick={() => act(t.id, "resolve_flag", { id: f.id })} className="chk" aria-label="resolved">✓</button><span className="mono text-mut">{f.id}</span><span>{f.text}</span></div>)}
          </div>}
          {t.where_we_are && <div className="panel"><span className="lbl">Where we are</span><p className="m-0 leading-relaxed">{t.where_we_are}</p></div>}
          <div className="panel"><span className="lbl">Segments</span><table className="mono text-[11.5px]"><tbody>{[...t.segments].reverse().slice(0, 6).map((s) => <tr key={s.id}><td className="pr-2 text-mut">{fmtDate(s.started_at)}</td><td className="pr-2">{fmtTime(s.started_at)} – {s.ended_at ? fmtTime(s.ended_at) : <span className="text-red">live</span>}</td><td className="pr-2">{s.git_branch ?? "—"}</td><td className="num text-right">{fmtDur(segDuration(s, now))} · {fmtK(weighted(s.usage ?? {}))}</td></tr>)}</tbody></table>{t.segments.length === 0 && <span className="text-mut">none yet</span>}</div>
          <div className="panel"><span className="lbl">Tokens</span><table className="mono w-full text-[11.5px]"><tbody>{[["input", u.input_tokens], ["output", u.output_tokens], ["cache write", u.cache_creation_input_tokens], ["cache read", u.cache_read_input_tokens], ["weighted", weighted(u)]].map(([k, v]) => <tr key={String(k)}><td className="text-mut">{k}</td><td className="num text-right">{fmtInt(Number(v))}</td></tr>)}</tbody></table>{Object.keys(u.tool_calls).length > 0 && <div className="mt-1 text-[11px] text-mut">{Object.entries(u.tool_calls).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => `${k} ${v}`).join(" · ")}</div>}</div>
          {t.prs.length > 0 && <div className="panel"><span className="lbl">Pull requests</span>{t.prs.map((pr) => <a key={pr.number} href={pr.url} target="_blank" className="flex items-center gap-2 text-[12px]"><span className="mono">#{pr.number}</span><span className="truncate">{pr.title}</span><Pill kind={pr.state === "merged" ? "green" : pr.state === "open" ? "violet" : "red"}>{pr.state}</Pill></a>)}</div>}
          <div className="panel"><span className="lbl">Changelog</span><Changelog events={t.changelog} limit={12} /></div>
        </aside>}
      </div>
    </div>
  );
}
