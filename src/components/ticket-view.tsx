"use client";
// One ticket. The stream on the left reads the day back to you; the margin on
// the right holds state: your move, where we are, four numbers. Everything else
// is folded shut with a count. Detail is one click away, never on screen uninvited.
import { useState } from "react";
import { useOps } from "./ops-provider";
import { Topbar, StagePill, Pill } from "./bits";
import { Changelog } from "./changelog";
import { Stream } from "./stream";
import { Timeline } from "./timeline";
import { loopStep, openFlags } from "@/lib/loop";
import { sourceLink } from "@/lib/source";
import type { Flag, Star, Ticket } from "@/lib/types";
import { fmtDate, fmtDur, fmtInt, fmtK, fmtTime, isRunning, segDuration, sumUsage, ticketDuration, weighted } from "@/lib/format";

export function Fold({ title, count, children, open: init = false }: { title: string; count?: number | string; children: React.ReactNode; open?: boolean }) {
  const [open, setOpen] = useState(init);
  return (
    <div className="border-b border-line-soft">
      <button onClick={() => setOpen(!open)} className="fold-h">
        <span className="lbl">{title}{count !== undefined && count !== 0 && <span className="ml-1.5 font-normal text-faint">{count}</span>}</span>
        <span className="mono text-[10px] text-faint">{open ? "▾" : "▸"}</span>
      </button>
      {open && <div className="px-[18px] pb-3">{children}</div>}
    </div>
  );
}

// Day if all of this ticket's segments fall in the last 24h, else week, else month.
const stripRange = (t: Ticket, now: number): "day" | "week" | "month" => {
  const oldest = Math.min(...t.segments.map((s) => +new Date(s.started_at)), now);
  const age = now - oldest;
  return age <= 24 * 3600e3 ? "day" : age <= 7 * 24 * 3600e3 ? "week" : "month";
};

const firstSentence = (s: string) => { const m = s.match(/^[^.!?]*[.!?]/); return m ? m[0].trim() : s; };

function Move({ id, text, onDone }: { id?: string; text: string; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const head = firstSentence(text); const more = text.slice(head.length).trim();
  return (
    <div className="flex gap-2.5">
      <button onClick={onDone} className="chk mt-[3px]" aria-label="done" title="mark done">✓</button>
      <div className="min-w-0 flex-1">
        <button onClick={() => more && setOpen(!open)} className={`w-full text-left text-[13.5px] leading-[1.45] text-ink ${more ? "hover:underline" : "cursor-default"}`}>{id && <span className="mono mr-1.5 text-[10.5px] text-mut">{id}</span>}{head}{more && !open && <span className="mono ml-1 text-[10px] text-faint">…</span>}</button>
        {open && more && <p className="m-0 mt-1 text-[12px] leading-relaxed text-mut">{more}</p>}
      </div>
    </div>
  );
}

function Moves({ t, flags, act }: { t: Ticket; flags: Flag[]; act: (id: string, action: string, extra?: Record<string, unknown>) => void }) {
  const [showFlags, setShowFlags] = useState(false);
  return (
    <div className="border-b border-line px-[18px] py-3.5">
      <span className="lbl text-amber">Your move</span>
      <div className="mt-2 flex flex-col gap-2">
        {t.waiting_on.length === 0 && <span className="text-[13px] text-mut">Nothing on you right now.</span>}
        {t.waiting_on.map((w) => <Move key={w} text={w} onDone={() => act(t.id, "resolve", { item: w })} />)}
      </div>
      {flags.length > 0 && <button onClick={() => setShowFlags(!showFlags)} className="mono mt-2.5 text-[11px] text-mut hover:text-ink">{flags.length} thing{flags.length === 1 ? "" : "s"} to watch {showFlags ? "▾" : "▸"}</button>}
      {showFlags && <div className="mt-2 flex flex-col gap-2">{flags.map((f) => <Move key={f.id} id={f.id} text={f.text} onDone={() => act(t.id, "resolve_flag", { id: f.id })} />)}</div>}
    </div>
  );
}

export function TicketView({ id }: { id: string }) {
  const { state, now, act, projectOf } = useOps();
  const t = state.tickets.find((x) => x.id === id);
  if (!t) return <div className="p-5 text-mut">No ticket {id}.</div>;
  const p = projectOf[t.project_id ?? ""]; const u = sumUsage(t.segments); const running = isRunning(t); const flags = openFlags(t);
  const live = t.segments.find((s) => !s.ended_at);
  const src = sourceLink(t);
  const commits = t.segments.reduce((a, s) => a + s.commits.length, 0);
  const where = t.where_we_are ?? "";
  const whereLead = firstSentence(where);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <Topbar
        left={<><span className="mono text-[12px] text-mut">{t.id}</span><span className="truncate text-[15px] font-semibold">{t.title}</span><StagePill step={loopStep(t)} blocked={t.waiting_on.length > 0} />{running && <span className="live">LIVE</span>}</>}
        right={<>{running && <button onClick={() => act(t.id, "stop")} className="btn ink">■ Stop</button>}{t.status === "open" ? <button onClick={() => act(t.id, "close")} className="btn">Close</button> : <button onClick={() => act(t.id, "reopen")} className="btn">Reopen</button>}</>} />
      <div className="flex shrink-0 items-center gap-x-4 border-b border-line px-6 py-2 text-[12.5px] text-mut">
        {p ? <a href={`/project/${p.id}`} className="flex shrink-0 items-center gap-1.5 font-semibold text-ink hover:underline"><span className="inline-block h-[9px] w-[9px]" style={{ background: p.color }} />{p.name}</a> : <span className="shrink-0">no project</span>}
        {src
          ? <a href={src.url} target="_blank" rel="noreferrer" className="mono flex shrink-0 items-center gap-1.5 border border-line px-2 py-px text-[11.5px] hover:border-ink" title={src.kind === "github" ? "Open the GitHub issue" : "Open the Jira task"}><span>{src.kind === "github" ? "GitHub" : "Jira"}</span><span className="font-medium text-ink">{src.label}</span><span className="text-faint">↗</span></a>
          : <span className="mono shrink-0 text-[11.5px]">{t.source === "self" ? "created here" : t.source}</span>}
        {t.priority && <Pill>{t.priority}</Pill>}
        <span className="mono shrink-0 text-[11.5px]">{(live ?? t.segments.at(-1))?.git_branch ?? "—"}</span>
        {live && <span className="mono shrink-0 text-[11.5px]">running {fmtDur(segDuration(live, now))}</span>}
        <span className="ml-auto min-w-0 max-w-[52ch] truncate" title={t.context.situation}>{t.context.situation}</span>
      </div>

      {/* The strip: this ticket alone on a time axis. Sessions as bars, commits and PRs as ticks, now as the red line. No journal-entry boxes: on one ticket they only restate the heartbeat cadence. */}
      <div className="shrink-0 border-b border-line px-6 py-2.5">
        <Timeline tickets={[t]} projectOf={projectOf} range={stripRange(t, now)} now={now} onSelect={() => {}} onStop={(id) => act(id, "stop")} showAll entryTicks={false} />
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_300px]">
        <div className="flex min-h-0 flex-col border-r border-line">
          {/* The story card is where the eye lands: what this is, in plain words, then where we are. The conversation follows. */}
          <StoryCard star={t.star} ticketId={t.id} where={where} whereLead={whereLead} />
          <Stream ticket={t} />
        </div>
        <aside className="flex min-h-0 flex-col overflow-y-auto">
          <Moves t={t} flags={flags} act={act} />
          <div className="grid grid-cols-4 border-b border-line">
            {[["Time", fmtDur(ticketDuration(t))], ["Tokens", fmtK(weighted(u))], ["Turns", String(u.turns)], ["Commits", String(commits)]].map(([k, v]) => <div key={k} className="min-w-0 border-r border-line-soft py-3 pl-3.5 last:border-0"><div className="mono text-[10px] uppercase tracking-[0.07em] text-mut">{k}</div><div className="mono num mt-0.5 text-[15px] text-ink">{v}</div></div>)}
          </div>
          <Fold title="Segments" count={t.segments.length}>
            <table className="mono w-full text-[11.5px]"><tbody>{[...t.segments].reverse().map((s) => <tr key={s.id}><td className="pr-2 text-mut">{fmtDate(s.started_at)}</td><td className="pr-2">{fmtTime(s.started_at)} – {s.ended_at ? fmtTime(s.ended_at) : <span className="text-red">live</span>}</td><td className="num text-right">{fmtDur(segDuration(s, now))}</td><td className="num pl-2 text-right text-mut">{fmtK(weighted(s.usage ?? {}))}</td></tr>)}</tbody></table>
          </Fold>
          <Fold title="Tokens">
            <table className="mono w-full text-[11.5px]"><tbody>{[["input", u.input_tokens], ["output", u.output_tokens], ["cache write", u.cache_creation_input_tokens], ["cache read", u.cache_read_input_tokens], ["weighted", weighted(u)]].map(([k, v]) => <tr key={String(k)}><td className="text-mut">{k}</td><td className="num text-right">{fmtInt(Number(v))}</td></tr>)}</tbody></table>
            {Object.keys(u.tool_calls).length > 0 && <div className="mt-1.5 text-[11px] text-mut">{Object.entries(u.tool_calls).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => `${k} ${v}`).join(" · ")}</div>}
            <div className="mt-1.5 text-[10.5px] text-faint">weighted = in + 5·out + 1.25·cache write + 0.1·cache read</div>
          </Fold>
          {t.prs.length > 0 && <Fold title="Pull requests" count={t.prs.length} open>
            {t.prs.map((pr) => <a key={pr.number} href={pr.url} target="_blank" className="flex items-center gap-2 py-0.5 text-[12px]"><span className="mono">#{pr.number}</span><span className="truncate">{pr.title}</span><Pill kind={pr.state === "merged" ? "green" : pr.state === "open" ? "violet" : "red"}>{pr.state}</Pill>{pr.ci && <span className={`mono text-[10.5px] ${pr.ci === "failure" ? "text-red" : pr.ci === "success" ? "text-green" : "text-mut"}`}>ci {pr.ci}</span>}</a>)}
          </Fold>}
          <Fold title="Changelog" count={t.changelog.length}><Changelog events={t.changelog} limit={20} /></Fold>
          <Fold title="Context" count={t.context.notes.length + t.context.resources.length + t.artifacts.length}>
            {t.context.notes.length === 0 && t.context.resources.length === 0 && t.artifacts.length === 0 && <p className="m-0 text-[12px] text-mut">Add with <code>ops note {t.id} …</code> or <code>ops artifact {t.id} --file|--link|--note</code>.</p>}
            {t.context.notes.length > 0 && <ul className="m-0 pl-4 text-[12.5px]">{t.context.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
            {t.context.resources.map((r) => <a key={r} href={r} target="_blank" className="mono block truncate py-0.5 text-[11.5px] underline">{r}</a>)}
            {t.artifacts.length > 0 && <div className="mt-2 grid grid-cols-2 gap-2">{t.artifacts.map((a) => a.kind === "screenshot" ? (
              // eslint-disable-next-line @next/next/no-img-element
              <a key={a.id} href={`/api/artifact/${t.id}/${a.path}`} target="_blank" title={a.label}><img src={`/api/artifact/${t.id}/${a.path}`} alt={a.label ?? ""} className="border border-line" /></a>
            ) : a.kind === "link" ? <a key={a.id} href={a.url} target="_blank" className="truncate underline">{a.label ?? a.url}</a> : <p key={a.id} className="m-0">{a.label ?? a.text ?? a.path}</p>)}</div>}
            {t.aliases.length > 0 && <div className="mono mt-2 text-[11px] text-mut">aliases · {t.aliases.join(", ")}</div>}
          </Fold>
          <div className="mt-auto flex items-center justify-between px-[18px] py-2.5 text-[10.5px] text-faint"><span>{t.segments.length} segment{t.segments.length === 1 ? "" : "s"} · {t.journal.length} entries</span><button onClick={() => act(t.id, "sync")} className="hover:text-ink" title="re-harvest git + gh">sync</button></div>
        </aside>
      </div>
    </div>
  );
}

// The story card. Four short paragraphs a human can read in under a minute,
// then one line on where we are. Centred, in body type, because this is the
// thing you look at when you switch terminals and ask "what is this again?".
function StoryCard({ star, ticketId, where, whereLead }: { star: Star | null; ticketId: string; where: string; whereLead: string }) {
  const [copied, setCopied] = useState(false);
  const [more, setMore] = useState(false);
  const rows: [string, string][] = star ? [["Situation", star.situation], ["Task", star.task], ["Action", star.action], ["Result", star.result]] : [];
  const asText = rows.filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join("\n\n");
  const copy = async () => { try { await navigator.clipboard.writeText(asText); setCopied(true); setTimeout(() => setCopied(false), 1200); } catch { /* clipboard blocked; nothing to do */ } };
  const hasMore = where.length > whereLead.length + 10;
  return (
    <div className="flex max-h-[46vh] shrink-0 justify-center overflow-y-auto border-b border-line bg-soft px-6 py-4">
      <div className="story mx-auto w-full max-w-[72ch]">
        <div className="flex items-center gap-2">
          <span className="lbl">The story</span>
          {star && <Pill kind={star.status === "final" ? "green" : "amber"}>{star.status}</Pill>}
          {star && <button onClick={copy} className="mono ml-auto text-[10.5px] text-mut hover:text-ink" title="copy as plain text">{copied ? "copied" : "copy"}</button>}
        </div>
        {!star && <p className="m-0 mt-2 text-[14px] leading-relaxed text-mut">No story yet. It is written in plain language when the ticket starts and finished when it closes. Or now: <code>ops star {ticketId} --json &#39;{"{"}…{"}"}&#39;</code>.</p>}
        {star && <dl className="m-0 mt-2.5 grid grid-cols-[92px_minmax(0,1fr)] gap-x-4 gap-y-2">
          {rows.map(([k, v]) => v && <div key={k} className="contents"><dt className="lbl pt-[3px]">{k}</dt><dd className="m-0 text-[14.5px] leading-[1.55] text-ink">{v}</dd></div>)}
        </dl>}
        <div className="mt-3 border-t border-line pt-2.5">
          <span className="lbl text-amber">Where we are</span>
          <p className="m-0 mt-1 text-[14px] leading-[1.6] text-text">{where ? (more ? where : whereLead) : <span className="text-mut">The heartbeat writes this after the first window of work.</span>}{hasMore && <button onClick={() => setMore(!more)} className="mono ml-2 text-[11px] text-mut hover:text-ink">{more ? "less ▴" : "read the rest ▸"}</button>}</p>
        </div>
      </div>
    </div>
  );
}
