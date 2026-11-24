// Quiet too long: the build loop's stuck rule, from Trailboss (§5.4 "Stuck detection"). A seat
// with an item on it that has shown nothing new (no commit, no word, no change of state) for
// 90 minutes gets one nudge in its window; 30 minutes after that, still nothing, it's stuck:
// Lannon hears in Needs you, with what it last did. The seat is the Builder building or fixing
// changes, or the Reviewer in review (Trailboss #374). Waiting on Lannon (a question open, an
// approval or a PR waiting on his word) is never stuck: that's his turn, not the seat's.
// docs/trailboss.md take 3. Pure: the beat hands in the times and keeps the result on the item.

export const NUDGE_MIN = 90, STUCK_MIN = 30;

export type Quiet = {
  /** When the item last moved: its state changed, a commit landed, the seat said something. */
  lastMove: string;
  /** When the seat was nudged for this stretch of quiet, if it was. */
  nudged?: string;
  /** When Lannon was told it's stuck, if he was. */
  stuck?: string;
  /** The nudge was due but couldn't be typed (a dialog on screen, text already in the box): since when, and what the window showed. */
  untyped?: { since: string; why: string };
};

export type QuietStep = { act: "none" } | { act: "nudge" } | { act: "stuck"; minutes: number };

/** What to do now about an item's quiet. A seat's turn only: building, fixing changes or in review, nothing waiting on Lannon. */
export function quietStep(q: Quiet, state: string, waitingOnLannon: boolean, at: string): QuietStep {
  if (waitingOnLannon || !["building", "changes", "in review"].includes(state)) return { act: "none" };
  const min = (iso: string) => (Date.parse(at) - Date.parse(iso)) / 60_000;
  if (q.stuck && q.stuck >= q.lastMove) return { act: "none" }; // told already, for this stretch
  if (q.nudged && q.nudged >= q.lastMove) return min(q.nudged) >= STUCK_MIN ? { act: "stuck", minutes: Math.round(min(q.lastMove)) } : { act: "none" };
  if (min(q.lastMove) < NUDGE_MIN) return { act: "none" };
  // A nudge tried every beat that never got typed is no nudge: after STUCK_MIN of failed tries
  // it's stuck all the same (Trailboss: a pane at a dialog is waiting on you).
  if (q.untyped && q.untyped.since >= q.lastMove && min(q.untyped.since) >= STUCK_MIN) return { act: "stuck", minutes: Math.round(min(q.lastMove)) };
  return { act: "nudge" };
}

// At a dialog (Trailboss cowboy-scripts #390): a seat stopped at a permission prompt waits on
// Lannon, and before this he only heard when a nudge failed to type into it, two hours in. Every
// beat reads each live seat's window (surface.ts windowDialog); 10 minutes at the same dialog is
// one stuck ping that names it.
export const DIALOG_MIN = 10;

export type DialogKind = "permission" | "trust" | "login";
/** The dialog a seat's window is stopped at, since when, and whether Lannon was told. */
export type Dialog = { kind: DialogKind; text: string; since: string; pinged?: string };

/** The dialog to keep after a read: the same one keeps its `since`, a different one starts its own,
 *  none clears it, and an unread window (undefined) keeps what was last known. */
export function dialogStep(prev: Dialog | undefined, seen: { kind: DialogKind; text: string } | null | undefined, at: string): { dialog: Dialog | undefined; ping: boolean } {
  if (seen === undefined) return { dialog: prev, ping: false };
  if (seen === null) return { dialog: undefined, ping: false };
  const d = prev && prev.kind === seen.kind && prev.text === seen.text ? prev : { ...seen, since: at };
  const ping = !d.pinged && (Date.parse(at) - Date.parse(d.since)) / 60_000 >= DIALOG_MIN;
  return { dialog: ping ? { ...d, pinged: at } : d, ping };
}

/** How the workspace names a dialog's kind. */
export const DIALOG_WORD: Record<DialogKind, string> = { permission: "At a permission prompt", trust: "At the trust-this-folder question", login: "Waiting for a login" };
/** The workspace's line for a seat at a dialog: "At a permission prompt for 12 min". */
export const dialogLine = (d: Pick<Dialog, "kind" | "since">, now: number) => `${DIALOG_WORD[d.kind]} for ${Math.max(0, Math.round((now - Date.parse(d.since)) / 60_000))} min`;

/** The nudge typed into a quiet seat: what Mission Control saw, and what to do. */
export const nudgeText = (key: string, item: string, minutes: number, seat: "builder" | "reviewer" = "builder") => seat === "builder"
  ? `[From Mission Control's heartbeat · not Lannon] Nothing new on ${item} for ${minutes} minutes: no commit, no message. If you're stuck, say what on, in one line: the task lead and Lannon will see it. If you're working, carry on and commit what you have. (${key} build loop)`
  : `[From Mission Control's heartbeat · not Lannon] Nothing new on your review of ${item} for ${minutes} minutes: no verdict, no message. If you're stuck, say what on, in one line: the task lead and Lannon will see it. If you're reviewing, carry on and give your verdict. (${key} build loop)`;

// Waiting on Lannon (Trailboss TP-3): a question the Builder asked him, or an approved item
// whose PR opens on his word. From 24 hours it's raised again once a day (at 24, 48, 72…),
// never twice within 24 hours even when beats were missed; answered, it clears.
export const DAY_MS = 24 * 3600_000;

/** What waits on Lannon, since when, and the last day it was raised again (1 = at 24 hours). */
export type Waiting = { on: "question" | "approval"; since: string; day?: number; asked?: string };

/** The waiting to keep after a beat, and the day to raise it again now (null: not today). */
export function waitStep(prev: Waiting | undefined, now: Pick<Waiting, "on" | "since"> | null, at: string): { waiting: Waiting | undefined; raise: number | null } {
  if (!now) return { waiting: undefined, raise: null }; // answered
  const w = prev && prev.on === now.on && prev.since === now.since ? prev : { ...now };
  const day = Math.floor((Date.parse(at) - Date.parse(w.since)) / DAY_MS);
  const due = day >= 1 && day > (w.day ?? 0) && (!w.asked || Date.parse(at) - Date.parse(w.asked) >= DAY_MS);
  return due ? { waiting: { ...w, day, asked: at }, raise: day } : { waiting: w, raise: null };
}
