// PRs in flight: each PR is tied to its ticket and says who it waits on, from gh's facts alone.
import assert from "node:assert/strict";
import test from "node:test";
import { LOC_BUDGET, parsePrs, sizeOf, ticketOf, waitsOf } from "../prs.ts";

test("a PR's ticket: the Jira key in its title, else its branch; on this repo, its issue number", () => {
  assert.equal(ticketOf("[ENTAPPS-475] LMS sign-in: log why", "agent/entapps-407", false), "ENTAPPS-475");
  assert.equal(ticketOf("Okta group rule", "agent/entapps-199-people-ops-l", false), "ENTAPPS-199");
  assert.equal(ticketOf("V2 app", "feat/v2-gantt-69", true), "gh#69");
  assert.equal(ticketOf("Department switcher", "issue/72-v2-top-bar", true), "gh#72");
  assert.equal(ticketOf("litt pm group", "feat/litt-pm-group", false), null);
});

const base = { state: "open" as const, draft: false, ci: "success" as const, failing: [], review: null, reviewer: null, conflict: false, base: "main" };

test("who a PR waits on: the agent while it's not ready, CI while checks run, Lannon once it's green", () => {
  assert.equal(waitsOf({ ...base, draft: true }).on, "agent");
  assert.equal(waitsOf({ ...base, conflict: true }).on, "agent");
  assert.match(waitsOf({ ...base, ci: "failure", failing: ["build"] }).why, /Checks failing: build/);
  assert.match(waitsOf({ ...base, review: "changes", reviewer: "coderabbitai" }).why, /coderabbitai/);
  assert.equal(waitsOf({ ...base, ci: "pending" }).on, "ci");
  assert.match(waitsOf({ ...base, base: "agent/entapps-406" }).why, /Stacked on agent\/entapps-406/);
  assert.deepEqual(waitsOf({ ...base, review: "approved" }), { on: "you", why: "Approved, checks green: ready to merge" });
  assert.equal(waitsOf({ ...base, state: "merged" }).on, null);
});

test("gh's JSON: checks roll up to one state, the reviewer who asked for changes is named", () => {
  const [p] = parsePrs(JSON.stringify([{
    number: 64, title: "[ENTAPPS-475] LMS sign-in", url: "u", headRefName: "agent/entapps-407", baseRefName: "main", isDraft: false, state: "OPEN",
    reviewDecision: "CHANGES_REQUESTED", mergeable: "MERGEABLE", createdAt: "2026-11-05T10:00:00Z", updatedAt: "2026-11-06T10:00:00Z", mergedAt: null,
    statusCheckRollup: [{ name: "test", conclusion: "SUCCESS" }, { name: "build", conclusion: "SUCCESS" }],
    latestReviews: [{ author: { login: "coderabbitai" }, state: "CHANGES_REQUESTED" }],
  }]), "Hadrian-MTV/lms-training-dashboard", false);
  assert.equal(p.ci, "success");
  assert.equal(p.review, "changes");
  assert.equal(p.reviewer, "coderabbitai");
  assert.equal(p.ticket, "ENTAPPS-475");
  assert.equal(p.title, "LMS sign-in");
  assert.equal(p.waits.on, "agent");
});

test("a PR's size against the 600-line budget leaves lockfiles, build output and generated code out", () => {
  const s = sizeOf([
    { path: "src/web/auth.ts", additions: 119, deletions: 52 },
    { path: "package-lock.json", additions: 4000, deletions: 900 },
    { path: "proto/gen/api.pb.go", additions: 2000, deletions: 0 },
    { path: "docs/pr-assets/after.png", additions: 0, deletions: 0 },
  ]);
  assert.deepEqual(s, { add: 119, del: 52, files: 4, generated: 2, over: false });
  assert.equal(sizeOf([{ path: "src/a.ts", additions: LOC_BUDGET + 1, deletions: 0 }]).over, true);
  assert.equal(sizeOf([{ path: "src/a.ts", additions: 10, deletions: LOC_BUDGET + 1 }]).over, true);
});

test("a pure rename costs nothing: gh lists the new path with no lines (Trailboss read 547 renames as about 2,000)", () => {
  const renames = Array.from({ length: 547 }, (_, k) => ({ path: `src/moved/f${k}.ts`, additions: 0, deletions: 0 }));
  assert.deepEqual(sizeOf([...renames, { path: "src/index.ts", additions: 4, deletions: 4 }]), { add: 4, del: 4, files: 548, generated: 0, over: false });
});
