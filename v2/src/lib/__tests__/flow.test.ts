// The flow map's rules: which lines are messages between two seats and which way they
// travel, how a message routes along the tree, and the default org-chart layout.
import assert from "node:assert/strict";
import test from "node:test";
import { parseCrewLine, parseLeadRead, parseLeadTurn } from "../flow-parse.ts";
import { layout, route } from "../flow-layout.ts";

const names: Record<string, string> = { "Agent 1": "w_a", "Agent 2": "w_b" };
const byName = (n: string) => names[n];

test("crew lines: hand-offs go down, finished work and reviews come up", () => {
  assert.deepEqual(parseCrewLine("ENTAPPS-197", "The manager handed ENTAPPS-198 to Agent 1, on Lannon's word (\"go\").", byName),
    { from: "mgr:ENTAPPS-197", to: "agent:w_a", dir: "down", kind: "handoff", text: "Hand ENTAPPS-198 to Agent 1" });
  const done = parseCrewLine("ENTAPPS-197", "Agent 1 finished ENTAPPS-198: Each sync now compares counts.", byName)!;
  assert.equal(done.dir, "up"); assert.equal(done.to, "mgr:ENTAPPS-197"); assert.match(done.text, /^Finished ENTAPPS-198: Each sync/);
  const rev = parseCrewLine("ENTAPPS-197", "Agent 2 sent Agent 1's work back: one note left.", byName)!;
  assert.equal(rev.kind, "review"); assert.equal(rev.from, "agent:w_b");
  assert.equal(parseCrewLine("ENTAPPS-197", "Manager's verdict on ENTAPPS-198: ready to merge.", byName)!.to, "you");
});

test("crew lines that aren't between two seats, or name an unknown agent, are dropped", () => {
  assert.equal(parseCrewLine("ENTAPPS-197", "Agent 1 on ENTAPPS-198: last said: \"Now a test\"", byName), null);
  assert.equal(parseCrewLine("ENTAPPS-197", "The manager handed ENTAPPS-198 to Agent 9", byName), null);
});

test("lead turns: your words are an ask, a director's message is an order, the cadence is a nudge", () => {
  assert.deepEqual(parseLeadTurn("dir:legal", "vp", "status now?"), { from: "you", to: "dir:legal", dir: "down", kind: "ask", text: "status now?" });
  const order = parseLeadTurn("mgr:ENTAPPS-190", "dir:people-ops", "From the People Ops director. Lannon said: go on 190")!;
  assert.equal(order.from, "dir:people-ops"); assert.equal(order.kind, "order");
  const nudge = parseLeadTurn("vp", "you", "[From Mission Control · the reporting chain · not Lannon] Your vp report is due (a director reported). Refresh first")!;
  assert.deepEqual([nudge.from, nudge.kind, nudge.text], ["you", "nudge", "Report due: a director reported"]);
  const req = parseLeadTurn("mgr:ENTAPPS-1", "dir:legal", "[From Mission Control · request rq_abc · not Lannon] Lannon asked the VP: \"where are we?\", and it needs your fresh report to answer him. Refresh first (ops brief ENTAPPS-1), then write your report now: ops report manager ENTAPPS-1 --json '<report>'. No reply needed in the chat.")!;
  assert.deepEqual([req.from, req.kind, req.text], ["dir:legal", "ask", "Your fresh report, for Lannon's question: \"where are we?\""]);
  const pasted = parseLeadTurn("mgr:ENTAPPS-99", "dir:legal", "<pasted_content id=\"x\">\nFrom the Legal director. One shared pick\n</pasted_content>")!;
  assert.equal(pasted.from, "dir:legal");
  assert.equal(parseLeadTurn("mgr:ENTAPPS-99", "dir:legal", "Crew update for ENTAPPS-99 (via Mission Control's heartbeat, not Lannon)"), null);
  assert.equal(parseLeadTurn("mgr:ENTAPPS-99", "dir:legal", "You're the manager for Jira ticket ENTAPPS-99"), null);
});

test("lead reads: ops chain and ops brief are reports gathered from below", () => {
  assert.deepEqual(parseLeadRead("/x/bin/ops chain vp 2>&1 | head"), { level: "vp" });
  assert.deepEqual(parseLeadRead("bin/ops chain director people-ops"), { level: "director", dept: "people-ops" });
  assert.deepEqual(parseLeadRead("bin/ops brief ENTAPPS-221 | head"), { level: "brief", key: "ENTAPPS-221" });
  assert.equal(parseLeadRead("git log --oneline"), null);
});

const tree: Record<string, string | null> = { you: null, vp: "you", "dir:legal": "vp", "dir:people-ops": "vp", "mgr:A": "dir:legal", "agent:1": "mgr:A", "mgr:B": "dir:people-ops" };
const parentOf = (id: string) => tree[id] ?? null;

test("a message routes along the tree, through the seats between its ends", () => {
  assert.deepEqual(route("agent:1", "mgr:A", parentOf), ["agent:1", "mgr:A"]);
  assert.deepEqual(route("vp", "agent:1", parentOf), ["vp", "dir:legal", "mgr:A", "agent:1"]);
  assert.deepEqual(route("mgr:A", "you", parentOf), ["mgr:A", "dir:legal", "vp", "you"]);
  assert.deepEqual(route("agent:1", "mgr:B", parentOf), ["agent:1", "mgr:A", "dir:legal", "vp", "dir:people-ops", "mgr:B"]);
});

test("layout: you over the VP over each director, managers below their own director, crew below its manager", () => {
  const seats = Object.entries(tree).map(([id, parent]) => ({ id, parent, dept: null, kind: id === "you" ? "you" : id === "vp" ? "vp" : id.startsWith("dir:") ? "director" : id.startsWith("mgr:") ? "manager" : "worker" }));
  const at = layout(seats);
  const y = (id: string) => at.get(id)!.y;
  assert.ok(y("you") < y("vp") && y("vp") < y("dir:legal") && y("dir:legal") < y("mgr:A") && y("mgr:A") < y("agent:1"));
  assert.equal(at.get("dir:legal")!.x < at.get("dir:people-ops")!.x, true);
  assert.equal(at.get("mgr:A")!.x, at.get("dir:legal")!.x); // a lone manager sits under its director
});
