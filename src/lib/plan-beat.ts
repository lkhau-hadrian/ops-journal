// A planned ticket's beat on the heartbeat (gh#174, docs/plans-on-the-map.md §8), before its
// steps run: the Planner's question goes with its default on time (#171), a Planner quiet too
// long is nudged and then stuck (quiet.ts, the same clock a Builder runs on), a plan waiting on
// Lannon's approval is raised again once a day (waitStep, #115), and the task lead hears what's
// new, once. Approval never defaults. Pure enough to test: the windows and Jira are handed in.
import { defaultDue, defaultText, optionLabel } from "./ask.ts";
import { log } from "./crew.ts";
import type { Decision } from "./decisions.ts";
import { seatOf, type Msg } from "./inbox.ts";
import { isIssueKey, type Plan } from "./plan.ts";
import { issueNext, noteMerges, type PrOf } from "./plan-issue.ts";
import { applyDefault, type Planned } from "./plan-cli.ts";
import { quietStep, waitStep } from "./quiet.ts";

export type PlanBeatIo = {
  read: () => Plan | null;
  alive: (surface: string | null) => boolean;
  /** To the Planner's inbox (the Msg names its seat); a nudge counts only if its doorbell was typed. */
  tell: (surface: string, text: string, msg?: Msg) => boolean;
  /** When the Planner last did anything (its conversation's newest turn), or null. */
  lastActive?: () => string | null;
  ping: (p: { kind: "question" | "stuck" | "manager"; title: string; body?: string }) => void;
  decide?: (d: Omit<Decision, "key" | "ts">) => void;
  answered?: (kind: "question" | "manager") => void;
  /** The ticket's live task lead window, if any. */
  lead: () => string | null;
  /** An issue's step PRs, by branch (gh#221): their merges are noted here, so the next step can start. */
  prOf?: PrOf;
  at?: string;
};

/** `next`: an issue's next step may start now (its caller runs ops plan next). */
export type PlanBeat = { key: string; lines: string[]; told: boolean; next?: boolean };
const hm = (iso: string) => new Date(iso).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit" });

export function beatPlan(c: Planned, io: PlanBeatIo): PlanBeat {
  const at = io.at ?? new Date().toISOString();
  const before = c.log.length;
  const p = io.read();
  const seat = c.plan.planner;
  const drawing = !p || p.status === "drafting" || p.status === "changes";

  // 1. The Planner's question past its time: its default applies, the Planner hears it once.
  if (defaultDue(c.plan.ask, at)) {
    const a = applyDefault(c, io);
    const text = `[From Mission Control's heartbeat · not Lannon] ${defaultText(a, Date.parse(at))} Carry on drawing ${c.key}'s plan with that; it's in the ticket's decision log.`;
    const heard = !!seat?.surface && io.alive(seat.surface) && io.tell(seat.surface, text, { kind: "default", key: `default:${a.id}`, seat: seat.id });
    log(c, `No answer from Lannon on the Planner's question by its time: it goes with its default, ${optionLabel(a, a.default!)}.${heard ? "" : " Its window is closed: it reads the decision when it's woken."}`);
    c.plan.quiet = { lastMove: at };
  }

  // 2. The Planner's window closed while it was drawing: the draft and its conversation stay.
  if (seat?.surface && !io.alive(seat.surface)) {
    if (drawing) log(c, `The Planner's window closed while ${c.key}'s plan was ${p?.status ?? "drafting"}. Its conversation is kept: it resumes with ops plan wake ${c.key}.`);
    seat.surface = null;
  }

  // 3. Quiet too long, while it's the Planner's turn (drawing, and not waiting on Lannon's answer).
  if (drawing && seat && !c.plan.ask) {
    const moved = [c.plan.quiet?.lastMove, c.plan.since, io.lastActive?.() ?? null].filter((x): x is string => !!x).sort().at(-1)!;
    const q = c.plan.quiet && c.plan.quiet.lastMove >= moved ? c.plan.quiet : { ...c.plan.quiet, lastMove: moved };
    const step = quietStep(q, "building", false, at);
    if (step.act === "nudge") {
      const text = `[From Mission Control's heartbeat · not Lannon] Nothing new on ${c.key}'s plan for 90 minutes. If you're stuck, ask Lannon one question with its options and a default (ops plan ask ${c.key} …); otherwise propose what you have (ops plan propose ${c.key}) and say what's still open in its summary.`;
      if (seat.surface && io.alive(seat.surface) && io.tell(seat.surface, text, { kind: "nudge", key: `nudge:${c.key}:planner:${q.lastMove}`, seat: seat.id })) log(c, `Nothing new on ${c.key}'s plan for 90 minutes: Mission Control nudged the Planner.`);
      q.nudged = at; // no window, or it couldn't be typed: stuck follows in 30 minutes all the same
    } else if (step.act === "stuck") {
      q.stuck = at;
      io.ping({ kind: "stuck", title: `${c.key}'s Planner has been quiet for ${Math.round(step.minutes / 6) / 10} hours`, body: `Nothing new on the plan since ${hm(q.lastMove)}, even after a nudge. Last on record: ${seat.history.at(-1)?.what ?? "nothing"}.` });
      log(c, `${c.key}'s Planner is stuck: nothing new for ${step.minutes} minutes even after a nudge. Lannon has been told.`);
    }
    c.plan.quiet = q;
  }

  // 4. Waiting on Lannon: the proposed plan's approval, or a must-ask question. Raised again once a day, never defaulted.
  const on = p?.status === "proposed" ? { on: "approval" as const, since: p.written } : c.plan.ask?.mustAsk ? { on: "question" as const, since: c.plan.ask.asked } : null;
  const { waiting, raise } = waitStep(c.plan.waiting, on, at);
  if (raise && waiting) {
    const days = raise === 1 ? "a day" : `${raise} days`;
    const what = waiting.on === "approval" ? `The plan for ${c.key} (r${p!.revision})` : `The Planner's must-ask question on ${c.key}`;
    io.ping({ kind: waiting.on === "approval" ? "manager" : "question", title: `${what} has waited on you ${days}`, body: waiting.on === "approval" ? p!.summary.slice(0, 400) : c.plan.ask!.question });
    log(c, `${what} has waited on Lannon ${days}. Nothing is built until he ${waiting.on === "approval" ? "approves it" : "answers"}; raise it with him in one line.`);
  }
  c.plan.waiting = waiting;

  // 5. The task lead hears what's new since it was last told, once.
  const unheard = c.log.filter((e) => e.ts > (c.told ?? ""));
  let told = false;
  const win = io.lead();
  if (win && unheard.length) {
    const newest = [at, ...unheard.map((e) => e.ts)].sort().at(-1)!;
    const text = `Plan update for ${c.key} (via Mission Control's heartbeat, not Lannon), ${unheard.length} line${unheard.length === 1 ? "" : "s"}: ${unheard.map((e) => `- ${e.text}`).join(" ")} — Note anything that needs Lannon; tell him in one line if so.`;
    told = io.tell(win, text, { kind: "plan-update", key: `plan-update:${c.key}:${newest}`, seat: seatOf({ role: "manager", key: c.key }) });
    if (told) c.told = newest;
  }
  // 6. An issue's steps (gh#221): each one's PR from GitHub; once the step at work has merged, the next may start.
  let next = false;
  if (p?.status === "approved" && isIssueKey(c.key) && io.prOf) { noteMerges(c, io.prOf); next = issueNext(p, c) !== null; }
  return { key: c.key, lines: c.log.slice(before).map((e) => e.text), told, ...(next ? { next } : {}) };
}
