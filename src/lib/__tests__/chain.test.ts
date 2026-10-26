// The reporting chain: managers report to directors, directors to the VP, on a cadence;
// a live agent is asked (once a cadence), a level with no window is rolled up from below.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

process.env.OPS_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-chain-"));
const { dueFor, readReport, rollup, validate, writeReport } = await import("../chain.ts");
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
  assert.match(told[0], /ops report manager ENTAPPS-2 --json/);
  assert.equal(readReport("director", "legal")!.health, "blocked");
  assert.equal(readReport("vp", "all")!.blocked[0].on, "Sean");
  // Next beat, ten minutes on: not asked again, nothing below changed, nothing re-rolled.
  const b = beatChain(io(later(11), { "manager:ENTAPPS-2": "wezterm:2" }), "ops");
  assert.deepEqual(b, { asked: [], rolled: [] });
  assert.equal(told.length, 1);
  // A live director is asked, not written for, when a manager below it reports.
  writeReport(mgr("ENTAPPS-2", { at: later(12) }));
  const c = beatChain(io(later(13), { "director:legal": "wezterm:5" }), "ops");
  assert.deepEqual(c.asked, ["director legal"]);
  assert.match(told.at(-1)!, /a manager below you reported/);
  assert.equal(readReport("director", "legal")!.at, later(1));
});
