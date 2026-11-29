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
  assert.deepEqual(l.map((i) => i.big), [false, false]);
});

test("gh#220: an issue with a Build in pieces heading, or the plan label, is big; its body isn't kept", () => {
  const at = { createdAt: "2026-11-28T10:00:00Z", updatedAt: "2026-11-28T10:00:00Z" };
  const raw = JSON.stringify([
    { number: 1, title: "Big", url: "u", body: "## Why\n…\n## Build in pieces\nThis is big.", labels: [], ...at },
    { number: 2, title: "Labelled", url: "u", body: "Small.", labels: [{ name: "plan" }], ...at },
    { number: 3, title: "Small", url: "u", body: "Fix a word.", labels: [], ...at },
  ]);
  const l = parseIssues(raw);
  assert.deepEqual(l.map((i) => i.big), [true, true, false]);
  assert.ok(l.every((i) => !("body" in i)));
});

test("a sub-issue carries its parent, an epic its sub-issue counts (gh#248)", () => {
  const raw = JSON.stringify([
    { number: 191, title: "Epic", url: "u", createdAt: "", updatedAt: "", parent: null, subIssuesSummary: { completed: 1, total: 4, percentCompleted: 25 } },
    { number: 219, title: "Piece", url: "u", createdAt: "", updatedAt: "", parent: { number: 191, title: "Epic" }, subIssuesSummary: { completed: 0, total: 0 } },
  ]);
  const [epic, sub] = parseIssues(raw);
  assert.deepEqual(epic.subs, { done: 1, total: 4 });
  assert.equal(sub.parent, 191);
  assert.deepEqual(sub.subs, { done: 0, total: 0 });
});
