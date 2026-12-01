// The reporting chain: managers report to directors, directors to the VP, on a cadence;
// a live agent is asked (once a cadence), a level with no window is rolled up from below.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

process.env.OPS_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-chain-"));
const { CADENCE_MS, directorChildren, dueFor, readReport, rollup, validate, writeReport } = await import("../chain.ts");
const { beatChain } = await import("../chain-beat.ts");
import type { Report } from "../chain.ts";

const T0 = "2026-10-21T10:00:00.000Z";
const later = (min: number) => new Date(Date.parse(T0) + min * 60_000).toISOString();
const mgr = (scope: string, over: Partial<Report> = {}): Report => ({
  level: "manager", scope, at: T0, by: "agent", health: "on-track", headline: `${scope} fine`,
  moved: [], next: [], blocked: [], needsLannon: [], ...over,
});

test("dueFor: missing, changed below, stale past cadence, else nothing", () => {
  assert.equal(dueFor(null, null), "missing");
  const r = mgr("ENTAPPS-1");
  assert.equal(dueFor(r, later(5), later(10)), "changed");
  assert.equal(dueFor(r, null, later(61)), "stale");
  assert.equal(dueFor(r, null, later(30)), null);
  assert.equal(dueFor({ ...r, level: "director" }, null, later(90)), null);
});

test("validate names what's missing", () => {
  assert.deepEqual(validate(mgr("X")), []);
  assert.equal(validate({ health: "on-track" }).length, 1);
  assert.ok(validate({ headline: "x", health: "fine" as never })[0].includes("health"));
  assert.ok(validate({ headline: "x", health: "blocked", blocked: [{ what: "a" } as never] })[0].includes("blocked"));
});

test("rollup: worst open health, counts, sources named, soonest due", () => {
  const r = rollup("director", "legal", [
    mgr("ENTAPPS-1", { health: "blocked", blocked: [{ what: "sign-off", on: "Christen" }], due: "2026-11-01" }),
    mgr("ENTAPPS-2", { health: "at-risk", needsLannon: ["pick a vendor"], due: "2026-10-25" }),
    mgr("ENTAPPS-3", { health: "done" }),
  ], T0);
  assert.equal(r.health, "blocked");
  assert.equal(r.by, "rollup");
  assert.equal(r.headline, "3 tickets reporting: 1 blocked, 1 at risk, 1 done.");
  assert.deepEqual(r.blocked, [{ what: "ENTAPPS-1: sign-off", on: "Christen" }]);
  assert.deepEqual(r.needsLannon, ["ENTAPPS-2: pick a vendor"]);
  assert.equal(r.due, "2026-10-25");
  assert.equal(rollup("vp", "all", [], T0).headline, "Nothing to report yet: no departments have reported.");
});

test("beatChain: asks live agents once a cadence, rolls up levels with no window", () => {
  writeReport(mgr("ENTAPPS-1", { health: "blocked", blocked: [{ what: "x", on: "Sean" }] }));
  const told: string[] = [];
  const asked = new Map<string, string>();
  const io = (at: string, windows: Record<string, string>) => ({
    deptKeys: (d: string) => (d === "legal" ? ["ENTAPPS-1", "ENTAPPS-2"] : []),
    window: (level: string, scope: string) => windows[`${level}:${scope}`] ?? null,
    tell: (s: string, text: string) => { told.push(`${s} ${text}`); return true; },
    asked, at,
  });
  // ENTAPPS-2's manager is live with no report; no director or VP window: both rolled up.
  const a = beatChain(io(later(1), { "manager:ENTAPPS-2": "wezterm:2" }), "ops");
  assert.deepEqual(a.asked, ["manager ENTAPPS-2"]);
  assert.ok(a.rolled.includes("director legal") && a.rolled.includes("vp"));
  assert.match(told[0], /Your task lead report is due.*ops report task-lead ENTAPPS-2 --json/);
  assert.equal(readReport("director", "legal")!.health, "blocked");
  assert.equal(readReport("vp", "all")!.blocked[0].on, "Sean");
  // Next beat, ten minutes on: not asked again, nothing below changed, nothing re-rolled.
  const b = beatChain(io(later(11), { "manager:ENTAPPS-2": "wezterm:2" }), "ops");
  assert.deepEqual(b, { asked: [], rolled: [], nudged: [] });
  assert.equal(told.length, 1);
  // A live director is asked, not written for, when a manager below it reports.
  writeReport(mgr("ENTAPPS-2", { at: later(12) }));
  const c = beatChain(io(later(13), { "director:legal": "wezterm:5" }), "ops");
  assert.deepEqual(c.asked, ["director legal"]);
  assert.match(told.at(-1)!, /a task lead below you reported/);
  assert.equal(readReport("director", "legal")!.at, later(1));
});

// ── the project manager level: one per epic, only when Lannon opened it ─────────────────
test("a director rolls up each live project manager's report in place of its tickets', and every other ticket's own; each ticket once", () => {
  const epicOf = (k: string) => (k === "ENTAPPS-1" || k === "ENTAPPS-2" ? "ENTAPPS-292" : null);
  const m1 = mgr("ENTAPPS-1"), m2 = mgr("ENTAPPS-2", { health: "at-risk" }), m3 = mgr("ENTAPPS-3");
  const pm: Report = { ...mgr("ENTAPPS-292", { health: "blocked", blocked: [{ what: "#84's base", on: "Lannon" }] }), level: "pm" };
  // The PM has a session: its report stands for 1 and 2; 3 has no project and speaks for itself.
  const live = directorChildren([m1, m2, m3], [pm], epicOf, () => true);
  assert.deepEqual(live.map((r) => r.scope), ["ENTAPPS-292", "ENTAPPS-3"]);
  const r = rollup("director", "legal", live, T0);
  assert.equal(r.headline, "1 project and 1 ticket reporting: 1 blocked, 1 on track.");
  assert.deepEqual(r.blocked, [{ what: "ENTAPPS-292: #84's base", on: "Lannon" }]);
  // No PM session: its slot's old report is ignored and every ticket reports straight to the director.
  const off = directorChildren([m1, m2, m3], [pm], epicOf, () => false);
  assert.deepEqual(off.map((r) => r.scope), ["ENTAPPS-1", "ENTAPPS-2", "ENTAPPS-3"]);
  assert.equal(rollup("director", "legal", off, T0).headline, "3 tickets reporting: 1 at risk, 2 on track.");
  assert.equal(CADENCE_MS.pm, 90 * 60_000);
});

test("beatChain: a live project manager is asked when a task lead in its project reports; the director then counts the project once", () => {
  const told: string[] = [];
  const asked = new Map<string, string>();
  const epicOf = (k: string) => (k === "ENTAPPS-7" || k === "ENTAPPS-8" ? "ENTAPPS-500" : null);
  const io = (at: string, windows: Record<string, string>) => ({
    deptKeys: (d: string) => (d === "people-ops" ? ["ENTAPPS-7", "ENTAPPS-8"] : []), epicOf,
    window: (level: string, scope: string) => windows[`${level}:${scope}`] ?? null,
    tell: (s: string, text: string) => { told.push(`${s} ${text}`); return true; },
    asked, at,
  });
  const win = { "manager:ENTAPPS-7": "wezterm:7", "pm:ENTAPPS-500": "wezterm:500" };
  // Hours after the test above (which rolled every director up once): the manager and the PM
  // are both asked (no reports yet); the director (no window) is rolled up again, still empty.
  const a = beatChain(io(later(200), win), "ops");
  assert.ok(a.asked.includes("manager ENTAPPS-7") && a.asked.includes("pm ENTAPPS-500"), a.asked.join());
  assert.match(told.find((t) => t.startsWith("wezterm:500"))!, /Your project manager report is due \(you haven't reported yet\).*ops report pm ENTAPPS-500 --json/);
  assert.ok(a.rolled.includes("director people-ops"));
  // The PM reports, then its task lead does: a cadence on, the PM is asked because of the task lead,
  // and the director's roll-up is the project's report, not the ticket's as well.
  writeReport({ ...mgr("ENTAPPS-500", { at: later(201), headline: "MVP on course" }), level: "pm" });
  writeReport(mgr("ENTAPPS-7", { at: later(205), health: "at-risk" }));
  const b = beatChain(io(later(295), win), "ops");
  assert.ok(b.asked.includes("pm ENTAPPS-500"));
  assert.match(told.find((t) => t.startsWith("wezterm:500") && /in your project reported/.test(t))!, /a task lead in your project reported/);
  const dir = readReport("director", "people-ops")!;
  assert.equal(dir.by, "rollup");
  assert.deepEqual(dir.children!.map((c) => c.scope), ["ENTAPPS-500"]);
  assert.equal(dir.headline, "1 project reporting: 1 on track.");
  // The PM's window closes: next cadence the ticket reports straight to the director again.
  const c = beatChain(io(later(440), { "manager:ENTAPPS-7": "wezterm:7" }), "ops");
  assert.ok(!c.asked.some((x) => x.startsWith("pm")));
  assert.deepEqual(readReport("director", "people-ops")!.children!.map((c) => c.scope), ["ENTAPPS-7"]);
});

// ── hidden branches: a department Lannon hid is left out of the VP's report ─────────────
test("beatChain: a hidden department still has its director rolled up, but the VP's report leaves it out", () => {
  const io = (at: string, hidden: string[]) => ({
    deptKeys: (d: string) => (d === "legal" ? ["LEG-1"] : d === "qm" ? ["QM-1"] : []),
    depts: ["legal", "qm"], hidden,
    window: () => null, tell: () => true, asked: new Map<string, string>(), at,
  });
  writeReport(mgr("LEG-1", { at: later(500) }));
  writeReport(mgr("QM-1", { at: later(500), health: "blocked", blocked: [{ what: "audit", on: "QM" }] }));
  beatChain(io(later(501), ["qm"]), "ops");
  assert.equal(readReport("director", "qm")!.health, "blocked", "the hidden director keeps its own report");
  const vp = readReport("vp", "all")!;
  const under = vp.children!.map((c) => c.scope);
  assert.ok(under.includes("legal") && !under.includes("qm"), `the VP covers legal, not qm: ${under}`);
  assert.ok(!vp.blocked.some((b) => b.what === "audit"), "QM's block doesn't reach the VP while it's hidden");
});

test("a PM's report ask carries the other PMs' plans and the hot files (gh#259); a task lead's doesn't", () => {
  const told: string[] = [], seen: string[] = [];
  const io = {
    deptKeys: (d: string) => (d === "people-ops" ? ["ENTAPPS-9"] : []), epicOf: (k: string) => (k === "ENTAPPS-9" ? "ENTAPPS-600" : null),
    window: (level: string, scope: string) => ({ "pm:ENTAPPS-600": "wezterm:600", "manager:ENTAPPS-9": "wezterm:9" } as Record<string, string>)[`${level}:${scope}`] ?? null,
    tell: (s: string, text: string) => { told.push(`${s} ${text}`); return true; },
    peers: (epic: string) => { seen.push(epic); return "- ENTAPPS-292 (legal), r2 approved: now ENTAPPS-311\n- flow-map.tsx: held by gh#901 S1"; },
    asked: new Map<string, string>(), at: later(400),
  };
  const r = beatChain(io, "ops");
  assert.ok(r.asked.includes("pm ENTAPPS-600"), r.asked.join());
  const pm = told.find((t) => t.startsWith("wezterm:600"))!, tl = told.find((t) => t.startsWith("wezterm:9"))!;
  assert.match(pm, /\n\nThe other project managers' plans now:\n- ENTAPPS-292 \(legal\), r2 approved: now ENTAPPS-311\n- flow-map\.tsx: held by gh#901 S1$/);
  assert.doesNotMatch(tl, /other project managers/);
  assert.deepEqual(seen, ["ENTAPPS-600"], "its own epic, so the lines leave it out");
});
