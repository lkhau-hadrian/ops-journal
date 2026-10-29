import { describe, expect, it } from './expect.ts';
import { barSpan, dayAt, byRank, dragPlan, fmtDay, groupByEpic, groupByTheme, groupingFor, isWeekend, lateDays, onTimeline, parseDay, spansFor, statusFor, todayUTC, weekStart, windowFor } from '../timeline.ts';
import type { Task } from '@/lib/pm/types';

const task = (over: Partial<Task>): Task => ({
  key: 'X-1', url: '', title: 't', theme: '', epic: '', isEpic: false, project: 'LITT', projectSource: 'derived', status: 'To Do',
  statusCategory: 'todo', priority: '', jiraPriority: '', owner: '', requester: '',
  start: '2026-10-12', startSource: 'today', end: '2026-10-19', endSource: 'placeholder',
  scheduled: false, actualStart: '', actualEnd: '', planStart: '', planEnd: '', rank: '', children: 0, childrenDone: 0, comments: 0, unread: 0, milestones: [], missing: null, ...over,
});
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const today = parseDay('2026-10-14');

describe('timeline', () => {
  it('snaps to Monday', () => {
    expect(iso(weekStart(parseDay('2026-10-15')))).toBe('2026-10-12');
    expect(iso(weekStart(parseDay('2026-10-12')))).toBe('2026-10-12');
  });

  it('week scale is a fixed 10-column frame, one week back', () => {
    const r = windowFor([], today);
    expect(iso(r.from)).toBe('2026-10-05');
    expect(r.cols).toHaveLength(10);
    expect(fmtDay(r.cols[9])).toBe('7 Dec');
    // a far-off end date does not widen the frame; the bar is clipped instead
    expect(windowFor([task({ end: '2027-12-01' })], today).cols).toHaveLength(10);
    expect(barSpan({ start: '2026-10-14', end: '2027-12-01' }, r).clipRight).toBe(true);
  });

  it('day scale is a fixed 28-day frame, one week back', () => {
    const r = windowFor([], today, 'day');
    expect(iso(r.from)).toBe('2026-10-07');
    expect(r.cols).toHaveLength(28);
    expect(iso(r.cols[1])).toBe('2026-10-08');
    expect(windowFor([task({ end: '2027-01-01' })], today, 'day').cols).toHaveLength(28);
  });

  it('the frame slides with today and never grows with old work', () => {
    const r = windowFor([task({ statusCategory: 'inprogress', start: '2026-06-01', end: '2026-10-20' })], today);
    expect(iso(r.from)).toBe('2026-10-05');
    const later = windowFor([], parseDay('2026-10-21'));
    expect(iso(later.from)).toBe('2026-10-12');
    // finished work that has slipped off the left edge is no longer on the timeline
    expect(onTimeline(task({ statusCategory: 'done', start: '2026-09-01', end: '2026-10-04' }), r)).toBe(false);
    expect(onTimeline(task({ statusCategory: 'done', start: '2026-09-01', end: '2026-10-06' }), r)).toBe(true);
  });

  it('a one-day bar is one column wide on the day scale', () => {
    const r = windowFor([], today, 'day');
    const s = barSpan(task({ start: '2026-10-14', end: '2026-10-14' }), r);
    expect(s.width * r.cols.length).toBeCloseTo(1);
    expect(s.left * r.cols.length).toBeCloseTo(7); // a week back
  });

  it('today is the local calendar date, not the UTC one', () => {
    const lateEvening = new Date(2026, 9, 12, 23, 35).getTime(); // 12 Oct, 11:35 PM local
    expect(iso(todayUTC(lateEvening))).toBe('2026-10-12');
  });

  it('draws actual work solid and plans outlined, only from real dates', () => {
    const r = windowFor([], today);
    expect(spansFor(task({}), r, today)).toEqual({});
    const open = spansFor(task({ statusCategory: 'inprogress', actualStart: '2026-10-12' }), r, today);
    expect(open.actual?.open).toBe(true);
    expect(open.actual?.span).toEqual(barSpan({ start: '2026-10-12', end: '2026-10-14' }, r)); // runs to today
    expect(open.plan).toBeUndefined();
    const done = spansFor(task({ statusCategory: 'done', actualStart: '2026-10-12', actualEnd: '2026-10-13', planStart: '2026-10-01', planEnd: '2026-10-20' }), r, today);
    expect(done.actual).toMatchObject({ done: true, open: false });
    expect(done.plan).toBeUndefined(); // a finished ticket draws no plan outline over its bar
    const planned = spansFor(task({ planStart: '2026-10-20', planEnd: '2026-10-30' }), r, today);
    expect(planned.plan).toMatchObject({ start: '2026-10-20', end: '2026-10-30', startSaved: true });
  });

  it('one bar, one start: fill and outline share the start the person placed', () => {
    const r = windowFor([], today, 'day');
    // Placed to start 6 Oct, Jira says work began the 8th: both fill and outline start the 6th.
    const a = spansFor(task({ statusCategory: 'inprogress', actualStart: '2026-10-08', planStart: '2026-10-06', planEnd: '2026-10-22' }), r, today);
    expect(a.plan).toMatchObject({ start: '2026-10-06', end: '2026-10-22' });
    expect(a.actual?.span.left).toBe(a.plan?.span.left);
    // Placed to start after work began: same rule, one start.
    const b = spansFor(task({ statusCategory: 'inprogress', actualStart: '2026-10-08', planStart: '2026-10-10', planEnd: '2026-10-18' }), r, today);
    expect(b.actual?.span.left).toBe(b.plan?.span.left);
    // Placed wholly in the future while still in progress: outline only, no fill yet.
    const c = spansFor(task({ statusCategory: 'inprogress', actualStart: '2026-10-08', planStart: '2026-10-20', planEnd: '2026-10-24' }), r, today);
    expect(c.actual).toBeUndefined();
  });

  it('the now line decides status: after it = to do, across it = in progress, before it = done', () => {
    expect(statusFor('2026-10-15', '2026-10-20', today)).toBe('todo');       // starts tomorrow
    expect(statusFor('2026-10-10', '2026-10-20', today)).toBe('inprogress'); // straddles today
    expect(statusFor('2026-10-14', '2026-10-14', today)).toBe('inprogress'); // starts today
    expect(statusFor('2026-10-10', '2026-10-14', today)).toBe('inprogress'); // ends today: still open
    expect(statusFor('2026-10-06', '2026-10-13', today)).toBe('done');       // ended yesterday
  });

  it('a due date alone plans from where work started, or today', () => {
    const r = windowFor([], today);
    expect(spansFor(task({ actualStart: '2026-10-12', planEnd: '2026-10-30' }), r, today).plan).toMatchObject({ start: '2026-10-12', startSaved: false });
    expect(spansFor(task({ planEnd: '2026-10-30' }), r, today).plan?.start).toBe('2026-10-14');
    expect(spansFor(task({ planEnd: '2026-10-01' }), r, today).plan?.start).toBe('2026-10-01'); // overdue: never start after the end
  });

  it('dragging moves, resizes, and never lets the end cross the start', () => {
    expect(dragPlan('2026-10-20', '2026-10-30', 'move', 7, false)).toEqual({ start: '2026-10-27', end: '2026-11-06' });
    expect(dragPlan('2026-10-20', '2026-10-30', 'start', 3, false)).toEqual({ start: '2026-10-23', end: '2026-10-30' });
    expect(dragPlan('2026-10-20', '2026-10-30', 'end', -20, false)).toEqual({ start: '2026-10-20', end: '2026-10-20' });
    expect(dragPlan('2026-10-20', '2026-10-30', 'start', -40, false).start).toBe('2026-09-10');
    // With the start locked (Jira can't save it yet), every drag only moves the end.
    expect(dragPlan('2026-10-20', '2026-10-30', 'move', 7, true)).toEqual({ start: '2026-10-20', end: '2026-11-06' });
  });

  it('maps a pointer position to the day under it, clamped to the window', () => {
    const r = windowFor([], today, 'day'); // 28 days from 7 Oct
    expect(new Date(dayAt(0, 280, r)).toISOString().slice(0, 10)).toBe('2026-10-07');
    expect(new Date(dayAt(75, 280, r)).toISOString().slice(0, 10)).toBe('2026-10-14');
    expect(new Date(dayAt(9999, 280, r)).toISOString().slice(0, 10)).toBe('2026-11-03');
  });

  it('knows weekends', () => {
    expect(isWeekend(parseDay('2026-10-17'))).toBe(true);
    expect(isWeekend(parseDay('2026-10-19'))).toBe(false);
  });

  it('clips bars that start before the window', () => {
    const r = windowFor([], today); // 5 Oct … 13 Dec, 10 weeks
    const s = barSpan(task({ start: '2026-09-01', end: '2026-10-18' }), r);
    expect(s.left).toBe(0);
    expect(s.clipLeft).toBe(true);
    expect(s.clipRight).toBe(false);
    expect(s.width).toBeCloseTo(14 / 70); // 5 Oct → 18 Oct inclusive
  });

  it('treats the end date as inclusive and never draws a zero-width bar', () => {
    const r = windowFor([], today);
    const one = barSpan(task({ start: '2026-10-13', end: '2026-10-13' }), r);
    const two = barSpan(task({ start: '2026-10-13', end: '2026-10-14' }), r);
    expect(one.width).toBeGreaterThan(0);
    expect(two.width).toBeCloseTo(one.width * 2);
  });

  it('keeps open work and recently finished work only', () => {
    const r = windowFor([], today);
    expect(onTimeline(task({}), r)).toBe(true);
    expect(onTimeline(task({ statusCategory: 'done', end: '2026-10-12' }), r)).toBe(true);
    expect(onTimeline(task({ statusCategory: 'done', end: '2026-09-01' }), r)).toBe(false);
  });

  it('groups by theme in roadmap order, keeping empty themes and dropping an empty unthemed bucket', () => {
    const themes = [
      { id: 'pm-theme-1', name: 'NDA lifecycle', summary: '' },
      { id: 'pm-theme-2', name: 'Ironclad CLM', summary: '' },
      { id: 'pm-theme-3', name: 'Federal contracts', summary: '' },
      { id: '', name: 'Not yet on the roadmap', summary: '' },
    ];
    const g = groupByTheme([
      task({ key: 'A', theme: 'pm-theme-3' }),
      task({ key: 'B', theme: 'pm-theme-1', statusCategory: 'done' }),
      task({ key: 'C', theme: 'pm-theme-1' }),
    ], themes);
    expect(g.map((x) => x.theme.name)).toEqual(['NDA lifecycle', 'Ironclad CLM', 'Federal contracts']);
    expect(g.map((x) => x.number)).toEqual([1, 2, 3]);
    expect(g[0]).toMatchObject({ done: 1 });
    expect(g[1].tasks).toHaveLength(0);
    // unthemed work lands in General by id, even when General is not the last theme
    const eight = [...themes.filter((t) => t.id), { id: 'pm-theme-7', name: 'General', summary: '' }, { id: 'pm-theme-8', name: 'Future Projects - Not in Process', summary: '' }];
    const withUnthemed = groupByTheme([task({ theme: '' })], eight);
    expect(withUnthemed.find((x) => x.theme.id === 'pm-theme-7')!.tasks).toHaveLength(1);
    expect(withUnthemed.find((x) => x.theme.id === 'pm-theme-8')!.tasks).toHaveLength(0);
  });

  it('groups by project: epics in their order, tickets by rank, the rest last; empty done epics drop out', () => {
    const e1 = task({ key: 'E-1', isEpic: true }), e2 = task({ key: 'E-2', isEpic: true, statusCategory: 'done' }), e3 = task({ key: 'E-3', isEpic: true });
    const g = groupByEpic([
      e1,
      task({ key: 'B', epic: 'E-1', rank: '0|b' }),
      task({ key: 'A', epic: 'E-1', rank: '0|a', statusCategory: 'done' }),
      task({ key: 'C', epic: 'GONE-1' }),
      task({ key: 'D' }),
    ], [e3, e1, e2]);
    expect(g.map((x) => x.epic?.key ?? '')).toEqual(['E-3', 'E-1', '']);
    expect(g[1].tasks.map((t) => t.key)).toEqual(['A', 'B']);
    expect(g[1].done).toBe(1);
    expect(g[2].tasks.map((t) => t.key)).toEqual(['C', 'D']);
  });

  it('keeps an empty No project group whenever there are projects, so a ticket can be dropped out of one', () => {
    const e1 = task({ key: 'E-1', isEpic: true });
    const g = groupByEpic([task({ key: 'A', epic: 'E-1' })], [e1]);
    expect(g.map((x) => x.epic?.key ?? '')).toEqual(['E-1', '']);
    expect(g[1].tasks).toHaveLength(0);
    expect(groupByEpic([task({ key: 'A' })], [])).toHaveLength(1); // no projects: just the one list
  });

  it('keeps a finished project while it has a ticket showing, and drops it once empty', () => {
    const done = task({ key: 'E-1', isEpic: true, statusCategory: 'done' });
    expect(groupByEpic([task({ key: 'A', epic: 'E-1' })], [done]).map((x) => x.epic?.key ?? '')).toEqual(['E-1', '']);
    expect(groupByEpic([], [done]).map((x) => x.epic?.key ?? '')).toEqual(['']);
  });

  it('groups by theme when the board has no projects, whatever was picked', () => {
    const e = [task({ key: 'E-1', isEpic: true })];
    expect(groupingFor('epic', [])).toBe('theme');
    expect(groupingFor(null, [])).toBe('theme');
    expect(groupingFor(null, e)).toBe('epic');
    expect(groupingFor('theme', e)).toBe('theme');
  });

  it('sorts by rank with unranked tickets last, the same way every time', () => {
    const keys = (ts: Task[]) => [...ts].sort(byRank).map((t) => t.key);
    const a = task({ key: 'A', rank: '0|b' }), b = task({ key: 'B', rank: '' }), c = task({ key: 'C', rank: '0|a' }), d = task({ key: 'D', rank: '' });
    expect(keys([b, a, d, c])).toEqual(['C', 'A', 'B', 'D']);
    expect(keys([d, c, b, a])).toEqual(['C', 'A', 'D', 'B']);
    expect(byRank(a, b)).toBe(-1);
    expect(byRank(b, a)).toBe(1);
  });

  it('counts days past the planned end for open work only', () => {
    expect(lateDays(task({ statusCategory: 'inprogress', planEnd: '2026-10-11' }), today)).toBe(3);
    expect(lateDays(task({ statusCategory: 'todo', planEnd: '2026-10-13' }), today)).toBe(1);
    expect(lateDays(task({ statusCategory: 'inprogress', planEnd: '2026-10-14' }), today)).toBe(0); // due today is not late
    expect(lateDays(task({ statusCategory: 'done', planEnd: '2026-10-01' }), today)).toBe(0);
    expect(lateDays(task({ statusCategory: 'inprogress' }), today)).toBe(0);
  });
});
