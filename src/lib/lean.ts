// Lean Mission Control (gh#509): what a ticket's time went to, from what's already true. Each item's
// life (started → merged or closed, else now) is read off the crew log and GitHub's word on its PR as
// building (Builder and Reviewer at work, fixes), waiting on people (Lannon's questions, his word or
// park, the PR waiting on CodeRabbit and the PM's merge) or waiting on Mission Control (a seat not
// running, a window closed, a hold, a PR MC couldn't open); every MC stop on record (gh#461 defects:
// permission dialogs, menus, wakes, refused ops commands) is MC time on top, whatever the log said.
// Shares only, so items running side by side count each. Pure and client-safe: the reads are lean-read.ts.
import type { Item, Loop } from "./build-loop.ts";
import type { LogLine } from "./crew.ts";
import type { Defect } from "./defects.ts";

export type Mode = "building" | "mc" | "people";
/** Milliseconds of item time in each mode. */
export type Overhead = Record<Mode, number>;
export type StopLike = Pick<Defect, "kind" | "key" | "seat" | "since" | "ended" | "waited_ms">;
type Crewish = { key: string; log: LogLine[]; loop?: Loop; plan?: { steps?: Record<string, Loop>; parked?: { at: string } } };

// A log line's word on what the item waits on from here; the first that matches wins. Null: no change.
const END = /has left the loop|closed on GitHub without merging|it was already done|split .+ into/i;
const MC = /^stuck:|not running|window closed|session ended|couldn't be woken|couldn't be typed|wake for .+ failed|couldn't open|couldn't start|wait at the floor|change sets wait|at a dialog|is stuck|opens its PR once it can|wasn't pushed|hasn't triaged|no task lead to triage/i;
const PEOPLE = /needs Lannon|waits? on Lannon|Lannon's word|reviewer approved|opened PR #|adopted: PR #|pushed the reviewed fix/i;
const BUILD = /handed .+ to the builder|is next on the branch|started|finished|sent .+ back|Lannon told|No answer from Lannon|woken|resumed|no longer stuck|triaged|back to the Builder|adopted: .+ was pushed|rebases? cleanly/i;

/** What a crew log line says the item waits on from here, "end" when it left the loop, or null. Pure. */
export function lineMode(text: string): Mode | "end" | null {
  if (END.test(text)) return "end";
  if (MC.test(text)) return "mc";
  if (PEOPLE.test(text)) return "people";
  if (BUILD.test(text)) return "building";
  return null;
}

const ms = (iso: string | undefined | null) => (iso ? Date.parse(iso) : NaN);
type Span = { from: number; to: number; mode: Mode };

/** An item's life as spans, from its start to its merge or close (else `at`). Null: it never started. */
export function itemSpans(i: Item, lines: LogLine[], at: string, parkedAt?: string): Span[] | null {
  const start = ms(i.started);
  if (!Number.isFinite(start) || i.legacy) return null;
  const done = i.state === "merged" ? ms(i.pr?.merged) || ms(i.updated) : i.state === "closed" ? ms(i.updated) : ms(at);
  const ev: { t: number; mode: Mode | "end" }[] = [];
  for (const l of lines) { const m = lineMode(l.text); if (m) ev.push({ t: ms(l.ts), mode: m }); }
  // GitHub's word (review-labels.ts): a PR sent back is the Builder's again; merged ends it.
  for (const g of i.github ?? []) ev.push({ t: ms(g.at), mode: g.kind === "merged" ? "end" : ["label", "review", "ci", "conflict", "behind"].includes(g.kind) ? "building" : "people" });
  if (i.waiting) ev.push({ t: ms(i.waiting.since), mode: "people" });
  if (parkedAt && i.state !== "merged" && i.state !== "closed") ev.push({ t: ms(parkedAt), mode: "people" });
  ev.sort((a, b) => a.t - b.t);
  const out: Span[] = [];
  let from = start, mode: Mode = "building";
  for (const e of ev) {
    if (!Number.isFinite(e.t) || e.t < start) continue;
    const t = Math.min(e.t, done);
    if (t > from) out.push({ from, to: t, mode });
    from = Math.max(from, t);
    if (e.mode === "end" || t >= done) return out;
    mode = e.mode;
  }
  if (done > from) out.push({ from, to: done, mode });
  return out;
}

/** When a stop ended: its own end, else its wait, else (a refusal, a point on record) when its item next moved. Pure. */
export function stopEnd(d: StopLike, nextMove: string | null, at: string): number {
  if (d.ended && d.waited_ms) return ms(d.since) + d.waited_ms;
  if (!d.ended) return ms(at);
  return Math.max(ms(d.since), Math.min(ms(nextMove) || ms(at), ms(at)));
}

/** The union of intervals, sorted and merged. */
function union(xs: [number, number][]): [number, number][] {
  const s = xs.filter(([a, b]) => b > a).sort((p, q) => p[0] - q[0]), out: [number, number][] = [];
  for (const [a, b] of s) { const last = out.at(-1); if (last && a <= last[1]) last[1] = Math.max(last[1], b); else out.push([a, b]); }
  return out;
}
const overlap = (a: number, b: number, u: [number, number][]) => u.reduce((s, [x, y]) => s + Math.max(0, Math.min(b, y) - Math.max(a, x)), 0);

/**
 * A crew's item time by mode: its loop's items and every plan step's, `only` those keys when given
 * (a ticket's sub-tasks on its epic's master plan). The stops that name an item or one of its loop's
 * seats are MC time where they overlap it. Pure.
 */
export function overheadOf(c: Crewish, stops: StopLike[], at: string, only?: Set<string>): Overhead {
  const o: Overhead = { building: 0, mc: 0, people: 0 };
  const loops = [...(c.loop ? [c.loop] : []), ...Object.values(c.plan?.steps ?? {})];
  for (const l of loops) {
    const seats = new Set([l.seats?.builder?.id, l.seats?.reviewer?.id].filter(Boolean));
    for (const i of l.items ?? []) {
      const k = i.key.toUpperCase();
      if (only && !only.has(k)) continue;
      const lines = (c.log ?? []).filter((x) => x.subtask?.toUpperCase() === k).sort((p, q) => p.ts.localeCompare(q.ts));
      const spans = itemSpans(i, lines, at, c.plan?.parked?.at);
      if (!spans) continue;
      const mine = stops.filter((d) => d.key?.toUpperCase() === k || (d.seat && seats.has(d.seat)));
      const u = union(mine.map((d) => [ms(d.since), stopEnd(d, lines.find((x) => x.ts > d.since)?.ts ?? null, at)]));
      for (const s of spans) {
        const stopped = s.mode === "mc" ? 0 : overlap(s.from, s.to, u);
        o[s.mode] += s.to - s.from - stopped;
        o.mc += stopped;
      }
    }
  }
  return o;
}

export const addOverhead = (a: Overhead, b: Overhead): Overhead => ({ building: a.building + b.building, mc: a.mc + b.mc, people: a.people + b.people });

/** Whole percentages that add up to 100 (largest remainder). Null when there's no item time yet. Pure. */
export function sharePct(o: Overhead): Overhead | null {
  const total = o.building + o.mc + o.people;
  if (total <= 0) return null;
  const keys: Mode[] = ["building", "mc", "people"];
  const raw = keys.map((k) => (o[k] / total) * 100), floor = raw.map(Math.floor);
  let left = 100 - floor.reduce((s, x) => s + x, 0);
  for (const j of raw.map((x, n) => [x - floor[n], n] as const).sort((p, q) => q[0] - p[0])) { if (left-- <= 0) break; floor[j[1]]++; }
  return { building: floor[0], mc: floor[1], people: floor[2] };
}

const hours = (n: number) => (n < 3_600_000 ? `${Math.round(n / 60_000)} min` : `${(n / 3_600_000).toFixed(1)} h`);

/** "building 62% · waiting on MC 30% · waiting on people 8%", or null with no item time. Pure. */
export function shareLine(o: Overhead): string | null {
  const p = sharePct(o);
  return p ? `building ${p.building}% · waiting on MC ${p.mc}% · waiting on people ${p.people}%` : null;
}
/** The share line with the item time it's out of, for ops chain. */
export const shareDetail = (o: Overhead) => { const l = shareLine(o); return l ? `${l} (of ${hours(o.building + o.mc + o.people)} item time)` : null; };

/** What a Builder reads when Mission Control refuses its ops command (gh#509): how its work goes on without it. Pure. */
export function goOnWithout(argv: string[], seat: string, ops = "ops"): string | null {
  const builder = /:builder$/.test(seat) || seat.startsWith("agent:");
  if (!builder || argv[0] !== "agent" || argv[1] === "push") return null;
  const sub = argv.slice(2).find((w) => /^[A-Z][A-Z0-9]+-\d+$/i.test(w))?.toUpperCase();
  return `Your work doesn't wait on this (gh#509). Once it's committed and tested, run  ${ops} agent push${sub ? ` ${sub}` : ""}  : it pushes your branch and opens its PR, and the next heartbeat takes it from there (CodeRabbit and the PM review and merge). This refusal is logged for Mission Control to fix (gh#461); say in this window what you did.`;
}
