"use client";
// The Gantt tab: a department's tickets as a readable list, each with its name, its owner,
// how many sub-tasks are done, and its bar on one shared timeline, with today marked. The
// ticket you picked on the map is highlighted and scrolled into view; clicking a row picks
// that manager on the map. Built for the sidebar's width: names on the left, bars on the
// right, nothing that needs a wide screen.
import { useEffect, useMemo, useRef } from "react";
import type { DeptGantt, GanttRow, Seat } from "@v2/lib/flow";
import { rowVerify } from "@v2/lib/flow-parse";
import { progressParts } from "@/lib/built";
import { VerifyMark } from "./verify-mark";
import { deptColor, deptName } from "@v2/lib/depts";
import { colorsFor, initials, personColor } from "@v2/lib/people";

const DAY = 86_400_000;
const dayMs = (d: string) => Date.parse(d.slice(0, 10) + "T00:00:00Z");
const fmt = (d: string) => new Date(dayMs(d)).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const short = (ms: number) => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

// The one line that says where a ticket stands in time, in words.
export function timing(r: GanttRow, today: string): string {
  if (r.done) return `Done${r.end ? ` ${fmt(r.end)}` : ""}`;
  if (!r.end) return r.start ? `Started ${fmt(r.start)} · no due date` : "Not scheduled";
  const d = Math.round((dayMs(r.end) - dayMs(today)) / DAY);
  if (d < 0) return `${-d} day${d === -1 ? "" : "s"} late · was due ${fmt(r.end)}`;
  if (d === 0) return "Due today";
  if (d === 1) return "Due tomorrow";
  return `Due ${fmt(r.end)} · ${d} days`;
}

// focusKey is a ticket key, or a project seat id (proj:…): a project lights up every row in it.
// seats: the map's, so a row whose task lead has a plan to verify shows the mark before its key (gh#207).
export function GanttTab({ gantts, seats, dept, focusKey, onDept, onPick }: { gantts: DeptGantt[]; seats?: Map<string, Seat>; dept: string; focusKey: string | null; onDept: (d: string) => void; onPick: (seat: string) => void }) {
  const g = gantts.find((x) => x.dept === dept) ?? gantts[0];
  // The same colours as the map's cards: everyone's, across every department, most tickets first.
  const colors = useMemo(() => colorsFor(gantts.flatMap((x) => x.rows.filter((r) => !r.done).map((r) => r.owner))), [gantts]);
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (!list.current) return;
    // A department with no picked ticket starts at the top; a picked ticket is centred.
    const sel = focusKey?.startsWith("proj:") ? `[data-project="${CSS.escape(focusKey)}"]` : focusKey ? `[data-key="${CSS.escape(focusKey)}"]` : null;
    if (!sel || !list.current.querySelector(sel)) { list.current.scrollTo({ top: 0 }); return; }
    // Scroll the list itself (scrollIntoView would also nudge the page and the map's
    // sidebar, hiding the first rows under the header).
    const el = list.current.querySelector<HTMLElement>(sel);
    if (el) list.current.scrollTo({ top: Math.max(0, el.offsetTop - list.current.clientHeight / 2 + el.offsetHeight / 2), behavior: "smooth" });
  }, [focusKey, dept]);
  // The timeline: weeks across the window; today as a line. The bars share one scale, so
  // what's left of today is the past and what's right is still to come.
  const scale = useMemo(() => {
    if (!g) return null;
    const from = dayMs(g.from), to = dayMs(g.to), span = to - from;
    const weeks: number[] = [];
    for (let d = from; d <= to; d += DAY) if (new Date(d).getUTCDay() === 1) weeks.push(d);
    const clamp = (ms: number) => Math.max(from, Math.min(to, ms));
    const x = (d: string | number) => `${((clamp(typeof d === "number" ? d : dayMs(d)) - from) / span) * 100}%`;
    const w = (a: string, b: string) => `${Math.max(1, ((clamp(dayMs(b) + DAY) - clamp(dayMs(a))) / span) * 100)}%`;
    // A label every week when the window is short, every other week when it's long.
    const every = Math.max(1, Math.ceil(weeks.length / 2));
    const labels = weeks.filter((_, i) => i % every === 0);
    return { from, to, span, weeks, labels, x, w };
  }, [g]);
  if (!g || !scale) return <div className="fm-side-h"><h2>Gantt</h2><p className="quiet">No department boards loaded.</p></div>;
  const open = g.rows.filter((r) => !r.done), done = g.rows.filter((r) => r.done);
  const late = open.filter((r) => r.lateDays > 0).length;
  const week = open.filter((r) => r.end && dayMs(r.end) >= dayMs(g.today) && dayMs(r.end) < dayMs(g.today) + 7 * DAY).length;
  return (
    <div className="gt" style={{ "--c": deptColor(g.dept) ?? "var(--ink)" } as React.CSSProperties}>
      <div className="gt-h">
        <div className="gt-depts" role="tablist" aria-label="Department">
          {gantts.map((x) => <button key={x.dept} type="button" role="tab" aria-selected={x.dept === g.dept} className={x.dept === g.dept ? "on" : ""} style={{ "--c": deptColor(x.dept) } as React.CSSProperties} onClick={() => onDept(x.dept)}><i />{deptName(x.dept)}</button>)}
        </div>
        <p className="gt-sum"><b>{open.length} open</b>{late ? <> · <b className="gt-late">{late} late</b></> : null}{week ? ` · ${week} due this week` : ""}{done.length ? ` · ${done.length} done lately` : ""}</p>
      </div>
      <div className="gt-axis">
        <div className="gt-axis-pad" />
        <div className="gt-axis-bars">
          {scale.labels.filter((d) => Math.abs(d - dayMs(g.today)) > 9 * DAY).map((d) => <span key={d} style={{ left: scale.x(d) }}>{short(d)}</span>)}
          <i className="gt-today-mark" style={{ left: scale.x(dayMs(g.today) + DAY / 2) }}>today · {short(dayMs(g.today))}</i>
        </div>
      </div>
      <ol className="gt-rows" ref={list}>
        {g.rows.map((r, i) => {
          const me = r.key === focusKey || r.project === focusKey;
          const sep = i === open.length && done.length > 0;
          const v = seats ? rowVerify(r, seats) : null;
          return (
            <li key={r.key} data-key={r.key} data-project={r.project} className={`gt-row${me ? " me" : ""}${r.done ? " done" : ""}${r.lateDays > 0 ? " late" : ""}`} onClick={() => r.seat && onPick(r.seat)}>
              {sep && <div className="gt-sep">Finished in the last two weeks</div>}
              <div className="gt-name">
                <b>{r.owner ? <i className="fm-who s" style={{ "--who": personColor(r.owner, colors) } as React.CSSProperties} title={`${r.owner}'s ticket`}>{initials(r.owner)}</i> : <i className="fm-who s none" title="No one owns this ticket in Jira yet">?</i>}{r.title}</b>
                {v && <VerifyMark v={v} compact />}
                <span>{r.key}{r.owner ? ` · ${r.owner.split(" ")[0]}` : " · unassigned"}{r.subtasks.total ? (() => { const w = progressParts(r.subtasks); return <> · {w.built}{w.jira && <em className="gt-jira"> · {w.jira}</em>}</>; })() : null}</span>
                <em>{timing(r, g.today)}</em>
              </div>
              <div className="gt-track">
                {scale.weeks.map((d) => <i key={d} className="gt-tick" style={{ left: scale.x(d) }} />)}
                <i className="gt-today" style={{ left: scale.x(dayMs(g.today) + DAY / 2) }} />
                {r.start && r.end
                  ? <span className={`gt-bar${dayMs(r.start) < scale.from ? " clip" : ""}`} style={{ left: scale.x(r.start), width: scale.w(r.start, r.end) }} title={`${fmt(r.start)} → ${fmt(r.end)}`} />
                  : <span className="gt-nobar">{r.start ? "no end date" : "unscheduled"}</span>}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
