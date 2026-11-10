import type { Task, Theme } from '@/lib/pm/types';

const DAY = 86_400_000;

export function parseDay(s: string): number {
  return Date.parse(s + 'T00:00:00Z');
}

export function addDays(t: number, n: number): number {
  return t + n * DAY;
}

/** Monday on or before t, in UTC. */
export function weekStart(t: number): number {
  const d = new Date(t);
  const dow = (d.getUTCDay() + 6) % 7;
  return addDays(t, -dow);
}

export type Scale = 'week' | 'day';

export interface Range {
  scale: Scale;
  from: number;
  to: number; // exclusive
  cols: number[]; // start of each column (a Monday for weeks, a day for days)
}

/**
 * The frame is a fixed number of columns, so it always fits the screen and
 * never scrolls sideways: a short run-up behind today, the rest ahead. Today
 * sits about a third of the way in. The frame slides forward a day at a time;
 * finished work that has slipped off the left edge drops out of view, and a bar
 * running past the right edge is clipped there, with a cue.
 */
const FRAME = {
  week: { back: 1, cols: 10, step: 7 },  // 1 week back, 9 ahead
  day: { back: 7, cols: 28, step: 1 },   // a week back, three ahead
} as const;

export function windowFor(_tasks: Task[], today: number, scale: Scale = 'week'): Range {
  const { back, cols: n, step } = FRAME[scale];
  const from = scale === 'week' ? weekStart(addDays(today, -back * 7)) : addDays(today, -back);
  const cols: number[] = [];
  for (let i = 0; i < n; i++) cols.push(addDays(from, i * step));
  return { scale, from, to: addDays(from, n * step), cols };
}

/** Saturday or Sunday, in UTC. */
export function isWeekend(t: number): boolean {
  const d = new Date(t).getUTCDay();
  return d === 0 || d === 6;
}

/** Open work, plus anything finished inside the window. */
export function onTimeline(t: Task, r: Range): boolean {
  return t.statusCategory !== 'done' || parseDay(t.end) >= r.from;
}

export interface Span {
  left: number;
  width: number;
  clipLeft: boolean;
  clipRight: boolean;
}

export interface Spans {
  /** Solid: when work really happened, from Jira's status history. */
  actual?: { span: Span; done: boolean; open: boolean };
  /** Outlined: the dates someone planned, editable by dragging. */
  plan?: { span: Span; start: string; end: string; startSaved: boolean };
}

export const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

/**
 * The two bars on a row. Actual runs from when work started to when it moved
 * to Done, or to today with an open end while it's still in progress. Plan is
 * Target start..Target end (or Due date); with only an end date, the bar
 * starts where work started, or today, and says the start isn't saved.
 */
export function spansFor(t: Task, r: Range, today: number): Spans {
  const out: Spans = {};
  const done = t.statusCategory === 'done';
  if (done) {
    // A finished ticket shows only what happened; its plan is history now.
    if (t.actualStart) out.actual = { span: barSpan({ start: t.actualStart, end: t.actualEnd || t.actualStart }, r), done: true, open: false };
    return out;
  }
  // One bar, one start. The bar starts where the person placed it (the planned
  // start), else where Jira says work began, else today. The fill runs from that
  // same start to today once work is under way, so outline and fill never disagree.
  const planEnd = t.planEnd;
  let start = t.planStart || t.actualStart || iso(today);
  if (planEnd && parseDay(planEnd) < parseDay(start)) start = planEnd;
  if (t.statusCategory === 'inprogress' && parseDay(start) <= today) {
    out.actual = { span: barSpan({ start, end: iso(today) }, r), done: false, open: true };
  }
  if (planEnd) {
    out.plan = { span: barSpan({ start, end: planEnd }, r), start, end: planEnd, startSaved: !!t.planStart };
  }
  return out;
}

/** Whole days between two pixel positions on a track of `width` px. */
export function daysFor(dx: number, width: number, r: Range): number {
  return Math.round((dx / width) * ((r.to - r.from) / DAY));
}

/** The day under pixel x on a track of `width` px. */
export function dayAt(x: number, width: number, r: Range): number {
  const d = Math.floor((x / width) * ((r.to - r.from) / DAY));
  return addDays(r.from, Math.max(0, Math.min(d, (r.to - r.from) / DAY - 1)));
}

export type Drag = 'move' | 'start' | 'end';

/** Apply a drag of `days` to a planned span; the end never crosses the start. */
export function dragPlan(start: string, end: string, kind: Drag, days: number, lockStart: boolean): { start: string; end: string } {
  let s = parseDay(start), e = parseDay(end);
  if (kind === 'move' && !lockStart) { s = addDays(s, days); e = addDays(e, days); }
  else if (kind === 'start' && !lockStart) s = Math.min(addDays(s, days), e);
  else e = Math.max(addDays(e, days), s);
  return { start: iso(s), end: iso(e) };
}

/** Bar position as fractions of the window; the end date is inclusive. */
export function barSpan(t: { start: string; end: string }, r: Range): Span {
  const span = r.to - r.from;
  const s = parseDay(t.start);
  const e = addDays(parseDay(t.end), 1);
  const cs = Math.max(s, r.from);
  const ce = Math.min(Math.max(e, cs + DAY), r.to);
  return { left: (cs - r.from) / span, width: (ce - cs) / span, clipLeft: s < r.from, clipRight: e > r.to };
}

export interface Group {
  theme: Theme;
  number: number; // 1-based position on the roadmap; 0 for unthemed
  tasks: Task[];
  done: number;
}

/** The catch-all theme; the API resolves a missing label to it, and so does this grouping. */
export const GENERAL_ID = 'pm-theme-7';

/** One group per theme in roadmap order, empty ones included, so the whole roadmap is visible. Unthemed work lands in General. */
export function groupByTheme(tasks: Task[], themes: Theme[]): Group[] {
  const groups = themes.map((theme, i) => ({ theme, number: theme.id ? i + 1 : 0, tasks: [] as Task[], done: 0 }));
  const byId = new Map(groups.map((g) => [g.theme.id, g]));
  for (const t of tasks) {
    const g = byId.get(t.theme) ?? byId.get(GENERAL_ID) ?? groups[groups.length - 1];
    if (!g) continue;
    g.tasks.push(t);
    if (t.statusCategory === 'done') g.done++;
  }
  return groups.filter((g) => g.theme.id !== '' || g.tasks.length > 0);
}

export interface EpicGroup {
  epic: Task | null; // null: the tickets in no project yet
  tasks: Task[];
  done: number;
}

/** Jira's lexorank order, with unranked work after every ranked ticket. */
export function byRank(a: { rank: string }, c: { rank: string }): number {
  if (!a.rank || !c.rank) return a.rank ? -1 : c.rank ? 1 : 0;
  return a.rank < c.rank ? -1 : a.rank > c.rank ? 1 : 0;
}

/** Projects need epics: with none on the board the rows group by theme, whatever was picked. */
export function groupingFor(pick: 'epic' | 'theme' | null, epics: Task[]): 'epic' | 'theme' {
  return epics.length ? pick ?? 'epic' : 'theme';
}

/** One group per project (Jira epic) in rank order, its tickets in rank order, then the
 *  tickets in no project. Epics themselves head their group rather than sit in it. Pass
 *  every epic: a finished project keeps its header while it has a ticket showing, and
 *  drops out only once it's empty. "No project" stays, empty or not, as somewhere to drop
 *  a ticket out of its project. */
export function groupByEpic(tasks: Task[], epics: Task[]): EpicGroup[] {
  const groups: EpicGroup[] = [...epics.map((epic) => ({ epic, tasks: [] as Task[], done: 0 })), { epic: null, tasks: [], done: 0 }];
  const byKey = new Map(groups.map((g) => [g.epic?.key ?? '', g]));
  const ranked = [...tasks].sort(byRank);
  for (const t of ranked) {
    if (t.isEpic) continue;
    const g = byKey.get(t.epic) ?? byKey.get('')!;
    g.tasks.push(t);
    if (t.statusCategory === 'done') g.done++;
  }
  return groups.filter((g) => g.tasks.length > 0 || (g.epic ? g.epic.statusCategory !== 'done' : epics.length > 0));
}

/** "12 Oct", matching the workstreams map. */
export function fmtDay(t: number): string {
  const d = new Date(t);
  return `${d.getUTCDate()} ${d.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' })}`;
}

/** The viewer's local calendar date, as a UTC-midnight day so it lines up with Jira's dates. */
export function todayUTC(now = Date.now()): number {
  const d = new Date(now);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
}

/** Days an open ticket is past its planned end; 0 when on time, finished or unplanned. */
export function lateDays(t: { statusCategory: string; planEnd: string }, today: number, end = t.planEnd): number {
  if (t.statusCategory === 'done' || !end) return 0;
  return Math.max(0, Math.round((today - parseDay(end)) / DAY));
}

/**
 * Where a dropped span sits against today decides the ticket's status:
 * wholly after today it hasn't started; across today it's in progress; wholly
 * on or before today it's finished.
 */
export function statusFor(start: string, end: string, today: number): 'todo' | 'inprogress' | 'done' {
  if (parseDay(start) > today) return 'todo';
  if (parseDay(end) < today) return 'done';
  return 'inprogress';
}
