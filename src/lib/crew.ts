// The crew on a Jira ticket: the agents you handed sub-tasks to, the reviewers the manager
// assigned them, and the audit log of everything that happened, in plain words. One file
// per ticket, ~/.ops/crew/<KEY>.json. Server only.
//
// A worker's life: you hand it a sub-task → it works in its own worktree on its own branch
// → it says it's done → the manager assigns a reviewer agent → the reviewer approves or
// sends it back with notes → on approval the manager gives a verdict with its evidence →
// you merge (or stop it). Every step is a line in the log; nothing happens off the log.
import type { AutoMode, HeldPing } from "./auto.ts";
import fs from "node:fs";
import path from "node:path";
import { readJson, writeJson } from "./atomic.ts";
import { withLock } from "./lock.ts";
import type { Ask } from "./ask.ts";
import type { Loop } from "./build-loop.ts";
import type { Master } from "./kickoff-epic.ts";
import type { PlanCrew } from "./plan.ts";
import { OPS_HOME, newId, now } from "./store.ts";

export type Role = "worker" | "reviewer";
export type WorkerState =
  | "working" // on it
  | "needs-you" // stopped to ask you something
  | "review" // done, a reviewer is looking
  | "changes" // the reviewer sent it back; working on the notes
  | "approved" // reviewer approved; the manager's verdict is in; waiting for you to merge
  | "merged" // you merged it (locally, or its PR is open and the branch is on GitHub)
  | "stopped" // you stopped it, or its window closed before it finished
  | "finished" // a reviewer that has given its verdict
  | "closed"; // nothing to merge (the sub-task was already done); its report stands as the record

export type Worker = {
  id: string;
  name: string; // "Agent 1": numbered per ticket, reviewers included
  role: Role;
  subtask: string; // the sub-task it holds
  ticketId: string; // the Mission Control ticket its sessions run under
  for?: string; // reviewer: the worker it reviews
  state: WorkerState;
  branch: string;
  worktree: string; // where it works (a reviewer reads its worker's worktree)
  repo: string; // the repo the worktree came from
  base: string; // the commit the branch started from, for the review diff
  surface: string | null; // wezterm:<pane>, the window it runs in
  started: string;
  updated: string;
  summary?: string; // what it says it did
  tests?: string; // what it says it ran, and the result
  question?: string; // what it's asking you
  ask?: Ask; // the question in full: options, recommendation, default and its time (ask.ts)
  notes?: string; // a reviewer's verdict notes
  verdict?: { ready: boolean; why: string; evidence: string[] }; // the manager's, on approval
  report?: string; // the delivery report's folder (~/.ops/reports/<SUB-TASK>/<id>), once it says done
  pr?: { number: number; url: string }; // the pull request opened from its branch
  onTopOf?: string; // handed on another worker's branch (`hand --on`): that worker's id
};

export type LogLine = { ts: string; text: string; subtask?: string; worker?: string };
// told: when the manager was last brought up to date. pendingAsk: questions for the manager
// that couldn't be typed into its window when they were asked; the heartbeat delivers them.
// following: Lannon's own sessions the manager passed an answer to; the heartbeat brings their
// new replies to the manager, so it can tell him when one needs him.
// loop: the two-seat build loop (see loop.ts), once the ticket has one; before that the
// workers above are read as its history. plan: a big ticket's Planner and its clocks
// (plan.ts, gh#174); the plan itself is ~/.ops/plans/<KEY>.json. A ticket has a loop or a plan.
export type Crew = { key: string; workers: Worker[]; log: LogLine[]; loop?: Loop; plan?: PlanCrew; told?: string; pendingAsk?: string[]; following?: { segmentId: string; ticketId: string; since: string }[];
  /** Auto mode's switch (gh#193 193-7, auto.ts) and what it held back from Needs you, newest last. */
  auto?: AutoMode; held?: HeldPing[];
  /** The task lead's last start (gh#400): who and why, its epic, the check-in file in its PM's inbox, and when the PM answered it. */
  leadStart?: { at: string; by: "floor" | "workshop" | "pm" | "terminal"; words: string; epic: string | null; checkin: string | null; replied?: string };
  /** Its inbox held work unread with no live task lead window (gh#442): the file, when the beat found it, and when its wake failed. */
  leadDown?: { msg: string; at: string; failed?: string };
  /** A master plan on an epic's key (gh#460, kickoff-epic.ts): its phases' tickets and their sub-tasks, one task lead and one plan over them all. */
  master?: Master };

const DIR = path.join(OPS_HOME, "crew");
// The same name plan-store.ts gives a plan: a Jira key as it is, gh#191 as GH_191 (gh#191).
const file = (key: string) => path.join(DIR, `${key.toUpperCase().replace(/[^A-Z0-9_-]/g, "_")}.json`);

// What each crew object looked like when it was read (or last saved), so a save can tell
// what this process changed from what someone else saved since.
const asRead = new WeakMap<Crew, Crew>();

export function readCrew(key: string): Crew {
  let c: Crew;
  try { c = readJson<Crew>(file(key)); } catch { c = { key, workers: [], log: [] }; }
  asRead.set(c, JSON.parse(JSON.stringify(c)) as Crew);
  return c;
}

/**
 * Saves a crew: lock → read the file again → apply what this process changed since its read →
 * save. Every writer holds a crew read for seconds (the heartbeat asks GitHub and types into
 * windows, `ops agent done` publishes a report), so a plain save put back whatever another
 * writer saved in between: the item read `building` again though the Builder said done. The
 * lock is held only for the re-read and the write. When both changed the same value, this
 * process's wins, unless fileWins: the heartbeat passes it, since its facts are gathered again
 * next beat and an agent's own word is fresher.
 */
export function saveCrew(c: Crew, { fileWins = false }: { fileWins?: boolean } = {}) {
  fs.mkdirSync(DIR, { recursive: true });
  const base = asRead.get(c);
  withLock(file(c.key), () => {
    const now = base ? readCrew(c.key) : null;
    writeJson(file(c.key), base && now ? rebase(base, c, now, fileWins) : c);
  });
  asRead.set(c, JSON.parse(JSON.stringify(c)) as Crew);
}

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** How a list entry is known across the three copies: workers by id, items by key, follows by segment, the rest by content. */
const idOf = (x: unknown) => (isObj(x) ? String(x.id ?? x.key ?? x.segmentId ?? JSON.stringify(x)) : JSON.stringify(x));

/** Our changes (base → ours) applied onto theirs, the file as it is now, field by field. Exported for the tests. */
export function rebase<T>(base: T, ours: T, theirs: T, theirsWin = false): T {
  if (same(ours, base)) return theirs;
  if (same(theirs, base) || same(theirs, ours)) return ours;
  const list = (x: unknown) => x === undefined || Array.isArray(x);
  if ([base, ours, theirs].some(Array.isArray) && [base, ours, theirs].every(list)) {
    // A list one side dropped (`delete c.pendingAsk`) reads as an empty one, so what the other added stays.
    const out = mergeList((base ?? []) as unknown[], (ours ?? []) as unknown[], (theirs ?? []) as unknown[], theirsWin);
    return (out.length || (ours !== undefined && theirs !== undefined) ? out : undefined) as T;
  }
  if (isObj(base) && isObj(ours) && isObj(theirs)) {
    const out: Record<string, unknown> = {};
    for (const k of new Set([...Object.keys(theirs), ...Object.keys(ours)])) {
      const v = rebase(base[k], ours[k], theirs[k], theirsWin);
      if (v !== undefined) out[k] = v;
    }
    return out as T;
  }
  return theirsWin ? theirs : ours; // both changed one value
}

/** A list by entry: what we removed goes, what we added is appended, entries both kept merge. */
function mergeList(base: unknown[], ours: unknown[], theirs: unknown[], theirsWin: boolean): unknown[] {
  const b = new Map(base.map((x) => [idOf(x), x])), o = new Map(ours.map((x) => [idOf(x), x])), t = new Set(theirs.map(idOf));
  const out: unknown[] = [];
  for (const x of theirs) {
    const k = idOf(x);
    if (b.has(k) && !o.has(k)) continue;
    out.push(b.has(k) && o.has(k) ? rebase(b.get(k), o.get(k), x, theirsWin) : x);
  }
  for (const x of ours) if (!b.has(idOf(x)) && !t.has(idOf(x))) out.push(x);
  // Order is ours when only we moved entries (a reorder of the queue); theirs otherwise.
  const order = (l: unknown[]) => l.map(idOf).filter((k) => b.has(k) && o.has(k) && t.has(k)).join("\n");
  if (order(ours) !== order(base) && order(theirs) === order(base)) {
    const at = new Map(ours.map((x, n) => [idOf(x), n]));
    out.sort((x, y) => (at.get(idOf(x)) ?? Infinity) - (at.get(idOf(y)) ?? Infinity));
  }
  return out;
}
export function log(c: Crew, text: string, w?: Pick<Worker, "id" | "subtask"> | null, subtask?: string) {
  c.log.push({ ts: now(), text, ...(w ? { worker: w.id, subtask: w.subtask } : subtask ? { subtask } : null) });
}

/** Agents still holding their sub-task (not merged, stopped or finished). */
export const ACTIVE: WorkerState[] = ["working", "needs-you", "review", "changes", "approved"];
export const isActive = (w: Worker) => ACTIVE.includes(w.state);
/** How many workers may be working on one ticket at once. Reviewers don't count. */
export const MAX_WORKERS = 3;

export function find(c: Crew, ref: string): Worker | undefined {
  const r = ref.trim().toLowerCase();
  return c.workers.find((w) => w.id === ref)
    ?? c.workers.find((w) => w.name.toLowerCase() === r || w.name.toLowerCase().replace(" ", "-") === r)
    ?? [...c.workers].reverse().find((w) => w.subtask.toLowerCase() === r && w.role === "worker" && isActive(w));
}

/** Every crew file, for finding a worker by id from inside its window. */
export function findWorker(id: string): { crew: Crew; worker: Worker } | null {
  if (!fs.existsSync(DIR)) return null;
  for (const f of fs.readdirSync(DIR).filter((x) => x.endsWith(".json"))) {
    const c = readCrew(f.slice(0, -5));
    const w = c.workers.find((x) => x.id === id);
    if (w) return { crew: c, worker: w };
  }
  return null;
}

export function addWorker(c: Crew, w: Omit<Worker, "id" | "name" | "started" | "updated">): Worker {
  const at = now();
  const n: Worker = { ...w, id: newId("w_"), name: `Agent ${c.workers.length + 1}`, started: at, updated: at };
  c.workers.push(n);
  return n;
}

export function set(w: Worker, patch: Partial<Worker>) { Object.assign(w, patch, { updated: now() }); }

/** The worker on a sub-task right now, for the station's badge. */
export function holder(c: Crew, subtask: string): Worker | undefined {
  return [...c.workers].reverse().find((w) => w.role === "worker" && w.subtask === subtask && isActive(w));
}

/**
 * An agent whose window should be closed: it has no more work. A worker that merged, closed
 * or was stopped; a reviewer that gave its verdict. Its conversation and report are kept;
 * only the terminal goes. A worker whose work came back for changes keeps its window.
 */
export const isDone = (w: Worker) => ["merged", "closed", "stopped", "finished"].includes(w.state);

/** A worker in the middle of its sub-task: it can't take another one, and nobody else works in its worktree. */
export const BUSY: WorkerState[] = ["working", "needs-you", "review", "changes"];

/** Another worker busy in this worktree: two agents in one checkout would fight. */
export const busyIn = (c: Crew, worktree: string, except?: string) =>
  c.workers.find((x) => x.role === "worker" && x.id !== except && x.worktree === worktree && BUSY.includes(x.state));

/** Why a worker can't be reopened on its own branch (`ops agent resume`), or null if it can. */
export function resumeRefusal(c: Crew, w: Worker): string | null {
  if (w.role !== "worker") return `${w.name} is a reviewer; only a worker is reopened`;
  if (w.state === "merged" || w.state === "closed") return `${w.name} is ${w.state}: its branch is gone or on GitHub. Hand the follow-on as a new sub-task instead`;
  if (!["approved", "stopped", "changes", "needs-you"].includes(w.state)) return `${w.name} is ${w.state}, still on it: use ops agent tell`;
  const other = busyIn(c, w.worktree, w.id);
  if (other) return `${other.name} is working in ${w.name}'s worktree on ${other.subtask} (${other.state}); wait for it or stop it`;
  return null;
}

/**
 * Why a sub-task can't go to a new worker on `on`'s branch and worktree (`ops agent hand
 * --on`), or null if it can. onKey is the ticket `on` belongs to, key the sub-task's ticket.
 * Approved isn't busy: its work is done, waiting for a merge, so the next sub-task may build on it.
 */
export function handOnRefusal(c: Crew, on: Worker, onKey: string, key: string, alive: boolean): string | null {
  if (on.role !== "worker") return `${on.name} is a reviewer; hand work on a worker's branch`;
  if (onKey !== key) return `${on.name} works on ${onKey}, not ${key}: build only on a branch of the same ticket`;
  if (on.state === "merged" || on.state === "closed") return `${on.name} is ${on.state}: its branch is gone or on GitHub`;
  if (alive && BUSY.includes(on.state)) return `${on.name} is still on ${on.subtask} (${on.state}) in an open window; it can't hold two sub-tasks at once`;
  const other = busyIn(c, on.worktree, on.id);
  if (other) return `${other.name} is working on ${other.subtask} in that worktree (${other.state})`;
  return null;
}

/** A later worker still building on this worker's branch (`hand --on`): merge refuses until it's done. */
export const buildingOnTop = (c: Crew, w: Worker) =>
  c.workers.find((x) => x.role === "worker" && x.onTopOf === w.id && !["merged", "closed", "stopped"].includes(x.state));
