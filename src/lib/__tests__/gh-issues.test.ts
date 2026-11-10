// Mission Control's own GitHub issues become leaves: gh's JSON in, one leaf per issue, oldest first.
import assert from "node:assert/strict";
import test from "node:test";
import { parseIssues } from "../gh-issues.ts";

test("gh's issue list becomes leaves, oldest first, with labels, assignee and milestone", () => {
  const raw = JSON.stringify([
    { number: 77, title: "PRs in flight", url: "https://github.com/x/y/issues/77", labels: [{ name: "enhancement" }], assignees: [], milestone: null, createdAt: "2026-11-08T10:00:00Z", updatedAt: "2026-11-08T10:00:00Z" },
    { number: 72, title: "Department switcher", url: "https://github.com/x/y/issues/72", labels: [], assignees: [{ login: "lkhau-hadrian" }], milestone: { title: "V2" }, createdAt: "2026-11-08T09:00:00Z", updatedAt: "2026-11-08T11:00:00Z" },
  ]);
  const l = parseIssues(raw);
  assert.deepEqual(l.map((i) => i.number), [72, 77]);
  assert.equal(l[0].assignee, "lkhau-hadrian");
  assert.equal(l[0].milestone, "V2");
  assert.deepEqual(l[1].labels, ["enhancement"]);
  assert.equal(l[1].assignee, "");
  assert.equal(l[1].parent, null);
});
