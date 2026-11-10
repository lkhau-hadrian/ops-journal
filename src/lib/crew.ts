// The crew on a Jira ticket: the agents you handed sub-tasks to, the reviewers the manager
// assigned them, and the audit log of everything that happened, in plain words. One file
// per ticket, ~/.ops/crew/<KEY>.json. Server only.
//
// A worker's life: you hand it a sub-task → it works in its own worktree on its own branch
// → it says it's done → the manager assigns a reviewer agent → the reviewer approves or
// sends it back with notes → on approval the manager gives a verdict with its evidence →
// you merge (or stop it). Every step is a line in the log; nothing happens off the log.
import fs from "node:fs";
import path from "node:path";
import { writeJson } from "./atomic.ts";
import type { Loop } from "./build-loop.ts";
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
// workers above are read as its history.
export type Crew = { key: string; workers: Worker[]; log: LogLine[]; loop?: Loop; told?: string; pendingAsk?: string[]; following?: { segmentId: string; ticketId: string; since: string }[] };

const DIR = path.join(OPS_HOME, "crew");
const file = (key: string) => path.join(DIR, `${key}.json`);

export function readCrew(key: string): Crew {
  try { return JSON.parse(fs.readFileSync(file(key), "utf8")) as Crew; } catch { return { key, workers: [], log: [] }; }
}
export function saveCrew(c: Crew) {
  fs.mkdirSync(DIR, { recursive: true });
  writeJson(file(c.key), c);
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
