// The checks he added, run (gh#193 193-6, docs/ticket-workshop.md §3.3): a check starts once its step
// is approved by the Reviewer, in its own window and a read-only worktree on that approved head; it
// says pass or fail (`ops agent check <KEY> C1 pass|fail --notes`). A pass holds for that head only,
// as the approved label does; a blocking check holds back what waits on its step until it passes
// (plan.ts checksClear). A fail sends the step back to its Builder through the loop's own moves (the
// way a restack does), and the check runs again on the next approved head. A quiet check is nudged,
// then goes to the task lead to triage, then to Lannon if nobody did: the same clock as a Builder's.
//
//   dueChecks    the checks whose step is approved on a head they haven't judged
//   startChecks  each due check's seat and window, its brief, its record on the crew file
//   checkVerdict pass, fail, or the task lead's triage (rerun, false-alarm); a pass or fail carries
//                evidence per criterion, or it's refused (check-evidence.ts, gh#290)
//   beatChecks   its window closed, its quiet, the triage clock
//
// Pure: the worktree, the windows and the inbox are handed in. Server only via ops.ts and the beat.
import { approved, review, sentBack, type Item } from "./build-loop.ts";
import { evidenceGate, evidenceText, type Evidence } from "./check-evidence.ts";
import { log } from "./crew.ts";
import type { Msg } from "./inbox.ts";
import { afterStep, agentsOf, checkWord, whereWord, type Check, type CheckId } from "./plan-agents.ts";
import type { CheckCrew, Plan, PlanCrew, StepId } from "./plan.ts";
import type { Planned } from "./plan-cli.ts";
import { quietStep } from "./quiet.ts";
import { TRIAGE_MIN } from "./triage.ts";

export class Refused extends Error {}
const refuse = (why: string): never => { throw new Refused(why); };

export const checkSeatId = (key: string, id: CheckId) => `seat:${key}:${id}:check`;
/** A check on the plan, with its role in words, or null. */
export const checkOf = (p: Pick<Plan, "key" | "agents">, id: CheckId) => { const ch = agentsOf(p).checks.find((x) => x.id === id); return ch ? { ...ch, word: checkWord(ch.kind) } : null; };
/** The head the Reviewer approved a step at, while it's approved and not merged. */
export const approvedHead = (i: Item | undefined) => (i && (approved(i) || i.state === "pr-open") ? i.rounds.filter((r) => r.verdict === "approved").at(-1)?.head ?? null : null);

/** Each check due now: its step approved on a head it hasn't judged, and not running. */
export function dueChecks(p: Pick<Plan, "key" | "steps" | "agents" | "status">, crew: Pick<PlanCrew, "steps" | "checks">): { check: Check; head: string }[] {
  if (p.status !== "approved") return [];
  return agentsOf(p).checks.flatMap((ch) => {
    const step = afterStep(ch);
    if (!step) return []; // before a step or at the end (gh#289): not run here yet
    const head = approvedHead(crew.steps?.[step]?.items[0]);
    const run = crew.checks?.[ch.id];
    if (!head || run?.state === "running" || (run && run.state !== "rerun" && run.head === head)) return [];
    return [{ check: ch, head }];
  });
}

/**
 * What any check is told about evidence (gh#290), wherever it sits: one entry per criterion in an
 * evidence file, and on a step that changes a screen or a route (`ui`), the app started and screenshotted.
 */
export function evidenceBrief(key: string, ch: Pick<Check, "id" | "criteria">, ui: boolean, ops: string): string[] {
  const n = ch.criteria.length;
  return [
    `Evidence: a pass is refused unless it shows each criterion (${n === 1 ? "1" : `1–${n}`}), so as you check, write it into evidence.json in your worktree, a list:`,
    '  [{ "criterion": 1, "command": "npm test", "output": "<the lines it printed that show it>" }, { "criterion": 2, "screenshot": "/abs/path/shot.png" }]',
    "  Paste real output, never a summary of it. A fail needs evidence too: the command and its output, or the screenshot, that shows what failed.",
    ...(ui ? [
      "This step changes a screen or a route, so start the app and screenshot each screen its criteria name:",
      `  ${ops} agent shoot ${key} ${ch.id} --criterion <n> --url <path> --into evidence.json`,
      "  It starts the app from your worktree on a free port, screenshots the page at 1512 and 1920, light and dark, and records the browser console and the app's own log. Add --start \"<command>\" (with {port}) when the app isn't a Next app at your worktree's root. Look at the screenshots yourself.",
      "  Any error in that console is a fail, never a pass: the console output goes to the Builder with your notes.",
    ] : []),
  ];
}

/** Its first message: who it is, the step and the head it looks at, what it passes on, and how to say so. */
export function checkBrief(key: string, ch: Check, step: Pick<Plan["steps"][number], "id" | "title" | "criteria">, head: string, worktree: string, ops: string, ui = false): string {
  return [
    `You're ${ch.id}, the ${checkWord(ch.kind)} after step ${step.id} ("${step.title}") of Jira ticket ${key}'s plan, opened by Mission Control. Lannon added you to check this step before what waits on it goes on.`,
    "",
    `- Your worktree is ${worktree}: the step's approved head ${head.slice(0, 7)}, detached. Read it, run it, test it (npm ci first if you need packages); never commit, push or change the branch.`,
    `- What you do: ${ch.brief}`,
    "- You pass it only if every one of these holds:",
    ...ch.criteria.map((c, n) => `  ${n + 1}. ${c}`),
    `- The step's own criteria, for context: ${step.criteria.join("; ")}`,
    "",
    ...evidenceBrief(key, ch, ui, ops),
    "",
    "When you're done, say so through Mission Control (run it with Bash), one of:",
    `- ${ops} agent check ${key} ${ch.id} pass --notes "<what you checked, and what you saw>" --evidence evidence.json`,
    `- ${ops} agent check ${key} ${ch.id} fail --notes "<what failed, exactly, so its Builder can fix it>" --evidence evidence.json`,
    "A fail sends the step back to its Builder; you run again on its next approved head. Then end your turn with one line saying which.",
  ].join("\n");
}

export type CheckIo = {
  /** The check's read-only worktree at `head` (made, or moved there). */
  worktree: (id: CheckId, head: string) => string;
  /** Opens its window with its brief, in its worktree, bound to its seat; returns the surface. */
  spawn: (brief: string, worktree: string, seat: string) => string;
  brief: (ch: Check, head: string, worktree: string) => string;
  now?: () => string;
};

/** Starts every due check (ops plan next): its record on the crew file, then its window. */
export function startChecks(c: Planned, p: Plan, io: CheckIo): CheckId[] {
  const at = io.now?.() ?? new Date().toISOString(), started: CheckId[] = [];
  for (const { check: ch, head } of dueChecks(p, c.plan)) {
    const was = c.plan.checks?.[ch.id];
    let worktree: string;
    try { worktree = io.worktree(ch.id, head); } catch (e) { log(c, `${ch.id} couldn't start on ${ch.after}'s approved ${head.slice(0, 7)}: its worktree couldn't be made (${(e as Error).message.slice(0, 160)}).`); continue; }
    const seat = { id: checkSeatId(c.key, ch.id), worktree, surface: null as string | null, history: was?.seat.history ?? [] };
    const run: CheckCrew = { state: "running", head, at, seat, quiet: { lastMove: at }, rounds: was?.rounds ?? [] };
    (c.plan.checks ??= {})[ch.id] = run;
    try { seat.surface = io.spawn(io.brief(ch, head, worktree), worktree, seat.id); seat.history.push({ at, what: `opened on ${ch.after}'s approved ${head.slice(0, 7)}` }); }
    catch (e) { seat.history.push({ at, what: `its window couldn't open: ${(e as Error).message.slice(0, 120)}` }); }
    log(c, `${ch.id} (the ${checkWord(ch.kind)} after ${ch.after}) started on ${ch.after}'s approved ${head.slice(0, 7)}${ch.blocks ? `: what waits on ${ch.after} waits for it to pass` : ""}.`);
    started.push(ch.id);
  }
  return started;
}

export type Verdict = "pass" | "fail" | "rerun" | "false-alarm";
/**
 * A check's word on its step (pass, fail) or the task lead's triage of a stuck one (rerun: it starts
 * again on the same head; false-alarm: its quiet clock restarts). A fail goes back to the step's Builder
 * the way a restack sends one back: a changes round while it's in review, a sent-back fact once its PR is open.
 * A pass needs `evidence` for each of the check's criteria, and a fail evidence of what failed (gh#290).
 */
export function checkVerdict(c: Planned, p: Plan, id: CheckId, v: Verdict, notes: string, io: { now?: () => string; close?: (surface: string | null) => void }, evidence: Evidence[] = []): CheckCrew {
  const at = io.now?.() ?? new Date().toISOString();
  const ch = agentsOf(p).checks.find((x) => x.id === id) ?? refuse(`${id} isn't a check on ${c.key}'s plan r${p.revision}`);
  const run = c.plan.checks?.[id] ?? refuse(`${id} hasn't started: it starts ${afterStep(ch) ? `once ${ch.after} is approved by the Reviewer` : `when the check ${whereWord(ch)} runs`}`);
  if ((v === "pass" || v === "fail") && !notes.trim()) refuse('say what you checked: --notes "…"');
  if (v === "rerun") { io.close?.(run.seat.surface); run.seat.surface = null; run.state = "rerun"; run.triage = undefined; log(c, `The task lead re-ran ${id}${notes.trim() ? ` ("${notes.trim().slice(0, 160)}")` : ""}: it starts again on ${ch.after}'s approved head.`); return run; }
  if (v === "false-alarm") { run.quiet = { lastMove: at }; run.triage = undefined; log(c, `The task lead found ${id} wasn't stuck: its quiet clock restarts.`); return run; }
  if (run.state !== "running") refuse(`${id} already said ${run.state === "passed" ? "pass" : "fail"} on ${run.head.slice(0, 7)}: it runs again on ${afterStep(ch) ? `${ch.after}'s next approved head` : "its next head"}`);
  const gate = evidenceGate(v, ch.criteria, evidence);
  if (gate) refuse(gate);
  run.rounds.push({ verdict: v, at, head: run.head, notes: notes.trim().slice(0, 1200), evidence });
  run.state = v === "pass" ? "passed" : "failed";
  run.triage = undefined;
  io.close?.(run.seat.surface); run.seat.surface = null;
  run.seat.history.push({ at, what: `${v} on ${run.head.slice(0, 7)}` });
  if (v === "pass") { log(c, `${id} passed ${whereWord(ch)} on ${run.head.slice(0, 7)}: ${notes.trim().slice(0, 200)}${ch.blocks && afterStep(ch) ? `. What waits on ${ch.after} may start.` : "."}`); return run; }
  const step = afterStep(ch), l = step ? c.plan.steps?.[step] : undefined, i = l?.items[0];
  // What failed goes to the Builder as the check saw it: its notes, then the output or console that shows it.
  const why = `Check ${id} (the ${checkWord(ch.kind)} ${whereWord(ch)}): ${notes.trim()}\nIts evidence:\n${evidenceText(evidence)}`;
  if (l && i?.state === "pr-open" && i.pr) sentBack(l, i.key, { key: `check:${id}:${at}`, kind: "review", text: why }, at);
  else if (l && i && approved(i)) review(l, i.key, "changes", why, at);
  log(c, `${id} failed ${whereWord(ch)} on ${run.head.slice(0, 7)}: ${notes.trim().slice(0, 200)}.${step ? ` ${step} goes back to its Builder; ${id} runs again on its next approved head.` : ""}`, null, i?.key);
  return run;
}

export type CheckBeatIo = { alive: (s: string | null) => boolean; tell: (s: string, text: string, msg?: Msg) => boolean; lastActive?: (seat: string) => string | null; lead: (text: string, key: string) => void; ping: (p: { title: string; body?: string }) => void; at?: string };

/** Each running check's clocks: its window closed, quiet → nudge → stuck → the task lead triages → Lannon, if nobody did. */
export function beatChecks(c: Planned, io: CheckBeatIo): void {
  const at = io.at ?? new Date().toISOString();
  for (const [id, run] of Object.entries(c.plan.checks ?? {}) as [StepId, CheckCrew][]) {
    if (run.state !== "running") continue;
    if (run.seat.surface && !io.alive(run.seat.surface)) { log(c, `${id}'s window closed before it said pass or fail; the task lead can re-run it (ops agent check ${c.key} ${id} rerun).`); run.seat.surface = null; }
    const moved = [run.quiet?.lastMove ?? run.at, io.lastActive?.(run.seat.id) ?? null].filter((x): x is string => !!x).sort().at(-1)!;
    const q = run.quiet && run.quiet.lastMove >= moved ? run.quiet : { ...run.quiet, lastMove: moved };
    const step = quietStep(q, "building", false, at);
    if (step.act === "nudge") {
      if (run.seat.surface && io.tell(run.seat.surface, `[From Mission Control's heartbeat · not Lannon] Nothing from ${id} on ${c.key} for 90 minutes. If you've checked enough, say so: ops agent check ${c.key} ${id} pass|fail --notes "…" --evidence evidence.json. If something blocks you, fail it with the command and output that show what.`, { kind: "nudge", key: `nudge:${c.key}:${id}:${q.lastMove}`, seat: run.seat.id })) log(c, `${id} has been quiet for 90 minutes: Mission Control nudged it.`);
      q.nudged = at;
    } else if (step.act === "stuck") {
      q.stuck = at;
      run.triage = { at };
      io.lead(`[From Mission Control's heartbeat · not Lannon] ${id} on ${c.key} is stuck: nothing for ${step.minutes} minutes even after a nudge. Last on record: ${run.seat.history.at(-1)?.what ?? "nothing"}. Triage it: ops agent check ${c.key} ${id} rerun --notes "<why>" (start it again on the same head), or false-alarm (it's working). Lannon hears in ${TRIAGE_MIN} minutes if you don't.`, `triage:${c.key}:${id}:${at}`);
      log(c, `${id} is stuck: it went to the task lead to triage.`);
    }
    run.quiet = q;
    if (run.triage && !run.triage.pinged && (Date.parse(at) - Date.parse(run.triage.at)) / 60_000 >= TRIAGE_MIN) {
      run.triage.pinged = at;
      io.ping({ title: `${id} on ${c.key} is stuck: the task lead didn't triage it`, body: `It's been quiet since ${q.lastMove.slice(11, 16)}, nudged, and with the task lead for ${TRIAGE_MIN} minutes. ops agent check ${c.key} ${id} rerun starts it again.` });
    }
  }
}
