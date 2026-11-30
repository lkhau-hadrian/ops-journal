// gh#400 FLOOR-8: the one start with a fake world. A lead already open comes forward and nothing is
// posted or logged; a dry start builds and posts nothing; a ticket in no project tells no PM; and the
// claims file: next, a refusal naming the holder, and the release a merge makes. Scratch ~/.ops.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

process.env.OPS_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-lead-start-lib-"));
const { startTaskLead, checkinOpen, checkinAnswered, leadsOn } = await import("../lead-start.ts");
const { claim, claimNext, nextFree, readClaims, releaseMerged, held, ClaimRefused } = await import("../claims.ts");
const { unread } = await import("../inbox.ts");
const { readCrew } = await import("../crew.ts");
const { createTicket, saveTicket } = await import("../store.ts");
import type { LeadStartIo } from "../lead-start.ts";

/** A fake world: records what it opened, focused and rang. */
function world(o: { epic?: string | null; live?: boolean } = {}) {
  const seen = { opened: 0, focused: [] as string[], rang: [] as string[] };
  const io: LeadStartIo = {
    now: () => "2026-11-30T18:45:00.000Z",
    ticket: () => ({ id: "042", home: "/repo" }),
    epic: () => (o.epic === undefined ? "ENTAPPS-292" : o.epic),
    live: () => (o.live ? { segment: "s_live", surface: "wezterm:7" } : null),
    focus: (s) => { seen.focused.push(s); },
    brief: (s) => `brief for ${s.key} by ${s.by}`,
    firstLine: () => "Build the requests list",
    open: () => { seen.opened++; return { surface: "wezterm:9", segment: null, pane: "9", file: "/briefs/x.md" }; },
    ring: (seat) => { seen.rang.push(seat); },
  };
  return { io, seen };
}

test("a fresh start opens one window, posts one check-in to the PM and rings it, and logs who and why", async () => {
  const { io, seen } = world();
  const r = await startTaskLead("ENTAPPS-320", { by: "floor" }, io);
  assert.equal(seen.opened, 1);
  assert.deepEqual(seen.rang, ["pm.ENTAPPS-292"]);
  assert.equal(r.words, "Lannon pressed Start on the floor");
  assert.deepEqual(r.row, { role: "manager", jira_key: "ENTAPPS-320", jira_subtask: null, seat: "ENTAPPS-320.task-lead" });
  const box = unread("pm.ENTAPPS-292");
  assert.equal(box.length, 1);
  assert.match(box[0].text, /^\[From Mission Control · not Lannon\] ENTAPPS-320's task lead started \(by Lannon, from the floor's Start\): Build the requests list/);
  const c = readCrew("ENTAPPS-320");
  assert.deepEqual([c.leadStart?.by, c.leadStart?.epic, !!c.leadStart?.checkin], ["floor", "ENTAPPS-292", true]);
  assert.match(c.log.at(-1)!.text, /^ENTAPPS-320's task lead started \(by Lannon, from the floor's Start\)/);
  // The PM's first answer needs no --because; then it's closed.
  assert.equal(checkinOpen("ENTAPPS-320"), true);
  checkinAnswered("ENTAPPS-320", "2026-11-30T18:50:00.000Z");
  assert.equal(checkinOpen("ENTAPPS-320"), false);
});

test("a lead already open comes forward: no window, no check-in, no log line", async () => {
  const { io, seen } = world({ live: true });
  const before = readCrew("ENTAPPS-320").log.length, inbox = unread("pm.ENTAPPS-292").length;
  const r = await startTaskLead("ENTAPPS-320", { by: "workshop", words: "again" }, io);
  assert.equal(r.already_open, true);
  assert.deepEqual([seen.opened, seen.focused], [0, ["wezterm:7"]]);
  assert.equal(unread("pm.ENTAPPS-292").length, inbox);
  assert.equal(readCrew("ENTAPPS-320").log.length, before);
});

test("a dry start builds the seat and the brief, and opens, posts and logs nothing", async () => {
  const { io, seen } = world();
  const r = await startTaskLead("ENTAPPS-330", { by: "terminal" }, io, { dry: true });
  assert.deepEqual([r.dry, r.brief, seen.opened, r.checkin], [true, "brief for ENTAPPS-330 by terminal", 0, null]);
  assert.equal(readCrew("ENTAPPS-330").leadStart, undefined);
});

test("a ticket in no project starts the same, and tells no project manager", async () => {
  const { io, seen } = world({ epic: null });
  const r = await startTaskLead("ENTAPPS-340", { by: "pm", words: "go" }, io);
  assert.deepEqual([seen.opened, seen.rang, r.checkin], [1, [], null]);
  assert.match(readCrew("ENTAPPS-340").log.at(-1)!.text, /sits in no project, so no project manager was told/);
});

test("claims: the next number above every one ever claimed, a held value refused naming its holder, and released by a merge", () => {
  const at = "2026-11-30T18:00:00.000Z";
  claim("ENTAPPS-292", { kind: "migration", value: "00031", key: "ENTAPPS-301" }, at);
  claim("ENTAPPS-292", { kind: "migration", value: "00032", key: "ENTAPPS-313", ref: "#212" }, at);
  assert.equal(nextFree("ENTAPPS-292"), "00033");
  assert.throws(() => claim("ENTAPPS-292", { kind: "migration", value: "00032", key: "ENTAPPS-320" }, at), (e: Error) => e instanceof ClaimRefused && /held by ENTAPPS-313 \(#212\)/.test(e.message));
  assert.equal(claim("ENTAPPS-292", { kind: "migration", value: "32", key: "ENTAPPS-313" }, at).fresh, false, "the holder's own claim again is the one it has");
  assert.equal(claimNext("ENTAPPS-292", "ENTAPPS-320", at).value, "00033");
  // A merge: ENTAPPS-301's sub-task key, and PR #212.
  const r = releaseMerged([{ key: "ENTAPPS-301" }, { key: "ENTAPPS-999", pr: 212 }], "2026-12-01T18:00:00.000Z");
  assert.deepEqual(r.map((x) => x.value).sort(), ["00031", "00032"]);
  assert.deepEqual(held(readClaims("ENTAPPS-292")).map((x) => x.value), ["00033"]);
  assert.equal(nextFree("ENTAPPS-292"), "00034", "released numbers still count");
  assert.equal(claim("ENTAPPS-292", { kind: "migration", value: "00032", key: "ENTAPPS-320" }, at).fresh, true, "a released value can be claimed again");
});

test("leadsOn: every lead on the epic's tickets, however it started, live first, with its claims", () => {
  const t = createTicket({ title: "Leads", aliases: ["ENTAPPS-320"] });
  const seg = (id: string, key: string, started: string, ended: string | null, surface: string | null) => ({ id, started_at: started, ended_at: ended, session_id: id, term_id: null, surface_id: surface, session_ref: null, cwd: "/r", git_branch: null, git_start_sha: null, git_end_sha: null, commits: [], usage: null, stop_reason: null, role: "manager" as const, jira_key: key });
  t.segments = [seg("s_a", "ENTAPPS-320", "2026-11-30T10:00:00Z", "2026-11-30T11:00:00Z", null), seg("s_b", "ENTAPPS-320", "2026-11-30T12:00:00Z", null, "wezterm:3"), seg("s_c", "ENTAPPS-313", "2026-11-30T09:00:00Z", "2026-11-30T09:30:00Z", null), seg("s_d", "ENTAPPS-777", "2026-11-30T09:00:00Z", null, null)];
  saveTicket(t);
  const l = leadsOn(["ENTAPPS-320", "ENTAPPS-313"], new Set(["wezterm:3"]), readClaims("ENTAPPS-292"));
  assert.deepEqual(l.map((x) => [x.key, x.state, x.segment, x.by]), [["ENTAPPS-320", "live", "s_b", "floor"], ["ENTAPPS-313", "closed", "s_c", null]]);
  assert.deepEqual(l[0].claims.map((x) => x.value).sort(), ["00032", "00033"]);
});
