// `ops agent` on the two-seat loop: what each command does to the ticket's loop and its
// seats, with every side effect (a window, a push, GitHub) handed in, so the rules run in
// tests without WezTerm or a repo. ops.ts wires the real ones in. The old per-agent path in
// ops.ts stays for tickets with no `loop` in their crew file (ENTAPPS-221's Agent 14, 167's
// review finish there); a ticket is on this path once its crew file has a loop.
//
//   hand   → the item queues; the builder starts it at once if the branch is free
//   done   → in review; the reviewer seat wakes with the report
//   (hand reads the sub-task's acceptance criteria and do-not-touch, criteria.ts; it warns when there are none)
//   review → scored against each criterion; approve is refused while one fails (JR-4). approved (the task lead opens the PR, or, on a PR GitHub sent back, the fix is pushed
//            to it at once: Lannon's go-ahead, 10 Nov) or changes (the same builder wakes with the notes)
//   merge  → push --force-with-lease, PR against main, item pr-open; the worktree STAYS. Only
//            the watcher (crew-beat) marks merged, resets the branch, and starts the next item.
//   close  → nothing to merge; the branch frees and the next item starts
//   wake   → a seat's window again, same branch, same worktree, with what it did so far
import { approved as isApproved, current, done as doneItem, enqueue, find, HOLDS_BRANCH, IN_LOOP, openPr, prBaseRefusal, queued, repushed, review as reviewItem, SENT_BACK, staleReview, startNext, type Item, type Loop, type SeatRole } from "./build-loop.ts";
import { sheetRefusal, touched, type Contract, type Score } from "./criteria.ts";
import { log, type Crew } from "./crew.ts";
import type { Msg } from "./inbox.ts";
import { answerText, askBody, choiceOf, optionLabel, type Ask } from "./ask.ts";
import type { Decision } from "./decisions.ts";

/** The outside world, as the commands need it. */
export type Io = {
  /** Opens a Claude window for a seat with its brief; returns the surface (wezterm:<pane>). */
  spawn: (role: SeatRole, brief: string, title: string) => string;
  /** Reopens the seat's own Claude conversation (claude --resume <session>) in a new window; null if that session is gone. */
  resume?: (role: SeatRole, session: string, title: string) => string | null;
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
  /** Pushes the branch (--force-with-lease) to its open PR and takes Lannon's changes-requested label off (that round is answered); returns the head pushed. */
  pushFix?: () => string;
  /** Whether the branch's base is on main, and what it sits on when not. */
  baseOnMain: () => { ok: boolean; basedOn: { branch: string; pr?: number } | null };
  /** A line for Lannon's inbox. */
  ping: (p: { kind: "question" | "complete" | "stuck"; subtask: string; title: string; body?: string }) => void;
  /** Tells the task lead something happened. */
  nudge: (what: string, subtask?: string) => void;
  /** The sub-task's acceptance criteria and do-not-touch, from its description; null if it couldn't be read. */
  contract?: (subtask: string) => Contract | null;
  /** The branch's HEAD now: the commit a review is of. */
  head?: () => string | null;
  /** The files the branch changes against its base, for do-not-touch. */
  changedFiles?: () => string[];
  /** Appends a line to the ticket's decision log (decisions.ts). */
  decide?: (d: Omit<Decision, "key" | "ts">) => void;
  now?: () => string;
};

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
const who = (by: { lead: boolean; because?: string }) => (by.lead ? `The task lead, on Lannon's word ("${(by.because ?? "").slice(0, 120)}"),` : "Lannon");

/** The task lead acts only on Lannon's word: --because carries it. */
export function requireWord(by: { lead: boolean; because?: string }, verb: string) {
  if (by.lead && !by.because?.trim()) refuse(`the task lead ${verb} only on Lannon's word: pass --because "<what he said>"`);
}

/**
 * Wakes a seat on an item. Its open window hears the note. Otherwise the seat's own Claude
 * conversation is reopened (claude --resume): the Builder always resumes, so it keeps the
 * branch and the earlier items in mind instead of starting cold, the failure the loop fixes.
 * Only the very first wake, or a session that no longer exists, spawns fresh with the brief;
 * the note is typed in after. The Reviewer is fresh per item on purpose: afterMerge closes
 * it and clears its session, so each item's review is a real second look. Returns the surface.
 */
export function wake(c: Crew & { loop: Loop }, role: SeatRole, item: Item, io: Io, note?: string, msg?: Msg): string {
  const seat = c.loop.seats[role];
  const at = io.now?.() ?? new Date().toISOString();
  if (io.alive(seat.surface)) {
    if (note && !io.tell(seat.surface!, note, msg)) refuse(`couldn't type into the ${role}'s window`);
    return seat.surface!;
  }
  const title = `${c.key} · ${role} · ${item.key}`;
  const resumed = seat.session && io.resume ? io.resume(role, seat.session, title) : null;
  if (resumed) {
    seat.surface = resumed;
    seat.history.push({ item: item.key, at, what: `${role} resumed its conversation for ${item.key}` });
    if (note && !io.tell(resumed, note, msg)) refuse(`couldn't type into the ${role}'s window`);
    return resumed;
  }
  if (seat.session) seat.session = undefined; // that conversation is gone: the next bind sets the new one
  const surface = io.spawn(role, io.brief(role, item, note), title);
  seat.surface = surface;
  seat.history.push({ item: item.key, at, what: `${role} window opened for ${item.key}` });
  return surface;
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
  const next = startNext(l, at);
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
  if (what.outcome === "already-done" || what.outcome === "blocked") {
    // Nothing to review or merge: the report is the record. The branch frees (the watcher resets it) and the next item starts.
    const i = find(l, subtask) ?? refuse(`${subtask} isn't in the loop`);
    if (!HOLDS_BRANCH.includes(i.state)) refuse(`${subtask} is ${i.state}; only the item on the branch can be closed by its builder`);
    Object.assign(i, { summary: what.summary, tests: what.tests, report: what.report, state: "closed", updated: io.now?.() ?? new Date().toISOString() });
    log(c, `The builder closed ${subtask}: ${what.outcome === "already-done" ? "it was already done" : "it's blocked"}. ${what.summary.slice(0, 200)} Its report is the record.`, null, subtask);
    io.ping({ kind: what.outcome === "blocked" ? "stuck" : "complete", subtask, title: `${subtask} ${what.outcome === "blocked" ? "is blocked" : "complete"} · report ready`, body: what.summary.slice(0, 400) });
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
  const cs = pre?.contract?.criteria ?? [];
  const why = sheetRefusal(cs, scores, verdict === "approve", cs.some((x) => x.kind === "dnt") ? touched(io.changedFiles?.() ?? [], cs) : []);
  if (why) refuse(why);
  const head = io.head?.() ?? undefined;
  const i = reviewItem(c.loop, subtask, verdict === "approve" ? "approved" : "changes", notes.slice(0, 1200), undefined, { criteria: scores, ...(head ? { head } : {}) });
  const failed = scores.filter((x) => x.verdict === "fail").map((x) => `${x.id} (${cs.find((k) => k.id === x.id)?.text.slice(0, 120)}): ${x.note}`);
  if (verdict === "changes") {
    const backs = i.rounds.filter((r) => r.verdict === "changes").length;
    log(c, `The reviewer sent ${subtask} back (round ${i.rounds.length})${failed.length ? `, ${failed.length} criteria failing` : ""}: ${notes.slice(0, 240)}`, null, subtask);
    if (backs >= 2) io.ping({ kind: "stuck", subtask, title: `${subtask} sent back ${backs} times`, body: notes.slice(0, 400) });
    // The same builder, same branch, same worktree: it wakes with the notes.
    wake(c, "builder", i, io, `Review: changes needed on ${subtask}. ${notes}${failed.length ? ` Failing criteria: ${failed.join("; ")}.` : ""} — Fix these on this branch, commit, update your report, then run the done command again.`,
      { kind: "review-notes", key: `review-notes:${subtask}:round-${i.rounds.length}`, seat: c.loop.seats.builder.id });
    return i;
  }
  const lannons = scores.filter((x) => x.verdict === "n/a").map((x) => `${x.id}: ${x.note}`);
  log(c, `The reviewer approved ${subtask}${scores.length ? ` (${scores.filter((x) => x.verdict === "pass").length} pass, ${lannons.length} n/a)` : ""}: ${notes.slice(0, 240)}`, null, subtask);
  if (i.pr && !i.pr.merged) {
    // A fix to a PR that's already open (GitHub sent it back): pushed to it now, no new word
    // from Lannon. Pushing is allowed; merging never is (his answer on #79, 10 Nov).
    const sha = io.pushFix ? io.pushFix() : refuse(`can't push to PR #${i.pr.number} from here`);
    repushed(c.loop, subtask, sha);
    log(c, `Mission Control pushed the reviewed fix to PR #${i.pr.number} at ${sha.slice(0, 7)}. Lannon merges.`, null, subtask);
    io.nudge(`${subtask}'s fix is pushed to PR #${i.pr.number} (${i.pr.url}). Tell Lannon it's ready for another look.`, subtask);
    return i;
  }
  io.nudge(`${subtask} is approved by the reviewer. Tell Lannon, with the options: open a pull request, or close it as already done.${lannons.length ? ` Criteria the Reviewer couldn't check, for him: ${lannons.join("; ")}.` : ""}`, subtask);
  return i;
}

/**
 * `ops agent merge <SUB-TASK>`: push the branch (--force-with-lease: the remote still has the
 * last item's pre-squash commits) and open the PR against main. The item is pr-open and the
 * worktree STAYS: review fixes land on the same PR. Only the watcher marks it merged.
 */
export function merge(c: Crew & { loop: Loop }, subtask: string, by: { lead: boolean; because?: string }, pr: { title: string; body: string }, io: Io): { item: Item; pr: { number: number; url: string }; already?: true } {
  requireWord(by, "opens a pull request");
  const l = c.loop;
  const i = find(l, subtask) ?? refuse(`${subtask} isn't in the loop`);
  if (i.state === "pr-open" && i.pr) return { item: i, pr: i.pr, already: true };
  if (i.pr && !i.pr.merged) refuse(`${subtask}'s PR #${i.pr.number} is already open and GitHub sent it back (${i.state}); its fix is pushed to that PR when the Reviewer approves it`);
  if (!isApproved(i)) refuse(`${subtask} is ${i.state}${i.rounds.at(-1) ? ` (last review: ${i.rounds.at(-1)!.verdict})` : ""}; open its PR after the review approves it`);
  const head = io.head?.();
  if (staleReview(i, head)) refuse(`the review approved ${i.rounds.at(-1)!.head!.slice(0, 7)}, but the branch is at ${head!.slice(0, 7)} now: the verdict is stale. The Builder runs done again, and the Reviewer looks at the new commits`);
  const base = io.baseOnMain();
  const why = prBaseRefusal(base.ok, base.basedOn);
  if (why) refuse(why);
  const opened = io.openPr(pr.title, pr.body);
  openPr(l, subtask, opened);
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
  if (!io.alive(seat.surface) || !io.tell(seat.surface!, typed)) refuse(`the ${role}'s window is closed; wake it first`);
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

/** What GitHub last sent the item back for, while the fix for it is on hand: a PR opens only after an approval, so an item with an open PR that's back in changes or review was sent back from GitHub. */
export function gitHubSentBack(i: Item) {
  if (!i.pr || i.pr.merged || !["changes", "in review"].includes(i.state)) return null;
  return i.github?.filter((g) => SENT_BACK.includes(g.kind)).at(-1) ?? null;
}

/** The old per-agent path is still in use on this ticket: an agent of its holds work on its own branch. */
export const hasLoop = (c: Crew): c is Crew & { loop: Loop } => !!c.loop;
