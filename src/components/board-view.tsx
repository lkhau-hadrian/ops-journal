"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useOps } from "./ops-provider";
import { Topbar, StagePill } from "./bits";
import { Timeline } from "./timeline";
import { Journal } from "./journal";
import { Changelog } from "./changelog";
import { fmtDur, fmtK, isRunning, segDuration, sumUsage, weighted } from "@/lib/format";
import { loopStep, openFlags } from "@/lib/loop";

export function BoardView() {
  const router = useRouter();
  const { state, now, act, projectOf } = useOps();
  const [range, setRange] = useState<"day" | "week" | "month">("day");
  const open = state.tickets.filter((t) => t.status === "open");
  const running = state.tickets.filter(isRunning);
  const waiting = open.flatMap((t) => t.waiting_on.map((w) => ({ t, w })));
  const flags = open.flatMap((t) => openFlags(t).map((f) => ({ t, f })));
  const dayAgo = now - 864e5;
  const segsToday = (t: typeof open[number]) => t.segments.filter((s) => (s.ended_at ? +new Date(s.ended_at) : now) > dayAgo);
  const tokensToday = state.tickets.reduce((a, t) => a + weighted(sumUsage(segsToday(t))), 0);
  const timeToday = state.tickets.reduce((a, t) => a + segsToday(t).reduce((x, s) => x + segDuration(s, now), 0), 0);
  const entries = state.tickets.flatMap((t) => t.journal.map((e) => ({ ...e, ticket_id: t.id, ticket_title: t.title })));
  const changelog = state.tickets.flatMap((t) => t.changelog.map((c) => ({ ...c, text: `${t.id} · ${c.text}` })));
  const today = new Date(now).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  return (
    <>
      <Topbar left={<><span className="text-[14px] font-bold">Board</span><span className="text-mut">{today}</span><span className="h-4 w-px bg-line" /><span className="mono text-[12px] text-mut">open {open.length} · running {running.length} · waiting {waiting.length} · flags {flags.length} · today {fmtDur(timeToday)} / {fmtK(tokensToday)} wt</span></>}
        right={<div className="seg">{(["day", "week", "month"] as const).map((r) => <button key={r} onClick={() => setRange(r)} className={range === r ? "on" : ""}>{r[0].toUpperCase() + r.slice(1)}</button>)}</div>} />
      <div className="grid grid-cols-2 border-b border-line">
        <div className="flex flex-col gap-1.5 border-r border-line px-5 py-3.5">
          {running.length === 0 && <><span className="lbl">Live</span><p className="m-0 text-mut">Nothing running. <code>ops start &lt;id&gt;</code> in any terminal opens a segment.</p></>}
          {running.map((t) => { const seg = t.segments.find((s) => !s.ended_at)!; return (
            <div key={t.id} className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between"><span className="lbl text-red">● Live</span><div className="flex items-center gap-1.5"><span className="mono text-[11px] text-mut">{seg.git_branch ?? "—"} · {fmtDur(segDuration(seg, now))} · {fmtK(weighted(seg.usage ?? {}))}</span><StagePill step={loopStep(t)} blocked={t.waiting_on.length > 0} /><button onClick={() => act(t.id, "stop")} className="btn xs ink">■ Stop</button></div></div>
              <a href={`/ticket/${t.id}`} className="text-[15px] font-semibold hover:underline"><span className="mono mr-2 font-normal text-mut">{t.id}</span>{t.title}</a>
              {t.where_we_are && <p className="m-0 leading-relaxed text-text">{t.where_we_are}</p>}
            </div>); })}
        </div>
        <div className="flex flex-col gap-1.5 px-5 py-3.5">
          <span className="lbl text-amber">Your moves · {waiting.length + flags.length}</span>
          {waiting.length + flags.length === 0 && <p className="m-0 text-mut">Nothing waiting on you.</p>}
          <table className="t"><tbody>
            {waiting.map(({ t, w }) => <tr key={t.id + w}><td className="w-5"><button onClick={() => act(t.id, "resolve", { item: w })} className="chk" aria-label="done">✓</button></td><td className="mono w-16 text-mut">{t.id}</td><td>{w}</td></tr>)}
            {flags.map(({ t, f }) => <tr key={t.id + f.id}><td className="w-5"><button onClick={() => act(t.id, "resolve_flag", { id: f.id })} className="chk" aria-label="resolved">✓</button></td><td className="mono w-16 text-mut">{t.id} {f.id}</td><td>{f.text}</td></tr>)}
          </tbody></table>
        </div>
      </div>
      <div className="flex flex-col gap-1.5 border-b border-line px-5 py-3.5">
        <div className="flex justify-between"><span className="text-[12.5px] font-bold">Timeline</span><span className="text-[11px] text-mut">| commit · | PR · □ entry · ■ stop</span></div>
        <Timeline tickets={state.tickets} projectOf={projectOf} range={range} now={now} onSelect={(id) => router.push(`/ticket/${id}`)} onStop={(id) => act(id, "stop")} />
      </div>
      <div className="grid grid-cols-2">
        <div className="flex flex-col border-r border-line px-5 py-3.5"><span className="pb-1 text-[12.5px] font-bold">Latest entries</span><Journal entries={entries} limit={3} showTicket /></div>
        <div className="flex flex-col px-5 py-3.5"><span className="pb-2 text-[12.5px] font-bold">Changelog · all tickets</span><Changelog events={changelog} limit={30} /></div>
      </div>
    </>
  );
}
