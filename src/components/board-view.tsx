"use client";
// Today. What is running, what is on you, and the day's entries across every
// ticket, in time order. The timeline lives on its own page; the changelog
// lives on the ticket. This page answers "what happened today and what do I do next".
import Link from "next/link";
import { useOps } from "./ops-provider";
import { Topbar, StagePill } from "./bits";
import { fmtDur, fmtK, fmtTime, isRunning, segDuration, sumUsage, weighted } from "@/lib/format";
import { loopStep, openFlags } from "@/lib/loop";
import { Scannable } from "./scannable";
import { sourceLink } from "@/lib/source";
import { useHiddenProjects } from "./use-hidden-projects";
import type { JournalEntry, Ticket } from "@/lib/types";

const firstSentence = (s: string) => { const m = s.match(/^[^.!?]*[.!?]/); return m ? m[0].trim() : s; };
const firstTwo = (s: string) => { const m = s.match(/^(?:[^.!?]*[.!?]\s*){1,2}/); return m ? m[0].trim() : s; };

export function BoardView() {
  const { state, now, act, projectOf } = useOps();
  const dayAgo = now - 864e5;
  // Every number and list below is read from `tickets`, which is the day's
  // tickets minus the hidden projects. `all` keeps the unfiltered set so the
  // chips can show what a hidden project would add back.
  const [hidden, toggleHidden, showAll] = useHiddenProjects();
  const pid = (t: Ticket) => t.project_id ?? "";
  const all = state.tickets;
  const tickets = all.filter((t) => !hidden.has(pid(t)));
  const open = tickets.filter((t) => t.status === "open");
  const closed = tickets.filter((t) => t.status === "closed" && t.closed_at && now - +new Date(t.closed_at) < 864e5).sort((a, b) => (b.closed_at ?? "").localeCompare(a.closed_at ?? ""));
  const running = open.filter(isRunning);
  const segsToday = (t: Ticket) => t.segments.filter((s) => (s.ended_at ? +new Date(s.ended_at) : now) > dayAgo);
  const tokensToday = tickets.reduce((a, t) => a + weighted(sumUsage(segsToday(t))), 0);
  const timeToday = tickets.reduce((a, t) => a + segsToday(t).reduce((x, s) => x + segDuration(s, now), 0), 0);
  const worked = open.filter((t) => segsToday(t).length > 0);
  const moves = open.flatMap((t) => t.waiting_on.map((w) => ({ t, text: w, done: () => act(t.id, "resolve", { item: w }) })));
  const flagsN = open.reduce((a, t) => a + openFlags(t).length, 0);
  const entriesOf = (ts: Ticket[]) => ts.flatMap((t) => t.journal.filter((e) => +new Date(e.ts) > dayAgo).map((e) => ({ ...e, t })));
  const entries: (JournalEntry & { t: Ticket })[] = entriesOf(tickets).sort((a, b) => b.ts.localeCompare(a.ts));
  const allEntries = entriesOf(all);
  const hiddenN = allEntries.length - entries.length;
  const today = new Date(now).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
  // One chip per project that has anything today (an entry, a session, or an
  // open ticket), with its entry count. Projects with nothing today stay off
  // the row so the row reads as "what is in this list", not a project index.
  const chips = Object.values(projectOf)
    .map((p) => ({ p, n: allEntries.filter((e) => pid(e.t) === p.id).length, active: all.some((t) => pid(t) === p.id && (t.status === "open" || segsToday(t).length > 0)) }))
    .filter((c) => c.n > 0 || c.active)
    .sort((a, b) => b.n - a.n || a.p.name.localeCompare(b.p.name));
  const ticketsWithEntries = new Set(entries.map((e) => e.t.id)).size;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <Topbar left={<><span className="text-[19px] font-semibold">Today</span><span className="text-mut">{today}</span></>}
        right={<span className="mono text-[15px] text-mut">{fmtDur(timeToday)} · {fmtK(tokensToday)} wt · {worked.length} ticket{worked.length === 1 ? "" : "s"}</span>} />
      {/* What this page is, and which projects are in it. Click a chip to hide that project everywhere on the page. */}
      <div className="today-scope">
        <span className="today-what">
          {entries.length} entr{entries.length === 1 ? "y" : "ies"} across {ticketsWithEntries} ticket{ticketsWithEntries === 1 ? "" : "s"} today
          {hiddenN > 0 && <span className="text-mut"> · {hiddenN} hidden</span>}
        </span>
        <div className="today-chips" role="group" aria-label="Projects shown">
          {chips.map(({ p, n }) => { const off = hidden.has(p.id); return (
            <button key={p.id} onClick={() => toggleHidden(p.id)} className={`today-chip ${off ? "off" : ""}`} aria-pressed={!off} title={off ? `Show ${p.name}` : `Hide ${p.name}`}>
              <span className="today-dot" style={{ background: p.color }} />{p.name}<span className="today-n">{n}</span>
            </button>); })}
          {hidden.size > 0 && <button onClick={showAll} className="today-chip reset">show all</button>}
        </div>
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex min-h-0 flex-col overflow-y-auto border-r border-line px-6 pb-8 pt-4">
          {/* Running now */}
          <div className="lbl mb-2">{running.length ? "Running now" : "Nothing running"}</div>
          {running.length === 0 && <p className="m-0 mb-6 text-[16.5px] text-mut">Say <code>start ticket &lt;id&gt;</code> in any Claude terminal to open a segment.</p>}
          {running.map((t) => { const seg = t.segments.find((s) => !s.ended_at)!; const p = projectOf[t.project_id ?? ""]; const src = sourceLink(t); return (
            <div key={t.id} className="mb-6 border-l-2 pl-4" style={{ borderColor: p?.color ?? "var(--line)" }}>
              <div className="flex items-center gap-3">
                <Link data-pad={`run-${t.id}`} href={`/ticket/${t.id}`} className="text-[20px] font-semibold text-ink hover:underline"><span className="mono mr-2 text-[15.5px] font-normal text-mut">{t.id}</span><Scannable text={t.title} /></Link>
                <span className="live">LIVE</span>
                <span className="mono ml-auto text-[15px] text-mut">{seg.git_branch ?? "—"} · {fmtDur(segDuration(seg, now))} · {fmtK(weighted(seg.usage ?? {}))} wt</span>
                <button onClick={() => act(t.id, "stop")} className="btn xs ink">■ Stop</button>
              </div>
              <div className="mono mt-1 flex gap-3 text-[15px] text-mut">{p && <span>{p.name}</span>}{src && <a href={src.url} target="_blank" rel="noreferrer" className="hover:text-ink">{src.label} ↗</a>}<StagePill step={loopStep(t)} blocked={t.waiting_on.length > 0} /></div>
              {t.star?.status === "final" && t.star.result
                ? <p className="m-0 mt-2 max-w-[70ch] text-[17px] leading-[1.55] text-text"><Scannable text={firstTwo(t.star.result)} /></p>
                : t.where_we_are && <p className="m-0 mt-2 max-w-[70ch] text-[17px] leading-[1.55] text-text"><Scannable text={firstTwo(t.where_we_are)} /></p>}
            </div>); })}

          {/* Today's entries, all tickets */}
          <div className="lbl mb-1 mt-2">Today&rsquo;s journal · {entries.length}</div>
          {entries.length === 0 && <p className="m-0 text-[16.5px] text-mut">No entries yet today. The heartbeat writes one every ten minutes while a ticket runs.</p>}
          <div className="grid grid-cols-[60px_minmax(0,1fr)] gap-x-4">
            {entries.map((e) => { const p = projectOf[e.t.project_id ?? ""]; return (
              <div key={e.id} className="contents">
                <div className="mono pt-[14px] text-right text-[15px] text-faint">{fmtTime(e.ts)}</div>
                <div className="border-t border-line-soft py-3">
                  <Link href={`/ticket/${e.t.id}`} className="mono mb-1 flex items-center gap-2 text-[14px] uppercase tracking-[0.07em] text-mut hover:text-ink"><span className="inline-block h-2 w-2" style={{ background: p?.color ?? "var(--line)" }} />{e.t.id} · {e.t.title.replace(/\*\*/g, "")}</Link>
                  <Link data-pad={`entry-${e.id}`} href={`/ticket/${e.t.id}`} className="block max-w-[60ch] text-[19px] font-semibold leading-[1.35] text-ink [text-wrap:balance] hover:underline"><Scannable text={e.headline} /></Link>
                  <p className="m-0 mt-1 max-w-[68ch] text-[16.5px] leading-[1.55] text-text"><Scannable text={firstSentence(e.body)} /></p>
                  {(e.code_notes?.length ?? 0) > 0 && <div className="mono mt-1.5 text-[15px] text-mut">✎ {e.code_notes!.length} file{e.code_notes!.length === 1 ? "" : "s"} changed</div>}
                </div>
              </div>); })}
          </div>
        </div>

        <aside className="flex min-h-0 flex-col overflow-y-auto">
          <div className="border-b border-line px-[18px] py-3.5">
            <span className="lbl text-amber">Your moves</span>
            <div className="mt-2 flex flex-col gap-2.5">
              {moves.length === 0 && <span className="text-[16.5px] text-mut">Nothing on you right now.</span>}
              {moves.map((m) => <div key={m.t.id + m.text} className="flex gap-2.5"><button onClick={m.done} className="chk mt-[3px]" aria-label="done">✓</button><div className="min-w-0 text-[16.5px] leading-[1.45]"><Link href={`/ticket/${m.t.id}`} className="mono mr-1.5 text-[14px] text-mut hover:text-ink">{m.t.id}</Link><Scannable text={firstSentence(m.text)} /></div></div>)}
            </div>
            {flagsN > 0 && <div className="mono mt-2.5 text-[15px] text-mut">{flagsN} thing{flagsN === 1 ? "" : "s"} to watch, on their tickets</div>}
          </div>
          <div className="border-b border-line px-[18px] py-3.5">
            <span className="lbl">Open tickets · {open.length}</span>
            <div className="mt-2 flex flex-col">
              {[...open].sort((a, b) => (isRunning(b) ? 1 : 0) - (isRunning(a) ? 1 : 0) || (segsToday(b).length ? 1 : 0) - (segsToday(a).length ? 1 : 0) || a.id.localeCompare(b.id)).map((t) => { const p = projectOf[t.project_id ?? ""]; const src = sourceLink(t); return (
                <Link key={t.id} data-pad={`open-${t.id}`} href={`/ticket/${t.id}`} className="flex items-center gap-2 border-t border-line-soft py-1.5 text-[16px] first:border-t-0 hover:text-ink">
                  <span className={`h-2 w-2 shrink-0 ${isRunning(t) ? "bg-red pulse" : ""}`} style={isRunning(t) ? {} : { background: p?.color ?? "var(--line)" }} />
                  <span className="mono text-[15px] text-mut">{t.id}</span>
                  <span className="min-w-0 flex-1 truncate"><Scannable text={t.title} /></span>
                  {src && <span className="mono shrink-0 text-[14px] text-faint">{src.label}</span>}
                  <span className="mono shrink-0 text-[14px] uppercase tracking-wider text-faint">{loopStep(t)}</span>
                </Link>); })}
            </div>
          </div>
          {closed.length > 0 && <div className="border-b border-line px-[18px] py-3.5">
            <span className="lbl">Closed today · {closed.length}</span>
            <div className="mt-2 flex flex-col">
              {closed.map((t) => { const p = projectOf[t.project_id ?? ""]; const src = sourceLink(t); return (
                <Link key={t.id} href={`/ticket/${t.id}`} className="flex items-center gap-2 border-t border-line-soft py-1.5 text-[16px] text-mut first:border-t-0 hover:text-ink">
                  <span className="h-2 w-2 shrink-0 opacity-60" style={{ background: p?.color ?? "var(--line)" }} />
                  <span className="mono text-[15px]">{t.id}</span>
                  <span className="min-w-0 flex-1 truncate"><Scannable text={t.title} /></span>
                  {src && <span className="mono shrink-0 text-[14px]">{src.label}</span>}
                  <span className="mono shrink-0 text-[14px]">{t.closed_at ? fmtTime(t.closed_at) : ""}</span>
                </Link>); })}
            </div>
          </div>}
          <div className="mt-auto px-[18px] py-2.5 text-[14px] text-faint"><Link href="/timeline" className="hover:text-ink">Timeline ›</Link> · <Link href="/project" className="hover:text-ink">Projects ›</Link></div>
        </aside>
      </div>
    </div>
  );
}
