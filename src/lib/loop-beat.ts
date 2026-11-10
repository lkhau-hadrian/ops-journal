// The loop's cadence, one beat per ticket on the heartbeat. The one thing nothing else does:
// marking an item merged. It asks GitHub about every pr-open item; when one has merged, the
// item leaves the loop, the branch is reset to main (free, so nothing is lost), the next
// queued item starts and the Builder wakes on it. It also marks a seat whose window closed
// mid-item, reports a line of progress, and tells the task lead what's new, exactly once,
// the way crew-beat does for the old path. Pure enough to test: GitHub, git and the windows
// are handed in. Server only.
import { current, HOLDS_BRANCH, type Item, type Loop } from "./build-loop.ts";
import { log, type Crew } from "./crew.ts";
import { afterClosed, afterMerge, type Io } from "./loop-cli.ts";
import { nudgeText, quietStep } from "./quiet.ts";

export type LoopIo = Io & {
  /** GitHub's word on a PR, or null when it can't be reached. */
  prState: (number: number) => { state: "open" | "merged" | "closed"; mergedAt: string | null } | null;
  /** Resets the ticket's branch to main once it's free (held names what still holds it, if anything); returns the tag that kept any leftovers. */
  reset: (sub: string, merged: boolean, held: string | null) => { tag: string | null; leftovers: boolean };
  /** One line of what the Builder did since `since` (commits, last words), or null. */
  progress?: (item: Item, since: string) => string | null;
  /** When the Builder last did anything on the branch or in its chat (newest commit or word), or null. */
  lastActive?: () => string | null;
  /** The ticket's live task lead window, if any, and typing into it. */
  lead: () => string | null;
  at?: string;
};

export type LoopBeat = { key: string; merged: string[]; started: string[]; lines: string[]; told: boolean };

export function beatLoop(c: Crew & { loop: Loop }, io: LoopIo): LoopBeat {
  const at = io.at ?? new Date().toISOString();
  const l = c.loop;
  const before = c.log.length;
  const merged: string[] = [], started: string[] = [];

  // 1. GitHub says merged → the item leaves, the branch resets, the next item starts.
  for (const i of l.items.filter((x) => x.state === "pr-open" && x.pr)) {
    const s = io.prState(i.pr!.number);
    if (!s) continue; // GitHub unreachable: ask again next beat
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

  // 2. A seat whose window closed mid-item: the item stays where it is (its work is on the
  //    branch), the log says so, and the seat wakes again on the next command.
  const cur = current(l);
  for (const role of ["builder", "reviewer"] as const) {
    const seat = l.seats[role];
    if (!seat.surface || io.alive(seat.surface)) continue;
    const onIt = role === "builder" ? cur && ["building", "changes"].includes(cur.state) : cur && cur.state === "in review";
    if (onIt) log(c, `The ${role}'s window closed while ${cur!.key} was ${cur!.state}. Its work is on the branch; the seat wakes again on the next command.`, null, cur!.key);
    seat.surface = null;
  }

  // 3. Progress: a line for the item being built, from the branch and the Builder's words.
  if (cur && ["building", "changes"].includes(cur.state) && io.progress) {
    const since = c.log.filter((e) => e.subtask === cur.key).map((e) => e.ts).sort().at(-1) ?? cur.started ?? cur.queued;
    const line = io.progress(cur, since);
    if (line) log(c, line, null, cur.key);
  }

  // 4. Quiet too long (quiet.ts, Trailboss's stuck rule): 90 minutes with nothing new on the
  //    item → one nudge in the Builder's window; 30 more → stuck, and Lannon hears. Anything
  //    the Builder does (a commit, a word, the item changing state) starts the clock again.
  if (cur && ["building", "changes"].includes(cur.state)) {
    const moved = [cur.updated, cur.started, io.lastActive?.() ?? null].filter((x): x is string => !!x).sort().at(-1)!;
    const q = cur.quiet && cur.quiet.lastMove >= moved ? cur.quiet : { ...cur.quiet, lastMove: moved };
    const step = quietStep(q, cur.state, !!cur.question, at);
    const seat = l.seats.builder.surface;
    if (step.act === "nudge" && seat && io.alive(seat)) {
      if (io.tell(seat, nudgeText(c.key, cur.key, Math.round((Date.parse(at) - Date.parse(q.lastMove)) / 60_000)))) { q.nudged = at; log(c, `Nothing new on ${cur.key} for 90 minutes: Mission Control nudged the Builder.`, null, cur.key); }
    } else if (step.act === "nudge") {
      q.nudged = at; // no window to nudge: the next step is the same, stuck in 30 minutes
    } else if (step.act === "stuck") {
      q.stuck = at;
      const last = cur.summary ?? l.seats.builder.history.at(-1)?.what ?? "nothing on record";
      io.ping({ kind: "stuck", subtask: cur.key, title: `${cur.key} has been quiet for ${Math.round(step.minutes / 60 * 10) / 10} hours`, body: `No commit or message from the Builder since ${new Date(q.lastMove).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit" })}, even after a nudge. Last on record: ${last}` });
      log(c, `${cur.key} is stuck: nothing new for ${step.minutes} minutes, even after a nudge. Lannon has been told.`, null, cur.key);
    }
    cur.quiet = q;
  }

  // 5. The task lead hears what's new since it was last told, once.
  const fresh = c.log.slice(before);
  const unheard = c.log.filter((e) => e.ts > (c.told ?? ""));
  let told = false;
  const win = io.lead();
  if (win && (unheard.length || c.pendingAsk?.length)) {
    const lines = [...(c.pendingAsk ?? []), ...unheard.map((e) => `- [${e.subtask ? `${e.subtask} · ` : ""}the build loop] ${e.text}`)];
    const text = `Loop update for ${c.key} (via Mission Control's heartbeat, not Lannon), ${lines.length} line${lines.length === 1 ? "" : "s"}: ${lines.join(" ")} — Note anything that needs Lannon; tell him in one line if so.`;
    told = io.tell(win, text);
    // Stamp from the newest line told, not the beat's clock: lines written during this beat
    // carry now(), which may be later than `at`, and would read as unheard next time.
    if (told) { c.told = [at, ...unheard.map((e) => e.ts)].sort().at(-1)!; c.pendingAsk = undefined; }
  }
  return { key: c.key, merged, started, lines: fresh.map((e) => e.text), told };
}

/** Whether the branch is free: nothing building, in review, changes or pr-open. */
export const branchFree = (l: Loop) => !l.items.some((i) => HOLDS_BRANCH.includes(i.state));
