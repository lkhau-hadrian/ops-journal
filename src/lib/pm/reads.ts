import fs from "node:fs";
import path from "node:path";
import { OPS_HOME } from "../store.ts";
import type { Board, Task } from "./types.ts";

// Read marks for the Legal Gantt's comment bubbles: per viewer, when they last read
// each ticket's comments. A ticket's unread count is its comments posted after that
// mark; no mark means every comment is unread. Mission Control is single-user, so
// the viewer is the Jira token's owner, but the shape matches LITT's (/pm, ENTAPPS-316)
// so the two trackers behave the same. Lives in ~/.ops/pm-reads.json.

const FILE = path.join(OPS_HOME, "pm-reads.json");
type Marks = Record<string, Record<string, string>>; // viewer → ticket key → RFC 3339

/** The store key for a caller: the email, lower-cased and trimmed. */
export function viewerOf(email: string): string { return email.trim().toLowerCase(); }

function readAll(): Marks {
  try { return JSON.parse(fs.readFileSync(FILE, "utf8")) as Marks; } catch { return {}; }
}

/** When viewer last read each ticket's comments. */
export function readMarks(viewer: string): Record<string, string> {
  return { ...(readAll()[viewerOf(viewer)] ?? {}) };
}

/** Record that viewer read key's comments through `through`. Marks only move forward: a
 *  stale tab marking through an older comment must not re-badge what a newer one cleared. */
export function markRead(viewer: string, key: string, through: string): void {
  const all = readAll();
  const v = viewerOf(viewer);
  const mine = (all[v] ??= {});
  if (!mine[key] || Date.parse(through) > Date.parse(mine[key])) mine[key] = through;
  fs.mkdirSync(OPS_HOME, { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(all, null, 2) + "\n");
}

/** Comments posted after mark; all of them when there is no mark. */
export function unreadSince(t: Task, mark: string | undefined): number {
  const times = t.commentTimes ?? [];
  if (!mark) return times.length;
  const m = Date.parse(mark);
  return times.filter((at) => Date.parse(at) > m).length;
}

/** A copy of the board with unread filled in for one viewer and the raw stamps dropped.
 *  The board itself is shared and cached; the counts are not, so they live on the copy. */
export function forViewer(b: Board, marks: Record<string, string>): Board {
  const fill = (list: Task[]) => list.map(({ commentTimes, ...t }) => ({ ...t, unread: unreadSince({ ...t, commentTimes }, marks[t.key]) }));
  return { ...b, tasks: fill(b.tasks), epics: fill(b.epics) };
}
