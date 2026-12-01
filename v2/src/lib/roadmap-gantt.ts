// The PM's Workshop Gantt (gh#195 195-3, docs/pm-workshop.md §6.2, §7.3): one row per ticket under
// the epic, in the roadmap's order. Done tickets stay, green at their real dates (from the board, or
// the kept record once the board has dropped them), with what the approved roadmap planned for them;
// open ones carry their target dates and state; dropped ones and tickets the roadmap hasn't placed
// are listed, never hidden. Then the progress line, and where everything sits on the day axis.
// gh#450: a roadmap whose rows carry a phase draws them under phase bands, A first, the unphased last.
// Pure and client-safe; the day maths is the tracker's (timeline.ts).
import { addDays, barSpan, isWeekend, parseDay, weekStart, type Range } from "../../../src/components/pm/timeline.ts";
import type { NorthStar } from "../../../src/lib/northstar.ts";
import type { Claim } from "../../../src/lib/claims.ts";
import type { EpicLead } from "../../../src/lib/lead-start.ts";
import type { Finding, Verify } from "../../../src/lib/plan.ts";
import { diffRoadmap, phaseLabel, phasesOf, shift, workdays, type Day, type Kept, type Phase, type Roadmap, type RoadmapDiff, type RowEstimate } from "../../../src/lib/roadmap.ts";

/** A ticket under the epic as the board has it: actual dates are "" until they happen. */
export type GanttTicket = { key: string; title: string; url: string; statusCategory: string; actualStart: string; actualEnd: string; planStart: string; planEnd: string; blockedBy: string[] };
/** /api/roadmap/<EPIC>: what the PM's Workshop draws, read only. */
export type RoadmapData = {
  at: string; today: Day;
  epic: { key: string; title: string; dept: string; url: string; planStart: string; planEnd: string };
  roadmap: Roadmap | null; base: Roadmap | null; // the current revision, and the last approved one
  tickets: GanttTicket[]; kept: Kept;
  plans: Record<string, Verify | null>; // the tickets with a plan, and its dot while it waits on him
  verify: Verify | null; findings: Finding[];
  /** The epic's north star (gh#326): the current version, the approved one a proposal changes, and its mark while it waits on him. */
  northstar?: NorthStar | null; northstarBase?: NorthStar | null; northstarVerify?: Verify | null;
  /** Every task lead on the epic however it was started, and the claims held on it (gh#400). */
  leads?: EpicLead[]; claims?: Claim[];
};

export type GState = "done" | "doing" | "planned" | "blocked" | "unplanned" | "dropped";
export type GRow = {
  key: string; title: string; url: string; state: GState;
  start: Day | null; end: Day | null; // done: what happened; open: the target dates (or Jira's, unplanned)
  planned: { start: Day; end: Day } | null; // a done ticket: what the approved roadmap planned
  after: string[]; word: string; why?: string; est?: RowEstimate; jira?: NonNullable<Roadmap["jira"]>[string];
  dot: Verify | null; plan: boolean; // its own plan waits on him; it has a plan at all
  ghost?: { start: Day; end: Day }; // where the last approved revision had it (195-4): drawn dashed behind the new bar
  tag?: "new" | "moved";
  keys?: string[]; // the lower deck (gh#328): a change set's sub-task keys, listed at the right of its label in place of the row's own key
  ask?: Day; // the lower deck: the earliest Due date Legal set among its sub-tasks, a ◇ on the row
  phase?: Phase; // its roadmap row's phase (gh#450)
};
/** A phase band's head (gh#450): its phase (null: the unphased band), its tickets' span and count. */
export type GPhase = { phase: Phase | null; start: Day | null; end: Day | null; n: number };
export type GLine = { group: string; band?: GPhase } | GRow;
const isRow = (x: GLine): x is GRow => "key" in x;

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"], WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const fmt = (d: Day, wd = false) => { const t = new Date(parseDay(d)); return `${wd ? `${WD[t.getUTCDay()]} ` : ""}${t.getUTCDate()} ${MON[t.getUTCMonth()]}`; };
const early = (planned: Day, real: Day) => { const n = shift(planned, real); return n < 0 ? `${-n} d early` : n > 0 ? `${n} d late` : "on time"; };

/** What moved from the last approved revision (what Jira has) to the one on screen; null when that's the same revision, or none is approved (§5.2). */
export const diffOf = (d: Pick<RoadmapData, "roadmap" | "base">): RoadmapDiff | null => (d.roadmap && d.base && d.base.revision !== d.roadmap.revision ? diffRoadmap(d.base, d.roadmap) : null);
const by1 = (n: number) => `${n > 0 ? "+" : ""}${n} d`;

/** The Gantt's lines: "Done before this roadmap", the roadmap's own rows (done ones where they stood), dropped, then unplaced. */
export function ganttRows(d: RoadmapData): GLine[] {
  const by = new Map(d.tickets.map((t) => [t.key, t])), r = d.roadmap, base = d.base, diff = diffOf(d);
  const isDone = (k: string) => { const t = by.get(k); return t ? t.statusCategory === "done" : !!d.kept[k] && !d.kept[k].reopened; };
  const common = (k: string) => ({ key: k, title: by.get(k)?.title ?? d.kept[k]?.title ?? k, url: by.get(k)?.url ?? "", dot: d.plans[k] ?? null, plan: k in d.plans });
  const done = (k: string, after: string[] = []): GRow => {
    const t = by.get(k), kept = d.kept[k];
    const start = t?.actualStart || kept?.start || null, end = t?.actualEnd || kept?.end || null;
    const planned = kept?.planned ?? base?.rows.find((x) => x.key === k) ?? null;
    return { ...common(k), state: "done", start, end, planned: planned ? { start: planned.start, end: planned.end } : null, after, word: end && planned ? `done · ${early(planned.end, end)}` : "done" };
  };
  const unplanned = (t: GanttTicket): GRow => ({ ...common(t.key), state: t.statusCategory === "inprogress" ? "doing" : "unplanned", start: t.statusCategory === "inprogress" ? t.actualStart || t.planStart || null : t.planStart || null, end: t.planEnd || null, planned: null, after: t.blockedBy.filter((k) => by.has(k)), word: t.planEnd ? "Jira's dates · not on the roadmap" : "not planned yet" });
  const doneKeys = [...new Set([...d.tickets.filter((t) => t.statusCategory === "done").map((t) => t.key), ...Object.keys(d.kept).filter(isDone)])];

  if (!r) {
    const open = d.tickets.filter((t) => t.statusCategory !== "done");
    return [...(doneKeys.length ? [{ group: "Done" }, ...doneKeys.map((k) => done(k))] : []), ...(open.length ? [{ group: "Under the epic · no roadmap yet" }, ...open.map(unplanned)] : [])];
  }
  // The roadmap's order, with each done ticket the approved revision had placed back where it stood.
  const order = r.rows.map((x) => x.key);
  if (base) base.rows.forEach((x, i) => {
    if (order.includes(x.key) || !isDone(x.key)) return;
    const next = base.rows.slice(i + 1).find((y) => order.includes(y.key));
    order.splice(next ? order.indexOf(next.key) : order.length, 0, x.key);
  });
  // Done before this revision was drawn, but planned by an earlier one: at the head of the roadmap, in the order they started.
  order.unshift(...doneKeys.filter((k) => !order.includes(k) && d.kept[k]?.planned).sort((a, b) => d.kept[a].planned!.start.localeCompare(d.kept[b].planned!.start)));
  const rowOf = new Map(r.rows.map((x) => [x.key, x])), placed = new Set([...order, ...r.dropped.map((x) => x.key)]);
  const phaseOf = (k: string) => rowOf.get(k)?.phase ?? base?.rows.find((x) => x.key === k)?.phase;
  const road = order.map((k): GRow => {
    const x = rowOf.get(k), t = by.get(k);
    if (!x || isDone(k)) return done(k, x?.after ?? base?.rows.find((y) => y.key === k)?.after ?? []);
    const open = x.after.filter((a) => !isDone(a));
    const state: GState = t?.statusCategory === "inprogress" ? "doing" : x.start <= d.today && open.length ? "blocked" : "planned";
    const over = state === "doing" && x.end < d.today ? shift(x.end, d.today) : 0;
    const word = state === "blocked" ? `blocked by ${open.join(", ")}` : state === "doing" ? (over ? `${over} d over` : x.locked ? `in progress since ${fmt(x.locked)}` : "in progress") : x.set === "pm" ? "set by the PM" : "";
    // In progress, the bar starts where the work really did.
    // What moved since the last approved revision: a ghost at the old dates, and the shift said at the new bar (§5.3).
    const m = diff?.moved.find((y) => y.key === k), added = !!diff?.added.includes(k);
    const shifted = m ? (m.startDays && state !== "doing" ? (m.startDays === m.endDays ? by1(m.endDays) : `start ${by1(m.startDays)} · end ${by1(m.endDays)}`) : `end ${by1(m.endDays)}${state === "doing" ? " · start kept" : ""}`) : "";
    return { ...common(k), state, start: state === "doing" ? t?.actualStart || x.start : x.start, end: x.end, planned: null, after: x.after, word: added ? "new" : shifted ? [shifted, word].filter(Boolean).join(" · ") : word, why: x.why, est: x.est, jira: r.jira?.[k],
      ...(m ? { ghost: m.from, tag: "moved" as const } : added ? { tag: "new" as const } : {}) };
  }).map((g) => { const p = phaseOf(g.key); return p ? { ...g, phase: p } : g; });
  // Under their phases when any row has one: a head per band naming it and its tickets' span; else as it always was.
  const bands = phasesOf(road);
  const roadLines: GLine[] = bands.length ? bands.flatMap((b) => [{ group: phaseLabel(b.phase), band: { phase: b.phase, start: b.start, end: b.end, n: b.rows.length } }, ...b.rows]) : road;
  const before = doneKeys.filter((k) => !placed.has(k)).map((k) => done(k));
  const dropped = r.dropped.filter((x) => by.has(x.key) && !isDone(x.key)).map((x): GRow => {
    const was = diff?.dropped.some((y) => y.key === x.key) ? base?.rows.find((y) => y.key === x.key) : undefined;
    return { ...common(x.key), state: "dropped", start: null, end: null, planned: null, after: [], word: `dropped: “${x.because}”`, ...(was ? { ghost: { start: was.start, end: was.end } } : {}) };
  });
  const outside = d.tickets.filter((t) => t.statusCategory !== "done" && !placed.has(t.key)).map(unplanned);
  return [
    ...(before.length ? [{ group: "Done before this roadmap" }, ...before] : []),
    { group: `The roadmap · r${r.revision} ${r.status}` }, ...roadLines,
    ...(dropped.length ? [{ group: "Dropped" }, ...dropped] : []),
    ...(outside.length ? [{ group: "Under the epic, not on the roadmap" }, ...outside] : []),
  ];
}

export type Progress = { done: number; doing: number; total: number; finish: Day | null; due: Day | null; count: string; verdict: string; late: boolean };

/** The line under the header (§6.2): every ticket once, dropped ones not counted; the finish against the window's due date. */
export function progressOf(d: RoadmapData, lines: GLine[]): Progress {
  const rows = lines.filter(isRow).filter((x) => x.state !== "dropped");
  const done = rows.filter((x) => x.state === "done").length, doing = rows.filter((x) => x.state === "doing").length;
  const due = d.roadmap?.window.due ?? (d.epic.planEnd || null);
  const open = d.roadmap ? d.roadmap.rows.filter((x) => !rows.some((y) => y.key === x.key && y.state === "done")) : [];
  const finish = open.length ? open.reduce((a, x) => (x.end > a ? x.end : a), open[0].end) : null;
  const count = `${done} of ${rows.length} done · ${doing} in progress`;
  if (rows.length && done === rows.length) {
    const last = rows.reduce((a, x) => (x.end && x.end > a ? x.end : a), "");
    return { done, doing, total: rows.length, finish: last || null, due, count, verdict: last ? `finished ${fmt(last)}${due ? (last <= due ? `, on time for ${fmt(due)}` : `, ${shift(due, last)} working days after ${fmt(due)}`) : ""}` : "all done", late: !!(due && last && last > due) };
  }
  if (!d.roadmap) return { done, doing, total: rows.length, finish: null, due, count, verdict: due ? `due ${fmt(due, true)} · no roadmap yet` : "no roadmap yet", late: false };
  if (!finish) return { done, doing, total: rows.length, finish, due, count, verdict: "nothing left to place", late: false };
  if (!due) return { done, doing, total: rows.length, finish, due, count, verdict: `finishing ${fmt(finish)} · no due date`, late: false };
  const n = shift(due, finish);
  return { done, doing, total: rows.length, finish, due, count, verdict: n <= 0 ? `on track for ${fmt(due, true)}` : `${n} working day${n === 1 ? "" : "s"} late for ${fmt(due)}`, late: n > 0 };
}

// ── the drawing ──────────────────────────────────────────────────────────────
export type GBar = { x: number; w: number; cls: "done" | "plan" | "est" | "work" | "over" | "blocked" | "jira" | "ghost" };
export type GLaid = {
  w: number; h: number; range: Range;
  days: { x: number; w: number }[]; // the weekends, shaded
  ticks: { x: number; label: string }[]; // each Monday
  lines: { y: number; h: number; row: GRow | null; bars: GBar[]; labelX: number; ask: number | null }[];
  arrows: { from: string; to: string; d: string }[];
  today: { x: number; label: string };
  due: { x: number; label: string } | null;
  was: { x: number; label: string } | null; // the due date the last approved revision had, when it moved
  frame: { x1: number; x2: number; label: string } | null; // the lower deck (gh#328): the PM's row for the ticket, its first day's left edge to its last day's right
  finish: { x: number; label: string } | null; // the lower deck: all PRs ready
  /** Phase bands (gh#450): from a head's top to its last row's foot, its span a dimension line on the head (x1, x2 null with no dates). */
  bands: { y: number; h: number; headH: number; x1: number | null; x2: number | null; label: string; none: boolean }[];
};

/** Where everything sits on a track `width` px wide: a Monday-to-Sunday window round the work, today and the due date. */
/** `pending` (the Director's Workshop, gh#260): a row with no bar yet still shows what it waits on, at today on its row. */
/** `frame` and `finish` (the task lead's lower deck, gh#328): the PM's row for the ticket, and the day every PR is ready, both on the axis. */
export function layoutGantt(lines: GLine[], o: { width: number; today: Day; due: Day | null; wasDue?: Day | null; rowH: number; groupH: number; top?: number; pending?: boolean; frame?: { start: Day; end: Day } | null; finish?: Day | null }): GLaid {
  const top = o.top ?? 26, rows = lines.filter(isRow), dates = [...rows.flatMap((x) => [x.start, x.end, x.planned?.start, x.planned?.end, x.ghost?.start, x.ghost?.end, x.ask]), o.frame?.start, o.frame?.end, o.finish].filter((x): x is Day => !!x);
  const first = [o.today, ...dates].reduce((a, x) => (x < a ? x : a)), last = [o.today, ...dates].reduce((a, x) => (x > a ? x : a));
  // The due date joins the axis unless it would squash the work into a sliver (within twice the work's own span).
  const dueIn = !!o.due && parseDay(o.due) - parseDay(first) <= 2 * Math.max(parseDay(last) - parseDay(first), 21 * 86_400_000);
  const from = weekStart(parseDay(first)), to = addDays(weekStart(parseDay(dueIn && o.due! > last ? o.due! : last)), 7);
  const n = Math.round((to - from) / 86_400_000), range: Range = { scale: "day", from, to, cols: Array.from({ length: n }, (_, i) => addDays(from, i)) };
  const W = Math.max(1, o.width), dx = W / n;
  const at = (day: Day) => ((parseDay(day) - from) / (to - from)) * W;
  const span = (s: Day, e: Day, cls: GBar["cls"]): GBar => { const b = barSpan({ start: s, end: e }, range); return { x: b.left * W, w: Math.max(2, b.width * W), cls }; };
  let y = top;
  const laid = lines.map((x) => {
    if (!isRow(x)) { const l = { y, h: o.groupH, row: null, bars: [], labelX: 0, ask: null }; y += o.groupH; return l; }
    const bars: GBar[] = x.ghost ? [span(x.ghost.start, x.ghost.end, "ghost")] : [];
    if (x.state === "done" && x.start && x.end) { if (x.planned) bars.push(span(x.planned.start, x.planned.end, "plan")); bars.push(span(x.start, x.end, "done")); }
    else if ((x.state === "planned" || x.state === "blocked") && x.start && x.end) { bars.push(span(x.start, x.end, "est")); if (x.state === "blocked") bars.push(span(x.start, x.end, "blocked")); }
    else if (x.state === "doing" && x.start) {
      const end = x.end ?? o.today;
      if (x.end) bars.push(span(x.start, x.end, "est"));
      bars.push(span(x.start, o.today < end ? o.today : end, "work"));
      if (x.end && x.end < o.today) bars.push(span(addDaysIso(x.end, 1), o.today, "over"));
    } else if (x.state === "unplanned" && x.start && x.end) bars.push(span(x.start, x.end, "jira"));
    const ask = x.ask ? at(addDaysIso(x.ask, 1)) : null;
    const l = { y, h: o.rowH, row: x, bars, labelX: Math.max(bars.length ? Math.max(...bars.map((b) => b.x + b.w)) + 5 : 4, ask === null ? 0 : ask + 9), ask };
    y += o.rowH;
    return l;
  });
  // Each band runs from its head to the next group's head (or the last line).
  const bands = lines.flatMap((x, i) => {
    if (isRow(x) || !x.band) return [];
    const j = lines.findIndex((y, k) => k > i && !isRow(y)), last = laid[(j < 0 ? lines.length : j) - 1], b = x.band;
    const n = b.start && b.end ? workdays(b.start, b.end) : 0;
    return [{ y: laid[i].y, h: last.y + last.h - laid[i].y, headH: laid[i].h, x1: b.start ? at(b.start) : null, x2: b.end ? at(addDaysIso(b.end, 1)) : null,
      label: b.start && b.end ? `${fmt(b.start)} – ${fmt(b.end)} · ${n} d` : "no dates", none: !b.phase }];
  });
  const days = range.cols.filter(isWeekend).map((t) => ({ x: ((t - from) / (to - from)) * W, w: dx }));
  // A tick each Monday, or every second or fourth one when the weeks are too narrow for their labels.
  const every = Math.max(1, 2 ** Math.ceil(Math.log2(Math.max(1, 48 / (7 * dx)))));
  const ticks = range.cols.filter((t) => new Date(t).getUTCDay() === 1).filter((_, i) => i % every === 0).map((t) => ({ x: ((t - from) / (to - from)) * W, label: fmt(new Date(t).toISOString().slice(0, 10)) }));
  // What a row waits on: from the end of that bar to the start of this one, an elbow.
  const end = new Map(laid.filter((l) => l.row).map((l) => [l.row!.key, l]));
  const barred = (l: (typeof laid)[number]) => !!(l.row?.start && l.bars.length);
  const now = at(o.today) + dx / 2;
  const arrows = laid.flatMap((l) => (l.row && (barred(l) || o.pending) ? l.row.after.flatMap((a) => {
    const p = end.get(a);
    const from = p?.row?.end && p.bars.length ? at(addDaysIso(p.row.end, 1)) : o.pending && p?.row ? now : null;
    if (from === null || !p) return [];
    const x1 = from, y1 = p.y + p.h / 2, x2 = barred(l) ? at(l.row!.start!) : Math.max(now, x1) + 14, y2 = l.y + l.h / 2, mx = Math.min(x1 + 6, Math.max(x1 + 3, x2 - 3));
    return [{ from: a, to: l.row!.key, d: `M${r1(x1)},${r1(y1)} H${r1(mx)} V${r1(y2)} H${r1(x2 - 1)}` }];
  }) : []));
  return {
    w: W, h: y + 22, range, days, ticks, lines: laid, arrows, bands,
    today: { x: at(o.today) + dx / 2, label: `today ${fmt(o.today)}` },
    due: o.due && dueIn ? { x: at(addDaysIso(o.due, 1)), label: `due ${fmt(o.due, true)}` } : null,
    frame: o.frame ? { x1: at(o.frame.start), x2: at(addDaysIso(o.frame.end, 1)), label: `${fmt(o.frame.start)} → ${fmt(o.frame.end)}` } : null,
    finish: o.finish ? { x: at(addDaysIso(o.finish, 1)), label: `all PRs ready ${fmt(o.finish, true)}` } : null,
    was: o.wasDue && o.wasDue !== o.due && o.wasDue >= new Date(from).toISOString().slice(0, 10) && o.wasDue < new Date(to).toISOString().slice(0, 10) ? { x: at(addDaysIso(o.wasDue, 1)), label: `was due ${fmt(o.wasDue)}` } : null,
  };
}
const r1 = (n: number) => Math.round(n * 10) / 10;
const addDaysIso = (d: Day, n: number): Day => new Date(addDays(parseDay(d), n)).toISOString().slice(0, 10);

/** The line under the progress line when a revision differs from the approved one: what Approve would move in Jira, and his words. */
export function movedLine(d: RoadmapData): string | null {
  const diff = diffOf(d);
  if (!diff || !d.base) return null;
  const parts = [diff.moved.length && `${diff.moved.length} moved`, diff.added.length && `${diff.added.length} added`, diff.dropped.length && `${diff.dropped.length} dropped`,
    diff.window && `due ${diff.window.from ? fmt(diff.window.from) : "none"} → ${diff.window.to ? fmt(diff.window.to) : "none"}`].filter(Boolean);
  const because = d.roadmap?.changes.filter((c) => c.revision >= d.base!.revision).at(-1);
  return `vs r${d.base.revision}: ${parts.length ? parts.join(" · ") : "no dates moved"}${because ? ` · because “${because.because ?? because.note}”` : ""}`;
}

/** The tree (§7.4): the Gantt's rows as #174's step boxes, done ones green leaves; edges only between tickets on it. */
export type TreeStep = { id: string; title: string; subtask: null; depends_on: string[]; box: { state: "waiting" | "ready" | "building" | "done" | "stuck"; word: string } };
/** `from`: where a box's done and in-progress come from (gh#399): Jira's status, or GitHub's for a gh#N epic, never the agents'. */
export function treeSteps(lines: GLine[], from: "Jira" | "GitHub" = "Jira"): TreeStep[] {
  const rows = lines.filter(isRow).filter((x) => x.state !== "dropped"), on = new Set(rows.map((x) => x.key)), done = new Set(rows.filter((x) => x.state === "done").map((x) => x.key));
  return rows.map((x) => {
    const open = x.after.filter((a) => on.has(a) && !done.has(a));
    const box: TreeStep["box"] = x.state === "done" ? { state: "done", word: `${from}: ${x.end ? `done ${fmt(x.end)}` : "done"}` }
      : x.state === "doing" ? { state: "building", word: `${from}: in progress` }
      : x.state === "blocked" ? { state: "stuck", word: x.word }
      : open.length ? { state: "waiting", word: `after ${open.map((a) => a.replace(/^[A-Z]+-/, "")).join(", ")}` } : { state: "ready", word: "can start" };
    if (x.tag === "new") box.word = `new · ${box.word}`;
    else if (x.tag === "moved") box.word = `Δ ${box.word}`;
    return { id: x.key, title: x.title, subtask: null, depends_on: x.after.filter((a) => on.has(a)), box };
  });
}
