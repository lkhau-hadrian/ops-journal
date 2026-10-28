// A request from Lannon walks the chain bottom-up: managers first, then directors once their
// managers have reported, then the VP, and it's answered when the seat he asked has a report
// newer than the ask. A seat with no window is rolled up on the spot so nothing waits on it.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

process.env.OPS_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-req-"));
const { writeReport } = await import("../chain.ts");
type Report = import("../chain.ts").Report;
const { beatRequests, hopsFor, startRequest, readRequest } = await import("../requests.ts");

const deptKeys = (d: string) => (d === "legal" ? ["ENTAPPS-1", "ENTAPPS-2"] : d === "people-ops" ? ["ENTAPPS-3"] : []);
const DEPTS = ["legal", "people-ops"];
const rep = (level: Report["level"], scope: string, at: string, headline = `${scope} fine`): Report => ({ level, scope, at, by: "agent", health: "on-track", headline, moved: [], next: [], blocked: [], needsLannon: [], due: null });
const roll = (level: Exclude<Report["level"], "manager">, scope: string): Report => rep(level, scope, "2026-10-25T10:00:00.000Z", `rolled ${scope}`);

test("the hops for a VP question: every manager, each director, then the VP", () => {
  const h = hopsFor("vp", "all", deptKeys, DEPTS);
  assert.deepEqual(h.map((x) => `${x.level}:${x.scope}`), ["manager:ENTAPPS-1", "manager:ENTAPPS-2", "manager:ENTAPPS-3", "director:legal", "director:people-ops", "vp:all"]);
  assert.deepEqual(hopsFor("director", "legal", deptKeys, DEPTS).map((x) => x.scope), ["ENTAPPS-1", "ENTAPPS-2", "legal"]);
  assert.deepEqual(hopsFor("manager", "ENTAPPS-9", deptKeys, DEPTS).map((x) => x.scope), ["ENTAPPS-9"]);
});

test("a request asks the managers first, waits for their reports, then the directors, then the VP, and comes back answered", () => {
  const told: string[] = [];
  const windows: Record<string, string> = { "manager:ENTAPPS-1": "w1", "manager:ENTAPPS-3": "w3", "director:legal": "wl", "vp:all": "wv" }; // ENTAPPS-2 and People Ops director have no window
  const io = { window: (l: string, s: string) => windows[`${l}:${s}`] ?? null, tell: (w: string, t: string) => { told.push(`${w}: ${t.slice(0, 60)}`); return true; }, ops: "ops", at: "2026-10-25T12:00:00.000Z" };
  const r = startRequest("vp", "all", "where are we?", deptKeys, DEPTS);

  let b = beatRequests(io, roll);
  assert.deepEqual(b[0].asked, ["manager ENTAPPS-1", "manager ENTAPPS-3"], "live managers are asked");
  let cur = readRequest(r.id)!;
  assert.equal(cur.hops.find((h) => h.scope === "ENTAPPS-2")!.by, "rollup", "a manager with no window is rolled up at once");
  assert.equal(cur.state, "gathering");
  assert.match(told[0], /^w1: \[From Mission Control · request rq_/);

  // The managers report.
  writeReport(rep("manager", "ENTAPPS-1", "2026-10-25T12:01:00.000Z"));
  writeReport(rep("manager", "ENTAPPS-3", "2026-10-25T12:01:30.000Z"));
  b = beatRequests({ ...io, at: "2026-10-25T12:02:00.000Z" }, roll);
  assert.deepEqual(b[0].answered.sort(), ["manager ENTAPPS-1", "manager ENTAPPS-3"]);
  assert.deepEqual(b[0].asked, ["director legal"], "then the live director is asked; People Ops is rolled up");
  cur = readRequest(r.id)!;
  assert.equal(cur.hops.find((h) => h.scope === "people-ops")!.headline, "rolled people-ops");

  // The director reports; the VP is asked.
  writeReport(rep("director", "legal", "2026-10-25T12:03:00.000Z"));
  b = beatRequests({ ...io, at: "2026-10-25T12:04:00.000Z" }, roll);
  assert.deepEqual(b[0].asked, ["vp all"]);
  assert.equal(readRequest(r.id)!.state, "answering");
  assert.match(told.at(-1)!, /^wv: /);

  // The VP reports: answered, with its headline.
  writeReport(rep("vp", "all", "2026-10-25T12:05:00.000Z", "All quiet; Monica is the gate."));
  b = beatRequests({ ...io, at: "2026-10-25T12:06:00.000Z" }, roll);
  assert.equal(b[0].done, true);
  cur = readRequest(r.id)!;
  assert.equal(cur.state, "answered");
  assert.equal(cur.answer!.headline, "All quiet; Monica is the gate.");
});

test("a level that doesn't answer in time is rolled up so the request can go on", () => {
  const io = { window: (l: string, s: string) => (l === "manager" && s === "ENTAPPS-1" ? "w1" : l === "director" ? "wl" : null), tell: () => true, ops: "ops", at: "2026-10-25T13:00:00.000Z" };
  const r = startRequest("director", "legal", "status?", deptKeys, DEPTS);
  beatRequests(io, roll); // asks ENTAPPS-1; ENTAPPS-2 rolled
  const b = beatRequests({ ...io, at: "2026-10-25T13:07:00.000Z" }, roll); // 7 minutes later, no manager report
  assert.deepEqual(b[0].asked, ["director legal"], "the director is asked anyway");
  assert.equal(readRequest(r.id)!.hops.find((h) => h.scope === "ENTAPPS-1")!.by, "rollup");
});

test("project managers are a hop of their own: between their tickets' managers and the director, rolled up when none is open", () => {
  const epicOf = (k: string) => (k === "ENTAPPS-1" ? "ENTAPPS-292" : null);
  assert.deepEqual(hopsFor("director", "legal", deptKeys, DEPTS, epicOf).map((x) => `${x.level}:${x.scope}`), ["manager:ENTAPPS-1", "manager:ENTAPPS-2", "pm:ENTAPPS-292", "director:legal"]);
  assert.deepEqual(hopsFor("pm", "ENTAPPS-292", deptKeys, DEPTS, epicOf).map((x) => `${x.level}:${x.scope}`), ["manager:ENTAPPS-1", "pm:ENTAPPS-292"], "a PM's own question goes to its tickets, then to it");
  assert.deepEqual(hopsFor("vp", "all", deptKeys, DEPTS).map((x) => x.level).filter((l) => l === "pm"), [], "no epics, no PM hops");
  const told: string[] = [];
  const windows: Record<string, string> = { "manager:ENTAPPS-1": "w1", "director:legal": "wl" }; // no PM open for 292
  const io = { window: (l: string, s: string) => windows[`${l}:${s}`] ?? null, tell: (w: string, t: string) => { told.push(`${w}: ${t.slice(0, 80)}`); return true; }, ops: "ops", at: "2026-10-26T09:00:00.000Z" };
  const r = startRequest("director", "legal", "is 292 on time?", deptKeys, DEPTS, epicOf);
  const mine = (bs: ReturnType<typeof beatRequests>) => bs.find((x) => x.id === r.id)!;
  assert.deepEqual(mine(beatRequests(io, roll)).asked, ["manager ENTAPPS-1"]); // ENTAPPS-2 rolled
  writeReport(rep("manager", "ENTAPPS-1", "2026-10-26T09:01:00.000Z"));
  const b = mine(beatRequests({ ...io, at: "2026-10-26T09:02:00.000Z" }, roll));
  assert.deepEqual(b.asked, ["director legal"], "the PM slot has no window: rolled up on the spot, and the director is asked in the same beat");
  const pm = readRequest(r.id)!.hops.find((h) => h.level === "pm")!;
  assert.deepEqual([pm.by, pm.headline], ["rollup", "rolled ENTAPPS-292"]);
  assert.match(told.at(-1)!, /^wl: \[From Mission Control · request rq_/);
  assert.equal(readRequest(r.id)!.state, "answering");
});
