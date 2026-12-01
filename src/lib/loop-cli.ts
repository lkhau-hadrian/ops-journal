// `ops agent` on the two-seat loop: what each command does to the ticket's loop and its
// seats, with every side effect (a window, a push, GitHub) handed in, so the rules run in
// tests without WezTerm or a repo. ops.ts wires the real ones in. The old per-agent path in
// ops.ts stays for tickets with no `loop` in their crew file (ENTAPPS-221's Agent 14, 167's
// review finish there); a ticket is on this path once its crew file has a loop.
//
//   hand   → the item queues; the builder starts it at once if the branch is free
//   done   → in review; the reviewer seat wakes with the report
//   (hand reads the sub-task's acceptance criteria and do-not-touch, criteria.ts; it warns when there are none)
//   review → scored against each criterion; approve is refused while one fails (JR-4). approved (the task lead opens the PR, or the heartbeat does where the PM
//            merges, gh#425; on a PR already open, sent back or opened by hand, the fix is pushed to it at once: Lannon's go-ahead, 10 Nov) or changes (the same builder wakes with the notes)
//   merge  → push --force-with-lease, PR against main, item pr-open; the worktree STAYS. Only
//            the watcher (crew-beat) marks merged, resets the branch, and starts the next item.
//   close  → nothing to merge; the branch frees and the next item starts
//   wake   → a seat's window again, same branch, same worktree, with what it did so far
//   triage → the task lead's call on a stuck, blocked or twice-sent-back item (triage.ts): rewrite,
//            rerun, split, false-alarm or escalate, each with a cause; Lannon hears only on escalate
import { approved as isApproved, current, done as doneItem, enqueue, find, HOLDS_BRANCH, IN_LOOP, openPr, prBaseRefusal, queued, repushed, review as reviewItem, SENT_BACK, staleReview, startNext, type Item, type Loop, type Seat, type SeatRole } from "./build-loop.ts";
import { sheetRefusal, touched, type Contract, type Score } from "./criteria.ts";
import { log, type Crew } from "./crew.ts";
import type { Msg } from "./inbox.ts";
import { answerText, askBody, choiceOf, optionLabel, type Ask } from "./ask.ts";
import type { Decision } from "./decisions.ts";
import { clashLine, clashNote, clashRefusal, type Clash } from "./name-clash.ts";
import { criterionOf, intoOf, RAISED_WORD, reworkQuestion, triageLate, triageRefusal, triageText, TRIAGE_MIN, type Cause, type Outcome, type Raised, type Triage, type TriageInput } from "./triage.ts";

/** The outside world, as the commands need it. */
export type Io = {
  /** Opens a Claude window for a seat with its brief; returns the surface (wezterm:<pane>). */
  spawn: (role: SeatRole, brief: string, title: string) => string;
  /** Reopens the seat's own Claude conversation (claude --resume <session>) in a new window; null if that session is gone, or its transcript isn't where a resume from the seat's folder looks (gh#443). */
  resume?: (role: SeatRole, session: string, title: string) => string | null;
  /** A conversation a resume from the seat's folder can't reach (gh#443): where its transcript is (null: nowhere on this machine) and its last report; null when the folder reaches it. */
  lastReport?: (session: string) => { file: string | null; text: string | null } | null;
  /** Watches a window just opened for up to 30 s: null when it held (its Claude came up, or is still starting), else why it didn't (gh#443). */
  holds?: (surface: string) => string | null;
  /** Tells a seat's open window; false if it's gone. With a Msg, the words go to the seat's
   *  inbox file and the window only gets the doorbell (inbox.ts); without, they're typed. */
  tell: (surface: string, text: string, msg?: Msg) => boolean;
  /** Whether a window is still open. */
  alive: (surface: string | null) => boolean;
  close: (surface: string | null) => void;
  /** The brief for a seat on an item (ops.ts writes these). */
  brief: (role: SeatRole, item: Item, note?: string) => string;
  /** Pushes the branch (--force-with-lease) and opens the PR against main; returns the PR. */
  openPr: (title: string, body: string) => { number: number; url: string };
  /** Pushes the branch to its open PR, leased on origin's head (loop-git.ts pushLeased: `known` are heads Mission Control pushed or saw there), and takes Lannon's changes-requested label off (that round is answered); returns the head pushed, or throws why not. */
  pushFix?: (o?: { known: string[]; pr: number }) => string;
  /** The PR open on GitHub for the branch, whether or not the item has it on record (gh#425); null when there's none or gh can't say. */
  branchPr?: () => { number: number; url: string } | null;
  /** The PM merges this repo (not in merge-is-his.json, not Mission Control's own): the heartbeat opens an approved item's PR itself (gh#425). */
  autoPr?: boolean;
  /** Whether the branch's base is on main, and what it sits on when not. */
  baseOnMain: () => { ok: boolean; basedOn: { branch: string; pr?: number } | null };
  /** The names the branch declares new that main already has (name-clash.ts, gh#415); null when it can't be read. */
  nameClash?: () => Clash[] | null;
  /** A line for Lannon's inbox. */
  ping: (p: { kind: "question" | "complete" | "stuck"; subtask: string; title: string; body?: string }) => void;
  /** Tells the task lead something happened. */
  nudge: (what: string, subtask?: string) => void;
  /** The sub-task's acceptance criteria and do-not-touch, from its description; null if it couldn't be read. */
  contract?: (subtask: string) => Contract | null;
  /** The branch's HEAD now: the commit a review is of. */
  head?: () => string | null;
  /** Every file the commits after `from` touch, up to HEAD, so staleReview can let the item's own screenshots through; null if it can't be told. */
  touchedSince?: (from: string) => string[] | null;
  /** The files the branch changes against its base, for do-not-touch. */
  changedFiles?: () => string[];
  /** Appends a line to the ticket's decision log (decisions.ts). */
  decide?: (d: Omit<Decision, "key" | "ts">) => void;
  /** Posts to the ticket's task lead's inbox (triage, gh#172); false when there's no task lead to tell. */
  toLead?: (text: string, key: string) => boolean;
  /** The tail of a seat's window, or null when it can't be read. */
  screen?: (surface: string) => string | null;
  /** The branch's newest commit in one line ("a1b2c3d fix the clamp (12 minutes ago)"), or null. */
  lastCommit?: () => string | null;
  /** Uncommitted files in the worktree. */
  dirty?: () => string[];
  /** Lannon's earlier decision on this ticket to the same question, if any (decisions.ts decidedBefore). */
  decided?: (question: string) => Decision | null;
  /** The ops command a message names, when it isn't "ops" on PATH. */
  ops?: string;
  /** A wake went into this window: the heartbeat checks the seat answers (life.ts, gh#114). */
  woke?: (surface: string, role: SeatRole) => void;
  /** The open window this seat is live in: its tmux pane in its worktree (gh#413), else a running segment's with its seat_id; or null. */
  liveSeat?: (seatId: string, worktree?: string) => string | null;
  /** Waits for a window just opened or resumed to have its Claude's input box up (gh#413); false when it never came. */
  ready?: (surface: string) => boolean;
  /** Whether a window is open with its Claude exited to the shell: a session ended, not a window closed (gh#413). */
  ended?: (surface: string) => boolean;
  /** A seat whose Claude exited to its shell, resumed there on its own conversation and its input box up (gh#413): the surface, or null. */
  revive?: (role: SeatRole) => string | null;
  now?: () => string;
};

/**
 * A seat whose record lost its window while the window lives on (ENTAPPS-746, gh#408: a beat saw the
 * new tmux session a second before it was up and cleared it) takes it back from its running session.
 * True when the seat has an open window now.
 */
export function reclaim(seat: Seat, io: Pick<Io, "alive" | "liveSeat">): boolean {
  if (io.alive(seat.surface)) return true;
  const live = io.liveSeat?.(seat.id, seat.worktree) ?? null;
  if (!live || !io.alive(live)) return false;
  seat.surface = live;
  return true;
}

/**
 * What a Builder or Reviewer window can never run (Trailboss TE-19: executors never push, review,
 * approve or label their own PR). Claude starts with these as --disallowedTools, so each is refused
 * outright, never a dialog a seat freezes on. Mission Control's own push (ops agent merge, and the
 * reviewed fix on approve) runs inside ops, not as the seat's command, so it still goes. A push
 * through `git -C <dir>` or `-c k=v` is denied when push ends the command or is followed by a flag
 * or origin: a looser `git * push *` also refused `git commit -m "… push …"` (gh#113).
 */
export const SEAT_DENY: string[] = [
  "git push", "git push *",
  ...["-C", "-c"].flatMap((o) => [`git ${o} * push`, `git ${o} * push -*`, `git ${o} * push origin*`]),
  ...["gh pr merge", "gh pr review", "gh pr edit", "gh pr create", "gh label"].flatMap((c) => [c, `${c} *`]),
].map((c) => `Bash(${c})`);

export class Refused extends Error {}
const refuse = (why: string): never => { throw new Refused(why); };
/** Who acted: the task lead on his word, Mission Control on the playbook (`auto`, gh#425), else Lannon. */
type By = { lead: boolean; because?: string; auto?: string };
const who = (by: By) => (by.auto ? `Mission Control (${by.auto})` : by.lead ? `The task lead, on Lannon's word ("${(by.because ?? "").slice(0, 120)}"),` : "Lannon");

/** The task lead acts only on Lannon's word: --because carries it. */
export function requireWord(by: By, verb: string) {
  if (by.lead && !by.auto && !by.because?.trim()) refuse(`the task lead ${verb} only on Lannon's word: pass --because "<what he said>"`);
}

/**
 * Wakes a seat on an item. Its open window hears the note. Otherwise the seat's own Claude
 * conversation is reopened (claude --resume): the Builder always resumes, so it keeps the
 * branch and the earlier items in mind instead of starting cold, the failure the loop fixes.
 * Only the very first wake, or a session that no longer exists, spawns fresh with the brief;
 * the note is typed in after. A session whose transcript a resume from the seat's folder can't
 * reach (a step moved, gh#443) spawns fresh too, its last report in the brief, and says so in the log. The Reviewer is fresh per item on purpose: afterMerge closes
 * it and clears its session, so each item's review is a real second look. Returns the surface.
 */
export function wake(c: Crew & { loop: Loop }, role: SeatRole, item: Item, io: Io, note?: string, msg?: Msg): string {
  const seat = c.loop.seats[role];
  const at = io.now?.() ?? new Date().toISOString();
  // A window still starting (a wake a moment ago) is waited for before it's typed into (ENTAPPS-293, gh#413);
  // with a Msg the words go to its inbox either way, and the doorbell rings once it's up.
  const told = (surface: string) => { if (!note) return true; const up = io.ready?.(surface) ?? true; return (up || !!msg) && io.tell(surface, note, msg); };
  if (reclaim(seat, io)) {
    if (!told(seat.surface!)) refuse(`couldn't type into the ${role}'s window (${seat.surface}): its Claude isn't at its input box`);
    if (note) io.woke?.(seat.surface!, role);
    return seat.surface!;
  }
  const title = `${c.key} · ${role} · ${item.key}`;
  const resumed = seat.session && io.resume ? io.resume(role, seat.session, title) : null;
  if (resumed) {
    seat.surface = resumed;
    seat.history.push({ item: item.key, at, what: `${role} resumed its conversation for ${item.key}` });
    if (!told(resumed)) refuse(`couldn't type into the ${role}'s window (${resumed}): it opened, but its Claude didn't reach its input box`);
    io.woke?.(resumed, role);
    return resumed;
  }
  // That conversation can't come back here: the next bind sets the new one, which starts from its last report when there is one.
  const lost = seat.session, was = lost ? io.lastReport?.(lost) ?? null : null;
  const carry = lost && was?.file && was.text ? `Your earlier conversation (${lost.slice(0, 8)}) couldn't be resumed from this folder; its transcript is ${was.file}. Its last report, to carry on from:\n\n${was.text}` : null;
  if (lost) seat.session = undefined;
  const surface = io.spawn(role, io.brief(role, item, [note, carry].filter(Boolean).join("\n\n") || undefined), title);
  seat.surface = surface;
  seat.history.push({ item: item.key, at, what: `${role} window opened for ${item.key}` });
  if (lost && was && surface) log(c, `The ${role}'s conversation ${lost.slice(0, 8)} ${was.file ? `can't be resumed from its window's folder (its transcript is ${was.file})` : "has no transcript on this machine"}: a new window opened for ${item.key} with its brief${carry ? " and that conversation's last report" : ""}.`, null, item.key);
  io.woke?.(surface, role);
  return surface;
}

/**
 * After a wake (gh#443): a window that exits within 30 s of opening is a failed wake, never ok.
 * The seat lets go of it and the log says why; null when it held, or the wake only told an open window.
 */
export function wakeFailed(c: Crew & { loop: Loop }, role: SeatRole, item: Item, surface: string, opened: boolean, io: Pick<Io, "holds">): string | null {
  if (!opened || !surface) return null; // told an open window, or waits in line for the Reviewer (plan-desk.ts)
  const why = io.holds?.(surface) ?? null;
  if (!why) return null;
  const seat = c.loop.seats[role];
  if (seat.surface === surface) seat.surface = null;
  log(c, `The ${role}'s wake for ${item.key} failed: ${why}.`, null, item.key);
  return why;
}

/**
 * The branch has just freed (its item merged, or left without merging): reset it to main,
 * start the next queued item on the Builder, and close the Reviewer (its rounds are over;
 * the next item's review starts fresh, see wake). The one tail for both ways an item leaves.
 */
export function freeBranch(c: Crew & { loop: Loop }, item: Item, merged: boolean, reset: (sub: string, merged: boolean) => { tag: string | null; leftovers: boolean }, io: Io, at = io.now?.() ?? new Date().toISOString()): { next: Item | null } {
  const l = c.loop;
  // A legacy item leaving (an old agent's PR settled by GitHub) frees nothing: it never held the
  // loop's branch, and its Reviewer window, if any, is an old agent's. Nothing starts from it.
  if (item.legacy) return { next: null };
  const r = reset(item.key, merged); // the branch is free now: back to main before anything starts
  if (r.tag) log(c, `${merged ? "Leftovers on the branch" : `${item.key}'s commits`} were kept under tag ${r.tag}.`, null, item.key);
  // Kicked off onto a plan from the loop (gh#331): the plan orders what's queued, so nothing new starts here while it's drawn.
  const held = !!c.plan?.fromLoop && !c.plan.skipped;
  if (held && queued(l).length) log(c, `${queued(l).map((x) => x.key).join(", ")} wait${queued(l).length === 1 ? "s" : ""} for the plan being drawn: it orders ${queued(l).length === 1 ? "it" : "them"} now.`, null, item.key);
  const next = held ? null : startNext(l, at);
  if (next) { log(c, `${next.key} is next on the branch, from main.`, null, next.key); wake(c, "builder", next, io); }
  io.close(l.seats.reviewer.surface);
  l.seats.reviewer.surface = null; l.seats.reviewer.session = undefined;
  return { next };
}

/** `ops agent hand <SUB-TASK>`: queue the item; the builder starts it if the branch is free. */
export function hand(c: Crew & { loop: Loop }, subtask: string, by: { lead: boolean; because?: string }, io: Io): { item: Item; started: boolean; warning?: string } {
  requireWord(by, "hands out work");
  const l = c.loop;
  const item = enqueue(l, subtask, by.because);
  const contract = io.contract?.(subtask);
  if (contract) item.contract = contract;
  const started = item.state === "building";
  log(c, `${who(by)} handed ${subtask} to the builder${started ? "; it starts now" : `; it waits behind ${current(l)!.key} (${queued(l).length} in the queue)`}.`, null, subtask);
  // Trailboss refuses a step with no criteria; here it's a warning, so old sub-tasks still run.
  const warning = contract?.noCriteria ? `${subtask} has no "Acceptance criteria" heading in its description: the Reviewer has nothing to score it against. Add one (a bullet per criterion: the command and the result expected) before it reaches review.` : undefined;
  if (warning) log(c, warning, null, subtask);
  if (started) wake(c, "builder", item, io);
  return { item, started, ...(warning ? { warning } : {}) };
}

/** `ops agent done <SUB-TASK>`: the builder says it's done; the item goes to review and the reviewer wakes. */
export function done(c: Crew & { loop: Loop }, subtask: string, what: { summary: string; tests: string; report: string; outcome: "shipped" | "partial" | "already-done" | "blocked" }, io: Io, reset?: (sub: string, merged: boolean) => { tag: string | null; leftovers: boolean }): { item: Item; closed: boolean } {
  const l = c.loop;
  if (what.outcome === "blocked") {
    // Blocked goes to the task lead first (triage, gh#172): the item stays on the branch, so a rerun or rewrite has it to work on.
    const i = find(l, subtask) ?? refuse(`${subtask} isn't in the loop`);
    if (i.state !== "building" && i.state !== "changes") refuse(`${subtask} is ${i.state}; only the item being built can be reported blocked`);
    Object.assign(i, { summary: what.summary.slice(0, 600), tests: what.tests.slice(0, 400), report: what.report, updated: io.now?.() ?? new Date().toISOString() });
    log(c, `The builder says ${subtask} is blocked: ${what.summary.slice(0, 200)} Its report is the record.`, null, subtask);
    raiseTriage(c, i, "blocked", "builder", { title: `${subtask} is blocked · report ready`, body: what.summary.slice(0, 400), last: `reported ${subtask} blocked: ${what.summary.slice(0, 200)}` }, io);
    return { item: i, closed: false };
  }
  if (what.outcome === "already-done") {
    // Nothing to review or merge: the report is the record. The branch frees (the watcher resets it) and the next item starts.
    const i = find(l, subtask) ?? refuse(`${subtask} isn't in the loop`);
    if (!HOLDS_BRANCH.includes(i.state)) refuse(`${subtask} is ${i.state}; only the item on the branch can be closed by its builder`);
    Object.assign(i, { summary: what.summary, tests: what.tests, report: what.report, state: "closed", updated: io.now?.() ?? new Date().toISOString() });
    log(c, `The builder closed ${subtask}: it was already done. ${what.summary.slice(0, 200)} Its report is the record.`, null, subtask);
    io.ping({ kind: "complete", subtask, title: `${subtask} complete · report ready`, body: what.summary.slice(0, 400) });
    io.nudge(`The builder closed ${subtask} (${what.outcome}). Its report: ${what.report}/index.html.`, subtask);
    freeBranch(c, i, false, reset ?? (() => ({ tag: null, leftovers: false })), io);
    return { item: i, closed: true };
  }
  const i = doneItem(l, subtask, { summary: what.summary.slice(0, 600), tests: what.tests.slice(0, 400), report: what.report });
  const round = i.rounds.length + 1;
  log(c, `The builder finished ${subtask}: ${what.summary.slice(0, 200)}${what.tests ? ` · checks: ${what.tests.slice(0, 160)}` : ""} · report ready${round > 1 ? ` · round ${round}` : ""}.`, null, subtask);
  const fromGithub = gitHubSentBack(i);
  wake(c, "reviewer", i, io, fromGithub ? `The builder fixed what GitHub sent back on PR #${i.pr!.number} and resubmitted ${subtask} (${fromGithub.text}). Its report: ${what.report}/index.html. Check the new commits against that, re-run the checks, then give your verdict: approve pushes the fix to the same PR.`
    : round > 1 ? `The builder fixed your notes and resubmitted ${subtask}. Its report: ${what.report}/index.html. Check the new commits against what you asked for, re-run the checks, then give your verdict again.` : undefined,
    { kind: "resubmitted", key: `resubmitted:${subtask}:round-${round}`, seat: c.loop.seats.reviewer.id });
  return { item: i, closed: false };
}

/**
 * `ops agent review <SUB-TASK> approve|changes --notes [--criterion "AC-1 pass: …"]…`: the reviewer's
 * verdict. On a sub-task with criteria, the sheet is checked first (criteria.sheetRefusal): an approve
 * scores every one and none may fail. The round keeps the sheet and the commit it was of.
 */
export function review(c: Crew & { loop: Loop }, subtask: string, verdict: "approve" | "changes", notes: string, io: Io, scores: Score[] = []): Item {
  if (!notes.trim()) refuse('give your reasons: --notes "…"');
  const pre = find(c.loop, subtask);
  // The CodeRabbit checklist the Reviewer's brief carried (gh#398) is scored like the criteria; an item whose brief carried none needs no CR marks.
  const cs = [...(pre?.contract?.criteria ?? []), ...(pre?.checklist?.criteria ?? [])];
  const why = sheetRefusal(cs, scores, verdict === "approve", cs.some((x) => x.kind === "dnt") ? touched(io.changedFiles?.() ?? [], cs) : []);
  if (why) refuse(why);
  const head = io.head?.() ?? undefined;
  const i = reviewItem(c.loop, subtask, verdict === "approve" ? "approved" : "changes", notes.slice(0, 1200), undefined, { criteria: scores, ...(head ? { head } : {}) });
  const failed = scores.filter((x) => x.verdict === "fail").map((x) => `${x.id} (${cs.find((k) => k.id === x.id)?.text.slice(0, 120)}): ${x.note}`);
  if (verdict === "changes") {
    const backs = i.rounds.filter((r) => r.verdict === "changes").length;
    log(c, `The reviewer sent ${subtask} back (round ${i.rounds.length})${failed.length ? `, ${failed.length} criteria failing` : ""}: ${notes.slice(0, 240)}`, null, subtask);
    // The same builder, same branch, same worktree: it wakes with the notes.
    wake(c, "builder", i, io, `Review: changes needed on ${subtask}. ${notes}${failed.length ? ` Failing criteria: ${failed.join("; ")}.` : ""} — Fix these on this branch, commit, update your report, then run the done command again.`,
      { kind: "review-notes", key: `review-notes:${subtask}:round-${i.rounds.length}`, seat: c.loop.seats.builder.id });
    // Sent back twice: the task lead triages it first (gh#172), never straight to Lannon.
    if (backs >= 2) raiseTriage(c, i, "sent-back", "builder", { title: `${subtask} sent back ${backs} times`, body: notes.slice(0, 400), last: i.summary ? `resubmitted: ${i.summary.slice(0, 200)}` : c.loop.seats.builder.history.at(-1)?.what ?? "nothing on record" }, io);
    return i;
  }
  const lannons = scores.filter((x) => x.verdict === "n/a").map((x) => `${x.id}: ${x.note}`);
  log(c, `The reviewer approved ${subtask}${scores.length ? ` (${scores.filter((x) => x.verdict === "pass").length} pass, ${lannons.length} n/a)` : ""}: ${notes.slice(0, 240)}`, null, subtask);
  // A fix to a PR that's already open (GitHub sent it back, or one opened by hand on the branch, gh#425):
  // pushed to it now, no new word from Lannon. Pushing is allowed; merging never is (his answer on #79, 10 Nov).
  const onRecord = i.pr && !i.pr.merged ? i.pr : null;
  const pr = onRecord ?? io.branchPr?.() ?? null;
  if (pr) {
    if (!onRecord) log(c, `PR #${pr.number} is open on ${c.loop.branch} (${pr.url}) though ${subtask} never had it on record: the reviewed fix goes to it.`, null, subtask);
    pushApproved(c, i, pr, io);
    return i;
  }
  const crit = lannons.length ? ` Criteria the Reviewer couldn't check, for him: ${lannons.join("; ")}.` : "";
  io.nudge(io.autoPr ? `${subtask} is approved by the reviewer. The PM merges this repo, so Mission Control opens its PR on the next heartbeat.${crit}` : `${subtask} is approved by the reviewer. Tell Lannon, with the options: open a pull request, or close it as already done.${crit}`, subtask);
  return i;
}

/** The heads Mission Control pushed or GitHub showed on the item's PR: a push over one of them overwrites nobody's work (pushLeased). */
export const knownHeads = (i: Item) => [i.pushed?.sha, i.follow?.from, i.follow?.to, i.stale?.head, ...(i.github ?? []).map((g) => g.sha)].filter((x): x is string => !!x);

/**
 * An approved fix onto its open PR (gh#425): pushed (leased on origin's head, so a Builder's rebase goes
 * up), the item pr-open again. Refused (someone else's head on origin, or git couldn't push): nothing
 * moves, the log says why and the task lead hears once per head. True when it was pushed.
 */
export function pushApproved(c: Crew & { loop: Loop }, i: Item, pr: { number: number; url: string }, io: Io, at = io.now?.() ?? new Date().toISOString()): boolean {
  let sha: string;
  try { sha = io.pushFix ? io.pushFix({ known: knownHeads(i), pr: pr.number }) : refuse("this command can't push"); }
  catch (e) {
    const head = io.head?.() ?? i.rounds.at(-1)?.head ?? "", why = (e as Error).message.split("\n")[0].slice(0, 300);
    if (i.pushRefused?.head === head) return false;
    i.pushRefused = { head, at, why };
    log(c, `${i.key}'s reviewed fix wasn't pushed to PR #${pr.number}: ${why}.`, null, i.key);
    const text = `[From Mission Control · not Lannon] ${i.key}'s reviewed fix${head ? ` (${head.slice(0, 7)})` : ""} couldn't be pushed to PR #${pr.number} (${pr.url}): ${why}. See that it reaches the PR; tell Lannon in one line only if it needs him.`;
    if (!io.toLead?.(text, `push-refused:${i.key}:${head}`)) io.nudge(text, i.key);
    return false;
  }
  if (!i.pr) i.pr = { number: pr.number, url: pr.url };
  repushed(c.loop, i.key, sha, at);
  i.pushRefused = undefined;
  log(c, `Mission Control pushed the reviewed fix to PR #${pr.number} at ${sha.slice(0, 7)}. ${io.autoPr ? "The PM merges." : "Lannon merges."}`, null, i.key);
  io.nudge(`${i.key}'s fix is pushed to PR #${pr.number} (${pr.url}). ${io.autoPr ? "It's ready for the PM's look." : "Tell Lannon it's ready for another look."}`, i.key);
  return true;
}

/**
 * `ops agent merge <SUB-TASK>`: push the branch (--force-with-lease: the remote still has the
 * last item's pre-squash commits) and open the PR against main. The item is pr-open and the
 * worktree STAYS: review fixes land on the same PR. Only the watcher marks it merged.
 */
export function merge(c: Crew & { loop: Loop }, subtask: string, by: By & { namesOk?: string }, pr: { title: string; body: string }, io: Io): { item: Item; pr: { number: number; url: string }; already?: true } {
  requireWord(by, "opens a pull request");
  const l = c.loop;
  const i = find(l, subtask) ?? refuse(`${subtask} isn't in the loop`);
  if (i.state === "pr-open" && i.pr) return { item: i, pr: i.pr, already: true };
  if (i.pr && !i.pr.merged) refuse(`${subtask}'s PR #${i.pr.number} is already open and GitHub sent it back (${i.state}); its fix is pushed to that PR when the Reviewer approves it`);
  if (!isApproved(i)) refuse(`${subtask} is ${i.state}${i.rounds.at(-1) ? ` (last review: ${i.rounds.at(-1)!.verdict})` : ""}; open its PR after the review approves it`);
  const head = io.head?.(), at = i.rounds.at(-1)?.head;
  if (staleReview(i, head, at && head && at !== head ? io.touchedSince?.(at) : null)) refuse(`the review approved ${i.rounds.at(-1)!.head!.slice(0, 7)}, but the branch is at ${head!.slice(0, 7)} now: the verdict is stale. The Builder runs done again, and the Reviewer looks at the new commits`);
  const base = io.baseOnMain();
  const why = prBaseRefusal(base.ok, base.basedOn);
  if (why) refuse(why);
  // A name main already has (gh#415, #210's RowDocument): caught here, before the push and gh pr create.
  // Go's won't compile, so the PR waits for a rename; TypeScript's compile, so they're said and it opens.
  const clash = io.nameClash?.() ?? [], breaks = clash.filter((x) => x.breaks), said = clash.filter((x) => !x.breaks);
  if (breaks.length && !by.namesOk?.trim()) refuse(`PR not opened: ${clashRefusal(breaks)} If it's meant (a build tag, a generated file), pass --names-ok "<why>".`);
  if (breaks.length) log(c, `${who(by)} opened ${subtask}'s PR past the name check: ${breaks.map(clashLine).join("; ")}. Because: ${by.namesOk}`, null, subtask);
  if (said.length) log(c, `${subtask}'s branch exports ${said.length === 1 ? "a TypeScript name" : "TypeScript names"} that main also started exporting while it was open: ${clashNote(said)}. It compiles; the Reviewer or Lannon may want only one.`, null, subtask);
  const opened = io.openPr(pr.title, pr.body);
  openPr(l, subtask, opened);
  const sha = io.head?.(); if (sha) i.pushed = { at: io.now?.() ?? new Date().toISOString(), sha }; // the head the PR opened at: a lease's known head (gh#425)
  log(c, `${who(by)} opened PR #${opened.number} for ${subtask} (${opened.url}). The branch and worktree stay until it merges.`, null, subtask);
  io.ping({ kind: "complete", subtask, title: `${subtask} · PR #${opened.number} open`, body: i.summary?.slice(0, 400) });
  return { item: i, pr: opened };
}

/** `ops agent close <SUB-TASK>`: nothing to merge; the item leaves, the branch frees (the watcher resets it), the next item starts. */
export function close(c: Crew & { loop: Loop }, subtask: string, by: { lead: boolean; because?: string }, io: Io, reset?: (sub: string, merged: boolean) => { tag: string | null; leftovers: boolean }): { item: Item; next: Item | null } {
  requireWord(by, "closes an item");
  const i = find(c.loop, subtask) ?? refuse(`${subtask} isn't in the loop`);
  if (!IN_LOOP.includes(i.state)) refuse(`${subtask} already left the loop (${i.state})`);
  const held = HOLDS_BRANCH.includes(i.state);
  i.state = "closed"; i.updated = io.now?.() ?? new Date().toISOString();
  log(c, `${who(by)} closed ${subtask} as done without a merge.`, null, subtask);
  // A queued item leaving changes nothing on the branch; one that held it frees it.
  if (!held) return { item: i, next: null };
  return { item: i, ...freeBranch(c, i, false, reset ?? (() => ({ tag: null, leftovers: false })), io) };
}

/** `ops agent ask <SUB-TASK> "<question>" --options … --default …`: the builder needs Lannon; the item holds the question (ask.ts), he sees it on Needs you. */
export function ask(c: Crew & { loop: Loop }, subtask: string, q: Ask, io: Io): Item {
  const i = find(c.loop, subtask) ?? refuse(`${subtask} isn't in the loop`);
  if (i.state !== "building" && i.state !== "changes") refuse(`${subtask} is ${i.state}; only the item being built asks`);
  i.question = q.question; i.ask = q; i.asked = q.asked;
  log(c, `The builder needs Lannon on ${subtask}: "${q.question.slice(0, 200)}"`, null, subtask);
  io.ping({ kind: "question", subtask, title: `The builder needs you on ${subtask}`, body: askBody(q).slice(0, 900) });
  return i;
}

/** A settled question as a decision-log line (decisions.ts adds the ticket and the time). */
const settled = (subtask: string, a: Ask, choice: number | null, answer: string, by: Decision["by"]): Omit<Decision, "key" | "ts"> => ({
  subtask, id: a.id, question: a.question, options: a.options, recommend: a.recommend, because: a.because, choice,
  answer: choice !== null ? optionLabel(a, choice) : answer.slice(0, 400), by, from: a.from, ...(a.changes ? { changes: a.changes } : {}) });

/** `ops agent tell <builder|reviewer> "<message>"`: Lannon's answer or instruction, typed into the seat's window. To the Builder's open question,
 *  one word (a letter, a number, the option's words) picks its option and is typed in full; anything else goes as his words. Either way, one line in the decision log. */
export function tell(c: Crew & { loop: Loop }, role: SeatRole, text: string, io: Io): { sent: boolean; typed: string } {
  const seat = c.loop.seats[role];
  const cur = current(c.loop);
  const open = role === "builder" ? cur?.ask : undefined;
  const choice = open ? choiceOf(text, open.options) : null;
  const typed = open && choice !== null ? answerText(open, choice) : text;
  if (!reclaim(seat, io)) {
    // Its Claude exited to the shell (ENTAPPS-214 S1, 30 Nov): resumed in that window first, then told.
    const back = io.revive?.(role) ?? null;
    if (!back) refuse(`the ${role}'s window is closed; wake it first`);
    seat.surface = back;
    log(c, `The ${role}'s session had ended; it was resumed in its own window (${back}) before Lannon's words went in.`, null, cur?.key);
  }
  // Open but not typed: words already sitting in its input box block a paste (surface.ts typeAndSubmit).
  if (!io.tell(seat.surface!, typed)) refuse(`the ${role}'s window (${seat.surface}) is open but couldn't be typed into: its input box may hold unsent words. Ask Lannon to send or clear them there; your words wait in ops unsent until then`);
  if (open) io.decide?.(settled(cur!.key, open, choice, text, "Lannon"));
  if (role === "builder" && cur?.question) { cur.question = undefined; cur.ask = undefined; }
  log(c, `Lannon told the ${role}: "${typed.slice(0, 200)}"`, null, cur?.key);
  return { sent: true, typed };
}

/** The default applies (the beat's step, loop-beat 4a): the question clears and the log says defaulted; the caller tells the seat. */
export function applyDefault(i: Item, io: Pick<Io, "decide">): Ask {
  const a = i.ask!;
  io.decide?.(settled(i.key, a, a.default, "", "default"));
  i.question = undefined; i.ask = undefined;
  return a;
}

/**
 * The watcher's step, once GitHub reports an item's PR merged: the item is merged, the next
 * queued item starts, and the builder wakes on it. The caller resets the branch to main
 * between the two (loop-git.resetToMain), with the branch free: this function is given the
 * reset to run at exactly that point.
 */
export function afterMerge(c: Crew & { loop: Loop }, subtask: string, mergedAt: string, reset: (sub: string, merged: boolean) => { tag: string | null; leftovers: boolean }, io: Io): { next: Item | null } {
  const i = find(c.loop, subtask) ?? refuse(`${subtask} isn't in the loop`);
  if (i.state !== "pr-open") refuse(`${subtask} is ${i.state}; only an open PR merges`);
  i.state = "merged"; i.updated = mergedAt; if (i.pr) i.pr.merged = mergedAt;
  log(c, `GitHub reports PR #${i.pr?.number ?? "?"} for ${subtask} merged. ${subtask} has left the loop.`, null, subtask);
  return freeBranch(c, i, true, reset, io, mergedAt);
}

/** The watcher's step when GitHub closed an item's PR without merging: the item leaves, its commits are kept by the reset's tag, and the branch frees the same way. */
export function afterClosed(c: Crew & { loop: Loop }, subtask: string, at: string, reset: (sub: string, merged: boolean) => { tag: string | null; leftovers: boolean }, io: Io): { next: Item | null } {
  const i = find(c.loop, subtask) ?? refuse(`${subtask} isn't in the loop`);
  if (i.state !== "pr-open") refuse(`${subtask} is ${i.state}; only an open PR closes on GitHub`);
  i.state = "closed"; i.updated = at;
  log(c, `PR #${i.pr?.number ?? "?"} for ${subtask} was closed on GitHub without merging. ${subtask} has left the loop.`, null, subtask);
  return freeBranch(c, i, false, reset, io, at);
}

/**
 * Stuck, blocked or sent back twice (gh#172): the task lead gets one triage message in its inbox
 * (triage.ts triageText) and Lannon hears nothing yet. `f` is the line he would have had. One
 * open triage per item: a second reason while one is open adds a log line, not a message. With
 * no task lead to tell, Lannon hears at once, as before.
 */
export function raiseTriage(c: Crew & { loop: Loop }, i: Item, why: Raised, seat: SeatRole, f: { title: string; body: string; last: string }, io: Io, at = io.now?.() ?? new Date().toISOString()): Triage {
  if (i.triage) { log(c, `${i.key} is ${RAISED_WORD[why]} too; its triage from ${i.triage.at.slice(11, 16)} UTC is still open with the task lead.`, null, i.key); return i.triage; }
  const t: Triage = { id: `tr_${Date.parse(at).toString(36)}${i.triaged?.length ?? 0}`, why, seat, at, title: f.title, body: f.body };
  i.triage = t;
  const surface = c.loop.seats[seat].surface;
  const text = triageText({ key: c.key, sub: i.key, t, last: f.last, commit: io.lastCommit?.() ?? null, screen: surface && io.alive(surface) ? io.screen?.(surface) ?? null : null, report: i.report, ops: io.ops });
  if (io.toLead?.(text, `triage:${i.key}:${t.id}`)) {
    log(c, `${i.key} is ${RAISED_WORD[why]}: it went to the task lead for triage first. Lannon hears only if it's escalated, or not triaged in ${TRIAGE_MIN} minutes.`, null, i.key);
  } else {
    t.escalated = at;
    io.ping({ kind: "stuck", subtask: i.key, title: f.title, body: `${f.body} (no task lead to triage it)` });
    log(c, `${i.key} is ${RAISED_WORD[why]}, and there's no task lead to triage it: Lannon has been told.`, null, i.key);
  }
  return t;
}

/** The beat's step (loop-beat 4c): an open triage the task lead hasn't settled in 30 minutes is one ping to Lannon, saying so. */
export function lateTriage(c: Crew & { loop: Loop }, i: Item, io: Pick<Io, "ping">, at: string): boolean {
  const t = i.triage;
  if (!t || !triageLate(t, at)) return false;
  t.escalated = at;
  const min = Math.round((Date.parse(at) - Date.parse(t.at)) / 60_000);
  io.ping({ kind: "stuck", subtask: i.key, title: `${t.title}: the task lead didn't triage it`, body: `It went to the task lead ${min} minutes ago and hasn't been triaged. ${t.body}` });
  log(c, `The task lead hasn't triaged ${i.key} in ${min} minutes: Lannon has been told it didn't.`, null, i.key);
  return true;
}

/**
 * `ops agent triage <SUB-TASK> <outcome> --cause <cause> --why "<one line>"`: the task lead's call on
 * an open triage. Refused without a cause. A rewrite or split that would drop uncommitted work in
 * the worktree is held for Lannon's OK (--ok "<his words>", or an earlier decision on the same
 * question); everything else does what it says at once, and the cause is kept on the item.
 */
export function triage(c: Crew & { loop: Loop }, subtask: string, x: TriageInput, io: Io, more: { ask?: Ask; reset?: (sub: string, merged: boolean) => { tag: string | null; leftovers: boolean } } = {}): { item: Item; outcome: Outcome; held?: string[]; next?: Item | null } {
  const why = triageRefusal(x);
  if (why) refuse(why);
  const l = c.loop, at = io.now?.() ?? new Date().toISOString();
  const i = find(l, subtask) ?? refuse(`${subtask} isn't in the loop`);
  const t = i.triage ?? refuse(`${subtask} has no open triage: Mission Control raises one when a seat is stuck, blocked or sent back twice`);
  const outcome = x.outcome as Outcome, cause = x.cause as Cause, line = x.why!.trim().slice(0, 240);
  const into = outcome === "split" ? intoOf(x.into?.join("|")) : [];
  if (outcome === "split") for (const k of into) if (find(l, k)) refuse(`${k} is already in the loop; split into new sub-tasks`);
  if (outcome === "escalate" && !more.ask) refuse('escalate asks Lannon one question, with a default: --question "<one line>" --options "<a> | <b>" --recommend <letter> --because "<one line>" --default <letter>');
  if (outcome === "escalate" && more.ask!.mustAsk) refuse("an escalate carries a default Lannon can let stand: --default <letter>, not --must-ask");

  // Work that would be lost waits for him: unless he's said so (--ok), or decided it already.
  if (outcome === "rewrite" || outcome === "split") {
    const files = io.dirty?.() ?? [], question = reworkQuestion(subtask, outcome);
    if (files.length && !x.ok?.trim() && io.decided?.(question)?.choice !== 0) {
      t.held = { at, outcome, cause, why: line, files };
      const list = files.slice(0, 8).join(", ") + (files.length > 8 ? `, and ${files.length - 8} more` : "");
      io.ping({ kind: "question", subtask, title: `The task lead would ${outcome} ${subtask}: OK to drop uncommitted work?`, body: `${question}\nUncommitted: ${list}.\nWhy: ${line} (cause: ${cause}).\n(a) Yes, go ahead\n(b) No: commit it first\nMust ask: it waits for you.` });
      log(c, `The task lead would ${outcome} ${subtask} (cause ${cause}: ${line}), but ${files.length} uncommitted file${files.length === 1 ? "" : "s"} in the worktree would go: held for Lannon's OK.`, null, subtask);
      return { item: i, outcome, held: files };
    }
    if (files.length && x.ok?.trim()) io.decide?.({ subtask, id: `q_${Date.parse(at).toString(36)}`, question, options: ["Yes, go ahead", "No: commit it first"], recommend: null, choice: 0, answer: `(a) Yes, go ahead · "${x.ok.trim().slice(0, 200)}"`, by: "Lannon", from: "the task lead" });
  }

  const msg = (what: string) => ({ kind: "triage", key: `triage:${t.id}:${what}`, seat: l.seats[t.seat].id });
  let next: Item | null | undefined;
  if (outcome === "rewrite") {
    const added = (x.criteria ?? []).map((ln) => criterionOf(ln)!);
    if (added.length) {
      const kept = (i.contract?.criteria ?? []).filter((k) => !added.some((a) => a.id === k.id));
      i.contract = { from: i.contract?.from ?? subtask, at, criteria: [...kept, ...added].sort((a, b) => a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id, undefined, { numeric: true })) };
    }
    i.rewrite = { at, ...(x.wording?.trim() ? { wording: x.wording.trim().slice(0, 1200) } : {}) };
    const crit = i.contract?.criteria.length ? ` Its criteria now: ${i.contract.criteria.map((k) => `${k.id}: ${k.text}`).join("; ")}.` : "";
    wake(c, "builder", i, io, `[From the task lead · not Lannon] ${subtask} is rewritten (triage: ${line}).${i.rewrite.wording ? ` It now reads: ${i.rewrite.wording}` : ""}${crit} Work to this from here, on this branch.`, msg("rewrite"));
  } else if (outcome === "rerun") {
    wake(c, t.seat, i, io, `[From the task lead · not Lannon] Run ${subtask} again: ${x.note?.trim() || line}`, msg("rerun"));
  } else if (outcome === "split") {
    for (const k of into) { const n = enqueue(l, k, `split from ${subtask}: ${line}`, at); const ct = io.contract?.(k); if (ct) n.contract = ct; }
    // The pieces go first in the queue, in the order given.
    const first = queued(l).find((q) => !into.includes(q.key));
    for (const k of into) if (first) { const n = find(l, k)!; l.items.splice(l.items.indexOf(n), 1); l.items.splice(l.items.indexOf(first), 0, n); }
    i.split = into;
    const held = HOLDS_BRANCH.includes(i.state);
    Object.assign(i, { state: "closed", updated: at });
    log(c, `The task lead split ${subtask} into ${into.join(", ")}; ${subtask} has left the loop.`, null, subtask);
    if (held) next = freeBranch(c, i, false, more.reset ?? (() => ({ tag: null, leftovers: false })), io, at).next;
  } else if (outcome === "escalate") {
    const a = more.ask!;
    i.question = a.question; i.ask = a; i.asked = a.asked;
    io.ping({ kind: "question", subtask, title: `The task lead needs you on ${subtask}`, body: askBody(a).slice(0, 900) });
  }
  if (outcome !== "split") i.quiet = { lastMove: at }; // the quiet clock restarts from the task lead's call
  (i.triaged ??= []).push({ at, raised: t.why, outcome, cause, why: line, ...(into.length ? { into } : {}) });
  i.triage = undefined;
  log(c, `The task lead triaged ${subtask} (${RAISED_WORD[t.why]}): ${outcome}, cause ${cause}: ${line}${outcome === "escalate" ? `. Lannon has its question: "${more.ask!.question.slice(0, 160)}"` : ""}.`, null, subtask);
  return { item: i, outcome, ...(next !== undefined ? { next } : {}) };
}

/** What GitHub last sent the item back for, while the fix for it is on hand: a PR opens only after an approval, so an item with an open PR that's back in changes or review was sent back from GitHub. */
export function gitHubSentBack(i: Item) {
  if (!i.pr || i.pr.merged || !["changes", "in review"].includes(i.state)) return null;
  return i.github?.filter((g) => SENT_BACK.includes(g.kind)).at(-1) ?? null;
}

/** The old per-agent path is still in use on this ticket: an agent of its holds work on its own branch. */
export const hasLoop = (c: Crew): c is Crew & { loop: Loop } => !!c.loop;
