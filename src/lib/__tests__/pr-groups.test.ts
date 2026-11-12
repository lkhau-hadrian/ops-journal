// PRs in flight by department (#77): every PR under its ticket's department, "No ticket" last,
// and the merged count for a window matches the rows the window lists.
import assert from "node:assert/strict";
import test from "node:test";
import { NO_DEPT, NO_TICKET, deptOfPr, groupByDept, mergedIn, openPrsOf } from "../pr-groups.ts";

const depts = new Map<string, string | null>([["ENTAPPS-473", "legal"], ["ENTAPPS-558", "people-ops"], ["gh#77", "mc"], ["ENTAPPS-9", null]]);

test("a PR's department is its ticket's; no ticket and an unclaimed ticket are their own groups", () => {
  assert.equal(deptOfPr({ ticket: "ENTAPPS-473" }, depts), "legal");
  assert.equal(deptOfPr({ ticket: "gh#77" }, depts), "mc");
  assert.equal(deptOfPr({ ticket: null }, depts), NO_TICKET);
  assert.equal(deptOfPr({ ticket: "ENTAPPS-9" }, depts), NO_DEPT);
  assert.equal(deptOfPr({ ticket: "ENTAPPS-1" }, depts), NO_DEPT);
});

test("grouping by department: tab order, others after, then No department, No ticket last; each PR once", () => {
  const rows = [
    { n: 1, dept: NO_TICKET }, { n: 2, dept: "mc" }, { n: 3, dept: "legal" }, { n: 4, dept: "qm" },
    { n: 5, dept: "people-ops" }, { n: 6, dept: "legal" }, { n: 7, dept: NO_DEPT },
  ];
  const g = groupByDept(rows, ["legal", "people-ops", "mc"]);
  assert.deepEqual(g.map((x) => x.dept), ["legal", "people-ops", "mc", "qm", NO_DEPT, NO_TICKET]);
  assert.deepEqual(g[0].rows.map((r) => r.n), [3, 6]);
  assert.equal(g.reduce((s, x) => s + x.rows.length, 0), rows.length);
});

test("merged in a window: 7 days is inside 30, open and closed PRs never count", () => {
  const now = Date.parse("2026-11-12T12:00:00Z");
  const prs = [
    { n: 1, state: "merged", merged: "2026-11-11T12:00:00Z" },
    { n: 2, state: "merged", merged: "2026-11-01T12:00:00Z" },
    { n: 3, state: "merged", merged: "2026-10-01T12:00:00Z" },
    { n: 4, state: "open", merged: null },
    { n: 5, state: "closed", merged: null },
  ];
  assert.deepEqual(mergedIn(prs, 7, now).map((p) => p.n), [1]);
  assert.deepEqual(mergedIn(prs, 30, now).map((p) => p.n), [1, 2]);
});

test("a ticket's open PRs: by its key or a sub-task's, in the ticket or the branch", () => {
  const prs = [
    { n: 1, state: "open", ticket: "ENTAPPS-475", branch: "agent/entapps-407" },
    { n: 2, state: "open", ticket: null, branch: "agent/entapps-408-fix" },
    { n: 3, state: "merged", ticket: "ENTAPPS-475", branch: "agent/entapps-475" },
    { n: 4, state: "open", ticket: "ENTAPPS-1", branch: "main-fix" },
  ];
  assert.deepEqual(openPrsOf(prs, ["ENTAPPS-407"]).map((p) => p.n), [1]);
  assert.deepEqual(openPrsOf(prs, ["entapps-475", "ENTAPPS-408"]).map((p) => p.n), [1, 2]);
});
