// The task lead's lower deck (gh#328, docs/task-lead-workshop.md §3): a plan's change sets in days.
// One box per change set over one Gantt row per change set, framed by the PM's row for the ticket,
// and what Approve owes Jira: Target start and end on each open sub-task, never Due date.
//
//   deckDates   each step's days from the forecast: its start, and its merged mark (else approved)
//   deckRows    the Gantt's lines (the PM's GLine): done-before-the-plan sub-tasks, then a row per change set
//   owed        the writes an approved revision still owes: one per open sub-task Jira doesn't have yet
//   frameFinding  P-FRAME, a warning when the plan ends past the PM's row
//
// Dates are Pacific days (YYYY-MM-DD). Pure and client-safe.
import type { GLine, GRow } from "../../v2/src/lib/roadmap-gantt.ts";
import { NORTH_WAITS, subsOf, type Box, type Finding, type Plan, type PlanStep, type StepId } from "./plan.ts";
import type { Forecast } from "./plan-time.ts";
import { shift, type Day } from "./roadmap.ts";

/** A sub-task as Jira (or, offline, the kick-off) has it: its real start and end, its Target dates, and Legal's Due date. */
export type DeckSub = { key: string; title: string; status: string; open: boolean; url?: string; start?: Day | null; end?: Day | null; target?: { start: Day | null; end: Day | null }; due?: Day | null };
/** The PM's row for the ticket: the approved roadmap's, else the board's Target start and end. */
export type DeckFrame = { start: Day; end: Day; from: "roadmap" | "jira"; epic: string | null; revision?: number };
export type DeckDate = { start: Day; end: Day; started: boolean };
/** What /api/workshop/<KEY> carries for the deck. `from` says where the sub-tasks were read; null: nowhere. */
export type Deck = { today: Day; subs: DeckSub[]; from: "jira" | "kickoff" | null; frame: DeckFrame | null; dates: Record<StepId, DeckDate>; ready: Day | null };

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"], WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** "11 Dec", or "Fri 11 Dec". */
export const fmtDay = (d: Day, wd = false) => { const t = new Date(`${d}T00:00:00Z`); return `${wd ? `${WD[t.getUTCDay()]} ` : ""}${t.getUTCDate()} ${MON[t.getUTCMonth()]}`; };
/** A time's day in Pacific, as Jira's dates read it. */
export const dayPT = (t: number): Day => new Date(t).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
/** "ENTAPPS-839" → "839": the deck's labels carry the number only. */
export const shortKey = (k: string) => k.replace(/^[A-Z][A-Z0-9]*-/, "");
const up = (k: string) => k.toUpperCase();

/** Each step's days (§3.4): the Pacific date of its forecast start, and of its merged mark (his pace), else its approved mark. */
export function deckDates(plan: Pick<Plan, "steps">, f: Pick<Forecast, "rows" | "mergedAt">, states: Record<StepId, Box>): Record<StepId, DeckDate> {
  const out: Record<StepId, DeckDate> = {};
  for (const s of plan.steps) {
    const r = f.rows.find((x) => x.kind === "step" && x.id === s.id);
    if (!r || r.start === null) continue;
    const done = states[s.id]?.state === "done", at = done ? r.end ?? r.start : f.mergedAt?.[s.id] ?? r.end;
    if (at === null) continue;
    const start = dayPT(r.start), end = dayPT(at);
    out[s.id] = { start, end: end < start ? start : end, started: !!r.actual.started };
  }
  return out;
}

const AT_WORK = new Set(["building", "in review", "approved", "stuck"]);
/** The earliest Due date Legal set among a change set's open sub-tasks: the ◇ on its row. */
const askOf = (s: PlanStep, subs: DeckSub[]) => subsOf(s).map((k) => subs.find((x) => up(x.key) === up(k))).filter((x) => x?.open && x.due).map((x) => x!.due!).sort()[0];

/** The Gantt's lines (§3.3): sub-tasks done before the plan, green at their real dates, then one row per change set in the plan's order. */
export function deckRows(plan: Pick<Plan, "steps" | "revision">, states: Record<StepId, Box>, d: Pick<Deck, "subs" | "dates">): GLine[] {
  const owned = new Set(plan.steps.flatMap(subsOf).map(up));
  const before = d.subs.filter((s) => !s.open && !owned.has(up(s.key))).map((s): GRow => ({
    key: s.key, title: s.title, url: s.url ?? "", state: "done", start: s.start ?? s.end ?? null, end: s.end ?? null, planned: null, after: [], word: s.end ? `done ${fmtDay(s.end)}` : "done", dot: null, plan: false, keys: [shortKey(s.key)],
  }));
  const sets = plan.steps.map((s): GRow => {
    const b = states[s.id], dt = d.dates[s.id], ask = askOf(s, d.subs);
    const state: GRow["state"] = b?.state === "done" ? "done" : b && AT_WORK.has(b.state) ? "doing" : dt ? "planned" : "blocked";
    const word = state === "done" ? (dt ? `done ${fmtDay(dt.end)}` : "done") : state === "doing" ? (b.state === "stuck" ? "stuck" : b.word) : state === "blocked" ? "waits on an answer from you" : "";
    return { key: s.id, title: s.title, url: "", state, start: dt?.start ?? null, end: dt?.end ?? null, planned: null, after: s.depends_on, word, dot: null, plan: false, keys: subsOf(s).map(shortKey), ...(ask ? { ask } : {}) };
  });
  return [...(before.length ? [{ group: "Done before the plan" }, ...before] : []), { group: `Change sets · plan r${plan.revision}` }, ...sets];
}

/** A box's sub-task lines (§3.2): "839  Contract applicability explains itself"; the title when Jira or the kick-off has it. */
export const boxLines = (s: PlanStep, subs: DeckSub[]) => subsOf(s).map((k) => { const t = subs.find((x) => up(x.key) === up(k))?.title; return t ? `${shortKey(k)}  ${t}` : shortKey(k); });
/** A box's last line: what it waits on. */
export const boxFoot = (s: PlanStep) => `waits on ${s.depends_on.length ? s.depends_on.join(", ") : "nothing"}`;
/** Sub-tasks no change set owns, for the line under the boxes: done ones, and open ones the plan leaves out. */
export function unowned(plan: Pick<Plan, "steps">, subs: DeckSub[]): { done: DeckSub[]; left: DeckSub[] } {
  const owned = new Set(plan.steps.flatMap(subsOf).map(up)), out = subs.filter((s) => !owned.has(up(s.key)));
  return { done: out.filter((s) => !s.open), left: out.filter((s) => s.open) };
}

export type DeckWrite = { sub: string; step: StepId; start: Day; end: Day };
export type DeckSkip = { sub: string; why: "done" | "written" | "unchanged" | "unplaced" };

/**
 * What an approved revision still owes Jira (§3.6): for each change set not done, each of its open
 * sub-tasks, at the change set's dates (a started one keeps its real start). Skipped: written already
 * for this revision at these dates, or Jira already has them. Due date is never one of them. A key on
 * several change sets (a ticket that is itself a sub-task, gh#408) is written once: the first one's
 * start to the last one's end, once every one not done is placed.
 */
export function owed(plan: Pick<Plan, "steps" | "revision" | "jira">, states: Record<StepId, Box>, d: Pick<Deck, "subs" | "dates">): { write: DeckWrite[]; skip: DeckSkip[] } {
  const write: DeckWrite[] = [], skip: DeckSkip[] = [], on = new Map<string, PlanStep[]>();
  for (const s of plan.steps) for (const k of subsOf(s)) on.set(up(k), [...(on.get(up(k)) ?? []), s]);
  for (const [sub, steps] of on) {
    const j = d.subs.find((x) => up(x.key) === sub), rec = plan.jira?.[sub];
    const left = steps.filter((s) => states[s.id]?.state !== "done");
    if (!left.length || (j && !j.open)) { skip.push({ sub, why: "done" }); continue; }
    if (left.some((s) => !d.dates[s.id])) { skip.push({ sub, why: "unplaced" }); continue; }
    const dts = steps.map((s) => d.dates[s.id]).filter(Boolean);
    const start = dts.map((x) => x.start).sort()[0], end = dts.map((x) => x.end).sort().at(-1)!;
    if (rec && rec.revision === plan.revision && rec.start === start && rec.end === end) { skip.push({ sub, why: "written" }); continue; }
    if (j?.target?.start === start && j.target.end === end) { skip.push({ sub, why: "unchanged" }); continue; }
    write.push({ sub, step: steps[0].id, start, end });
  }
  return { write, skip };
}

/** P-FRAME (§3.5): a warning, never a refusal, when this plan's PRs are ready after the PM's row ends. */
export function frameFinding(d: Pick<Deck, "frame" | "ready">): Finding | null {
  if (!d.frame || !d.ready || d.ready <= d.frame.end) return null;
  const n = shift(d.frame.end, d.ready);
  return { rule: "P-FRAME", level: "warn", text: `The plan ends ${fmtDay(d.ready, true)}, ${n} working day${n === 1 ? "" : "s"} after the PM's row (${fmtDay(d.frame.end)}). The task lead tells the PM on Approve; the PM decides whether to redraw its roadmap.` };
}

/** The deck's progress line: what's left to build, when every PR is ready, and against the PM's row. */
export function deckLine(plan: Pick<Plan, "steps">, states: Record<StepId, Box>, d: Pick<Deck, "frame" | "ready">): { count: string; ready: string | null; late: string | null } {
  const left = plan.steps.filter((s) => states[s.id]?.state !== "done"), subs = left.flatMap(subsOf).length;
  const count = `${left.length} change set${left.length === 1 ? "" : "s"} to build · ${subs} sub-task${subs === 1 ? "" : "s"}`;
  return { count, ready: d.ready ? `all PRs ready ${fmtDay(d.ready, true)}` : null, late: d.frame && d.ready && d.ready > d.frame.end ? `past the PM's row (${fmtDay(d.frame.end)})` : null };
}

/** The section's note over the boxes, in words: the PM's row and where this plan ends against it. */
export function deckNote(d: Pick<Deck, "frame" | "ready">): string {
  if (!d.frame) return `a box per change set: its id, its sub-tasks, what it waits on · no PM's row for this ticket yet${d.ready ? `; this plan's PRs are ready ${fmtDay(d.ready, true)}` : ""}`;
  const where = !d.ready ? "" : d.ready > d.frame.end ? `; this plan's PRs are ready ${fmtDay(d.ready, true)}, past it` : `; this plan's PRs are ready ${fmtDay(d.ready, true)}, inside it`;
  return `a box per change set: its id, its sub-tasks, what it waits on · the PM's row for this ticket: ${fmtDay(d.frame.start)} → ${fmtDay(d.frame.end)}${where}`;
}

/** What Approve writes for one change set, in the inspector's words (§3.6). */
export function writesOf(plan: Pick<Plan, "steps" | "status" | "revision" | "jira">, states: Record<StepId, Box>, d: Pick<Deck, "subs" | "dates">, id: StepId): string {
  const s = plan.steps.find((x) => x.id === id), dt = d.dates[id];
  if (!s) return "";
  if (states[id]?.state === "done") return "Nothing: it's done.";
  if (!dt) return "Nothing yet: it waits on an answer from you, so it has no dates.";
  const n = subsOf(s).length, on = n > 1 ? `each of its ${n} sub-tasks` : "its sub-task";
  const recs = subsOf(s).map((k) => plan.jira?.[up(k)]).filter(Boolean);
  if (plan.status === "approved" && recs.length) {
    const r = recs[0]!;
    return r.start === dt.start && r.end === dt.end ? `Written with r${r.revision}: Target start ${fmtDay(r.start)} and Target end ${fmtDay(r.end)} on ${on}. Due date left alone.`
      : `Jira has ${fmtDay(r.end)}; the forecast is now ${fmtDay(dt.end)}. It's written with the next revision's Approve.`;
  }
  return `Target start ${fmtDay(dt.start)}${dt.started ? " (its real start)" : ""} and Target end ${fmtDay(dt.end)} on ${on}. Due date is left alone.`;
}

/** A box's state word on the deck, in the template's words: "being built", "in review", "waiting", "done 30 Nov". */
export function boxWord(b: Box | undefined, dt: DeckDate | undefined, approved: boolean): string {
  if (!b) return "";
  if (b.state === "done") return dt ? `done ${fmtDay(dt.end)}` : "done";
  if (b.state === "building") return "being built";
  if (b.state === "approved") return b.pr ? `PR #${b.pr} open` : "approved";
  if (b.state === "ready") return approved ? "ready" : "starts on approval";
  if (b.state === "waiting" && b.word === NORTH_WAITS) return b.word; // held for a north-star part (gh#327)
  return b.state; // in review, stuck, waiting
}
