// The loop's cadence, one beat per ticket on the heartbeat. The one thing nothing else does:
// marking an item merged. It asks GitHub about every pr-open item; when one has merged, the
// item leaves the loop, the branch is reset to main (free, so nothing is lost), the next
// queued item starts and the Builder wakes on it. It also pings when a seat's window closed
// mid-item, raises what waits on Lannon once a day, reports a line of progress, and tells the task lead what's new, exactly once,
// the way crew-beat does for the old path. Pure enough to test: GitHub, git and the windows
// are handed in. Server only.
import { approved, current, HOLDS_BRANCH, holdsBranch, SENT_BACK, sentBack, staleReview, type GithubEvent, type Item, type Loop } from "./build-loop.ts";
import { log, type Crew } from "./crew.ts";
import { afterClosed, afterMerge, applyDefault, lateTriage, merge, pushApproved, raiseTriage, reclaim, wake, type Io } from "./loop-cli.ts";
import { defaultDue, defaultText } from "./ask.ts";
import { DIALOG_WORD, dialogStep, nudgeText, quietStep, waitStep, type DialogKind } from "./quiet.ts";
import { seatOf, type InboxMsg } from "./inbox.ts";
import { prFor, type Pr } from "./prs.ts";
import { reviewStep, sendBackText, type Facts, type Label } from "./review-labels.ts";
import { pushStep, unpushedText, type PushRead } from "./unpushed.ts";
import { afterWords, conflictText, followStep, type Follow, type FollowRead, type Tried } from "./follow-main.ts";
import { markPushed } from "./follow-git.ts";
import type { Clash } from "./name-clash.ts";

/** When main moves (follow-main.ts, gh#415): git's read and moves for the item's open PR, and Lannon's D2 switch for its repo. */
export type FollowIo = {
  read: () => FollowRead | null;
  /** A rebase of `from` onto `main` in a scratch worktree. */
  rebase: (from: string, main: string) => Tried;
  /** The names `from` declares new that main already has (name-clash.ts). */
  clash: (from: string, main: string) => Clash[];
  /** The PRs main gained since `from` left it, those touching `files` when given. */
  mergedSince: (from: string, main: string, files?: string[]) => number[];
  /** Pushes the rebased head over `from`; false when the worktree or origin moved. */
  push: (from: string, to: string) => boolean;
  /** D2: a clean rebase goes to the PR with no Reviewer pass. Off unless Lannon turned it on. */
  on: boolean;
  /** Holds a conflict rebase's files on the rebase board: null when held, else what it waits on. */
  hold: (i: Item, files: string[]) => string | null;
  release: (i: Item) => void;
};

export type LoopIo = Io & {
  /** GitHub's word on a PR, or null when it can't be reached. */
  prState: (number: number) => { state: "open" | "merged" | "closed"; mergedAt: string | null } | null;
  /** The repo's newest PRs (prs.ts prsIn), for an item with none on record; null when gh can't say. */
  prsNaming?: () => Pr[] | null;
  /** Resets the ticket's branch to main once it's free (held names what still holds it, if anything); returns the tag that kept any leftovers. */
  reset: (sub: string, merged: boolean, held: string | null) => { tag: string | null; leftovers: boolean };
  /** One line of what the Builder did since `since` (commits, last words), or null. */
  progress?: (item: Item, since: string) => string | null;
  /** When the seat last did anything: the Builder's newest commit or word, the Reviewer's newest word; null when unknown. */
  lastActive?: (seat: "builder" | "reviewer") => string | null;
  /** What a window shows that stops a message being typed (a permission dialog, text in its box), or null. */
  showing?: (surface: string) => string | null;
  /** The dialog a window is stopped at (surface.ts windowDialog): null for none, undefined when it couldn't be read. */
  dialog?: (surface: string) => { kind: DialogKind; text: string } | null | undefined;
  /** Review by label (review-labels.ts): the PR's facts, null when gh can't say. Without it, the beat only watches for the merge. */
  facts?: (number: number) => Facts | null;
  /** Whether Lannon turned auto-merge on for this ticket's repo. */
  autoMerge?: boolean;
  unlabel?: (number: number, label: Label) => boolean;
  /** Squash-merges at exactly this head. */
  squash?: (number: number, sha: string) => boolean;
  /** The ticket's live task lead window, if any, and typing into it. */
  lead: () => string | null;
  /** Where Lannon opens a sub-task (the V2 ticket page), for the director's message; null when unknown. */
  link?: (subtask: string) => string | null;
  /** Posts to the department director's inbox (the chat Lannon works in); false when there's no director to tell. */
  director?: (text: string, key: string) => boolean;
  /** A step of a planned ticket (gh#174): the plan's beat tells the task lead once for all its steps, so this loop's beat doesn't. */
  quietLead?: boolean;
  /** Origin's head of the branch once it moved past `reviewed` (loop-git.ts pushedPast, gh#446), fetched; null when it hasn't, or git can't say. */
  pushedPast?: (reviewed: string, since: string) => { head: string; caught: boolean } | null;
  /** Where the worktree stands against the PR's branch on origin (loop-git.ts pushRead, gh#414); null when git can't say. */
  pushRead?: () => PushRead | null;
  /** The planned ticket's step this loop is (S1), for the task lead's message. */
  step?: string;
  /** Main moved under an open PR (gh#415): without it, the beat doesn't follow main. */
  follow?: FollowIo;
  /** A stacked step still on another (plan-restack.ts moves it, not this). */
  stacked?: boolean;
  /** The PR's title and body from the item's report, its screenshots committed to the branch first (loop-pr.ts): with autoPr, the beat opens an approved item's PR (gh#425). */
  prText?: (i: Item) => { title: string; body: string };
  /** A stacked step's PR waits for what it's built on to merge (plan-stack.ts prHold): why, or null. */
  prHold?: () => string | null;
  /** Lannon answered: his open question pings about the sub-task are marked seen. */
  answered?: (subtask: string) => void;
  /** A seat's unread inbox files; [] for a Reviewer whose step waits in line for the desk (plan-desk.ts). */
  unread?: (role: "builder" | "reviewer") => InboxMsg[];
  /** A seat found not running with unread work, once per message: a defect (gh#461). */
  defect?: (role: "builder" | "reviewer", msg: InboxMsg, subtask: string) => void;
  at?: string;
};

/** One heartbeat: work unread longer than this with no live window means its seat isn't running (gh#413, gh#442). */
export const BEAT_MS = 10 * 60_000;

const SEAT_NAME = { builder: "Builder", reviewer: "Reviewer", lead: "Task lead" } as const;
/** What a seat's unread inbox file is, in the stuck line: by its kind, else "<kind> message". */
const UNREAD_WORD: Record<string, string> = { resubmitted: "resubmission", github: "GitHub round", "review-notes": "review notes", default: "default answer", nudge: "nudge" };

export type LoopBeat = { key: string; merged: string[]; started: string[]; lines: string[]; told: boolean };

export function beatLoop(c: Crew & { loop: Loop }, io: LoopIo): LoopBeat {
  const at = io.at ?? new Date().toISOString();
  const l = c.loop;
  const before = c.log.length;
  const merged: string[] = [], started: string[] = [];
  // A parked ticket (gh#436) holds its work locally: the beat neither pushes nor opens a PR for it (gh#425; ENTAPPS-320 S5/S7, 30 Nov).
  const parked = !!(c as { plan?: { parked?: unknown } }).plan?.parked;

  // 0. A PR opened by hand (Trailboss G102–G104, gh#446): an item with none on record that GitHub has
  //    one for, naming its key or on the branch it holds and newer than the item, follows that PR from
  //    here (pr-open), and step 1 settles it at once if it already merged or closed. Logged once: it has its PR after.
  const found = new Map<Item, { state: "open" | "merged" | "closed"; mergedAt: string | null }>();
  const bare = l.items.filter((x) => !x.pr && ["building", "in review", "changes"].includes(x.state));
  const named = bare.length && io.prsNaming ? io.prsNaming() : null;
  for (const i of named ? bare : []) {
    const since = i.started ?? i.queued;
    // On the branch: a step's PR names its ticket, not the sub-task; one naming another item of this loop is that item's.
    const onBranch = () => (holdsBranch(i) ? prFor(named!.filter((p) => !l.items.some((x) => x !== i && x.key.toUpperCase() === p.ticket)), null, since, l.branch) : null);
    const p = prFor(named!, i.key, since) ?? onBranch();
    if (!p) continue;
    const was = approved(i);
    log(c, `adopted: PR #${p.number} (${p.branch}) was opened outside Mission Control and is ${p.state} on GitHub; ${i.key} was ${i.state}${was ? " (approved)" : ""}, and the loop follows that PR from here.`, null, i.key);
    found.set(i, { state: p.state, mergedAt: p.merged });
    // Approved, and its worktree still at the reviewed head (gh#425): the fix goes to that PR now, not a 30-minute "not pushed" (3d).
    const head = io.head?.() ?? null, r = i.rounds.at(-1)?.head;
    if (was && p.state === "open" && !i.legacy && !parked && io.pushFix && !staleReview(i, head, r && head && r !== head ? io.touchedSince?.(r) : null) && pushApproved(c, i, { number: p.number, url: p.url }, io, at)) continue;
    Object.assign(i, { state: "pr-open", pr: { number: p.number, url: p.url }, updated: at });
  }

  // 1. GitHub says merged → the item leaves, the branch resets, the next item starts.
  //    An item GitHub sent back, or back in review on a hand push (1b), still has its PR open: if Lannon merges or closes it meanwhile, that settles it the same way.
  for (const i of l.items.filter((x) => x.pr && !x.pr.merged && (x.state === "pr-open" || ((x.github?.length || x.stale) && ["changes", "in review"].includes(x.state))))) {
    let s = found.get(i) ?? io.prState(i.pr!.number);
    if (!s) continue; // GitHub unreachable: ask again next beat
    // Main moved under it (gh#415): rebased and pushed, asked of Lannon, or back to the Builder, before GitHub's own word on it.
    if (s.state === "open" && !i.legacy && io.follow) followMain(c, i, io, at);
    if (s.state === "open" && i.state === "pr-open" && !i.legacy && io.facts && fromGithub(c, i, io, at) === "merged") s = { state: "merged", mergedAt: at };
    if (s.state !== "open") { i.state = "pr-open"; if (i.follow) io.follow?.release(i); } // the PR's fate is the fact, whatever round the item was in
    // Both ways out share one tail (freeBranch): reset while free → next item → wake Builder → close Reviewer.
    // A legacy item's commits are on its own old branch: settling it never resets the loop's worktree.
    const reset = (sub: string, wasMerged: boolean) => (i.legacy ? { tag: null, leftovers: false } : io.reset(sub, wasMerged, current(l)?.key ?? null));
    if (s.state === "merged") {
      const r = afterMerge(c, i.key, s.mergedAt ?? at, reset, io);
      merged.push(i.key);
      if (r.next) started.push(r.next.key);
    } else if (s.state === "closed") {
      const r = afterClosed(c, i.key, at, reset, io);
      if (r.next) started.push(r.next.key);
    }
  }

  // 1b. A head pushed to origin past the approved one, outside Mission Control (gh#446): the item on the
  //     branch, approved or with its PR open, is in review again (stale), and the Reviewer gets a round.
  const held = current(l);
  if (held) adoptPush(c, held, io, at);

  // 1c. Approved with no PR, on a repo the PM merges (gh#425, ENTAPPS-831 S2 sat on a seat's permission prompt
  //     for ops agent merge): Mission Control opens it now, through the same merge() and openPr, so no seat holds the button.
  const ready = current(l);
  if (ready && io.autoPr && io.prText && approved(ready) && !ready.pr && !ready.legacy && !parked) autoOpen(c, ready, io, at);

  // 2. A seat whose window closed mid-item: the item stays where it is (its work is on the
  //    branch), the log says so, Lannon hears (Trailboss #374), and the seat wakes again on the next command.
  const cur = current(l);
  for (const role of ["builder", "reviewer"] as const) {
    const seat = l.seats[role];
    if (reclaim(seat, io) || !seat.surface) continue; // a live window it lost is taken back first (gh#408)
    const onIt = role === "builder" ? cur && ["building", "changes"].includes(cur.state) : cur && cur.state === "in review";
    // Its Claude exited to the shell, the window still open (gh#413): its session ended, and it resumes there.
    const ended = !!io.ended?.(seat.surface);
    const what = ended ? `session ended (its Claude exited to the shell in ${seat.surface})` : "window closed";
    const back = ended ? "the next wake or answer resumes its conversation in that window" : "the seat wakes again on the next command";
    if (onIt) log(c, `The ${role}'s ${what} while ${cur!.key} was ${cur!.state}. Its work is on the branch; ${back}.`, null, cur!.key);
    if (onIt && !approved(cur!)) {
      io.ping({ kind: "stuck", subtask: cur!.key, title: `The ${SEAT_NAME[role]}'s ${ended ? "session ended" : "window closed"} on ${cur!.key} (${cur!.state})`, body: `Its work is on the branch; ${back}. Last on record: ${seat.history.at(-1)?.what ?? "nothing"}` });
    }
    seat.surface = null;
  }

  // 2b. Work unread in a seat's inbox for over a beat, with no live window (ENTAPPS-293, 30 Nov: three
  //     PRs sat for hours; ENTAPPS-746 S1: a CodeRabbit round nobody read): stuck, <seat> not running,
  //     said once per message, and Mission Control wakes it itself (gh#413, gh#442). Lannon hears only if that wake fails.
  // A parked ticket (gh#436) is never flagged or woken: its seats wait for the un-park (ENTAPPS-320 S5/S7, 30 Nov).
  for (const role of parked ? [] : (["builder", "reviewer"] as const)) {
    const onIt = role === "builder" ? !!cur && ["building", "changes", "pr-open"].includes(cur.state) : cur?.state === "in review";
    const waiting = onIt && io.unread ? io.unread(role).find((m) => Date.parse(at) - (Date.parse(m.at) || Date.parse(at)) >= BEAT_MS) : undefined;
    if (!cur || !waiting || reclaim(l.seats[role], io)) continue;
    const who = SEAT_NAME[role], what = UNREAD_WORD[waiting.kind] ?? `${waiting.kind || "inbox"} message`;
    const down = role === "builder" ? "builderDown" : "reviewerDown";
    if (cur[down]?.msg !== waiting.name) {
      cur[down] = { msg: waiting.name, at };
      io.defect?.(role, waiting, cur.key);
      log(c, `stuck: ${role} not running. ${cur.key}'s ${what} has waited unread in the ${who}'s inbox since ${waiting.at.slice(11, 16)} UTC with no live ${who} window; Mission Control wakes it.`, null, cur.key);
    }
    const s = io.spawn(role, "", `${c.key} · ${role} · ${cur.key}`);
    if (s) { l.seats[role].surface = s; log(c, `The ${who} is woken on ${cur.key} (${s}): its inbox doorbell rings there.`, null, cur.key); }
    else if (!cur[down]!.failed) {
      cur[down]!.failed = at;
      io.ping({ kind: "stuck", subtask: cur.key, title: `stuck: ${role} not running on ${cur.key}`, body: `Its ${what} has waited unread since ${waiting.at}, and Mission Control couldn't wake the ${who}. It tries again each beat.` });
    }
  }

  // 3. Progress: a line for the item being built, from the branch and the Builder's words.
  if (cur && ["building", "changes"].includes(cur.state) && io.progress) {
    const since = c.log.filter((e) => e.subtask === cur.key).map((e) => e.ts).sort().at(-1) ?? cur.started ?? cur.queued;
    const line = io.progress(cur, since);
    if (line) log(c, line, null, cur.key);
  }

  // 3b. At a dialog (quiet.ts dialogStep, Trailboss #390): each live seat's window is read; the
  //     dialog it's stopped at is kept on the item, and 10 minutes at the same one is one stuck ping.
  if (cur && io.dialog) {
    const wins = { builder: l.seats.builder.surface, reviewer: l.seats.reviewer.surface, lead: io.lead() };
    const kept: NonNullable<Item["dialog"]> = {};
    for (const seat of ["builder", "reviewer", "lead"] as const) {
      const s = wins[seat];
      const { dialog, ping } = dialogStep(cur.dialog?.[seat], s ? io.dialog(s) : null, at);
      if (dialog) kept[seat] = dialog;
      if (!ping || !dialog) continue;
      const who = SEAT_NAME[seat], min = Math.round((Date.parse(at) - Date.parse(dialog.since)) / 60_000);
      io.ping({ kind: "stuck", subtask: cur.key, title: `${who} on ${cur.key}: ${DIALOG_WORD[dialog.kind].toLowerCase()} for ${min} min`, body: `Its window has shown the same dialog since ${new Date(dialog.since).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit" })}: ${dialog.text}` });
      log(c, `The ${who.toLowerCase()} on ${cur.key} has been at a dialog for ${min} minutes (${dialog.text}). Lannon has been told.`, null, cur.key);
    }
    for (const i of l.items) if (i !== cur) i.dialog = undefined; // only the item on the branch has seats on it
    cur.dialog = Object.keys(kept).length ? kept : undefined;
  }

  // 3c. A question past its time (ask.ts, gh#171): its default applies. The Builder hears it once
  //     (its inbox, keyed on the question), the decision log says defaulted, and the wait on
  //     Lannon ends with it (4b). A must-ask question never gets here: it waits for him.
  if (cur && defaultDue(cur.ask, at)) {
    const seat = l.seats.builder;
    const a = applyDefault(cur, io);
    const text = `[From Mission Control's heartbeat · not Lannon] ${defaultText(a, Date.parse(at))} Carry on with that on ${cur.key}; it's in the ticket's decision log.`;
    const heard = !!seat.surface && io.alive(seat.surface) && io.tell(seat.surface, text, { kind: "default", key: `default:${a.id}`, seat: seat.id });
    log(c, `No answer from Lannon on ${cur.key} by its time: the builder goes with its default, (${String.fromCharCode(97 + a.default!)}) ${a.options[a.default!]}.${heard ? "" : " Its window is closed: it reads the decision when it wakes."}`, null, cur.key);
    cur.quiet = { lastMove: at }; // the Builder's clock starts again from the answer, like any answer
  }

  // 3d. Not pushed (unpushed.ts, gh#414): the item with an open PR has commits or files its PR
  //     doesn't. 30 minutes unpushed with the Builder idle, or 60 since GitHub sent it back with no
  //     push since, is one message in the task lead's inbox per head; the Builder card shows it.
  if (cur?.pr && !cur.pr.merged && io.pushRead) {
    const sent = (cur.github ?? []).filter((g) => SENT_BACK.includes(g.kind)).map((g) => g.at).sort().at(-1) ?? null;
    const pushed = [cur.pushed?.at, ...(cur.github ?? []).filter((g) => g.kind === "pushed").map((g) => g.at)].filter((x): x is string => !!x).sort().at(-1) ?? null;
    const { unpushed, flag } = pushStep(cur.unpushed, io.pushRead(), { builder: io.lastActive?.("builder") ?? null, sent, pushed, state: cur.state }, at);
    if (unpushed && flag) {
      const text = unpushedText({ key: c.key, step: io.step, sub: cur.key, pr: cur.pr.number, worktree: l.worktree, u: unpushed, flag, at });
      if (io.toLead?.(text, `unpushed:${cur.key}:${unpushed.head}:${flag.why}`)) {
        unpushed.flagged = { at, head: unpushed.head, why: flag.why };
        log(c, `${cur.key}: ${flag.why === "changes" ? `sent back ${flag.minutes} minutes ago with nothing pushed since` : `${unpushed.ahead} commit${unpushed.ahead === 1 ? "" : "s"} not pushed to PR #${cur.pr.number} for ${flag.minutes} minutes, the Builder idle`}. The task lead has been told.`, null, cur.key);
      }
    }
    cur.unpushed = unpushed;
  }
  for (const i of l.items) if (i !== cur) i.unpushed = undefined; // only the item on the branch has its worktree

  // 4. Quiet too long (quiet.ts, Trailboss's stuck rule): 90 minutes with nothing new on the
  //    item → one nudge in the seat's window; 30 more → stuck, and the task lead triages it (4c). The seat is the
  //    Builder building or fixing changes, the Reviewer in review (Trailboss #374). Anything the
  //    seat does (a commit, a word, the item changing state) starts the clock again.
  let stuck: { role: "builder" | "reviewer"; title: string; body: string; last: string } | null = null;
  // A parked ticket (gh#436) is never nudged, called stuck or triaged: it waits on purpose (ENTAPPS-320 S4/S5/S7, 30 Nov).
  if (!parked && cur && ["building", "changes", "in review"].includes(cur.state)) {
    const role = cur.state === "in review" ? "reviewer" : "builder", who = SEAT_NAME[role];
    const moved = [cur.updated, cur.started, io.lastActive?.(role) ?? null].filter((x): x is string => !!x).sort().at(-1)!;
    const q = cur.quiet && cur.quiet.lastMove >= moved ? cur.quiet : { ...cur.quiet, lastMove: moved };
    const step = quietStep(q, cur.state, !!cur.question || approved(cur), at);
    const seat = l.seats[role].surface;
    if (step.act === "nudge" && seat && io.alive(seat)) {
      if (io.tell(seat, nudgeText(c.key, cur.key, Math.round((Date.parse(at) - Date.parse(q.lastMove)) / 60_000), role), { kind: "nudge", key: `nudge:${cur.key}:${q.lastMove}`, seat: l.seats[role].id })) { q.nudged = at; q.untyped = undefined; log(c, `Nothing new on ${cur.key} for 90 minutes: Mission Control nudged the ${who}.`, null, cur.key); }
      else {
        // Couldn't be typed: kept, so the tries add up to stuck instead of repeating for ever.
        const why = io.showing?.(seat) ?? "its input box wouldn't take the message";
        if (!q.untyped || q.untyped.since < q.lastMove) { q.untyped = { since: at, why }; log(c, `Nothing new on ${cur.key} for 90 minutes, but the nudge couldn't be typed into the ${who}'s window (${why}). Trying again each beat.`, null, cur.key); }
        else q.untyped.why = why;
      }
    } else if (step.act === "nudge") {
      q.nudged = at; // no window to nudge: the next step is the same, stuck in 30 minutes
    } else if (step.act === "stuck" && cur.dialog?.[role]?.pinged) {
      q.stuck = at; // Lannon already heard of the dialog that kept the nudge out: one ping for it
    } else if (step.act === "stuck") {
      q.stuck = at;
      const last = (role === "builder" ? cur.summary : null) ?? l.seats[role].history.at(-1)?.what ?? "nothing on record";
      const untyped = !(q.nudged && q.nudged >= q.lastMove) && q.untyped ? q.untyped : null;
      const after = untyped ? `and the nudge couldn't be typed into its window for ${Math.round((Date.parse(at) - Date.parse(untyped.since)) / 60_000)} minutes: ${untyped.why}` : seat || role === "builder" ? "even after a nudge" : "and its window is closed";
      stuck = { role, last, title: `${cur.key} has been quiet ${role === "reviewer" ? "in review " : ""}for ${Math.round(step.minutes / 60 * 10) / 10} hours`, body: `No ${role === "reviewer" ? "verdict" : "commit"} or message from the ${who} since ${new Date(q.lastMove).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit" })}, ${after}.` };
      log(c, `${cur.key} is stuck${role === "reviewer" ? " in review" : ""}: nothing new for ${step.minutes} minutes, ${untyped ? `and the nudge couldn't be typed (${untyped.why})` : seat || role === "builder" ? "even after a nudge" : `and the ${who.toLowerCase()}'s window is closed`}.`, null, cur.key);
    }
    cur.quiet = q;
  }

  // 4c. Triage (triage.ts, gh#172): stuck goes to the task lead first, one message in its inbox with
  //     the seat's last screen and commit; Lannon hears nothing yet. Blocked reports and second
  //     send-backs are raised by the CLI the same way. Not triaged in 30 minutes: one ping saying so.
  if (cur && stuck) raiseTriage(c, cur, "stuck", stuck.role, stuck, io, at);
  if (!parked) for (const i of l.items) if (i.triage) lateTriage(c, i, io, at);

  // 4b. Waiting on Lannon (quiet.ts waitStep, Trailboss TP-3): a question he hasn't answered or an
  //     approval whose PR waits on his word, from 24 hours raised again once a day: a fresh ping
  //     and a line in the director's chat with its link. An approval's first raise also reminds
  //     the task lead, once. Answered, it clears.
  if (cur) {
    // A question asked before its time was kept (ENTAPPS-507, 6 Nov) dates from its line in the log.
    const askedAt = cur.asked ?? c.log.filter((e) => e.subtask === cur.key && e.text.startsWith(`The builder needs Lannon on ${cur.key}`)).at(-1)?.ts ?? cur.updated;
    const on = cur.question ? { on: "question" as const, since: askedAt } : approved(cur) ? { on: "approval" as const, since: cur.rounds.at(-1)!.at } : null;
    const had = cur.waiting;
    const { waiting, raise } = waitStep(had, on, at);
    if (had && !waiting) io.answered?.(cur.key);
    if (raise && waiting) {
      const days = raise === 1 ? "a day" : `${raise} days`;
      const since = new Date(waiting.since).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
      const what = waiting.on === "question" ? `The builder's question on ${cur.key}` : `${cur.key}, approved by the Reviewer,`;
      const words = waiting.on === "question" ? `"${cur.question!.slice(0, 300)}"` : `Its PR opens on his word: ${cur.summary?.slice(0, 200) ?? "the review approved it"}`;
      const link = io.link?.(cur.key) ?? null;
      io.ping({ kind: "question", subtask: cur.key, title: `${what} has waited on you ${days}`, body: `Since ${since}. ${words}` });
      io.director?.(`[From Mission Control's heartbeat · not Lannon] ${what} has waited on Lannon ${days} (since ${since}). ${words} Raise it with him in this chat${link ? `, with its link: ${link}` : ""}. Asked again once a day until he answers.`, `waiting:${c.key}:${cur.key}:${waiting.since}:${raise}`);
      const first = !(had?.on === waiting.on && had.since === waiting.since && had.day);
      if (waiting.on === "approval" && first) log(c, `${cur.key} was approved ${days} ago and its PR still waits on Lannon's word. Remind him in one line; it opens with ops agent merge once he says so.`, null, cur.key);
    }
    cur.waiting = waiting;
  }
  for (const i of l.items) if (i !== cur && i.waiting) { i.waiting = undefined; io.answered?.(i.key); } // only the item on the branch waits on him

  // 5. The task lead hears what's new since it was last told, once.
  const fresh = c.log.slice(before);
  const unheard = c.log.filter((e) => e.ts > (c.told ?? ""));
  let told = false;
  const win = io.quietLead ? null : io.lead();
  if (win && (unheard.length || c.pendingAsk?.length)) {
    const lines = [...(c.pendingAsk ?? []), ...unheard.map((e) => `- [${e.subtask ? `${e.subtask} · ` : ""}the build loop] ${e.text}`)];
    const text = `Loop update for ${c.key} (via Mission Control's heartbeat, not Lannon), ${lines.length} line${lines.length === 1 ? "" : "s"}: ${lines.join(" ")} — Note anything that needs Lannon; tell him in one line if so.`;
    const newest = [at, ...unheard.map((e) => e.ts)].sort().at(-1)!;
    told = io.tell(win, text, { kind: "loop-update", key: `loop-update:${c.key}:${newest}`, seat: seatOf({ role: "manager", key: c.key }) });
    // Stamp from the newest line told, not the beat's clock: lines written during this beat
    // carry now(), which may be later than `at`, and would read as unheard next time.
    if (told) { c.told = newest; c.pendingAsk = undefined; }
  }
  return { key: c.key, merged, started, lines: fresh.map((e) => e.text), told };
}

/**
 * Review by label on one open PR (review-labels.ts): Lannon's changes-requested label, red
 * checks or a conflict send the item back to the same Builder, with what GitHub says in its
 * inbox; red checks that fail on main too are held, and the task lead hears once per main commit
 * (gh#116); a stale approved label comes off; on his approval at the head, green, no open threads
 * and auto-merge on for the repo, it squash-merges. Each fact is acted on once (Item.github).
 */
function fromGithub(c: Crew & { loop: Loop }, i: Item, io: LoopIo, at: string): "merged" | null {
  const n = i.pr!.number, f = io.facts!(n);
  if (!f) return null;
  const step = reviewStep(f, { ...i, pr: i.pr! }, !!io.autoMerge);
  // Behind or conflicting at a head the follow already settled (pushed, asked of Lannon, left by him, or waiting on the board): not the Builder's.
  const fo = i.follow, settled = !!fo && [fo.from, fo.to].includes(f.head) && (["pushed", "asked", "left"].includes(fo.state) || (fo.state === "waits" && !!fo.files));
  if (step.act === "send-back" && (step.kind === "conflict" || step.kind === "behind") && settled) return null;
  const once = (e: Omit<GithubEvent, "at">, line: string) => {
    if (i.github?.some((g) => g.key === e.key)) return;
    (i.github ??= []).push({ ...e, at }); log(c, line, null, i.key);
  };
  if (step.act === "send-back") {
    sentBack(c.loop, i.key, { key: step.key, kind: step.kind, text: step.why, sha: f.head }, at);
    log(c, `GitHub sent ${i.key} back to the Builder: ${step.why}. It fixes it on the same branch; the Reviewer checks the fix, then it's pushed to PR #${n}.`, null, i.key);
    // To the Builder's inbox (the Msg names its seat, so no window is needed); the beat's last
    // step rings it. A closed window is opened again on its own conversation.
    const seat = c.loop.seats.builder.surface;
    io.tell(seat ?? "", sendBackText(i.key, step), { kind: "github", key: `github:${step.key}`, seat: c.loop.seats.builder.id });
    if (!io.alive(seat)) { try { wake(c, "builder", i, io); } catch { /* the inbox holds it; the next command wakes the seat */ } }
  } else if (step.act === "held") {
    // Main is red on the same checks: no send-back. The task lead hears once per main commit, however many heads or PRs it holds.
    const heard = c.loop.items.some((x) => x.github?.some((g) => g.kind === "held" && g.sha === step.main));
    const checks = step.checks.join(", "), main7 = step.main.slice(0, 7);
    if (!i.github?.some((g) => g.key === step.key)) (i.github ??= []).push({ at, key: step.key, kind: "held", text: `${checks} fail${step.checks.length === 1 ? "s" : ""} on main at ${main7} too: not sent back`, sha: step.main });
    if (!heard) log(c, `Main is red at ${main7} (${checks}), and PR #${n} for ${i.key} fails the same at ${f.head.slice(0, 7)}: not the Builder's to fix, so nothing was sent back. Its send-back is held until main is green, then goes back only if the PR still fails. Tell Lannon in one line if main stays red.`, null, i.key);
  } else if (step.act === "stale") {
    // A push since Lannon put approved on: his approval was of another head, so it comes off.
    if (io.unlabel?.(n, "approved")) once({ key: `stale:${n}:${f.label.approved?.at}`, kind: "stale", text: `approved was put on ${step.sha.slice(0, 7)}; the head is ${f.head.slice(0, 7)}`, sha: step.sha }, `The approved label on PR #${n} was for ${step.sha.slice(0, 7)}, and the head is now ${f.head.slice(0, 7)}: it's stale and came off. Lannon labels again to approve the new head.`);
  } else if (step.act === "merge") {
    if (io.squash?.(n, step.sha)) {
      (i.github ??= []).push({ at, key: `merged:${n}:${step.sha}`, kind: "merged", text: `Squash-merged on Lannon's approved label at ${step.sha.slice(0, 7)} (auto-merge is on for this repo).`, sha: step.sha });
      log(c, `Mission Control squash-merged PR #${n} for ${i.key} at ${step.sha.slice(0, 7)}: Lannon's approved label on this head, checks green, no open review threads, auto-merge on for the repo.`, null, i.key);
      return "merged";
    }
    once({ key: `merge-failed:${n}:${step.sha}`, kind: "merge-failed", text: `GitHub refused the squash-merge at ${step.sha.slice(0, 7)}`, sha: step.sha }, `PR #${n} for ${i.key} is approved at its head and green, but GitHub refused the squash-merge. Trying again each beat; Lannon can merge it himself.`);
  }
  return null;
}

/**
 * Main moved under an open PR (follow-main.ts, gh#415). Read once per (head, main): up to date clears;
 * behind and at rest, it's rebased in a scratch worktree. Clean, it's pushed where D2 is on, else it
 * waits on Lannon's Push on Needs you; a conflict or a name main already has goes back to the Builder
 * (its files held on the rebase board first, or it waits for the PR holding them).
 */
function followMain(c: Crew & { loop: Loop }, i: Item, io: LoopIo, at: string) {
  const fio = io.follow!, n = i.pr!.number, r = fio.read();
  const step = followStep(i.follow, r, { state: i.state, stacked: io.stacked });
  if (step.act === "none") return;
  if (step.act === "clear") {
    if (i.follow!.state === "asked") log(c, `PR #${n} for ${i.key} has main in it now, pushed from elsewhere: its rebase no longer waits on Lannon.`, null, i.key);
    fio.release(i);
    i.follow = undefined;
    return;
  }
  const base = { main: r!.main, from: r!.remote!, at }, main7 = base.main.slice(0, 7);
  const waits = (f: Follow) => {
    if (i.follow?.state !== "waits" || i.follow.why !== f.why || i.follow.main !== f.main) log(c, `PR #${n} for ${i.key} is behind main (${main7}), and ${f.why}.`, null, i.key);
    i.follow = f;
  };
  if (step.act === "hold") return waits({ ...base, state: "waits", why: step.why });
  const after = fio.mergedSince(base.from, base.main);
  const t = fio.rebase(base.from, base.main);
  if (!t.clean) {
    const f: Follow = { ...base, state: "builder", after, files: t.files, with: fio.mergedSince(base.from, base.main, t.files) };
    const held = fio.hold(i, t.files);
    if (held) return waits({ ...f, state: "waits", why: held });
    i.follow = f;
    return backToBuilder(c, i, io, f, `PR #${n} conflicts with main ${afterWords(after)} in ${t.files.join(", ")}${f.with?.length ? `, changed there by ${f.with.map((x) => `#${x}`).join(", ")}` : ""}`, at);
  }
  const clash = fio.clash(base.from, base.main).filter((x) => x.breaks); // a TypeScript one compiles: it was said when the PR opened
  if (clash.length) {
    i.follow = { ...base, state: "clash", after, to: t.to, clash };
    return backToBuilder(c, i, io, i.follow, `PR #${n} rebases cleanly ${afterWords(after)}, but then declares ${clash.map((x) => x.name).join(", ")}, which main already has${clash.some((x) => x.also.pr) ? ` (from ${[...new Set(clash.flatMap((x) => (x.also.pr ? [`#${x.also.pr}`] : [])))].join(", ")})` : ""}`, at);
  }
  i.follow = { ...base, state: "asked", after, to: t.to };
  if (fio.on && fio.push(base.from, t.to)) { markPushed(c, c.loop, i, t.to, at, "Lannon's D2: a clean rebase goes straight to its PR"); fio.release(i); return; }
  log(c, `PR #${n} for ${i.key} fell behind main ${afterWords(after)}: it rebases cleanly onto ${main7} (now ${t.to.slice(0, 7)}, no conflict edits, no name declared twice). ${fio.on ? "The push didn't go (its branch moved), so" : "D2 is off for this repo, so"} it waits on Lannon's Push on Needs you.`, null, i.key);
}

/**
 * The approved item's PR, opened by the beat where the PM merges (gh#425): merge()'s own checks (a stale
 * verdict, a base off main, a name main has) refuse it the way they refuse `ops agent merge`. A refusal is
 * logged and the task lead hears once per head; a stacked step waiting on its base is said once and tried each beat.
 */
function autoOpen(c: Crew & { loop: Loop }, i: Item, io: LoopIo, at: string) {
  const head = io.head?.() ?? i.rounds.at(-1)?.head ?? "";
  const hold = io.prHold?.() ?? null;
  if (hold) {
    if (i.autoPr?.why !== hold) { i.autoPr = { head, at, why: hold, held: true }; log(c, `${i.key} is approved; Mission Control opens its PR once it can: ${hold}.`, null, i.key); }
    return;
  }
  if (i.autoPr && !i.autoPr.held && i.autoPr.head === head) return; // refused at this head already: once
  try {
    const r = merge(c, i.key, { lead: false, auto: "the PM merges this repo" }, io.prText!(i), io);
    i.autoPr = undefined;
    io.nudge(`${i.key}'s PR #${r.pr.number} is open (${r.pr.url}), opened by Mission Control on the Reviewer's approval.`, i.key);
  } catch (e) {
    const why = (e as Error).message.split("\n")[0].slice(0, 300), now = io.head?.() ?? head; // prText may have committed the PR's screenshots
    i.autoPr = { head: now, at, why };
    log(c, `Mission Control couldn't open ${i.key}'s PR: ${why}.`, null, i.key);
    io.toLead?.(`[From Mission Control's heartbeat · not Lannon] ${i.key} is approved, but its PR couldn't be opened: ${why}. See to it; tell Lannon in one line only if it needs him.`, `auto-pr:${i.key}:${now}`);
  }
}

/**
 * A head on origin past the approved round's, pushed by anyone but Mission Control (gh#446): the approval is
 * stale (approved() says no), the item is in review again with its PR kept, and the Reviewer is told and woken.
 * Once per head: a stale item isn't approved, so the next beat doesn't look again until the Reviewer's next round.
 */
function adoptPush(c: Crew & { loop: Loop }, i: Item, io: LoopIo, at: string) {
  const pr = i.state === "pr-open" && i.pr && !i.pr.merged ? i.pr : null;
  if (i.legacy || !io.pushedPast || !(approved(i) || pr)) return;
  const r = [...i.rounds].reverse().find((x) => x.verdict === "approved");
  if (!r?.head) return;
  const p = io.pushedPast(r.head, r.at);
  // Mission Control's own pushes to the PR (a reviewed fix, a rebase onto main) aren't outside actions.
  const ours = [i.pushed?.sha, i.follow?.to, ...(i.github ?? []).filter((g) => g.kind === "pushed").map((g) => g.sha)];
  if (!p || ours.includes(p.head)) return;
  const l = c.loop, h7 = p.head.slice(0, 7), r7 = r.head.slice(0, 7);
  Object.assign(i, { state: "in review", stale: { head: p.head, was: r.head, at, caught: p.caught }, updated: at });
  log(c, `adopted: ${l.branch} was pushed to ${h7} outside Mission Control, past ${i.key}'s approved round ${r.n} at ${r7}${pr ? ` (PR #${pr.number})` : ""}. The approval is stale: ${i.key} is in review again, and the Reviewer gets a round on ${r7}..${h7}${p.caught ? "" : "; the worktree couldn't fast-forward to it, so the Reviewer is asked to send it back for the Builder to bring it in"}.`, null, i.key);
  const how = p.caught
    ? `The worktree (${l.worktree}) is at ${h7} now: review ${r7}..${h7}, re-run the checks, then give your verdict again${pr ? `; approve keeps PR #${pr.number} at that head` : ""}.`
    : `The worktree (${l.worktree}) couldn't fast-forward to it (uncommitted files, or commits origin doesn't have): send it back (changes) so the Builder brings origin/${l.branch} in. Don't approve what's there: its push would overwrite ${h7}.`;
  const seat = l.seats.reviewer;
  io.tell(seat.surface ?? "", `[From Mission Control's heartbeat · not Lannon] ${l.branch} was pushed to ${h7} outside Mission Control, past the round you approved on ${i.key} (${r7}). ${how}`, { kind: "stale", key: `stale:${i.key}:${p.head}`, seat: seat.id });
  if (!io.alive(seat.surface)) { try { wake(c, "reviewer", i, io); } catch { /* the inbox holds it; 2b wakes the Reviewer next beat */ } }
}

/** A rebase that needs the Builder: sent back as GitHub's send-backs are, its inbox told, its seat woken. */
function backToBuilder(c: Crew & { loop: Loop }, i: Item, io: LoopIo, f: Follow, why: string, at: string) {
  const n = i.pr!.number, key = `follow:${n}:${f.from.slice(0, 7)}:${f.main.slice(0, 7)}`;
  sentBack(c.loop, i.key, { key, kind: f.state === "clash" ? "behind" : "conflict", text: why, sha: f.from }, at);
  log(c, `Main moved under ${i.key}: ${why}. It goes back to the Builder to rebase; the Reviewer checks the edits, then it's pushed to PR #${n}.`, null, i.key);
  const seat = c.loop.seats.builder.surface;
  io.tell(seat ?? "", conflictText({ sub: i.key, pr: n, main: f.main, f, ops: io.ops }), { kind: "github", key: `github:${key}`, seat: c.loop.seats.builder.id });
  if (!io.alive(seat)) { try { wake(c, "builder", i, io); } catch { /* the inbox holds it; the next command wakes the seat */ } }
}

/** Whether the branch is free: nothing building, in review, changes or pr-open. */
export const branchFree = (l: Loop) => !l.items.some((i) => HOLDS_BRANCH.includes(i.state));
