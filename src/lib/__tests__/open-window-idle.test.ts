// gh#194: a session whose window is open reads as running, whatever launched it, and idle
// never closes an open window. The repair reopens a segment idle closed while its tmux session
// stayed open, once. All on a scratch OPS_HOME, with the open windows passed in.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

process.env.OPS_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-194-"));
const { createTicket, getTicket, readEvents, saveTicket } = await import("../store.ts");
const { expireIdle, reopenIdleClosed } = await import("../segment.ts");
const { liveAgents } = await import("../agents-live.ts");
import type { Segment } from "../types.ts";

const NOW = Date.parse("2026-11-28T21:00:00Z");
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();
const tx = (name: string, lines: object[], mtimeMin?: number) => {
  const f = path.join(process.env.OPS_HOME!, `${name}.jsonl`);
  fs.writeFileSync(f, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  if (mtimeMin !== undefined) fs.utimesSync(f, new Date(NOW - mtimeMin * 60_000), new Date(NOW - mtimeMin * 60_000));
  return f;
};
const said = (min: number, text: string, end = true) => ({ type: "assistant", timestamp: ago(min), requestId: `r${min}`, message: { stop_reason: end ? "end_turn" : null, content: [{ type: "text", text }] } });
const tool = (min: number) => ({ type: "assistant", timestamp: ago(min), requestId: `t${min}`, message: { content: [{ type: "tool_use", name: "Bash", input: { command: "npm test" } }] } });
const seg = (id: string, o: Partial<Segment>): Segment => ({ id, started_at: ago(600), ended_at: null, surface_id: null, session_ref: null, session_id: `c-${id}`, cwd: null, git_branch: null, git_start_sha: null, git_end_sha: null, commits: [], usage: null, stop_reason: null, ...o } as Segment);
const ticket = (alias: string, segs: Segment[]) => { const t = createTicket({ title: alias, aliases: [alias] }); t.segments = segs; saveTicket(t); return t; };

test("a builder launched with ops launch gh#N is an agent: live, with a state, while its window is open", () => {
  const surface = "tmux:mc-900-s_launch01";
  const t = ticket("gh#900", [seg("s_launch01", { surface_id: surface, session_ref: tx("launch", [tool(0.5)]) })]);
  const on = liveAgents(NOW, new Set([surface])).find((a) => a.id === "s_launch01")!;
  assert.equal(on.kind, "session");
  assert.equal(on.ticketId, t.id);
  assert.equal(on.live, true);
  assert.equal(on.state, "working");
  assert.equal(on.name, "gh#900 session");
  // Its window gone: still listed today, but closed.
  const off = liveAgents(NOW, new Set()).find((a) => a.id === "s_launch01")!;
  assert.equal(off.live, false);
  assert.equal(off.state, "closed");
});

test("a quiet launched session is idle, and one that ended on a question is waiting", () => {
  const a = "tmux:mc-901-s_quiet001", b = "tmux:mc-902-s_asking01";
  ticket("gh#901", [seg("s_quiet001", { surface_id: a, session_ref: tx("quiet", [said(20, "Report filed.")]) })]);
  ticket("gh#902", [seg("s_asking01", { surface_id: b, session_ref: tx("asking", [said(10, "The branch is ready.\nShall I open the PR?")]) })]);
  const all = liveAgents(NOW, new Set([a, b]));
  assert.equal(all.find((x) => x.id === "s_quiet001")!.state, "idle");
  assert.equal(all.find((x) => x.id === "s_asking01")!.state, "waiting");
});

test("idle 400 minutes with its tmux session open: the segment stays open", () => {
  const surface = "tmux:mc-910-s_idleopen";
  const t = ticket("gh#910", [seg("s_idleopen", { surface_id: surface, session_ref: tx("idleopen", [said(400, "Done.")], 400) })]);
  assert.deepEqual(expireIdle([getTicket(t.id)!], 300, new Date(NOW).toISOString(), (s) => s === surface), []);
  assert.equal(getTicket(t.id)!.segments[0].ended_at, null);
});

test("the same segment with its surface gone is closed, dated to its last activity", () => {
  const t = ticket("gh#911", [seg("s_idlegone", { surface_id: "tmux:mc-911-s_idlegone", session_ref: tx("idlegone", [said(400, "Done.")], 400) })]);
  const closed = expireIdle([getTicket(t.id)!], 300, new Date(NOW).toISOString(), () => false);
  assert.equal(closed.length, 1);
  assert.equal(closed[0].ended_at, ago(400));
  assert.equal(closed[0].idle_minutes, 400);
  const g = getTicket(t.id)!.segments[0];
  assert.equal(g.ended_at, ago(400));
  assert.equal(g.stop_reason, "idle");
});

test("a segment with no surface record is closed by idle, as before; one tmux couldn't answer for is left", () => {
  const t = ticket("gh#912", [seg("s_nosurf01", { session_ref: tx("nosurf", [said(400, "Done.")], 400) })]);
  assert.equal(expireIdle([getTicket(t.id)!], 300, new Date(NOW).toISOString(), () => true).length, 1);
  const u = ticket("gh#913", [seg("s_unknown1", { surface_id: "tmux:mc-913-s_unknown1", session_ref: tx("unknown", [said(400, "Done.")], 400) })]);
  assert.equal(expireIdle([getTicket(u.id)!], 300, new Date(NOW).toISOString(), () => null).length, 0);
});

test("the repair starts a new segment from the first turn after idle closed an open window, once, and logs it", () => {
  const surface = "tmux:mc-237-s_y1ci4mt5";
  const closedAt = ago(4 * 24 * 60);
  // 237's shape: idle closed it on 24 Nov; Lannon has talked to it since, in the same window.
  const t = ticket("chain:director:mc", [seg("s_y1ci4mt5", { role: "director", chain_scope: "mc", surface_id: surface, ended_at: closedAt, stop_reason: "idle", session_id: "conv-237",
    session_ref: tx("pm237", [said(4 * 24 * 60 + 301, "Watching."), { type: "user", timestamp: ago(5), message: { content: "where are the builders?" } }, said(4, "All five are working.")]) })]);
  // A session where Claude exited: alive, but nothing said there since the close. Stays closed.
  const u = ticket("gh#920", [seg("s_exited01", { surface_id: "tmux:mc-920-s_exited01", ended_at: ago(3000), stop_reason: "idle", session_ref: tx("exited", [said(3301, "Done.")]) })]);
  // One stopped by command, not idle: never picked up.
  const v = ticket("gh#921", [seg("s_stopped1", { surface_id: "tmux:mc-921-s_stopped1", ended_at: ago(60), stop_reason: "command", session_ref: tx("stopped", [said(5, "hi")]) })]);
  const open = () => true;
  const labels: string[][] = [];
  const label = (...a: string[]) => labels.push(a);
  const r1 = reopenIdleClosed([getTicket(t.id)!, getTicket(u.id)!, getTicket(v.id)!], new Date(NOW).toISOString(), open, label);
  assert.equal(r1.length, 1);
  assert.deepEqual({ ...r1[0], segment_id: "" }, { ticket_id: t.id, segment_id: "", resumed_from: "s_y1ci4mt5", closed_at: closedAt, started_at: ago(5) });
  const [old, next] = getTicket(t.id)!.segments;
  // The old segment stays closed where idle dated it: the four days between are never billed.
  assert.equal(old.ended_at, closedAt);
  assert.equal(old.stop_reason, "idle");
  // The new one: same window, same conversation, same seat, from the first real turn after the close.
  assert.equal(next.id, r1[0].segment_id);
  assert.equal(next.started_at, ago(5));
  assert.equal(next.ended_at, null);
  assert.deepEqual([next.surface_id, next.session_id, next.session_ref, next.role, next.chain_scope], [surface, "conv-237", old.session_ref, "director", "mc"]);
  assert.deepEqual(labels, [["mc-237-s_y1ci4mt5", t.id, next.id]]);
  assert.equal(getTicket(u.id)!.segments.length, 1);
  assert.equal(getTicket(v.id)!.segments.length, 1);
  const ev = readEvents().filter((e) => e.type === "ticket.resume");
  assert.equal(ev.length, 1);
  assert.equal(ev[0].ticket_id, t.id);
  assert.equal(ev[0].data?.segment_id, next.id);
  assert.equal(ev[0].data?.resumed_from, "s_y1ci4mt5");
  assert.match(String(ev[0].data?.reason), /idle expiry closed s_y1ci4mt5 while its tmux session was open/);
  // A second beat changes nothing.
  const before = fs.readFileSync(path.join(process.env.OPS_HOME!, "tickets", `${t.id}.json`), "utf8");
  assert.deepEqual(reopenIdleClosed([getTicket(t.id)!, getTicket(u.id)!, getTicket(v.id)!], new Date(NOW).toISOString(), open, label), []);
  assert.equal(fs.readFileSync(path.join(process.env.OPS_HOME!, "tickets", `${t.id}.json`), "utf8"), before);
  assert.equal(readEvents().filter((e) => e.type === "ticket.resume").length, 1);
  // The map reads the newest segment: the live PM, counted from its new start.
  const pm = liveAgents(NOW, new Set([surface])).find((a) => a.name === "Mission Control project manager")!;
  assert.equal(pm.id, next.id);
  assert.equal(pm.live, true);
  assert.notEqual(pm.state, "closed");
});

test("the repair leaves a segment whose window or conversation a newer segment holds", () => {
  const surface = "tmux:mc-930-s_older001";
  const t = ticket("gh#930", [
    seg("s_older001", { started_at: ago(3000), surface_id: surface, ended_at: ago(2000), stop_reason: "idle", session_id: "conv-930", session_ref: tx("older", [said(5, "hi")]) }),
    seg("s_newer001", { started_at: ago(1000), surface_id: "tmux:mc-930-s_newer001", session_id: "conv-930" }),
  ]);
  assert.deepEqual(reopenIdleClosed([getTicket(t.id)!], new Date(NOW).toISOString(), () => true, () => {}), []);
});
