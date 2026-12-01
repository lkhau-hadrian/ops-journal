// `ops plan` (gh#174, docs/plans-on-the-map.md §2, §6): what each command does to a big ticket's
// plan and its Planner seat, with every side effect (a window, Jira, the inbox, the task lead)
// handed in, so the rules run in tests without WezTerm or Jira. ops.ts wires the real ones in.
//
//   start    the Planner's seat and window; the ticket is on a plan (and off `hand`)
//   ask      the Planner's question, #171's Ask; Lannon answers or its default applies
//   propose  the draft through checkPlan: refused with every reason, or saved as the next revision
//   change   Lannon's note to the Planner; it redraws and proposes the next revision
//   approve  Lannon's word on one revision: steps with no sub-task get one in Jira, then the
//            scheduler starts what may start (plan-run.ts)
//   auto     with his switch on (gh#345), a proposal with no error is approved for him at once, on that
//            revision, its warnings said; one with an error, a sub-task left out or a must-ask waits. Never merges
//   change   also on a running plan: started steps keep going, nothing new starts until it's approved again
//   write    after approve (gh#328): each open sub-task's Target start and end from its change set's days, never Due date
//   skip     Lannon says this big ticket needs no plan: it goes on today's loop
//   edit     his own reshaping before he approves (gh#193 193-5): checks, the cap, dependencies, as the
//            next revision through the same check as any proposal; approving it is still his button
//   kickoff  the kick-off (gh#193 193-4): the PM's or the Workshop's one trigger; the payload saved, and
//            one Planner opened with it in its brief, or the Planner already drawing told his new words.
//            From the loop (gh#331, --from-loop): a ticket on the build loop too; the loop keeps running
//            while the Planner draws, and approve hands its running item to that step (plan-run.ts adoptLoop)
//
// The bar (§2) is handGate: a ticket with no loop and no plan, with BIG_AT open sub-tasks or more,
// is refused at `hand` and starts with a Planner. Approval never defaults: it's his word, or his switch.
import { answerText, askBody, choiceOf, optionLabel, type Ask } from "./ask.ts";
import { autoAllowed, autoWords } from "./auto.ts";
import { current } from "./build-loop.ts";
import { log, type Crew } from "./crew.ts";
import { KICKOFF_WHO, kickoffSection, type Kickoff } from "./kickoff.ts";
import { masterPhases } from "./kickoff-epic.ts";
import { crewLoopCtx } from "./kickoff-loop.ts";
import type { Decision } from "./decisions.ts";
import { checkChange, type Known } from "./blueprint.ts";
import type { Msg } from "./inbox.ts";
import { askedOf, checkNorth, liftNorth, northDraft, type NorthCtx, type NorthStar } from "./northstar.ts";
import { BIG_AT, checkPlan, emptyPlan, isIssueKey, plannerSeatId, readPlan, refusal, subsOf, type Box, type CheckCtx, type Finding, type Plan, type PlanCrew, type PlanStep, type PlannerSeat, type StepId } from "./plan.ts";
import { owed, type Deck, type DeckSkip } from "./plan-deck.ts";
import { applyEdits, editWords, type Edit } from "./plan-agents.ts";
/** His edits as the CLI reads them (plan-agents.ts Edit). */
export type EditList = Edit[];
import { adoptLoop, subtasksOnApprove } from "./plan-run.ts";

export class Refused extends Error {}
const refuse = (why: string): never => { throw new Refused(why); };

/** The outside world, as the commands need it. */
export type PlanIo = {
  /** True when the ticket is itself a Jira sub-task: its steps carry its own key, since Jira can't nest sub-tasks. */
  isSubtask?: () => boolean;
  /** The ticket's plan file, and saving it (plan-store.ts). */
  read: () => Plan | null;
  save: (p: Plan) => void;
  /** The master blueprint's parts and placed files, to check a plan's blueprint change against (gh#261); null when it can't be read. */
  blueprint?: () => Known | null;
  /** The epic's north star the plan is drawn against (gh#327): approved and waiting versions; null when the ticket is in no epic. Absent: not checked. */
  north?: () => Pick<NorthCtx, "epic" | "star" | "proposed"> | null;
  /** Sends the plan's asks to the PM as the next north-star version (ops northstar propose --from), and tells the PM. */
  proposeNorth?: (epic: string, draft: Record<string, unknown>, from: string) => NorthStar;
  /** The ticket's sub-tasks, for the check and the bar; null when Jira can't say. */
  subtasks: () => { key: string; open: boolean }[] | null;
  /** The Planner's read-only worktree, made if it isn't there. */
  worktree: () => string;
  /** Opens the Planner's window with its brief; returns the surface. */
  spawn: (brief: string) => string;
  /** Reopens the Planner's own conversation; null when it's gone. */
  resume?: (session: string) => string | null;
  /** The Planner's brief (ops.ts writes it). */
  brief: (note?: string) => string;
  /** Tells a window; with a Msg, to the seat's inbox and the doorbell rings (inbox.ts). */
  tell: (surface: string, text: string, msg?: Msg) => boolean;
  alive: (surface: string | null) => boolean;
  /** Waits for a window just opened or resumed to reach its input box (gh#413); false when it never came. */
  ready?: (surface: string) => boolean;
  /** The Planner's live tmux pane in its worktree (gh#413), when its record lost it; null if none. */
  livePane?: (seat: PlannerSeat) => string | null;
  /** The Planner's Claude exited to its shell: resumed there, its input box up (gh#413); the surface, or null. */
  revive?: (seat: PlannerSeat) => string | null;
  close: (surface: string | null) => void;
  /** Removes the Planner's worktree once the plan is approved. */
  dropWorktree?: (worktree: string) => void;
  /** A line in Lannon's Needs you and bell. */
  /** A line in Lannon's bell: "question" for the Planner's question, "manager" for the plan waiting on his approval. */
  ping: (p: { kind: "question" | "stuck" | "manager"; title: string; body?: string }) => void;
  /** Marks the plan's open pings of that kind seen: his answer, or his approval or Change. */
  answered?: (kind: "question" | "manager") => void;
  /** Tells the task lead, once, through its inbox. */
  lead: (text: string, key: string) => void;
  decide?: (d: Omit<Decision, "key" | "ts">) => void;
  /** Makes a Jira sub-task under the ticket for a step that has none (Q2 (a)); its key, or null when Jira refused. */
  makeSubtask?: (title: string, body: string) => string | null;
  now?: () => string;
};

const by = (b: { lead: boolean; because?: string }) => (b.lead ? `The task lead, on Lannon's word ("${(b.because ?? "").slice(0, 120)}"),` : "Lannon");
/** Lannon's word is required, from the app or carried by the task lead. */
function word(b: { lead: boolean; because?: string }, verb: string) {
  if (!b.because?.trim()) refuse(`${b.lead ? "the task lead " : ""}${verb} only on Lannon's word: pass --because "<what he said>"`);
}

export type Planned = Crew & { plan: PlanCrew };
/** Whether the ticket is on a plan (and not skipped). */
export const onPlan = (c: Crew): c is Planned => !!c.plan && !c.plan.skipped;

/**
 * The bar, at `ops agent hand` (§2): null lets the hand through on today's path. Only a ticket
 * that hasn't started is asked: one on the loop or with agents keeps running whatever its size. A planned
 * ticket refuses every hand; the scheduler starts steps (piece 4). A big ticket (BIG_AT or more
 * open sub-tasks) starts with a Planner. Jira unreachable: the hand goes through as today.
 */
export function handGate(c: Crew, subtask: string, plan: Plan | null, subs: { key: string; open: boolean }[] | null): string | null {
  // Kicked off from the loop (gh#331): what's running goes on; nothing new is handed while the Planner draws.
  if (c.loop && c.plan?.fromLoop && !c.plan.skipped) return `${c.key} is being drawn onto a plan from the loop: nothing new is handed while the Planner draws. ${current(c.loop) ? `${current(c.loop)!.key} keeps going; ` : ""}to add ${subtask}, send the Planner a note (ops plan tell ${c.key} "<words>")`;
  if (c.loop || c.workers.length) return null; // already running (the loop, or the old per-agent path): as it is
  if (c.plan?.skipped) return null;
  if (c.plan) {
    if (!plan || plan.status !== "approved") return `${c.key} is on a plan: nothing is built until Lannon approves it${plan?.revision ? ` (r${plan.revision} is ${plan.status})` : " (the Planner is drawing it)"}. Open it on the map, or ops plan show ${c.key}`;
    const s = plan.steps.find((x) => subsOf(x).some((k) => k.toUpperCase() === subtask.toUpperCase()));
    return s ? `${subtask} is step ${s.id} of ${c.key}'s plan r${plan.revision}: it starts by itself once everything it waits on is done (${s.depends_on.length ? s.depends_on.join(", ") : "nothing"}). Nothing is handed by hand on a planned ticket`
      : `${subtask} isn't in ${c.key}'s plan r${plan.revision}: send a Change to the Planner to add it (ops plan change ${c.key} "<note>")`;
  }
  const open = (subs ?? []).filter((x) => x.open).length;
  if (open < BIG_AT) return null;
  return `${c.key} is big (${open} open sub-tasks): it starts with a Planner, who draws the steps and the design for Lannon to approve before anything is built. On his word: ops plan start ${c.key} --by task-lead --because "<his words>". If he says it needs no plan: ops plan skip ${c.key} --because "<his words>"`;
}

/** The brief with the kick-off's section in it, before its last line ("Start by…"), so a fresh window always has the PM's context. */
export const withKickoff = (brief: string, section?: string) => {
  if (!section) return brief;
  const at = brief.lastIndexOf("\n\nStart by ");
  return at < 0 ? `${brief}\n\n${section}` : `${brief.slice(0, at)}\n\n${section}${brief.slice(at)}`;
};

/** Opens the Planner's window: its open one hears the note; else its own conversation resumes; else a fresh one with its brief. */
export function wakePlanner(c: Planned, io: PlanIo, note?: string, msg?: Msg): string {
  const seat = c.plan.planner ?? refuse(`${c.key} has no Planner yet: ops plan start ${c.key}`);
  const at = io.now?.() ?? new Date().toISOString();
  const live = io.alive(seat.surface) ? seat.surface : io.livePane?.(seat) ?? null; // its live pane first: a second wake opens nothing (gh#413)
  if (live) {
    seat.surface = live;
    if (note && !io.tell(seat.surface!, note, msg)) refuse("couldn't reach the Planner's window");
    return seat.surface!;
  }
  const back = seat.session && io.resume ? io.resume(seat.session) : null;
  if (back) {
    seat.surface = back;
    seat.history.push({ at, what: "the Planner resumed its conversation" });
    if (note && !(((io.ready?.(back) ?? true) || !!msg) && io.tell(back, note, msg))) refuse("couldn't reach the Planner's window: it opened, but its Claude didn't reach its input box");
    return back;
  }
  if (seat.session) seat.session = undefined; // that conversation is gone: the next bind sets the new one
  seat.surface = io.spawn(withKickoff(io.brief(note), c.plan.kickoff?.brief));
  seat.history.push({ at, what: "the Planner's window opened" });
  return seat.surface;
}

/** `ops plan start <KEY>`: the ticket goes on a plan, and its Planner opens. Nothing else exists until he approves (AC-1). */
export function start(c: Crew, b: { lead: boolean; because?: string }, io: PlanIo, kickoff?: { k: Kickoff; file?: string }): { plan: Plan; surface: string; resumed: boolean } {
  word(b, "starts a Planner");
  // A kick-off from the loop (gh#331) lifts this one refusal: the loop keeps running beside the Planner.
  const fromLoop = !!kickoff?.k.loop;
  if (c.loop && !fromLoop) refuse(`${c.key} is already on the build loop (${c.loop.branch}): it keeps running as it is. To move it onto a plan, kick it off from the loop: ops kickoff ${c.key} --from-loop --because "<his words>"`);
  if (fromLoop && !c.loop) refuse(`${c.key} isn't on the build loop: kick it off without --from-loop`);
  if (c.workers.some((w) => ["working", "needs-you", "review", "changes", "approved"].includes(w.state))) refuse(`${c.key} still has agents working on the old path: finish or stop them first`);
  const at = io.now?.() ?? new Date().toISOString();
  const had = c.plan && !c.plan.skipped ? c.plan : null;
  const plan = io.read() ?? emptyPlan(c.key, at);
  if (plan.status === "approved") refuse(`${c.key}'s plan r${plan.revision} is already approved`);
  if (!had) {
    c.plan = { since: at, because: b.because!.trim().slice(0, 400), planner: { id: plannerSeatId(c.key), worktree: io.worktree(), surface: null, history: [] } };
    if (!io.read()) io.save(plan);
    log(c, `${by(b)} put ${c.key} on a plan: a Planner draws the steps and the design, and nothing is built until Lannon approves it.`);
  }
  const p = c as Planned;
  if (fromLoop && c.loop && !p.plan.fromLoop) {
    const tags = Object.fromEntries(kickoff!.k.loop!.tagged.filter((t) => t.tag).map((t) => [t.key, t.tag!]));
    p.plan.fromLoop = { at, branch: c.loop.branch, ...(Object.keys(tags).length ? { tags } : {}) };
    log(c, `${by(b)} kicked ${c.key} off the build loop onto a plan. ${current(c.loop) ? `${current(c.loop)!.key} keeps going on ${c.loop.branch} while the Planner draws; ` : ""}nothing restarts, and nothing new starts on the loop until the plan is approved.`);
  }
  if (kickoff) {
    p.plan.kickoff = { at: kickoff.k.at, by: kickoff.k.by, hash: kickoff.k.hash, brief: kickoffSection(kickoff.k, kickoff.file).join("\n") };
    const cur = io.read();
    if (cur) io.save({ ...cur, kickoff: { at: kickoff.k.at, by: kickoff.k.by, hash: kickoff.k.hash } });
  }
  p.plan.planner ??= { id: plannerSeatId(c.key), worktree: io.worktree(), surface: null, history: [] };
  const wasOpen = io.alive(p.plan.planner.surface);
  const surface = wakePlanner(p, io);
  return { plan, surface, resumed: !!had && !wasOpen };
}

/** What the kick-off needs beyond the plan's world: its payload file, read and written. */
export type KickoffIo = PlanIo & { readKickoff: () => Kickoff | null; saveKickoff: (k: Kickoff) => void; file?: string };

/**
 * `ops kickoff <KEY>` (gh#193 193-4): the one trigger, from the PM ("let's work on <KEY>") or the
 * Workshop's Kick off. The payload is saved and one Planner opens with it in its brief, as the task
 * lead's act, and the task lead hears what was asked. A Planner already drawing opens no second one:
 * his new words go into the payload's `also` and to that Planner. A running plan takes a Change instead.
 */
export function kickoff(c: Crew, b: { lead: boolean; because?: string }, k: Kickoff, io: KickoffIo): { started: boolean; also: boolean; surface: string } {
  word(b, "kicks off a plan");
  if (c.loop && !k.loop && !c.plan?.fromLoop) refuse(`${c.key} is on the build loop (${c.loop.branch}): it keeps running as it is. To move it onto a plan, kick it off from the loop: ops kickoff ${c.key} --from-loop --because "<his words>"`);
  const cur = io.read();
  if (cur?.status === "approved") refuse(`${c.key}'s plan r${cur.revision} is running: send a Change instead (ops plan change ${c.key} "<note>")`);
  const who = KICKOFF_WHO[k.by];
  if (onPlan(c) && c.plan.planner) {
    // A Planner is drawing (or its plan waits on him): his words reach it; nothing new opens.
    const was = c.plan.kickoff ? io.readKickoff() : null;
    const saved: Kickoff = was ? { ...was, also: [...(was.also ?? []), { at: k.at, by: k.by, words: k.words }] } : k;
    io.saveKickoff(saved);
    if (!was) c.plan.kickoff = { at: k.at, by: k.by, hash: k.hash, brief: kickoffSection(k, io.file).join("\n") };
    const note = was ? `Lannon also said, through a second kick-off (${who}): "${k.words.trim()}"` : `The kick-off for ${c.key} (${who}). Read it before you go on:\n\n${c.plan.kickoff!.brief}`;
    const surface = wakePlanner(c as Planned, io, note, { kind: "kickoff", key: `kickoff:${c.key}:${k.at}`, seat: c.plan.planner.id });
    log(c, `${was ? "Another kick-off" : "The kick-off"} for ${c.key} from ${who}: "${k.words.trim().slice(0, 200)}". It went to the Planner already drawing; no second Planner opened.`);
    return { started: false, also: !!was, surface };
  }
  io.saveKickoff(k);
  const r = start(c, b, io, { k, file: io.file });
  const p = k.pm;
  log(c, `Kick-off for ${c.key} from ${who}: "${k.words.trim().slice(0, 200)}". The Planner opened with the project manager's context: ${p.doc.length} doc line${p.doc.length === 1 ? "" : "s"}, ${p.waiting.length} waiting, ${p.decisions.length} decision${p.decisions.length === 1 ? "" : "s"}, ${p.prs.length} PR${p.prs.length === 1 ? "" : "s"}.`);
  io.lead(`[From Mission Control · the kick-off, on Lannon's word] ${who} kicked off ${c.key}: "${k.words.trim().slice(0, 300)}". A Planner opened for it with your project manager's context${io.file ? ` (${io.file})` : ""}. Nothing is built until Lannon approves its plan; tell him in one line that the Planner is drawing.`, `kickoff:${c.key}:${k.at}`);
  return { started: true, also: false, surface: r.surface };
}

/** `ops plan ask <KEY> "<question>" --options …`: the Planner needs Lannon (#171's Ask); one open question at a time. */
export function ask(c: Planned, q: Ask, io: PlanIo): Ask {
  const plan = io.read();
  if (plan?.status === "approved") refuse(`${c.key}'s plan is approved: there's nothing left to ask for it`);
  if (c.plan.ask) refuse(`the Planner already has a question open ("${c.plan.ask.question.slice(0, 80)}"): wait for that one first`);
  c.plan.ask = q;
  if (plan && !plan.questions.includes(q.id)) { plan.questions.push(q.id); io.save(plan); }
  log(c, `The Planner needs Lannon on ${c.key}'s plan: "${q.question.slice(0, 200)}"`);
  io.ping({ kind: "question", title: `The Planner needs you on ${c.key}'s plan`, body: askBody(q).slice(0, 900) });
  return q;
}

/** A settled question as a decision-log line. */
const settled = (a: Ask, choice: number | null, answer: string, b: Decision["by"]): Omit<Decision, "key" | "ts"> => ({
  id: a.id, question: a.question, options: a.options, recommend: a.recommend, because: a.because, choice,
  answer: choice !== null ? optionLabel(a, choice) : answer.slice(0, 400), by: b, from: a.from, ...(a.changes ? { changes: a.changes } : {}) });

/**
 * `ops plan tell <KEY> "<words>" [--question <id>]`: Lannon's answer or words, typed into the
 * Planner's window (as every answer is). To its open question, one word picks the option and is
 * typed whole; either way one line in the decision log.
 */
export function tell(c: Planned, text: string, io: PlanIo, question?: string): { typed: string } {
  const open = c.plan.ask;
  if (question && open?.id !== question) refuse(`that question is already settled (answered, or it went with its default): see ops decisions ${c.key}`);
  const choice = open ? choiceOf(text, open.options) : null;
  const typed = open && choice !== null ? answerText(open, choice) : text;
  const seat = c.plan.planner;
  // Its live pane if the record lost it, else its session resumed in the window it exited in (gh#413).
  const live = !seat ? null : io.alive(seat.surface) ? seat.surface : io.livePane?.(seat) ?? io.revive?.(seat) ?? null;
  if (seat && live) seat.surface = live;
  if (!seat || !live || !io.tell(live, typed)) refuse("the Planner's window is closed; wake it first (ops plan wake " + c.key + ")");
  if (open) { io.decide?.(settled(open, choice, text, "Lannon")); c.plan.ask = undefined; io.answered?.("question"); }
  c.plan.quiet = { lastMove: io.now?.() ?? new Date().toISOString() };
  log(c, `Lannon told the Planner: "${typed.slice(0, 200)}"`);
  return { typed };
}

/** The Planner's question past its time: the default applies (the beat's step); the caller tells the window. */
export function applyDefault(c: Planned, io: Pick<PlanIo, "decide" | "answered">): Ask {
  const a = c.plan.ask!;
  io.decide?.(settled(a, a.default, "", "default"));
  c.plan.ask = undefined;
  io.answered?.("question");
  return a;
}

/** The steps that have started, as they were when they did (plan-run.ts records them): what a Change can't rewrite. */
const startedOf = (c: Crew): PlanStep[] => Object.values(c.plan?.started ?? {}).map((x) => x.step);
/** The check's context: the ticket's sub-tasks, and the steps that have started (P-LAUNCHED). */
const ctxOf = (io: PlanIo, c?: Crew): CheckCtx => { const s = io.subtasks(), started = c ? startedOf(c) : []; return { ...(c && io.isSubtask?.() ? { self: c.key } : {}), ...(s ? { subtasks: s } : {}), ...(started.length ? { started } : {}), ...(c && isIssueKey(c.key) ? { issue: true } : {}), ...(c ? crewLoopCtx(c, s) : {}), ...(c?.master ? { master: `${c.master.epic}'s ${masterPhases(c.master)}` } : {}) }; };

/**
 * `ops plan propose <KEY> --file <draft>` (the Planner, AC-2): the draft through checkPlan. Any
 * error refuses it with every reason, and nothing about the plan changes except the refusal it
 * keeps for the map. A passing one is the next revision, proposed, and it replaces the last on
 * the map; Lannon hears once (Needs you), and so does the task lead.
 */
export function propose(c: Planned, raw: unknown, io: PlanIo): { plan: Plan; warnings: Finding[]; auto?: { approved: true } | { waits: string } } {
  const at = io.now?.() ?? new Date().toISOString();
  const cur = io.read() ?? emptyPlan(c.key, at);
  if (cur.status === "approved") refuse(`${c.key}'s plan r${cur.revision} is approved: a Change from Lannon comes first`);
  if (c.plan.ask?.mustAsk) refuse(`your question "${c.plan.ask.question.slice(0, 80)}" is a must-ask and Lannon hasn't answered: wait for him before proposing`);
  const { plan: read, findings: planFindings } = readPlan(raw, ctxOf(io, c));
  const north = read ? northCtx(c, read, io) : null;
  const findings = [...planFindings, ...(read ? blueprintFindings(c.key, read.blueprint, io) : []), ...(read && north ? checkNorth(read.design.parts, north) : [])];
  if (!read || refusal(findings)) {
    io.save({ ...cur, refused: { at, findings: findings.filter((f) => f.level === "error") } });
    c.plan.quiet = { lastMove: at };
    log(c, `The Planner's draft for ${c.key} was refused: ${findings.filter((f) => f.level === "error").map((f) => f.text).join("; ").slice(0, 300)}`);
    return refuse(refusal(findings)!);
  }
  const warnings = findings.filter((f) => f.level === "warn");
  const next: Plan = { ...cur, ...read, revision: cur.revision + 1, status: "proposed", written: at, warnings, refused: undefined };
  io.save(next);
  if (north) askNorth(c, next, north, io);
  c.plan.quiet = { lastMove: at };
  c.plan.waiting = { on: "approval", since: at };
  const ready = next.steps.filter((s) => !s.depends_on.length).length;
  const line = `${next.steps.length} step${next.steps.length === 1 ? "" : "s"}, ${isIssueKey(c.key) ? "one at a time" : `${ready} can start at once`}${warnings.length ? `, ${warnings.length} warning${warnings.length === 1 ? "" : "s"}` : ""}`;
  // His switch (gh#345): a clean proposal is approved for him now, on this revision; anything else waits on him as before.
  const held = c.auto?.on ? autoHold(c, next, io) : null;
  if (c.auto?.on && !held) {
    const r = autoApprove(c, next, io);
    if ("plan" in r) return { plan: r.plan, warnings, auto: { approved: true } };
    log(c, `Auto mode didn't approve ${c.key}'s plan r${next.revision}: ${r.waits}. It waits on Lannon.`);
    return proposed(c, next, line, io, warnings, r.waits);
  }
  return proposed(c, next, line, io, warnings, held ?? undefined);
}

/** A proposed revision waiting on him: a line on the crew, his Needs you, and the task lead told; `held` says why auto mode left it for him. */
function proposed(c: Planned, next: Plan, line: string, io: PlanIo, warnings: Finding[], held?: string): ReturnType<typeof propose> {
  const why = held ? ` Auto mode is on, but this one waits on him: ${held}.` : "";
  log(c, `The Planner proposed ${c.key}'s plan r${next.revision}: ${line}. It waits on Lannon's approval.${why}`);
  io.ping({ kind: "manager", title: `The plan for ${c.key} waits on you: r${next.revision}, ${line}`, body: `${next.summary.slice(0, 600)}${why ? `\n${why.trim()}` : ""}` });
  io.lead(`[From the Planner · via Mission Control, not Lannon] The plan for ${c.key} is proposed (r${next.revision}: ${line}). It's on the map and in Needs you. Tell Lannon in one line; nothing is built until he approves it.${why}`, `plan-proposed:${c.key}:r${next.revision}`);
  return { plan: next, warnings, ...(held ? { auto: { waits: held } } : {}) };
}

/** The one warning auto mode never takes for him (decided 29 Nov): a sub-task the plan leaves out would never be built. */
const AUTO_WAITS_ON = new Set(["P-SUBTASKS-LEFT"]);

/**
 * Why auto mode leaves a proposed revision for him (gh#345); null when it may approve it. Checked
 * again now: an error waits, and so does a sub-task left out; other warnings go through, said on the
 * plan, in the decision log and in one FYI line. A must-ask still open waits, and a Mission Control
 * issue never has auto mode.
 */
export function autoHold(c: Planned, p: Plan, io: PlanIo): string | null {
  if (!c.auto?.on) return "auto mode is off";
  if (!autoAllowed(c.key)) return `${c.key} is a Mission Control issue: auto mode is never on for one`;
  if (p.status !== "proposed") return `r${p.revision} is ${p.status}, not proposed`;
  if (c.plan.ask?.mustAsk) return `the Planner's must-ask question is open ("${c.plan.ask.question.slice(0, 80)}")`;
  const f = checkPlan(p, ctxOf(io, c));
  const errors = f.filter((x) => x.level === "error"), left = f.filter((x) => x.level === "warn" && AUTO_WAITS_ON.has(x.rule));
  if (errors.length) return `${errors.length} error${errors.length === 1 ? "" : "s"} (${errors.map((x) => x.text).join("; ").slice(0, 200)})`;
  if (left.length) return `${left.length === 1 ? "a sub-task is" : `${left.length} sub-tasks are`} left out of the plan (${left.map((x) => x.text).join("; ").slice(0, 200)})`;
  return null;
}

/**
 * Auto mode's approval (gh#345): exactly the revision proposed, its words his switch's (autoWords),
 * one line in the decision log naming the switch and the revision. The caller starts the steps as on
 * his own approve, then retires the Planner (retirePlanner): it runs inside the Planner's own window.
 * It approves and nothing more: no PR, no merge. A refusal on the way (Jira wouldn't make a sub-task)
 * leaves it proposed, waiting on him, with why.
 */
export function autoApprove(c: Planned, p: Plan, io: PlanIo): { plan: Plan } | { waits: string } {
  const a = c.auto!, words = autoWords(a), warns = p.warnings ?? [];
  let plan: Plan;
  try { plan = approveRevision(c, p.revision, words, "auto", io); } catch (e) { if (e instanceof Refused) return { waits: e.message }; throw e; }
  // Nothing it let through is silent: the warnings stay on the plan, and go in the decision log and one FYI line in his bell.
  const said = warns.length ? `${warns.length} warning${warns.length === 1 ? "" : "s"} went through: ${warns.map((w) => w.text).join("; ")}` : "";
  io.decide?.({ id: `auto-approve:${c.key}:r${p.revision}`, question: `Approve ${c.key}'s plan r${p.revision}?`, options: [`Approve r${p.revision}`, "Wait for Lannon"], recommend: null, because: words,
    choice: 0, answer: `(a) Approve r${p.revision}: by Auto, on his switch`, by: "Lannon", from: "Auto mode", changes: `its steps start; merging stays his${said ? ` · ${said}`.slice(0, 600) : ""}` });
  if (warns.length) io.ping({ kind: "manager", title: `FYI: Auto mode approved ${c.key}'s plan r${p.revision} with ${warns.length} warning${warns.length === 1 ? "" : "s"}`, body: warns.map((w) => `- ${w.text}`).join("\n").slice(0, 900) });
  return { plan };
}

/** What P-NORTH checks a plan against: its epic's north star, the asks Lannon refused, and for an issue the parts its blueprint change adds. */
function northCtx(c: Planned, read: Pick<Plan, "blueprint">, io: PlanIo): NorthCtx | null {
  const n = io.north?.();
  if (!n) return null;
  const refused = (c.plan.north?.epic === n.epic ? c.plan.north.waits : []).flatMap((w) => (w.refused ? [{ star: w.star, words: w.refused.words }] : []));
  return { ...n, refused, ...(isIssueKey(c.key) ? { issue: true, added: (read.blueprint?.parts ?? []).map((p) => p.id) } : {}) };
}

/**
 * A proposed revision's asks (§2.3): the north-star parts it needs go to the PM as one proposed version
 * (joining one already waiting), and their steps wait for Lannon's word on it. Each revision says its
 * asks afresh; the ones he refused stay, so the check holds the next revision to them.
 */
function askNorth(c: Planned, p: Plan, n: NorthCtx, io: PlanIo) {
  // A refused ask the check let through has been redrawn: it holds no step now, and is kept so it can't be asked again.
  const asks = askedOf(p.design.parts, n), refused = (c.plan.north?.epic === n.epic ? c.plan.north.waits : []).filter((w) => w.refused).map((w) => ({ ...w, steps: [] }));
  let version: number | undefined;
  if (asks.length && n.star && io.proposeNorth) {
    const from = `${c.key} r${p.revision}, ${[...new Set(asks.flatMap((a) => a.steps))].join(", ") || asks.map((a) => a.part).join(", ")}`;
    try { version = io.proposeNorth(n.epic, northDraft(n.star, n.proposed ?? null, asks), from).version; }
    catch (e) { if (!(e instanceof Error)) throw e; log(c, `${c.key}'s north-star ask couldn't be proposed: ${e.message.slice(0, 200)}. Its steps wait; the PM can propose it by hand.`); }
    log(c, `${c.key} r${p.revision} asks ${n.epic}'s north star for ${asks.map((a) => a.label).join(", ")}${version ? ` (v${version}, waiting on Lannon)` : ""}: ${[...new Set(asks.flatMap((a) => a.steps))].join(", ") || "its steps"} wait until he approves it.`);
  }
  const waits = [...refused, ...asks.map((a) => ({ star: a.id, label: a.label, part: a.part, steps: a.steps, ...(version ? { version } : {}) }))];
  if (waits.length) c.plan.north = { epic: n.epic, waits };
  else delete c.plan.north;
}

/**
 * Lannon refused a north-star version a plan asked for (§2.3): its asks are marked refused, with his
 * words, so the next revision has to redraw them (P-NORTH), and the Planner is told through its inbox.
 * Their steps stay held. Returns the asks it marked.
 */
export function northRefused(c: Planned, epic: string, version: number, words: string, io: PlanIo): string[] {
  const at = io.now?.() ?? new Date().toISOString();
  const hit = (c.plan.north?.epic === epic ? c.plan.north.waits : []).filter((w) => !w.refused && (w.version === undefined || w.version === version));
  if (!hit.length) return [];
  for (const w of hit) w.refused = { at, words: words.slice(0, 600) };
  const names = hit.map((w) => `'${w.label}'`).join(", "), parts = [...new Set(hit.map((w) => `"${w.part}"`))].join(", ");
  log(c, `Lannon refused ${epic}'s north star v${version}: ${names} won't join it. ${c.key}'s plan redraws ${parts}.`);
  if (c.plan.planner) {
    try { wakePlanner(c, io, `[From Mission Control · Lannon's word on the north star] Lannon refused the north-star part${hit.length === 1 ? "" : "s"} ${names}: "${words.slice(0, 400)}". Redraw ${parts} on the parts there are, or send a Change.`, { kind: "plan", key: `north-refused:${c.key}:${epic}:v${version}`, from: "the north star" }); }
    catch (e) { if (!(e instanceof Refused)) throw e; }
  }
  return hit.map((w) => w.star);
}

/** The beat's lift (§2.3): asks whose part is in the approved north star now free their steps, said once on the crew. True when any did. */
export function liftHeld(c: Planned, star: NorthStar | null): boolean {
  if (!c.plan.north) return false;
  const { hold, lifted } = liftNorth(c.plan.north, star);
  if (!lifted.length) return false;
  if (hold.waits.length) c.plan.north = hold; else delete c.plan.north;
  log(c, `Lannon approved ${hold.epic}'s north star v${star!.version} with ${lifted.map((w) => w.label).join(", ")}: ${[...new Set(lifted.flatMap((w) => w.steps))].join(", ") || "its steps"} can start.`);
  return true;
}

/** B-*: a plan's blueprint change (gh#261), checked against the blueprint; only Mission Control's own issues change it. */
export function blueprintFindings(key: string, change: unknown, io: Pick<PlanIo, "blueprint">): Finding[] {
  if (change === undefined) return [];
  if (!isIssueKey(key)) return [{ rule: "B-REPO", level: "error", text: `${key} isn't one of Mission Control's issues: only gh#N plans change Mission Control's blueprint` }];
  return checkChange(change, io.blueprint?.() ?? null).map((t) => ({ rule: t.split(":")[0], level: "error" as const, text: t.slice(t.indexOf(":") + 2) }));
}

/** `ops plan change <KEY> "<note>"` (Lannon, AC-4): the note goes to the Planner, which resumes and proposes the next revision. */
export function change(c: Planned, note: string, b: { lead: boolean; because?: string }, io: PlanIo): Plan {
  if (!note.trim()) refuse('say what to change: ops plan change <KEY> "<note>"');
  const at = io.now?.() ?? new Date().toISOString();
  const cur = io.read() ?? refuse(`${c.key} has no plan yet`);
  if (cur.status === "drafting" && !cur.revision) refuse(`the Planner hasn't proposed ${c.key}'s plan yet: tell it directly (ops plan tell ${c.key} "<words>")`);
  // A running plan can change too: the steps that started keep going exactly as they are (the check refuses
  // a revision that rewrites or drops one), no new step starts until the redrawn plan is approved, and
  // the Planner gets its read-only worktree back to read from.
  const running = cur.status === "approved" ? startedOf(c) : [];
  if (cur.status === "approved") { word(b, "changes a running plan"); if (c.plan.planner) c.plan.planner.worktree = io.worktree(); }
  const next: Plan = { ...cur, status: "changes", changes: [...cur.changes, { at, revision: cur.revision, note: note.trim().slice(0, 1200) }] };
  io.save(next);
  c.plan.waiting = undefined;
  c.plan.quiet = { lastMove: at };
  io.answered?.("manager");
  log(c, `${by(b)} sent ${c.key}'s plan r${cur.revision} back to the Planner: "${note.trim().slice(0, 200)}"${running.length ? `. ${running.map((x) => x.id).join(", ")} ${running.length === 1 ? "has" : "have"} started and keep${running.length === 1 ? "s" : ""} going; nothing new starts until the redrawn plan is approved` : ""}.`);
  const keep = running.length ? ` ${running.map((x) => `${x.id} (${subsOf(x).join(", ")})`).join(", ")} ${running.length === 1 ? "has" : "have"} already started: keep ${running.length === 1 ? "it" : "each"} exactly as it is in your draft (same id, title, sub-tasks, changes, depends_on and criteria); the check refuses a draft that rewrites or drops a started step. Steps not started yet you may change, add or remove.` : "";
  const text = `Lannon sent plan r${cur.revision} back with a change: "${note.trim()}" —${keep} Redraw it (your draft is ~/.ops/drafts/${c.key}/plan.json), then propose again; r${cur.revision + 1} replaces r${cur.revision} on the map.`;
  wakePlanner(c, io, text, { kind: "plan-change", key: `plan-change:${c.key}:r${cur.revision}:${at}`, seat: c.plan.planner!.id });
  return next;
}

/**
 * `ops plan edit <KEY> --revision <n> --edits <json>` (Lannon, gh#193 193-5): his edits to exactly the
 * revision he sees, while it's proposed (a Change, a redraw or an approval in between refuses them).
 * They go through readPlan, the same check as every proposal (a cycle, a check with no criteria, a cap
 * outside 1–3 are refused with their reasons, and nothing is saved); a pass is r+1, proposed, with his
 * note and the edits on its change record. Approving it stays his. The Planner hears it in its window
 * when that's open; its next brief lists every change either way.
 */
export function edit(c: Planned, revision: number, edits: Edit[], note: string, b: { lead: boolean; because?: string }, io: PlanIo): { plan: Plan; warnings: Finding[] } {
  word(b, "edits a plan");
  if (!edits.length) refuse("no edits: add a check, change the cap or a step's dependencies first");
  const at = io.now?.() ?? new Date().toISOString();
  const cur = io.read() ?? refuse(`${c.key} has no plan yet`);
  if (cur.status === "changes") refuse(`the Planner is redrawing r${cur.revision}: edit r${cur.revision + 1} when it comes`);
  if (cur.status !== "proposed") refuse(`${c.key}'s plan is ${cur.status === "approved" ? `running (r${cur.revision}): send a Change instead` : "still being drawn"}: edits are for a proposed plan`);
  if (revision !== cur.revision) refuse(`r${cur.revision} is on the map now: look at it, then edit r${cur.revision}`);
  const { plan: drawn, problems } = applyEdits(cur, edits);
  if (problems.length) refuse(`the edits name what isn't there: ${problems.join("; ")}`);
  const { plan: read, findings } = readPlan(drawn, ctxOf(io, c));
  if (!read) return refuse(refusal(findings)!.replace(/^the plan is refused/, "the edit is refused"));
  const words = note.trim() || editWords(cur, edits);
  const warnings = findings.filter((f) => f.level === "warn");
  const next: Plan = { ...cur, ...read, revision: cur.revision + 1, status: "proposed", written: at, warnings, refused: undefined,
    changes: [...cur.changes, { at, revision: cur.revision, note: words.slice(0, 1200), by: "lannon-edit", edits }] };
  io.save(next);
  c.plan.waiting = { on: "approval", since: at };
  c.plan.quiet = { lastMove: at };
  log(c, `${by(b)} edited ${c.key}'s plan r${cur.revision} into r${next.revision}: ${editWords(cur, edits).slice(0, 300)}. It waits on his approval.`);
  const seat = c.plan.planner;
  if (seat && io.alive(seat.surface)) io.tell(seat.surface!, `Lannon edited plan r${cur.revision} into r${next.revision} himself: ${editWords(cur, edits)}${note.trim() ? ` ("${note.trim()}")` : ""}. r${next.revision} is on the map; start from it if he sends you a Change.`, { kind: "plan-change", key: `plan-edit:${c.key}:r${next.revision}`, seat: seat.id });
  return { plan: next, warnings };
}

/**
 * `ops plan approve <KEY> --revision <n>` (Lannon): his word on exactly the revision he saw
 * (approving r2 when r3 is current is refused, the way the approved label is pinned to a head).
 * The Planner's window closes and its worktree goes; its conversation is kept for a later Change.
 * Steps with no sub-task get one in Jira first. The caller then runs the scheduler (plan-run.ts).
 */
export function approve(c: Planned, revision: number, b: { lead: boolean; because?: string }, io: PlanIo): Plan {
  word(b, "approves a plan");
  const next = approveRevision(c, revision, b.because!.trim(), b, io);
  retirePlanner(c, revision, io);
  return next;
}

/** The Planner's window closes and its worktree goes once its plan is approved; its conversation is kept for a later Change. */
export function retirePlanner(c: Planned, revision: number, io: Pick<PlanIo, "close" | "dropWorktree" | "now">): void {
  const seat = c.plan.planner;
  if (!seat) return;
  io.close(seat.surface); seat.surface = null;
  io.dropWorktree?.(seat.worktree);
  seat.history.push({ at: io.now?.() ?? new Date().toISOString(), what: `plan r${revision} approved: the window closed, its conversation kept` });
}

/** Approving one revision, by his word or by his switch (autoApprove): the same checks, Jira sub-tasks and hand-off either way; the caller retires the Planner. */
function approveRevision(c: Planned, revision: number, words: string, b: { lead: boolean; because?: string } | "auto", io: PlanIo): Plan {
  const at = io.now?.() ?? new Date().toISOString();
  const cur = io.read() ?? refuse(`${c.key} has no plan yet`);
  if (cur.status === "approved") refuse(`${c.key}'s plan r${cur.revision} is already approved`);
  if (cur.status !== "proposed") refuse(`${c.key}'s plan is ${cur.status === "changes" ? `back with the Planner (r${cur.revision} has a change)` : "still being drawn"}: approve it once it's proposed`);
  if (revision !== cur.revision) refuse(`r${revision} isn't the plan on the map: r${cur.revision} is. Look at r${cur.revision}, then approve that one`);
  if (c.plan.ask?.mustAsk) refuse(`the Planner's must-ask question is still open ("${c.plan.ask.question.slice(0, 80)}"): answer it first`);
  // Checked again: the sub-tasks may have changed in Jira since it was proposed.
  const why = refusal(checkPlan(cur, ctxOf(io, c)));
  if (why) refuse(`r${cur.revision} no longer passes the check: ${why.replace(/^the plan is refused /, "")}`);
  // Each step with no sub-task gets one in Jira (Q2 (a)); what was made is kept even when Jira stops part-way.
  // An issue's steps have none and never get one (gh#191): Jira isn't asked.
  let withKeys = cur;
  const issue = isIssueKey(c.key);
  // A change set (gh#344) links the sub-tasks it names: one PR carries them all.
  const sets = cur.steps.filter((s) => subsOf(s).length > 1);
  if (!issue && sets.length) log(c, `Change sets in ${c.key}'s plan r${cur.revision}, one PR each: ${sets.map((s) => `${s.id} holds ${subsOf(s).join(", ")}`).join("; ")}.`);
  // A ticket that is itself a sub-task: Jira can't nest one under it, so every step without a key takes the ticket's own.
  if (!issue && io.isSubtask?.() && cur.steps.some((s) => !s.subtask)) {
    withKeys = { ...cur, steps: cur.steps.map((s) => (s.subtask ? s : { ...s, subtask: c.key.toUpperCase() })) };
    io.save(withKeys);
    log(c, `${c.key} is itself a Jira sub-task, so its plan r${cur.revision}'s steps carry its own key: ${withKeys.steps.map((s) => s.id).join(", ")}.`);
  } else if (!issue && cur.steps.some((s) => !s.subtask)) {
    if (!io.makeSubtask) refuse(`${cur.steps.filter((s) => !s.subtask).map((s) => s.id).join(", ")} ${cur.steps.filter((s) => !s.subtask).length === 1 ? "has" : "have"} no Jira sub-task, and Jira can't be written from here`);
    const r = subtasksOnApprove(cur, io.makeSubtask!);
    if (r.made.length) { io.save(r.plan); log(c, `Jira sub-tasks made for ${c.key}'s plan r${cur.revision}: ${r.made.map((m) => `${m.step} is ${m.key}`).join(", ")}.`); }
    if (r.failed) refuse(r.failed);
    withKeys = r.plan;
  }
  const auto = b === "auto";
  const next: Plan = { ...withKeys, status: "approved", approved: { at, revision: cur.revision, words: words.slice(0, 400), ...(auto ? { by: "auto" as const } : {}) } };
  // From the loop (gh#331): its running item becomes its step's loop, as it is, before the plan says approved; c.loop goes in the crew's save.
  if (c.loop && c.plan.fromLoop) { try { adoptLoop(c, next, at); } catch (e) { refuse((e as Error).message); } }
  io.save(next);
  c.plan.waiting = undefined;
  io.answered?.("manager");
  log(c, `${auto ? "Auto mode, on Lannon's switch," : by(b)} approved ${c.key}'s plan r${cur.revision} (${cur.steps.length} step${cur.steps.length === 1 ? "" : "s"}). ${issue ? "Its steps are the issue's own: their Builder starts from the issue, one step at a time." : "Its steps start by themselves, one at a time, each once what it waits on has merged."}`);
  io.lead(`[From Mission Control · not Lannon] ${auto ? "Auto mode approved" : "Lannon approved"} ${c.key}'s plan r${cur.revision}${auto ? " on his switch" : ""}. Its steps start by themselves, one at a time, each once what it waits on has merged; you don't hand them out. Each step's PR still opens and merges on his word.`, `plan-approved:${c.key}:r${cur.revision}`);
  return next;
}

/** What `writeDates` needs: the plan file, the deck as Jira has it now, and the one write. */
export type DeckIo = {
  read: () => Plan | null;
  save: (p: Plan) => void;
  /** The deck and the boxes, Jira read fresh; null when Jira can't be read. */
  deck: (p: Plan) => Promise<{ deck: Pick<Deck, "subs" | "dates">; states: Record<StepId, Box> } | null>;
  /** Target start and Target end on one sub-task (service.setSubtaskPlan); never Due date. */
  setDates: (sub: string, p: { start: string; end: string }) => Promise<{ line?: true }>;
  now?: () => string;
};
export type DatesWritten = { wrote: string[]; skipped: DeckSkip[]; failed: { sub: string; why: string }[] };

/**
 * Approve's Jira step (gh#328, docs/task-lead-workshop.md §3.6), and `ops plan write <KEY>`: each open
 * sub-task of each change set not done gets its change set's Target start and end, recorded in
 * `plan.jira` at once, so a retry writes only what's missing. A failure leaves that sub-task
 * unrecorded and the rest go on. Due date is never written: it's Legal's ask.
 */
export async function writeDates(c: Crew, io: DeckIo): Promise<DatesWritten> {
  const p = io.read() ?? refuse(`${c.key} has no plan`);
  if (p.status !== "approved") refuse(`${c.key}'s plan r${p.revision} isn't approved: nothing is written to Jira until Lannon approves it`);
  const got = await io.deck(p);
  if (!got) refuse(`Jira can't be read for ${c.key}'s sub-tasks: nothing was written (ops plan write ${c.key} writes what's owed once it can)`);
  const { write, skip } = owed(p, got!.states, got!.deck);
  const out: DatesWritten = { wrote: [], skipped: skip, failed: [] };
  for (const w of write) {
    try {
      const r = await io.setDates(w.sub, { start: w.start, end: w.end });
      p.jira = { ...p.jira, [w.sub]: { start: w.start, end: w.end, revision: p.revision, at: io.now?.() ?? new Date().toISOString(), how: r.line ? "line" : "fields" } };
      io.save(p);
      out.wrote.push(w.sub);
    } catch (e) { out.failed.push({ sub: w.sub, why: (e as Error).message.slice(0, 200) || "Jira refused it" }); }
  }
  if (out.wrote.length || out.failed.length) log(c, `Jira Target dates for ${c.key}'s plan r${p.revision}: ${out.wrote.length} of ${write.length} sub-task${write.length === 1 ? "" : "s"} written${out.failed.length ? `; ${out.failed.map((f) => f.sub).join(", ")} not (ops plan write ${c.key} writes the rest)` : ""}. Due dates left alone.`);
  return out;
}

/** `ops plan skip <KEY>` (Lannon): this big ticket needs no plan; `hand` works on it as today. */
export function skip(c: Crew, b: { lead: boolean; because?: string }, io: Pick<PlanIo, "read" | "close" | "now">): void {
  word(b, "skips the plan");
  if (c.loop) refuse(`${c.key} is already on the build loop: there's no plan to skip`);
  const p = io.read();
  if (p?.status === "approved") refuse(`${c.key}'s plan r${p.revision} is approved: it runs from the plan`);
  const at = io.now?.() ?? new Date().toISOString();
  if (c.plan?.planner) { io.close(c.plan.planner.surface); c.plan.planner.surface = null; }
  c.plan = { ...(c.plan ?? { since: at, because: b.because!.trim().slice(0, 400) }), skipped: { at, because: b.because!.trim().slice(0, 400) } };
  log(c, `${by(b)} said ${c.key} needs no plan: it goes on the build loop as today, a sub-task at a time.`);
}

/** One block for the CLI: the plan's status, its steps, and what waits on whom. */
export function render(p: Plan | null, c: Crew): string {
  if (c.plan?.skipped) return `${c.key}: no plan (skipped on Lannon's word, ${c.plan.skipped.at.slice(0, 10)}): on the build loop as today.`;
  if (!p) return `${c.key}: no plan.`;
  const L = [`${c.key} · plan r${p.revision} · ${p.status}${p.approved ? ` (approved ${p.approved.at.slice(0, 16).replace("T", " ")})` : ""}`];
  if (p.summary) L.push(`  ${p.summary}`);
  const issue = isIssueKey(c.key); // an issue's steps never get a Jira sub-task (gh#191)
  for (const s of p.steps) L.push(`  ${s.id} ${s.title}${s.subtask ? ` (${subsOf(s).join(", ")})` : issue ? "" : " (sub-task made on approve)"}${s.depends_on.length ? ` · waits on ${s.depends_on.join(", ")}` : ""} · ${s.size.est}${s.size.loc ? ` ~${s.size.loc} lines` : ""}`);
  for (const w of p.warnings ?? []) L.push(`  ⚠ ${w.text}`);
  if (p.refused) L.push(`  last draft refused: ${p.refused.findings.map((f) => f.text).join("; ")}`);
  if (c.plan?.ask) L.push(`  the Planner asks: ${c.plan.ask.question}`);
  return L.join("\n");
}
