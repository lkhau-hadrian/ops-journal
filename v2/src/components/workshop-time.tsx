"use client";
// The Workshop's timeline (gh#193 193-3, docs/ticket-workshop.md §4): a row per step and check from
// the forecast, drawn in the blueprint look of docs/ticket-workshop-wireframes.html: estimates
// hatched, what happened solid, the p25…p75 whisker, a thin red now, "PRs ready" and the lighter
// "merged at your pace", and the Jira due date with the time to spare. Each row's tooltip names the
// history its bar came from, "no history" when there is none. Hovering a row lights its step and
// lane in the other panes, and the reverse. The classes mirror #272's .bp-tl, to move onto it when it
// lands. Memoized (gh#395): given only what it draws from, it draws again when one of those changes, and lays
// itself out again only when the forecast, the clock, the due date or its width does. Client component: layout from timeline.ts.
import { memo, useEffect, useId, useMemo, useRef, useState } from "react";
import { endOfDayPT, layoutTime } from "@v2/lib/timeline";
import { checkWord } from "@/lib/plan-agents";
import type { Plan } from "@/lib/plan";
import type { WorkshopData } from "@v2/lib/workshop";

/** The rows as the template orders them: steps by when they start (an unplaced one last), each check right after its step. */
const byStart = (f: WorkshopData["forecast"]): WorkshopData["forecast"] => {
  const steps = f.rows.filter((r) => r.kind === "step").map((r, i) => ({ r, i })).sort((a, b) => (a.r.start ?? Infinity) - (b.r.start ?? Infinity) || a.i - b.i).map((x) => x.r);
  const after = (id: string) => { const at = f.rows.findIndex((r) => r.id === id), out = []; for (let i = at + 1; i < f.rows.length && f.rows[i].kind === "check"; i++) out.push(f.rows[i]); return out; };
  return { ...f, rows: steps.flatMap((r) => [r, ...after(r.id)]) };
};
const when = (iso?: string) => (iso ? new Date(iso).toLocaleString("en-GB", { timeZone: "America/Los_Angeles", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false }).replace(",", "") : "");

export const Timeline = memo(function Timeline({ forecast, at, states, plan, due, lit, onHover }: { forecast: WorkshopData["forecast"]; at: string; states: WorkshopData["states"]; plan: Pick<Plan, "steps" | "agents">; due?: string | null; lit: string[]; onHover: (row: string | null) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const hatch = `wk-hatch-${useId().replace(/[^A-Za-z0-9_-]/g, "")}`;
  const stuck = useMemo(() => Object.entries(states).filter(([, b]) => b.state === "stuck").map(([id]) => id).join(" "), [states]);
  const l = useMemo(() => (width ? layoutTime(byStart(forecast), { now: Date.parse(at), due: due ? endOfDayPT(due) : null, width, stuck: new Set(stuck ? stuck.split(" ") : []) }) : null), [forecast, at, due, width, stuck]);
  const on = new Set(lit);
  const title = (id: string) => plan.steps.find((s) => s.id === id)?.title ?? (plan.agents?.checks.find((c) => c.id === id) ? `${id} · ${checkWord(plan.agents.checks.find((c) => c.id === id)!.kind)}` : id);
  const bottom = l ? l.top + l.rows.length * l.rowH : 0;
  return (
    <div ref={box} className="wk-tlf">
      {l && (
        <svg className="wk-tl" width={l.w} height={l.h} viewBox={`0 0 ${l.w} ${l.h}`} role="img" aria-label={`Each step's estimate and what has happened${l.ready ? `; ${l.ready.label}` : ""}${l.due ? `; ${l.due.label}` : ""}`}>
          <defs><pattern id={hatch} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" className="hatch" /></pattern></defs>
          {l.due && <text className={`due${l.due.label.includes("late by") ? " late" : ""}`} x={l.due.edge === "before" ? l.left : l.w - 14} y={12} textAnchor={l.due.edge === "before" ? "start" : "end"}>{l.due.label}</text>}
          {l.ticks.map((t) => <g key={t.x}><line className="grid" x1={t.x} x2={t.x} y1={l.top - 6} y2={bottom} /><text className="tick" x={t.x} y={l.top - 10} textAnchor="middle">{t.label}</text></g>)}
          {l.rows.map((r) => {
            const name = r.kind === "check" ? title(r.id) : `${r.id} ${title(r.id)}`, max = Math.floor((l.left - 10) / 6.2);
            const a = forecast.rows.find((x) => x.id === r.id)?.actual ?? {};
            const tip = [`${name}: ${r.text}`, a.started && `started ${when(a.started)}`, a.done && `built ${when(a.done)}`, a.approved && `approved ${when(a.approved)}`, r.waits && "waits on your answer: its bar stops here"].filter(Boolean).join("\n");
            return (
              <g key={r.id} className={`${r.kind === "check" ? "chk-row" : ""}${on.has(r.id) ? " lit" : ""}`} tabIndex={0} onMouseEnter={() => onHover(r.id)} onMouseLeave={() => onHover(null)} onFocus={() => onHover(r.id)} onBlur={() => onHover(null)}>
                <title>{tip}</title>
                <rect className="row-bg" x={0} y={r.y} width={l.w} height={l.rowH} />
                <text className="rl" x={4} y={r.y + 16}>{name.length > max ? `${name.slice(0, max - 1)}…` : name}</text>
                {r.whisk && <><line className="whisk" x1={r.whisk.x1} x2={r.whisk.x2} y1={r.y + 12} y2={r.y + 12} /><line className="whisk" x1={r.whisk.x1} x2={r.whisk.x1} y1={r.y + 9} y2={r.y + 15} /><line className="whisk" x1={r.whisk.x2} x2={r.whisk.x2} y1={r.y + 9} y2={r.y + 15} /></>}
                {r.est && <rect className="est" x={r.est.x} y={r.y + 6} width={r.est.w} height={12} fill={`url(#${hatch})`} />}
                {r.act.map((b, i) => <rect key={i} className={`act ${b.cls}`} x={b.x} y={r.y + 6} width={b.w} height={12} />)}
                {r.waits && <text className="ml now" x={(r.act.at(-1)?.x ?? r.est?.x ?? l.left) + (r.act.at(-1)?.w ?? 0) + 6} y={r.y + 16}>waits on you</text>}
                {!r.placed && <text className="ml lite" x={l.left} y={r.y + 16}>waits on an answer from you</text>}
              </g>
            );
          })}
          {l.due?.x != null && <line className="mark dueline" x1={l.due.x} x2={l.due.x} y1={l.top - 6} y2={bottom} />}
          {l.now && <><line className="mark now" x1={l.now.x} x2={l.now.x} y1={l.top - 6} y2={bottom} /><text className="ml now" x={l.now.x + 3} y={l.top - 22}>{l.now.label}</text></>}
          {l.ready && <><line className="mark" x1={l.ready.x} x2={l.ready.x} y1={l.top - 4} y2={bottom + 4} /><text className="ml" x={l.ready.x + (l.ready.x > l.w * 0.6 ? -4 : 4)} y={bottom + 16} textAnchor={l.ready.x > l.w * 0.6 ? "end" : "start"}>{l.ready.label}</text></>}
          {l.merged && <><line className="mark lite" x1={l.merged.x} x2={l.merged.x} y1={l.top - 4} y2={bottom + 18} /><text className="ml lite" x={l.merged.x + (l.merged.x > l.w * 0.6 ? -4 : 4)} y={bottom + 30} textAnchor={l.merged.x > l.w * 0.6 ? "end" : "start"}>{l.merged.label}</text></>}
        </svg>
      )}
    </div>
  );
});
