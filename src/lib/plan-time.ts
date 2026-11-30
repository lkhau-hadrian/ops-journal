// The plan's timeline (gh#193, docs/ticket-workshop.md §4): how long each step will take, from how
// long similar steps took (the #81 scoreboard's rows), laid out the way the scheduler will run them,
// against the Jira due date. Nothing is guessed that history can say, and what history can't say is
// labelled so: unknown is not zero.
//
//   estimate   a step's hours to approved: the median of similar rows (same size and repo, then
//              same size, then all), p25…p75 as the whisker; with fewer than 5, a fixed fallback
//   ticketEstimate  a whole ticket (gh#195, docs/pm-workshop.md §3.2), in working days: its plan's
//              forecast when it has one, else how long the department's past tickets of its size took
//   forecast   the schedule simulated: critical path first, the plan's cap, one Reviewer (reviews
//              never overlap), checks beside it (no slot), real times where a step has them; the
//              PRs-ready mark, the merged mark at Lannon's usual pace, and the time to the due date
//
// Hours are wall clock: agents keep no office hours. Times out are ms since the epoch. Client-safe.
import type { Item } from "./build-loop.ts";
import { agentsOf, checkWord, type CheckId } from "./plan-agents.ts";
import { tailDepth, type Finding, type Plan, type PlanStep, type StepId } from "./plan.ts";
import { workdays, type Day } from "./roadmap.ts";

const H = 3_600_000;
/** Fewer rows than this and the estimate widens its pool (then falls back). */
export const MIN_ROWS = 5;
/** With no history at all: hours to approved by size (§4.2). */
export const FALLBACK: Record<"S" | "M" | "L", number> = { S: 1, M: 2, L: 4 };
/** Without its own review history, the review part is this share of the bar. */
const REVIEW_SHARE = 0.25;

type Size = "S" | "M" | "L";
/** One finished item from the scoreboard (rowOf) as the timeline needs it; hours, null when not measured. */
export type PoolRow = { repo: string | null; est: Size | null; lines: number | null; ready: number | null; review: number | null; lannon: number | null };
export type CheckRow = { kind: string; hours: number };
/** What has happened to a step so far: started, the Builder's first done, the Reviewer's approval; asking = a must-ask question is open on it. */
export type Actual = { started?: string; done?: string; approved?: string; asking?: boolean };

/** A row's size class: the Planner's estimate, else its PR's net lines; neither, no class. */
export const sizeClass = (r: Pick<PoolRow, "est" | "lines">): Size | null => r.est ?? (r.lines === null ? null : r.lines <= 150 ? "S" : r.lines <= 400 ? "M" : "L");

function quantile(xs: number[], q: number): number {
  const s = [...xs].sort((a, b) => a - b), i = (s.length - 1) * q, lo = Math.floor(i);
  return s[lo] + (s[Math.ceil(i)] - s[lo]) * (i - lo);
}
const round1 = (h: number) => Math.round(h * 10) / 10;

export type Estimate = { hours: number; p25: number; p75: number; review: number; n: number; text: string; history: boolean };

/**
 * A step's estimate to approved (§4.2): widen until there are MIN_ROWS similar rows, else the fixed
 * fallback. A sub-task with no size (`est` null) starts at its repo, then every row; its fallback is M's.
 */
export function estimate(s: { size: { est: Size | null } }, pool: PoolRow[], repo: string | null): Estimate {
  const rows = pool.filter((r) => r.ready !== null);
  const est = s.size.est;
  const tiers: { rows: PoolRow[]; what: string }[] = est ? [
    { rows: rows.filter((r) => sizeClass(r) === est && !!repo && r.repo === repo), what: `${est} steps in ${repo}` },
    { rows: rows.filter((r) => sizeClass(r) === est), what: `${est} steps` },
    { rows, what: "steps of any size" },
  ] : [
    { rows: rows.filter((r) => !!repo && r.repo === repo), what: `items in ${repo}` },
    { rows, what: "items of any size" },
  ];
  const t = tiers.find((x) => x.rows.length >= MIN_ROWS);
  if (!t) {
    const h = FALLBACK[est ?? "M"];
    return { hours: h, p25: h * 0.5, p75: h * 2, review: h * REVIEW_SHARE, n: 0, text: est ? `no history: ${est} is ${h}h` : `no history: an item is ${h}h`, history: false };
  }
  const ready = t.rows.map((r) => r.ready!), reviews = t.rows.flatMap((r) => (r.review === null ? [] : [r.review]));
  const hours = quantile(ready, 0.5), p25 = quantile(ready, 0.25), p75 = quantile(ready, 0.75);
  const review = Math.min(hours, reviews.length ? quantile(reviews, 0.5) : hours * REVIEW_SHARE);
  return { hours, p25, p75, review, n: t.rows.length, history: true, text: `median of ${t.rows.length} ${t.what}, ${round1(hours)}h (p25 ${round1(p25)} · p75 ${round1(p75)})` };
}

/** A step's times from its loop item: started, the first done (scoreboard firstDone), the first approval. */
export const actualOf = (i: Item, doneAt: string | null): Actual => ({
  ...(i.started ? { started: i.started } : {}), ...(doneAt ? { done: doneAt } : {}),
  ...(i.rounds.find((r) => r.verdict === "approved") ? { approved: i.rounds.find((r) => r.verdict === "approved")!.at } : {}),
  ...(i.ask?.mustAsk && i.state === "building" ? { asking: true } : {}),
});

export type Row = {
  id: StepId | CheckId;
  kind: "step" | "check";
  lane: number | null; // the Builder slot it builds in; a check has none
  start: number | null; // null: it can't be placed (it waits on a must-ask answer, through what it waits on)
  built: number | null; // the Builder's done: its review starts after this
  end: number | null; // approved by the Reviewer (a check: passed)
  whisker: [number, number] | null; // start + p25 … start + p75, while it's still an estimate
  actual: Actual;
  waits: boolean; // a must-ask question is open on it: its bar stops here
  text: string; // where its numbers came from
};
export type Forecast = { rows: Row[]; lanes: Record<StepId, number>; ready: number | null; merged: number | null; due: { at: number; spare: number | null } | null; mergedAt?: Record<StepId, number> }; // mergedAt: each step's merged mark, when his pace is known

/** Bookings on the one Reviewer: the first gap from `from` long enough for `len`. */
function book(desk: [number, number][], from: number, len: number): number {
  let t = from;
  for (const [a, b] of [...desk].sort((x, y) => x[0] - y[0])) if (t + len > a && t < b) t = b;
  desk.push([t, t + len]);
  return t;
}

/**
 * The plan's schedule from `now` (an unapproved plan: "if approved now"). Steps already started keep
 * their real times; the rest are placed in the scheduler's order (longest chain ahead first, then plan
 * order) in the first Builder slot free once what they wait on is approved, and its blocking checks passed.
 */
export function forecast(
  p: Pick<Plan, "steps" | "agents"> & { key?: string },
  o: { now: string; pool: PoolRow[]; repo: string | null; actual?: Record<StepId, Actual>; checkPool?: CheckRow[]; due?: string | null },
): Forecast {
  const now = Date.parse(o.now), act = o.actual ?? {}, orch = agentsOf(p);
  // In ms from here on; the whisker's p25 and p75 stay in hours.
  const est = new Map(p.steps.map((s) => { const e = estimate(s, o.pool, o.repo); return [s.id, { ...e, hours: e.hours * H, review: e.review * H }]; }));
  const ms = (iso?: string) => (iso ? Date.parse(iso) : null);
  const desk: [number, number][] = [], free = Array<number>(orch.cap).fill(-Infinity);
  const rows = new Map<string, Row>(), lanes: Record<StepId, number> = {};
  const slot = (at: number) => { const i = free.findIndex((f) => f <= at); return i >= 0 ? i : free.indexOf(Math.min(...free)); };

  // One step placed: its build, then its review on the desk (or what's real), then its end.
  const place = (s: PlanStep, start: number, lane: number) => {
    const e = est.get(s.id)!, a = act[s.id] ?? {}, build = e.hours - e.review;
    const done = ms(a.done), ok = ms(a.approved);
    let built: number | null = done ?? Math.max(start + build, a.started ? now : start + build);
    let end: number | null = ok;
    if (a.asking && !ok) { built = null; end = null; }
    else if (end === null) end = book(desk, Math.max(built!, done ? now : built!), e.review) + e.review;
    if (ok && done) desk.push([done, ok]);
    free[lane] = end ?? Infinity;
    lanes[s.id] = lane + 1;
    rows.set(s.id, { id: s.id, kind: "step", lane: lane + 1, start, built, end, whisker: ok ? null : [start + e.p25 * H, start + e.p75 * H], actual: a, waits: !!a.asking && !ok, text: e.text });
  };

  // Checks: once their step is approved, beside the Reviewer; a blocking one holds what waits on its step.
  const checkHours = (kind: string, after: StepId) => {
    const hist = (o.checkPool ?? []).filter((c) => c.kind === kind).map((c) => c.hours);
    return hist.length >= MIN_ROWS ? { h: quantile(hist, 0.5) * H, text: `median of ${hist.length} past ${checkWord(kind)}s` } : { h: 2 * est.get(after)!.review, text: "no history yet: twice its step's review" };
  };
  const placeChecks = (s: StepId) => {
    for (const c of orch.checks.filter((x) => x.after === s)) {
      const after = rows.get(s)!, k = checkHours(c.kind, s);
      rows.set(c.id, { id: c.id, kind: "check", lane: null, start: after.end, built: null, end: after.end === null ? null : Math.max(after.end, now) + k.h, whisker: null, actual: {}, waits: false, text: k.text });
    }
  };
  // When a step may start: everything it waits on approved, and each blocking check on those passed.
  const release = (s: PlanStep): number | null => {
    let t = now;
    for (const d of s.depends_on) {
      const r = rows.get(d);
      if (!r || r.end === null) return null;
      t = Math.max(t, r.end, ...orch.checks.filter((c) => c.after === d && c.blocks).map((c) => rows.get(c.id)?.end ?? Infinity));
    }
    return t;
  };

  // Started steps first, at their real starts, then the rest in the scheduler's order.
  for (const s of [...p.steps].filter((x) => act[x.id]?.started).sort((a, b) => Date.parse(act[a.id].started!) - Date.parse(act[b.id].started!))) {
    const at = Date.parse(act[s.id].started!);
    place(s, at, slot(at));
  }
  const depth = tailDepth(p.steps), order = new Map(p.steps.map((s, n) => [s.id, n]));
  let left = p.steps.filter((s) => !rows.has(s.id)).sort((a, b) => depth.get(b.id)! - depth.get(a.id)! || order.get(a.id)! - order.get(b.id)!);
  for (const s of p.steps.filter((x) => rows.has(x.id))) placeChecks(s.id);
  while (left.length) {
    const can = left.map((s) => ({ s, r: release(s) })).filter((x): x is { s: PlanStep; r: number } => x.r !== null && Number.isFinite(x.r));
    if (!can.length) break;
    // The step that can start soonest in a free slot; ties keep the scheduler's order.
    const pick = can.map((x) => ({ ...x, at: Math.max(x.r, Math.min(...free.map((f) => Math.max(f, x.r)))) })).reduce((a, b) => (b.at < a.at ? b : a));
    place(pick.s, pick.at, slot(pick.at));
    placeChecks(pick.s.id);
    left = left.filter((s) => s !== pick.s);
  }
  for (const s of left) rows.set(s.id, { id: s.id, kind: "step", lane: null, start: null, built: null, end: null, whisker: null, actual: act[s.id] ?? {}, waits: false, text: "waits on an answer from you, through what it waits on" });

  const all = [...rows.values()], placed = p.steps.every((s) => rows.get(s.id)?.end != null) && all.every((r) => r.end !== null);
  const ready = placed && all.length ? Math.max(...all.map((r) => r.end!)) : null;
  // Merged at his usual pace: each PR opens once what it's built on has merged (stacking order).
  const lannon = o.pool.flatMap((r) => (r.lannon === null ? [] : [r.lannon]));
  let merged: number | null = null, mergedAt: Record<StepId, number> | undefined;
  if (ready !== null && lannon.length >= MIN_ROWS) {
    const pace = quantile(lannon, 0.5) * H, m = new Map<StepId, number>();
    const mergeOf = (s: PlanStep): number => m.get(s.id) ?? (m.set(s.id, Math.max(rows.get(s.id)!.end!, ...s.depends_on.map((d) => mergeOf(p.steps.find((x) => x.id === d)!))) + pace), m.get(s.id)!);
    merged = Math.max(...p.steps.map(mergeOf));
    mergedAt = Object.fromEntries(m);
  }
  const due = o.due ? Date.parse(o.due) : NaN;
  return { rows: p.steps.flatMap((s) => [rows.get(s.id)!, ...orch.checks.filter((c) => c.after === s.id).flatMap((c) => (rows.has(c.id) ? [rows.get(c.id)!] : []))]), lanes, ready, merged, due: Number.isFinite(due) ? { at: due, spare: ready === null ? null : due - ready } : null, ...(mergedAt ? { mergedAt } : {}) };
}

/** A time as Lannon reads it: Pacific, "Fri 4 Dec 18:00". */
export const when = (t: number) => new Date(t).toLocaleString("en-GB", { timeZone: "America/Los_Angeles", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).replace(",", "");
/** The time to spare, or how late, in words: "1 day 4 h to spare", "late by 6 h". */
export function spareWords(ms: number): string {
  const h = Math.round(Math.abs(ms) / H), d = Math.floor(h / 24), r = h % 24;
  const t = d ? `${d} day${d === 1 ? "" : "s"}${r ? ` ${r} h` : ""}` : `${h} h`;
  return ms >= 0 ? `${t} to spare` : `late by ${t}`;
}

/** O-LATE (§3.4): a warning, never a refusal, when PRs ready falls after the due date. */
export function lateFinding(f: Pick<Forecast, "ready" | "due">): Finding | null {
  if (f.ready === null || !f.due || f.ready <= f.due.at) return null;
  return { rule: "O-LATE", level: "warn", text: `PRs ready ${when(f.ready)}, after the due date (${when(f.due.at).replace(/ \d\d:\d\d$/, "")})` };
}

/** A done ticket as the ticket rule's pool: its department, epic, sub-task count, and working days from start to Done. */
export type TicketRow = { dept: string; epic: string; subtasks: number; days: number };
export type TicketEstimate = { days: number; p25: number; p75: number; n: number; text: string; from: "plan" | "tickets" | "fallback"; history: boolean };
/** With no plan and no history (§3.2's last rung). */
export const TICKET_FALLBACK = { days: 5, p25: 3, p75: 10 };

/** The board's done tickets with a real start and end (a Task fits), as the pool; unmeasured ones are left out, never 0. */
export function ticketPool(tasks: { statusCategory: string; actualStart: string; actualEnd: string; epic?: string; children: number }[], dept: string): TicketRow[] {
  return tasks.filter((t) => t.statusCategory === "done" && t.actualStart && t.actualEnd && t.actualEnd >= t.actualStart)
    .map((t) => ({ dept, epic: t.epic ?? "", subtasks: t.children, days: workdays(t.actualStart, t.actualEnd) }));
}
const sizeOf = (n: number) => (n <= 1 ? "0–1" : n <= 3 ? "2–3" : "4 or more");
/** A time's day in Pacific, as Lannon and Jira's dates read it. */
const dayOf = (t: number): Day => new Date(t).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });

/**
 * A whole ticket's working days (gh#195 §3.2, Lannon 29 Nov). With a plan: from its start (or today)
 * to the plan's forecast, merged at his pace, else PRs ready. Without one: the median of the
 * department's past tickets with as many sub-tasks (0–1, 2–3, 4 or more), the epic's own first, at
 * least 5 rows a rung. Else 5 working days, labelled "no history".
 */
export function ticketEstimate(
  t: { plan?: Pick<Plan, "steps" | "agents"> & { key?: string }; actual?: Record<StepId, Actual>; subtasks: number; epic: string; dept: string; deptName?: string; start?: Day | null },
  pool: { steps: PoolRow[]; tickets: TicketRow[] },
  o: { now: string; repo: string | null },
): TicketEstimate {
  const today = dayOf(Date.parse(o.now)), from = t.start && t.start < today ? t.start : today;
  let waits = "";
  if (t.plan) {
    const f = forecast(t.plan, { now: o.now, pool: pool.steps, repo: o.repo, actual: t.actual }), at = f.merged ?? f.ready;
    if (at !== null) {
      const days = Math.max(1, workdays(from, dayOf(at)));
      return { days, p25: days, p75: days, n: 0, from: "plan", history: t.plan.steps.every((s) => estimate(s, pool.steps, o.repo).history),
        text: `the plan's forecast: ${f.merged !== null ? `merged ~${when(f.merged)} at your pace` : `PRs ready ${when(f.ready!)}`}` };
    }
    waits = "the plan waits on an answer from you, so: ";
  }
  const size = sizeOf(t.subtasks), mine = pool.tickets.filter((r) => r.dept === t.dept), name = t.deptName ?? t.dept;
  const rungs = [
    { rows: mine.filter((r) => r.epic === t.epic && sizeOf(r.subtasks) === size), what: (n: number) => `${n} tickets in this epic with ${size} sub-tasks` },
    { rows: mine.filter((r) => sizeOf(r.subtasks) === size), what: (n: number) => `${n} ${name} tickets with ${size} sub-tasks` },
    { rows: mine, what: (n: number) => `${n} ${name} tickets` },
  ];
  const r = rungs.find((x) => x.rows.length >= MIN_ROWS);
  if (!r) return { ...TICKET_FALLBACK, n: 0, from: "fallback", history: false, text: `${waits}no history: ${TICKET_FALLBACK.days} working days` };
  const d = r.rows.map((x) => x.days), days = Math.max(1, Math.round(quantile(d, 0.5))), p25 = Math.round(quantile(d, 0.25)), p75 = Math.round(quantile(d, 0.75));
  return { days, p25, p75, n: r.rows.length, from: "tickets", history: true, text: `${waits}median of ${r.what(r.rows.length)}, ${days} days (p25 ${p25} · p75 ${p75})` };
}
