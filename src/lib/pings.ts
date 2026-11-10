// Pings: what needs Lannon, shown in the app's bell until he's seen it. A sub-task is
// complete, an agent is asking him something, work was sent back twice, the manager flags
// something. One file, ~/.ops/pings.json, newest last. Written by `ops` (the crew's steps)
// and read by the app; the app marks them seen. Server only.
import fs from "node:fs";
import path from "node:path";
import { writeJson } from "./atomic.ts";
import { OPS_HOME, newId, now } from "./store.ts";

export type PingKind = "complete" | "question" | "stuck" | "manager";
export type Ping = {
  id: string;
  ts: string;
  kind: PingKind;
  key: string; // the Jira ticket, ENTAPPS-99
  dept: string | null; // the V2 department tab it opens in ("legal"), when known
  subtask?: string; // the sub-task it's about
  title: string; // one line: "ENTAPPS-143 complete · report ready"
  body?: string; // the manager's three lines, or the agent's question
  report?: string; // /api/report/<SUB>/<id>/index.html
  conversation?: { ticketId: string; segmentId: string }; // the worker's session, to read how it did it
  next?: string; // the sub-task the manager would hand out next
  seen?: string; // when Lannon opened it
};

const FILE = () => path.join(OPS_HOME, "pings.json");

export function readPings(): Ping[] {
  try { return JSON.parse(fs.readFileSync(FILE(), "utf8")) as Ping[]; } catch { return []; }
}
function save(p: Ping[]) {
  fs.mkdirSync(path.dirname(FILE()), { recursive: true });
  // Keep the last 200: the bell is for what's current, the crew log keeps the history.
  writeJson(FILE(), p.slice(-200));
}

export function addPing(p: Omit<Ping, "id" | "ts">): Ping {
  const all = readPings();
  // One open ping per thing: a newer ping about the same sub-task and kind replaces the old.
  const rest = all.filter((x) => !(x.key === p.key && x.subtask === p.subtask && x.kind === p.kind && !x.seen));
  const n: Ping = { id: newId("p_"), ts: now(), ...p };
  save([...rest, n]);
  return n;
}

/** Add to an open ping (the manager's summary arriving after the "complete" ping). */
export function updatePing(match: { key: string; subtask?: string; kind: PingKind }, patch: Partial<Ping>): Ping | null {
  const all = readPings();
  const p = [...all].reverse().find((x) => x.key === match.key && x.subtask === match.subtask && x.kind === match.kind && !x.seen);
  if (!p) return null;
  Object.assign(p, patch);
  save(all);
  return p;
}

export function markSeen(ids: string[] | "all", key?: string): number {
  const all = readPings();
  let n = 0;
  for (const p of all) if (!p.seen && (ids === "all" ? !key || p.key === key : ids.includes(p.id))) { p.seen = now(); n++; }
  save(all);
  return n;
}

export const unseen = (all = readPings()) => all.filter((p) => !p.seen);

/** Mark open pings about one thing seen: an agent's question once Lannon has answered it. */
export function markSeenWhere(m: { key: string; subtask?: string; kind: PingKind }): number {
  const all = readPings();
  let n = 0;
  for (const p of all) if (!p.seen && p.key === m.key && p.subtask === m.subtask && p.kind === m.kind) { p.seen = now(); n++; }
  if (n) save(all);
  return n;
}
