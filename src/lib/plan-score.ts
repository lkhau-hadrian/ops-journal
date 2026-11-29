// The plan's scoreboard (gh#174 piece 7, docs/plans-on-the-map.md §7.5): a row per step on the
// ticket page's Plan tab. Each step's numbers are the retro scoreboard's own (scoreboard.ts rowOf:
// review rounds, CI cycles, lines, hours), read from its own loop, plus what only a plan has:
//
//   estimate    the Planner's size (S/M/L, ~lines) beside the lines it came to
//   in line     how long it waited for the one Reviewer (plan-desk.ts), all rounds together
//   restacks    how many times it was moved onto a new base, and how many of those carried the
//               approval over; a carried round is Mission Control's, never counted as a send-back
//
// The same rule as the retro: unknown is not zero. A number not measured is null and shows "–".
// Client-safe: no node imports; the route reads the PR histories and hands them in.
import type { Item } from "./build-loop.ts";
import type { PlanCrew, Plan, StepId } from "./plan.ts";
import type { History } from "./prs.ts";
import { firstDone, rowOf, type Flag, type Row } from "./scoreboard.ts";

/** A carried-over approval: Mission Control's round on a restacked head (plan-restack.ts carry). */
export const carriedRound = (r: Item["rounds"][number]) => r.verdict === "approved" && /^Restacked by Mission Control after /.test(r.notes ?? "");
/** A send-back from a check he added (plan-check.ts, gh#193 193-6): the check's round, never the Reviewer's. */
export const checkRound = (r: Item["rounds"][number]) => r.verdict === "changes" && /^Check C\d+ \(/.test(r.notes ?? "");
/** A send-back Mission Control made itself (a restack whose patches changed or conflicted). */
export const restackSendBack = (r: Item["rounds"][number]) => r.verdict === "changes" && /^Mission Control: /.test(r.notes ?? "");

export type StepRow = Row & {
  step: StepId;
  title: string;
  /** The Planner's estimate, and how far the lines landed from it (net lines added, from gh). */
  estimate: { est: "S" | "M" | "L"; loc: number | null; off: number | null };
  /** Hours it waited in line for the one Reviewer; null when it never waited (or started before the desk kept time). */
  inLine: number | null;
  restacks: number;
  carried: number;
  /** The checks after it that failed it, all rounds (counted apart from the Reviewer's send-backs). */
  checkRounds: number;
  /** Not started yet: no loop, so nothing measured. */
  notStarted: boolean;
};

export type PlanScore = {
  key: string;
  revision: number;
  rows: StepRow[];
  started: number;
  merged: number;
  sentBack: number;
  /** Fails from the checks he added, all steps together. */
  checkRounds: number;
  restacks: number;
  carried: number;
  /** Lines over the Planner's estimates, all steps together; null when none measured. */
  overEstimate: number | null;
  flags: Flag[];
};

/** A step's retro row from the Reviewer's own rounds: Mission Control's restack rounds (a carried approval, a send-back after a move) aren't the Reviewer's. */
const stepRow = (i: Item, h: History | null, log: { ts: string; text: string }[]): Row =>
  rowOf({ ...i, rounds: i.rounds.filter((r) => !carriedRound(r) && !restackSendBack(r) && !checkRound(r)) }, h, firstDone(log, i.key));

/** Every step of the plan in plan order: started ones with their numbers, the rest marked not started. */
export function planScore(p: Plan, crew: Pick<PlanCrew, "steps" | "stacks" | "deskWaits" | "checks">, log: { ts: string; text: string }[], history: (url: string) => History | null): PlanScore {
  const rows: StepRow[] = p.steps.map((s) => {
    const i = crew.steps?.[s.id]?.items[0];
    const st = crew.stacks?.[s.id];
    const restacks = st?.restacks?.length ?? 0, carried = i?.rounds.filter(carriedRound).length ?? 0;
    const checkRounds = (p.agents?.checks ?? []).filter((c) => c.after === s.id).reduce((n, c) => n + (crew.checks?.[c.id]?.rounds.filter((r) => r.verdict === "fail").length ?? 0), 0);
    const base = { step: s.id, title: s.title, estimate: { est: s.size.est, loc: s.size.loc ?? null, off: null as number | null }, restacks, carried, checkRounds };
    if (!i) {
      const none: Row = { key: s.subtask ?? s.id, state: "queued", pr: null, sentBack: 0, yours: null, ci: null, size: null, hours: { building: null, review: null, lannon: null, ready: null, merge: null }, flags: [], causes: [] };
      return { ...none, ...base, inLine: null, notStarted: true };
    }
    const r = stepRow(i, i.pr ? history(i.pr.url) : null, log);
    const off = r.size && s.size.loc ? r.size.add - s.size.loc : null;
    const waited = crew.deskWaits?.[s.id];
    return { ...r, ...base, estimate: { ...base.estimate, off }, inLine: waited === undefined ? null : Math.round(waited / 360_000) / 10, notStarted: false };
  });
  const live = rows.filter((r) => !r.notStarted);
  const offs = live.map((r) => r.estimate.off).filter((x): x is number => x !== null);
  return {
    key: p.key, revision: p.revision, rows,
    started: live.length,
    merged: live.filter((r) => r.state === "merged").length,
    sentBack: live.reduce((n, r) => n + r.sentBack, 0),
    checkRounds: rows.reduce((n, r) => n + r.checkRounds, 0),
    restacks: live.reduce((n, r) => n + r.restacks, 0),
    carried: live.reduce((n, r) => n + r.carried, 0),
    overEstimate: offs.length ? offs.filter((x) => x > 0).reduce((a, b) => a + b, 0) : null,
    flags: (["rounds", "over", "reworked"] as Flag[]).filter((f) => live.some((r) => r.flags.includes(f))),
  };
}

const plural = (k: number, w: string) => `${k} ${w}${k === 1 ? "" : "s"}`;
/** The plan in one line, for the Plan tab's head. */
export function planScoreLine(s: PlanScore): string {
  return [
    `${s.started} of ${s.rows.length} steps started, ${s.merged} merged`,
    `${plural(s.sentBack, "send-back")} by the Reviewer`,
    ...(s.checkRounds ? [`${plural(s.checkRounds, "fail")} from the checks`] : []),
    `${plural(s.restacks, "restack")}${s.restacks ? `, ${s.carried} carried the approval over` : ""}`,
    ...(s.overEstimate !== null ? [`${s.overEstimate} lines over the Planner's estimates`] : []),
  ].join(" · ");
}

