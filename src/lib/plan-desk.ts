// The Reviewer desk (gh#174 piece 5, docs/plans-on-the-map.md §5): one Reviewer for every step of
// a planned ticket. Up to three steps build at once, but only one Reviewer window is ever open:
// the step it's on. A step whose Builder says done while the desk is on another waits in line,
// oldest first; when the desk's step gets its verdict, its Reviewer window closes (its conversation
// kept, for that step's later rounds) and the next in line is woken. Each step's review is its own
// conversation on its own seat (seat:<KEY>:S<n>:reviewer), so the Reviewer never carries one step
// into another's review (Q5 (a)).
//
// It plugs in through the Io the loop already takes (DNT-1): loop-cli's done wakes the Reviewer as
// it always does, and the desk decides whether that wake opens a window now or waits in line.
// Pure enough to test: the windows are the Io's.
import { openPr, type Item, type Loop } from "./build-loop.ts";
import { log } from "./crew.ts";
import type { Io } from "./loop-cli.ts";
import type { StepId } from "./plan.ts";
import type { Planned } from "./plan-cli.ts";

/** The desk on the crew: the step the Reviewer is on, since when, and the steps waiting for it, oldest first. */
export type Desk = { on: StepId | null; since: string | null; line: { step: StepId; at: string; note?: string }[] };
export const deskOf = (c: Planned): Desk => (c.plan.desk ??= { on: null, since: null, line: [] });

/** The step's item waits on the Reviewer: done, and not approved (a "changes" verdict moves it out of review). */
const awaitsReview = (i: Item | undefined) => !!i && i.state === "in review" && i.rounds.at(-1)?.verdict !== "approved";

/**
 * The step's Io with its Reviewer wakes routed through the desk. When the desk is free or already
 * on this step, a wake goes through (and the desk is this step's). When it's on another step, the
 * wake waits in line: no window opens, the note is kept for when its turn comes, and the step's own
 * review conversation stays on its seat. `queued()` says which happened.
 */
export function deskIo(c: Planned, step: StepId, io: Io): { io: Io; queued: () => boolean } {
  const desk = deskOf(c);
  const l = c.plan.steps![step];
  const at = () => io.now?.() ?? new Date().toISOString();
  const busy = () => !!desk.on && desk.on !== step;
  let queued = false, note: string | undefined;
  const session = l.seats.reviewer.session;
  const wait = () => {
    if (!queued) {
      queued = true;
      desk.line = [...desk.line.filter((x) => x.step !== step), { step, at: at(), ...(note ? { note } : {}) }];
    }
  };
  const take = () => { if (!desk.on) { desk.on = step; desk.since = at(); } };
  const wrapped: Io = {
    ...io,
    brief: (role, item, n) => { if (role === "reviewer") note = n; return io.brief(role, item, n); },
    resume: io.resume && ((role, s, title) => {
      if (role !== "reviewer") return io.resume!(role, s, title);
      if (busy()) { wait(); return null; }
      take(); return io.resume!(role, s, title);
    }),
    spawn: (role, brief, title) => {
      if (role !== "reviewer") return io.spawn(role, brief, title);
      if (busy()) { wait(); return ""; }
      take(); return io.spawn(role, brief, title);
    },
    tell: (surface, text, msg) => {
      // A note typed into the reviewer's open window: only ever this step's (the desk is on it).
      if (surface === l.seats.reviewer.surface && busy()) { note = text; wait(); return true; }
      return io.tell(surface, text, msg);
    },
    woke: io.woke && ((surface, role) => { if (surface) io.woke!(surface, role); }),
  };
  return {
    io: wrapped,
    queued: () => {
      if (queued) {
        // The loop thinks a window opened ("" or none): put the seat back as it was, conversation kept.
        const seat = l.seats.reviewer;
        seat.surface = null;
        if (session) seat.session = session;
        if (/window opened|resumed its conversation/.test(seat.history.at(-1)?.what ?? "")) seat.history.pop(); // it didn't
        seat.history.push({ item: l.items[0]?.key ?? "", at: at(), what: `waits in line for the Reviewer (it's on ${desk.on}): ${desk.line.findIndex((x) => x.step === step) + 1} of ${desk.line.length}` });
      }
      return queued;
    },
  };
}

/**
 * The desk's step got its verdict, or left review (closed, merged, its item gone): its Reviewer
 * window closes, its conversation is kept on its seat for its later rounds, and the next step in
 * line is woken through `open` (which runs loop-cli's wake on that step through deskIo). Returns the
 * step woken, if any. A no-op when the desk isn't on `step`.
 */
export function releaseDesk(c: Planned, step: StepId, io: Pick<Io, "close" | "now">, open?: (next: StepId, note?: string) => void): StepId | null {
  const desk = deskOf(c);
  if (desk.on !== step) return null;
  const seat = c.plan.steps?.[step]?.seats.reviewer;
  if (seat?.surface) { io.close(seat.surface); seat.surface = null; }
  desk.on = null; desk.since = null;
  // Without an opener the line waits for whoever wakes the next (ops, after its save): nothing is taken from it here.
  return open ? drain(c, open) : null;
}

/** The next step in line whose item still waits on the Reviewer gets the desk; the rest stay in order. Steps that no longer wait leave the line. */
export function drain(c: Planned, open: (next: StepId, note?: string) => void): StepId | null {
  const desk = deskOf(c);
  if (desk.on) return null;
  desk.line = desk.line.filter((x) => awaitsReview(c.plan.steps?.[x.step]?.items[0]));
  const next = desk.line.shift();
  if (!next) return null;
  // How long it waited for the Reviewer, kept per step for the scoreboard (plan-score.ts).
  const waited = Math.max(0, Date.now() - Date.parse(next.at));
  (c.plan.deskWaits ??= {})[next.step] = (c.plan.deskWaits[next.step] ?? 0) + waited;
  log(c, `The Reviewer moves to ${next.step}, next in line${desk.line.length ? `; ${desk.line.map((x) => x.step).join(", ")} still wait${desk.line.length === 1 ? "s" : ""}` : ""}.`, null, c.plan.steps![next.step].items[0].key);
  desk.on = next.step; desk.since = new Date().toISOString(); // the desk is its before the wake, so a wake through deskIo goes straight through
  open(next.step, next.note);
  return next.step;
}

/**
 * The beat's check on the desk: the step it's on no longer waits on the Reviewer (its verdict came
 * from somewhere the CLI didn't see, it was closed, GitHub settled it) and its window is gone:
 * release it, so the line doesn't wait for ever. Returns the step woken next, if any.
 */
export function deskBeat(c: Planned, io: Pick<Io, "close" | "now" | "alive">, open?: (next: StepId, note?: string) => void): StepId | null {
  const desk = deskOf(c);
  if (desk.on) {
    const i = c.plan.steps?.[desk.on]?.items[0];
    if (awaitsReview(i)) return null;
    return releaseDesk(c, desk.on, io, open); // without an opener the line stays as it is, for ops plan next
  }
  return open ? drain(c, open) : null;
}

/** Where a step stands with the Reviewer, for the map: on the desk, its place in line, or neither. */
export function deskPlace(c: Planned, step: StepId): { on: boolean; line: number | null } {
  const d = c.plan.desk;
  if (!d) return { on: false, line: null };
  const n = d.line.findIndex((x) => x.step === step);
  return { on: d.on === step, line: n >= 0 ? n + 1 : null };
}

/** Steps waiting in line are waiting on the desk, not quiet: their Reviewer's clock reads now. */
export const inLine = (c: Planned, step: StepId) => !!c.plan.desk?.line.some((x) => x.step === step);

/** The step loops whose Builder window may close: approved by the Reviewer, so their slot is free (the conversation is kept, for a send-back). */
export const builderIdle = (l: Loop) => { const i = l.items[0]; return !!i && i.state === "in review" && i.rounds.at(-1)?.verdict === "approved"; };

/**
 * An approved step's Builder, after a command (agent.ts settleStep): its window closes, since its slot is free. Unless a PR is
 * open on its branch that the item never recorded (opened by hand, ENTAPPS-746 S1's #213, gh#443): that's recorded (openPr)
 * and the window stays. `prOf` asks GitHub; null when there's none or it can't be told.
 */
export function settleBuilder(c: Planned, step: StepId, prOf: () => { number: number; url: string } | null, close: (surface: string) => void): "recorded" | "closed" | null {
  const l = c.plan.steps![step], i = l.items[0];
  if (!builderIdle(l) || !l.seats.builder.surface) return null;
  const pr = prOf();
  if (pr) {
    openPr(l, i.key, pr);
    log(c, `${i.key}'s PR #${pr.number} is open on ${l.branch} but was never recorded (opened by hand): it is now, and ${step}'s Builder window stays open.`, null, i.key);
    return "recorded";
  }
  close(l.seats.builder.surface);
  l.seats.builder.surface = null;
  log(c, `${step}'s Builder window closed: the Reviewer approved ${i.key}, so its slot is free. Its conversation is kept for a send-back.`, null, i.key);
  return "closed";
}
