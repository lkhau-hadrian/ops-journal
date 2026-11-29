// PMs know each other's plans (gh#259): every live roadmap, each row as it stands today; a PM's
// lines leave its own epic out and say who holds each hot file and who waits.
import assert from "node:assert/strict";
import test from "node:test";
import { peerPlans, peersText } from "../peers.ts";
import type { Kept, Roadmap, RoadmapRow } from "../roadmap.ts";

const row = (key: string, start: string, end: string, after: string[] = []): RoadmapRow => ({ key, after, start, end, why: "" });
const map = (epic: string, status: Roadmap["status"], rows: RoadmapRow[], approved: number | null = null): Roadmap => ({ epic, dept: "legal", revision: 2, status, written: "2026-11-20T00:00:00Z", summary: "", window: { start: null, due: null, from: "jira" }, wip: 2, rows, dropped: [], approved: approved ? { at: "x", revision: approved, words: "go" } : null, changes: [] });
const MAPS: Record<string, Roadmap> = {
  "ENTAPPS-292": map("ENTAPPS-292", "approved", [row("ENTAPPS-310", "2026-11-20", "2026-11-26"), row("ENTAPPS-311", "2026-11-25", "2026-12-04"), row("ENTAPPS-312", "2026-12-07", "2026-12-11", ["ENTAPPS-311"]), row("ENTAPPS-313", "2026-12-14", "2026-12-18")], 2),
  "ENTAPPS-313": map("ENTAPPS-313", "proposed", [row("ENTAPPS-401", "2026-12-07", "2026-12-11")], 1),
  "ENTAPPS-702": map("ENTAPPS-702", "drafting", [row("ENTAPPS-703", "2026-12-01", "2026-12-04")]),
};
const reads = { keys: () => Object.keys(MAPS), read: (e: string) => MAPS[e] ?? null, kept: (e: string): Kept => (e === "ENTAPPS-292" ? { "ENTAPPS-310": { title: "Intake", start: "2026-11-20", end: "2026-11-26", seen: "x" } } : {}) };

test("every live roadmap, each row done, now, next or later; a draft isn't a plan yet", () => {
  const p = peerPlans(reads, "2026-11-30");
  assert.deepEqual(p.map((x) => x.epic), ["ENTAPPS-292", "ENTAPPS-313"]);
  assert.deepEqual(p[0].rows.map((r) => [r.key, r.now]), [["ENTAPPS-310", "done"], ["ENTAPPS-311", "now"], ["ENTAPPS-312", "next"], ["ENTAPPS-313", "later"]]);
  assert.deepEqual([p[1].status, p[1].approved, p[1].rows[0].now], ["proposed", 1, "next"]);
});

test("a PM's lines: the others' current steps, not its own, and who holds each hot file and who waits", () => {
  const L = peersText(peerPlans(reads, "2026-11-30"), [{ file: "v2/src/components/flow-map.tsx", key: "gh#901", step: "S1", since: "x" }], [{ file: "v2/src/components/flow-map.tsx", key: "gh#902", step: "S1", heldBy: { key: "gh#901", step: "S1" }, since: "y" }], "ENTAPPS-313");
  assert.deepEqual(L, [
    "- ENTAPPS-292 (legal), r2 approved: now ENTAPPS-311 (to 2026-12-04); next ENTAPPS-312 from 2026-12-07",
    "",
    "Hot files (one ticket builds on each at a time; `ops hot` for the board):",
    "- flow-map.tsx: held by gh#901 S1; waiting: gh#902 S1",
  ]);
  assert.deepEqual(peersText([], [], []), ["(No other project has a roadmap yet.)", "", "Hot files (one ticket builds on each at a time; `ops hot` for the board):", "- all free"]);
  assert.match(peersText(peerPlans(reads, "2026-11-30"), [], [], "ENTAPPS-292")[0], /^- ENTAPPS-313 \(legal\), r2 proposed, r1 approved: nothing in flight; next ENTAPPS-401 from 2026-12-07$/);
});
