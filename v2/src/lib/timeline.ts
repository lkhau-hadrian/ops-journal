// Where the Workshop's timeline puts things (gh#193 193-3, docs/ticket-workshop.md §4): a row per
// step (and per check) from plan-time.ts's forecast, on one clock axis. Each row: its estimate
// hatched from start to end, the p25…p75 whisker, and what has happened solid (built, then in
// review, or approved). Over them: now, "PRs ready", "merged at your usual pace", and the Jira due
// date, a line when it's on the axis, words at the edge when it's off it. Pure and client-safe.
import { spareWords, type Forecast, type Row } from "../../../src/lib/plan-time.ts";

const H = 3_600_000;
const PT = "America/Los_Angeles";

/** The end of a Jira due date's day, Lannon's day (Pacific), as ms: "2026-12-01" is due by 23:59 PT that day. */
export function endOfDayPT(day: string): number {
  const noon = Date.parse(`${day}T12:00:00Z`);
  const off = new Intl.DateTimeFormat("en-US", { timeZone: PT, timeZoneName: "shortOffset" }).formatToParts(noon).find((p) => p.type === "timeZoneName")?.value ?? "GMT-8";
  const m = /GMT([+-]\d+)(?::(\d+))?/.exec(off), hours = m ? Number(m[1]) : -8, mins = m?.[2] ? Number(m[2]) * Math.sign(hours || 1) : 0;
  return Date.parse(`${day}T23:59:59Z`) - (hours * 60 + mins) * 60_000;
}

/** A clock time as the axis reads it: "14:00", with the day when the axis spans more than one. */
const clock = (t: number, days: boolean) => new Date(t).toLocaleString("en-GB", { timeZone: PT, ...(days ? { weekday: "short", day: "numeric" } : {}), hour: "2-digit", minute: "2-digit", hour12: false }).replace(",", "");

/** Tick spacing: about six ticks across, on whole hours. */
const STEPS_H = [1, 2, 3, 6, 12, 24, 48, 72, 168];

export type TBar = { x: number; w: number; cls: "work" | "rev" | "ok" | "stuck" };
export type TRow = { id: string; kind: Row["kind"]; y: number; est: { x: number; w: number } | null; whisk: { x1: number; x2: number } | null; act: TBar[]; waits: boolean; placed: boolean; text: string };
export type TMark = { x: number; label: string } | null;
export type Laid = {
  w: number; h: number; left: number; rowH: number; top: number;
  ticks: { x: number; label: string }[];
  rows: TRow[];
  now: TMark; ready: TMark; merged: TMark;
  due: { x: number | null; edge: "in" | "after" | "before"; label: string } | null;
};

/**
 * The timeline laid out at `width` px. `stuck` names the steps whose actual bar is red. The axis runs
 * from the earliest start (or now) to the latest finish mark, a little past; the due date joins it
 * when that doesn't squash the work into a sliver (within twice the work's own span).
 */
export function layoutTime(f: Pick<Forecast, "rows" | "ready" | "merged">, o: { now: number; due: number | null; width: number; stuck?: Set<string>; rowH?: number }): Laid {
  const rowH = o.rowH ?? 24, top = 48, left = Math.round(Math.min(180, Math.max(110, o.width * 0.28))), right = o.width - 14;
  const placed = f.rows.filter((r) => r.start !== null);
  const t0 = Math.min(o.now, ...placed.map((r) => r.actual.started ? Date.parse(r.actual.started) : r.start!));
  let t1 = Math.max(o.now + H, f.ready ?? 0, f.merged ?? 0, ...placed.flatMap((r) => [r.end ?? 0, r.whisker?.[1] ?? 0]));
  const span = t1 - t0;
  if (o.due !== null && o.due > t1 && o.due - t0 <= 2 * span) t1 = o.due;
  t1 += (t1 - t0) * 0.04;
  const x = (t: number) => left + ((right - left) * (t - t0)) / (t1 - t0);
  const clampX = (t: number) => Math.max(left, Math.min(right, x(t)));
  const step = (STEPS_H.find((s) => (t1 - t0) / (s * H) <= 7) ?? 168) * H, days = t1 - t0 > 20 * H;
  const ticks: Laid["ticks"] = [];
  for (let t = Math.ceil(t0 / step) * step; t <= t1; t += step) ticks.push({ x: x(t), label: clock(t, days) });

  const rows: TRow[] = f.rows.map((r, i) => {
    const y = top + i * rowH;
    if (r.start === null) return { id: r.id, kind: r.kind, y, est: null, whisk: null, act: [], waits: r.waits, placed: false, text: r.text };
    const a = r.actual, started = a.started ? Date.parse(a.started) : null, done = a.done ? Date.parse(a.done) : null, ok = a.approved ? Date.parse(a.approved) : null;
    const act: TBar[] = [];
    const bar = (from: number, to: number, cls: TBar["cls"]) => { if (to > from) act.push({ x: x(from), w: x(to) - x(from), cls }); };
    if (started !== null) {
      if (ok !== null) bar(started, ok, "ok");
      else if (o.stuck?.has(r.id)) bar(started, o.now, "stuck");
      else if (done !== null) { bar(started, done, "work"); bar(done, Math.max(done, o.now), "rev"); }
      else bar(started, o.now, "work");
    }
    const end = r.end ?? o.now;
    return { id: r.id, kind: r.kind, y, est: ok !== null ? null : { x: x(r.start), w: Math.max(2, x(end) - x(r.start)) }, whisk: r.whisker ? { x1: clampX(r.whisker[0]), x2: clampX(r.whisker[1]) } : null, act, waits: r.waits, placed: true, text: r.text };
  });

  const mark = (t: number | null, label: string): TMark => (t === null ? null : { x: x(t), label });
  const due = o.due === null ? null : (() => {
    const spare = f.ready === null ? null : o.due! - f.ready;
    const when = new Date(o.due!).toLocaleDateString("en-GB", { timeZone: PT, weekday: "short", day: "numeric", month: "short" });
    const label = `Due ${when}${spare === null ? "" : ` · ${spareWords(spare)}`}`;
    const at = x(o.due!);
    return at > right ? { x: null, edge: "after" as const, label: `${label} →` } : at < left ? { x: null, edge: "before" as const, label: `← ${label}` } : { x: at, edge: "in" as const, label };
  })();
  return {
    w: o.width, h: top + f.rows.length * rowH + 34, left, rowH, top, ticks, rows,
    now: mark(o.now, `now ${clock(o.now, false)}`),
    ready: mark(f.ready, f.ready === null ? "" : `PRs ready ${clock(f.ready, days)}`),
    merged: mark(f.merged, f.merged === null ? "" : `merged ~${clock(f.merged, days)} at your pace`),
    due,
  };
}
