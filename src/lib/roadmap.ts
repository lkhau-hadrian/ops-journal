// An epic's roadmap (gh#195, docs/pm-workshop.md): the PM's order of the epic's open tickets, what
// each waits on, and its target start and end, approved by Lannon before Jira's dates are written.
// Here are the rules only, pure and client-safe:
//
//   checkRoadmap   refuses a roadmap with a cycle, a ticket placed twice or not at all, a start
//                  before what it waits on ends, an in-progress start that moved (§2.3), or one
//                  phase under two names (gh#450)
//   layoutRoadmap  fills in the dates the PM didn't set: the PM's order, working days, at most
//                  `wip` tickets in flight (§3.3), end to end but where plans build on disjoint
//                  north-star parts (the floor, gh#397)
//   diffRoadmap    what moved against the last approved revision, for the ghost bars (§5.2)
//   phasesOf       the rows under their phases (gh#450), A first, the unphased last
//
// Dates are Jira's YYYY-MM-DD days; spans are working days (Monday to Friday), the end inclusive.
import { findCycle, toVerify, type Finding, type Plan } from "./plan.ts";
import { overlap, type Parts } from "./floor.ts";
import type { Change } from "./blueprint.ts";

export type Day = string;
/** What the date rule said for a row, in working days; propose fills it from ticketEstimate (F8). */
export type RowEstimate = { days: number; p25: number | null; p75: number | null; text: string; history: boolean };
/** With no estimate at all (§3.2's last rung): 5 working days, labelled. */
export const FALLBACK_ESTIMATE: RowEstimate = { days: 5, p25: 3, p75: 10, text: "no history: 5 working days", history: false };

/** Which part of the epic a row belongs to (gh#450): bands are drawn in `id` order, A first. */
export type Phase = { id: string; name: string };

export type RoadmapRow = {
  key: string; // a ticket whose Epic Link is the epic
  phase?: Phase; // optional: a roadmap with none draws as it always has
  after: string[]; // the rows (or done tickets) it waits on
  start: Day;
  end: Day; // inclusive
  why: string; // the PM's one line for its place
  est?: RowEstimate;
  set?: "pm"; // the PM set these dates by hand; `why` says why
  locked?: Day; // in progress: its real start in Jira, which can't move
  jumped?: { id: string; at: string; words: string }; // started out of order on his word (gh#422, jump.ts)
};

export type Roadmap = {
  epic: string;
  dept: string;
  revision: number;
  status: Plan["status"]; // the plan's four, so toVerify reads both
  written: string; // ISO, when this revision was written
  summary: string;
  window: { start: Day | null; due: Day | null; from: "jira" | "lannon"; words?: string };
  wip: 1 | 2 | 3; // tickets in flight at once
  rows: RoadmapRow[]; // open tickets, in the PM's order
  dropped: { key: string; because: string }[];
  approved: { at: string; revision: number; words: string } | null;
  changes: { at: string; revision: number; note: string; because?: string }[];
  jira?: Record<string, { start: Day; end: Day; revision: number; at: string; how: "fields" | "line" }>; // what Approve wrote (§4.2)
  blueprint?: Change; // a Mission Control epic's: what it changes in the master blueprint (gh#261)
  warnings?: Finding[];
  refused?: { at: string; findings: Finding[] };
  /** An absorbed revision (gh#422): a jump's new order, written by Mission Control with no date moved and nothing to approve. */
  absorbed?: { jump: string; key: string; ahead: string[]; words: string; at: string; from: number };
  /** A proposed revision a jump made because it moves dates (gh#422): his Approve, as any other. */
  jump?: string;
};

/** A ticket under the epic as the board has it (a Task fits): actual dates are "" until they happen. */
export type BoardTicket = { key: string; statusCategory: string; actualStart: string; actualEnd: string };
/** What the check knows beyond the roadmap: the epic's tickets on the board, and the epic of any other ticket it names. */
export type RoadmapCtx = { tickets: BoardTicket[]; elsewhere?: Record<string, string>; /** Each ticket's north-star parts (floor.ts partsOf): R-FLOOR is checked when given. */ parts?: (key: string) => Parts };

// ── working days ─────────────────────────────────────────────────────────────
const DAY = 86_400_000;
const ms = (d: Day) => Date.parse(`${d}T00:00:00Z`);
const iso = (t: number): Day => new Date(t).toISOString().slice(0, 10);
export const isDay = (x: unknown): x is Day => typeof x === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x) && !Number.isNaN(ms(x)) && iso(ms(x)) === x;
export const isWorkday = (d: Day) => { const w = new Date(ms(d)).getUTCDay(); return w > 0 && w < 6; };
/** The first working day on or after d. */
export const workdayFrom = (d: Day): Day => { let t = ms(d); while (!isWorkday(iso(t))) t += DAY; return iso(t); };
/** The first working day after d. */
export const workdayAfter = (d: Day): Day => workdayFrom(iso(ms(d) + DAY));
/** n working days on from d (d itself moved to a working day first); n = 0 is that day. */
export function addWorkdays(d: Day, n: number): Day {
  let t = ms(workdayFrom(d));
  for (let i = 0; i < n; i++) t = ms(workdayAfter(iso(t)));
  return iso(t);
}
/** Working days from a to b, both counted: a row's span. */
export function workdays(a: Day, b: Day): number {
  let n = 0;
  for (let t = ms(a); t <= ms(b); t += DAY) if (isWorkday(iso(t))) n++;
  return n;
}
/** How far b is from a in working days, signed: +3 is three working days later. */
export const shift = (a: Day, b: Day): number => (a === b ? 0 : b > a ? workdays(iso(ms(a) + DAY), b) : -workdays(iso(ms(b) + DAY), a));
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmt = (d: Day) => { const t = new Date(ms(d)); return `${t.getUTCDate()} ${MON[t.getUTCMonth()]}`; };

// ── the check ────────────────────────────────────────────────────────────────
const err = (rule: string, text: string): Finding => ({ rule, level: "error", text });
const warn = (rule: string, text: string): Finding => ({ rule, level: "warn", text });
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const isText = (x: unknown): x is string => typeof x === "string";
const filled = (x: unknown): x is string => isText(x) && !!x.trim();
const num = (x: unknown) => x === null || (typeof x === "number" && Number.isFinite(x));

/** R-SHAPE: whether the JSON is a roadmap at all; the other rules only run on one that is. */
function shape(raw: unknown): Finding[] {
  if (!isObj(raw)) return [err("R-SHAPE", "the roadmap isn't a JSON object")];
  if (!Array.isArray(raw.rows)) return [err("R-SHAPE", "the roadmap has no rows list")];
  const out: Finding[] = [];
  if (!filled(raw.epic)) out.push(err("R-SHAPE", "the roadmap has no epic"));
  if (![1, 2, 3].includes(raw.wip as number)) out.push(err("R-SHAPE", `wip is ${JSON.stringify(raw.wip)}: tickets in flight at once is 1, 2 or 3`));
  const w = raw.window;
  if (!isObj(w) || !(w.start === null || isDay(w.start)) || !(w.due === null || isDay(w.due))) out.push(err("R-SHAPE", "the window isn't { start, due }, each a date or null"));
  if (!Array.isArray(raw.dropped) || !raw.dropped.every((d) => isObj(d) && filled(d.key) && filled(d.because))) out.push(err("R-SHAPE", "dropped isn't a list of { key, because }, each with his words"));
  raw.rows.forEach((r, n) => {
    const name = isObj(r) && filled(r.key) ? r.key : `row ${n + 1}`;
    if (!isObj(r)) return out.push(err("R-SHAPE", `${name} isn't an object`));
    if (!filled(r.key)) out.push(err("R-SHAPE", `${name} has no key`));
    if (!Array.isArray(r.after) || !r.after.every(isText)) out.push(err("R-SHAPE", `${name}'s after isn't a list of keys`));
    for (const f of ["start", "end"] as const) if (!isDay(r[f])) out.push(err("R-SHAPE", `${name}'s ${f} isn't a date`));
    if (!filled(r.why)) out.push(err("R-SHAPE", `${name} has no why: say why it's placed there`));
    const e = r.est;
    if (e !== undefined && !(isObj(e) && typeof e.days === "number" && e.days > 0 && num(e.p25) && num(e.p75) && isText(e.text))) out.push(err("R-SHAPE", `${name}'s est isn't { days, p25, p75, text }`));
    if (r.set !== undefined && r.set !== "pm") out.push(err("R-SHAPE", `${name}'s set isn't "pm"`));
    if (r.locked !== undefined && !isDay(r.locked)) out.push(err("R-SHAPE", `${name}'s locked isn't a date`));
    const p = r.phase;
    if (p !== undefined && !(isObj(p) && filled(p.id) && filled(p.name))) out.push(err("R-SHAPE", `${name}'s phase isn't { id, name }, each with words`));
  });
  return out;
}

/** Every finding on a roadmap (§2.3): any error refuses it; warnings are shown and kept. */
export function checkRoadmap(raw: unknown, ctx: RoadmapCtx): Finding[] {
  const bad = shape(raw);
  if (bad.length) return bad;
  const r = raw as Roadmap, out: Finding[] = [];
  const board = new Map(ctx.tickets.map((t) => [t.key, t]));
  const done = (k: string) => board.get(k)?.statusCategory === "done";
  const keys = r.rows.map((x) => x.key), rowOf = new Map(r.rows.map((x) => [x.key, x]));

  for (const x of r.rows) {
    if (!board.has(x.key)) out.push(err("R-FOREIGN", `${x.key} isn't under ${r.epic}${ctx.elsewhere?.[x.key] ? ` (its epic is ${ctx.elsewhere[x.key]})` : ""}`));
    else if (done(x.key)) out.push(err("R-DONE", `${x.key} is done: its dates are history, so it isn't placed`));
  }
  for (const k of new Set(keys.filter((k, i) => keys.indexOf(k) !== i))) out.push(err("R-ONCE", `${k} is placed twice`));
  for (const d of r.dropped) if (rowOf.has(d.key)) out.push(err("R-ONCE", `${d.key} is both placed and dropped`));
  for (const t of ctx.tickets) if (t.statusCategory !== "done" && !rowOf.has(t.key) && !r.dropped.some((d) => d.key === t.key)) out.push(err("R-MISSING", `${t.key} is under the epic and isn't on the roadmap: place it, or drop it with his words`));
  // One name per phase: the same id twice with two names is two phases the PM meant as one.
  const named = new Map<string, string>();
  for (const x of r.rows) if (x.phase) {
    const was = named.get(x.phase.id);
    if (was === undefined) named.set(x.phase.id, x.phase.name);
    else if (was !== x.phase.name) out.push(err("R-PHASE", `phase ${x.phase.id} is named both “${was}” and “${x.phase.name}” (${x.key}): give it one name`));
  }
  for (const x of r.rows) for (const a of x.after) if (!rowOf.has(a) && !done(a)) out.push(err("R-AFTER", `${x.key} waits on ${a}, which isn't on this roadmap`));
  const cycle = findCycle(r.rows.map((x) => ({ id: x.key, depends_on: x.after.filter((a) => rowOf.has(a)) })));
  if (cycle) out.push(err("R-ACYCLIC", `the tickets go round in a circle: ${cycle.join(" → ")}`));
  for (const x of r.rows) {
    if (x.end < x.start) out.push(err("R-DATES", `${x.key} ends ${fmt(x.end)}, before it starts (${fmt(x.start)})`));
    const t = board.get(x.key);
    // Started already (in progress): its start is history, so its order is on its end, after what it waits on ends (ENTAPPS-292, 30 Nov).
    const started = t?.statusCategory === "inprogress" && !!t.actualStart;
    for (const a of x.after) {
      const end = rowOf.get(a)?.end ?? (board.get(a)?.actualEnd || null);
      if (end && !started && x.start <= end) out.push(err("R-ORDER", `${x.key} waits on ${a}, which ends ${fmt(end)}, but starts ${fmt(x.start)}`));
      if (end && started && x.end <= end) out.push(err("R-ORDER", `${x.key} waits on ${a}, which ends ${fmt(end)}, but ends ${fmt(x.end)}: a started ticket's rest comes after it, so it ends later`));
    }
    if (t?.statusCategory === "inprogress" && t.actualStart && x.start !== t.actualStart) out.push(err("R-STARTED", `${x.key} started ${fmt(t.actualStart)}: its start can't move, only its end`));
  }

  // Warnings: shown and kept, never a refusal.
  for (const x of r.rows) {
    if (r.window.start && x.start < r.window.start) out.push(warn("R-WINDOW", `${x.key} starts ${fmt(x.start)}, before the epic's window (${fmt(r.window.start)})`));
    if (r.window.due && x.end > r.window.due) out.push(warn("R-WINDOW", `${x.key} ends ${fmt(x.end)}, after the epic's due date (${fmt(r.window.due)})`));
    const e = x.est, n = x.end >= x.start ? workdays(x.start, x.end) : 0;
    if (e?.p25 != null && n < Math.round(e.p25)) out.push(warn("R-TIGHT", `${x.key} has ${n} day${n === 1 ? "" : "s"}; similar tickets took ${Math.round(e.p25)}${e.p75 != null ? ` to ${Math.round(e.p75)}` : " or more"}`));
  }
  // The floor (gh#397): two tickets on the same part at once step on each other's toes.
  if (ctx.parts) for (const [n, x] of r.rows.entries()) for (const y of r.rows.slice(n + 1)) {
    if (x.start <= y.end && y.start <= x.end && overlap(ctx.parts(x.key), ctx.parts(y.key)) && !(x.locked && y.locked)) out.push(warn("R-FLOOR", `${x.key} and ${y.key} run at once (${fmt(y.start > x.start ? y.start : x.start)}) on the same north-star part${ctx.parts(x.key) && ctx.parts(y.key) ? "" : " (one has no plan yet: it touches every part)"}: one at a time, end to end`));
  }
  const over = crowded(r.rows, r.wip);
  if (over.length) out.push(warn("R-WIP", `${over[0].n} tickets in flight on ${fmt(over[0].day)}, with wip ${r.wip}${over.length > 1 ? ` (and ${over.length - 1} more working day${over.length === 2 ? "" : "s"})` : ""}`));
  return out;
}

/** The working days with more than `wip` rows in flight, and how many. */
function crowded(rows: Pick<RoadmapRow, "start" | "end">[], wip: number): { day: Day; n: number }[] {
  const ok = rows.filter((x) => isDay(x.start) && isDay(x.end) && x.start <= x.end);
  if (!ok.length) return [];
  const from = ok.reduce((a, x) => (x.start < a ? x.start : a), ok[0].start), to = ok.reduce((a, x) => (x.end > a ? x.end : a), ok[0].end), out: { day: Day; n: number }[] = [];
  for (let d = workdayFrom(from); d <= to; d = workdayAfter(d)) {
    const n = ok.filter((x) => x.start <= d && d <= x.end).length;
    if (n > wip) out.push({ day: d, n });
  }
  return out;
}

// ── the layout ───────────────────────────────────────────────────────────────
/** A row as the PM drafts it: dates only where it set them. */
export type DraftRow = Omit<RoadmapRow, "start" | "end"> & { start?: Day; end?: Day };

/**
 * The dates the PM didn't set (§3.3). Done tickets are left out: their dates are history. An
 * in-progress row starts at its real start. A planned row starts on the first working day after
 * what it waits on ends, at or after today and the window's start, with fewer than `wip` rows in
 * flight on each of its days; rows are placed in the PM's order, what a row waits on first. The
 * floor (gh#397): a row also starts after every row before it in that order whose parts it meets,
 * and a ticket with no plan meets every part, so without `parts` they lie end to end.
 */
export function layoutRoadmap(rows: DraftRow[], o: { today: Day; wip: number; window: { start: Day | null }; tickets: BoardTicket[]; parts?: (key: string) => Parts }): RoadmapRow[] {
  const board = new Map(o.tickets.map((t) => [t.key, t]));
  const open = rows.filter((x) => board.get(x.key)?.statusCategory !== "done");
  const keys = new Set(open.map((x) => x.key)), placed = new Map<string, RoadmapRow>();
  const est = (x: DraftRow) => x.est ?? FALLBACK_ESTIMATE, len = (x: DraftRow) => Math.max(1, Math.round(est(x).days));
  const now = workdayFrom(o.today);

  // Fixed first: in progress at its real start, then the PM's own dates.
  for (const x of open) {
    const t = board.get(x.key)!;
    // A start the PM moved by hand stays as drawn, so R-STARTED refuses it rather than the layout hiding it.
    if (t?.statusCategory === "inprogress" && t.actualStart && x.set === "pm" && x.start && x.start !== t.actualStart) placed.set(x.key, { ...x, est: est(x), start: x.start, end: x.end ?? x.start });
    else if (t?.statusCategory === "inprogress" && t.actualStart) {
      const byRule = addWorkdays(t.actualStart, len(x) - 1), end = x.set === "pm" && x.end ? x.end : byRule > now ? byRule : now;
      placed.set(x.key, { ...x, est: est(x), start: t.actualStart, end: end < t.actualStart ? t.actualStart : end, locked: t.actualStart });
    } else if (x.set === "pm" && x.start && x.end) placed.set(x.key, { ...x, est: est(x), start: x.start, end: x.end });
  }
  const inFlight = (d: Day) => [...placed.values()].filter((p) => p.start <= d && d <= p.end).length;
  const ends = (k: string) => placed.get(k)?.end ?? (board.get(k)?.actualEnd || null);
  // The floor: each row after the earlier ones on its parts and every one in progress on them, but never one that waits on it (that order is the PM's to fix, and R-ORDER says so).
  const partsOf = o.parts ?? (() => null), byKey = new Map(open.map((x) => [x.key, x]));
  const waitsOn = (k: string, on: string, seen = new Set<string>()): boolean => !seen.has(k) && (seen.add(k), (byKey.get(k)?.after ?? []).some((a) => a === on || waitsOn(a, on, seen)));
  const floor = new Map(open.map((x, n) => [x.key, open.filter((y, m) => y !== x && (m < n || !!placed.get(y.key)?.locked) && overlap(partsOf(y.key), partsOf(x.key)) && !waitsOn(y.key, x.key)).map((y) => y.key)]));
  const waits = (x: DraftRow) => [...new Set([...x.after, ...floor.get(x.key)!])];
  let left = open.filter((x) => !placed.has(x.key));
  while (left.length) {
    // The first in the PM's order whose waits are placed (or done); a cycle takes the first left, and the check refuses it.
    const x = left.find((y) => waits(y).every((a) => !keys.has(a) || placed.has(a))) ?? left[0];
    let d = [now, o.window.start ? workdayFrom(o.window.start) : now, ...waits(x).map(ends).filter((e): e is Day => !!e).map(workdayAfter)].reduce((a, b) => (b > a ? b : a));
    for (let i = 0; i < 2000; i++, d = workdayAfter(d)) {
      let ok = true;
      for (let k = 0, day = d; k < len(x); k++, day = workdayAfter(day)) if (inFlight(day) >= o.wip) { ok = false; break; }
      if (ok) break;
    }
    placed.set(x.key, { ...x, est: est(x), start: d, end: addWorkdays(d, len(x) - 1) });
    left = left.filter((y) => y !== x);
  }
  return open.map((x) => placed.get(x.key)!);
}

// ── the phases ───────────────────────────────────────────────────────────────
/** A phase's rows and their span, in the roadmap's order; `phase` null is the unphased band. */
export type PhaseBand<R> = { phase: Phase | null; rows: R[]; start: Day | null; end: Day | null };
const byId = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

/** The rows under their phases (gh#450): bands in id order (A first), the unphased last; [] when no row has a phase. */
export function phasesOf<R extends { phase?: Phase; start?: Day | null; end?: Day | null }>(rows: R[]): PhaseBand<R>[] {
  if (!rows.some((x) => x.phase)) return [];
  const bands = new Map<string | null, PhaseBand<R>>();
  for (const x of rows) {
    const k = x.phase?.id ?? null, b = bands.get(k) ?? { phase: x.phase ?? null, rows: [], start: null, end: null };
    b.rows.push(x);
    if (x.start && (!b.start || x.start < b.start)) b.start = x.start;
    if (x.end && (!b.end || x.end > b.end)) b.end = x.end;
    bands.set(k, b);
  }
  return [...bands.values()].sort((a, b) => (!a.phase ? 1 : !b.phase ? -1 : byId(a.phase.id, b.phase.id)));
}
/** A phase's name with its id: "A · Release", or "Unphased". */
export const phaseLabel = (p: Phase | null) => (p ? `${p.id} · ${p.name}` : "Unphased");

// ── the diff and the dot ─────────────────────────────────────────────────────
export type RoadmapDiff = {
  moved: { key: string; from: { start: Day; end: Day }; to: { start: Day; end: Day }; startDays: number; endDays: number }[];
  added: string[];
  dropped: { key: string; because: string }[];
  window: { from: Day | null; to: Day | null } | null;
};

/** What moved from `base`, the last approved revision (what Jira has), to `next`; null with no approved revision (§5.2). */
export function diffRoadmap(base: Pick<Roadmap, "rows" | "window"> | null, next: Pick<Roadmap, "rows" | "window" | "dropped">): RoadmapDiff | null {
  if (!base) return null;
  const was = new Map(base.rows.map((x) => [x.key, x]));
  const moved = next.rows.flatMap((x) => {
    const b = was.get(x.key);
    return b && (b.start !== x.start || b.end !== x.end) ? [{ key: x.key, from: { start: b.start, end: b.end }, to: { start: x.start, end: x.end }, startDays: shift(b.start, x.start), endDays: shift(b.end, x.end) }] : [];
  });
  return {
    moved,
    added: next.rows.filter((x) => !was.has(x.key)).map((x) => x.key),
    dropped: next.dropped.filter((d) => was.has(d.key)),
    window: base.window.due !== next.window.due ? { from: base.window.due, to: next.window.due } : null,
  };
}

/** The red dot on the PM's card (F6a's toVerify): a proposed revision waits on his approval. */
export function roadmapToVerify(r: Pick<Roadmap, "status" | "revision" | "written" | "changes"> | null): { revision: number; since: string; words: string } | null {
  const v = toVerify(r);
  return v && { ...v, words: "Roadmap to verify" };
}

// ── done tickets, kept (§6.1) ────────────────────────────────────────────────
/** Each ticket under the epic the first time it's seen done: its real dates, and what the approved roadmap planned for it. */
export type Kept = Record<string, { title: string; start: Day; end: Day; seen: string; planned?: { start: Day; end: Day }; reopened?: string }>;

/** The kept record after a look at the board: newly done tickets added, reopened ones marked, done-again ones updated. */
export function keepDone(kept: Kept, tickets: (BoardTicket & { title: string })[], approved: Pick<RoadmapRow, "key" | "start" | "end">[] | null, at: string): { kept: Kept; changed: boolean } {
  const out: Kept = { ...kept };
  let changed = false;
  for (const t of tickets) {
    const k = out[t.key], isDone = t.statusCategory === "done" && !!t.actualStart && !!t.actualEnd;
    if (isDone && (!k || k.reopened || k.end !== t.actualEnd)) {
      const row = approved?.find((r) => r.key === t.key);
      out[t.key] = { title: t.title, start: t.actualStart, end: t.actualEnd, seen: k?.seen ?? at, ...(row ? { planned: { start: row.start, end: row.end } } : k?.planned ? { planned: k.planned } : {}) };
      changed = true;
    } else if (!isDone && t.statusCategory !== "done" && k && !k.reopened) {
      out[t.key] = { ...k, reopened: at };
      changed = true;
    }
  }
  return { kept: out, changed };
}
