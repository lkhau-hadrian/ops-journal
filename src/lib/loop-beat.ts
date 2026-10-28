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

export type LoopIo = Io & {
  /** GitHub's word on a PR, or null when it can't be reached. */
  prState: (number: number) => { state: "open" | "merged" | "closed"; mergedAt: string | null } | null;
  /** Resets the ticket's branch to main once it's free (held names what still holds it, if anything); returns the tag that kept any leftovers. */
  reset: (sub: string, merged: boolean, held: string | null) => { tag: string | null; leftovers: boolean };
  /** One line of what the Builder did since `since` (commits, last words), or null. */
  progress?: (item: Item, since: string) => string | null;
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

  // 4. The task lead hears what's new since it was last told, once.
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
