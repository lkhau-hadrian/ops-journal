// ops coderabbit (gh#398): seeded CodeRabbit comments grouped into rules with their counts, the checklist written,
// a relearn reading only new PRs, the beat relearning after a merge, the briefs carrying it, and approve refused until each line is marked.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-coderabbit-"));
process.env.OPS_HOME = HOME;
const cr = await import("../coderabbit.ts");
const { checklistBlock, reviewerBriefLoop } = await import("../../cli/briefs.ts");
const { hand, done, review } = await import("../loop-cli.ts");
const { newLoop } = await import("../build-loop.ts");
const REPO = "Hadrian-MTV/litt";

// CodeRabbit's three shapes: today's marker line, the older underscored one, and an outside-diff item in a review body.
const now_ = (sev: string, cat: string, title: string, text = "Why it matters.") => `<!-- coderabbit-ai-generated:v1 -->\n\n**<picture><img src="x.svg"></picture> ${sev}** · **${cat}** · **Quick win**\n\n**${title}**\n\n${text}\n\n<details><summary>Prompt</summary>ignore this</details>`;
const old_ = (cat: string, title: string) => `_🔒 ${cat}_ | _🟠 Major_ | _⚡ Quick win_\n\n**${title}**\n\nBody.`;
const outside = (file: string, title: string) => `**Actionable comments posted: 1**\n\n> **⚠️ Outside diff range comments (1)**\n> <details><summary>Major · ${title}</summary><blockquote>\n> \`${file}:904\`\n> **<picture><img src="m.svg"></picture> Major** · **Data Integrity & Integration** · **Heavy lift**\n> \n> **${title}**\n> \n> Two runs can claim the same row.\n> </blockquote></details>`;
const bot = { login: "coderabbitai[bot]" }, me = { login: "lkhau-hadrian" };
const c = (pr: number, body: string, o: Record<string, unknown> = {}) => ({ user: bot, pull_request_url: `https://api.github.com/repos/${REPO}/pulls/${pr}`, path: "backend/api/x.go", body, ...o });

const merged = [
  { number: 11, merged_at: "2026-11-01T00:00:00Z" }, { number: 12, merged_at: "2026-11-02T00:00:00Z" },
  { number: 13, merged_at: "2026-11-03T00:00:00Z" }, { number: 14, merged_at: "2026-11-04T00:00:00Z" },
  { number: 15, merged_at: null }, // closed without a merge: its findings never count
];
const inline = [
  c(11, now_("Major", "Data Integrity & Integration", "Make the retry claim atomic in the database.")),
  c(12, now_("Major", "Functional Correctness", "Serialize `/process` admission so only one run starts.")),
  c(13, old_("Stability & Availability", "Fix the data race on `outcomes`.")),
  c(11, now_("Minor", "Functional Correctness", "Do not swallow linter failures.")),
  c(14, now_("Major", "Functional Correctness", "Surface a failed decision write instead of ignoring it.")),
  c(12, now_("Major", "Security & Privacy", "Sensitive Data Exposure", "The audit log writes document text.")),
  c(13, now_("Major", "Security & Privacy", "Sensitive Data Exposure", "The token reaches the logs.")),
  c(14, now_("Minor", "Functional Correctness", "Wait for Stage 1 instead of sleeping."), { path: "backend/api/x_test.go" }),
  c(13, now_("Trivial", "Maintainability & Code Quality", "Specify a language for the fenced block."), { path: "docs/adr.md" }), // one PR only: no rule
  c(15, now_("Major", "Functional Correctness", "Make invoice dedupe atomic.")), // unmerged
  c(12, "Thanks for the fix!", { in_reply_to_id: 1 }), // a reply
  { ...c(14, now_("Major", "Functional Correctness", "Make the lock atomic.")), user: me }, // not CodeRabbit
  c(12, now_("Major", "Functional Correctness", "Use the notice date for the deadline only.")), // one-off
];
const reviews: Record<number, unknown[]> = {
  11: [{ user: bot, body: outside("backend/internal/api/clausereview.go", "Make the retry claim atomic in the database.") }], // re-raised on 11: counts once
  12: [{ user: me, body: "LGTM" }], 13: [], 14: [{ user: bot, body: outside("backend/ingest/pipeline.go", "Lock the request tables before planning the reset.") }],
};

/** A fake gh: GETs read from the seeds above; every route asked is kept. */
function fakeGh(prs = merged) {
  const asked: string[] = [];
  const gh: import("../coderabbit.ts").Gh = async (route) => {
    asked.push(route);
    if (/\/pulls\?state=closed/.test(route)) return prs;
    if (/\/pulls\/comments/.test(route)) return inline;
    const m = route.match(/\/pulls\/(\d+)\/reviews/);
    if (m) return reviews[Number(m[1])] ?? [];
    throw new Error(`unexpected ${route}`);
  };
  return { gh, asked };
}

test("findingsIn: today's marker, the older one, and a review body's outside-diff item, each with its title, severity and file", () => {
  assert.deepEqual(cr.findingsIn(inline[0].body, 11, "a.go").map((f) => [f.title, f.severity, f.category]), [["Make the retry claim atomic in the database.", "Major", "Data Integrity & Integration"]]);
  assert.deepEqual(cr.findingsIn(inline[2].body, 13, "a.go").map((f) => [f.title, f.severity, f.category]), [["Fix the data race on `outcomes`.", "Major", "Stability & Availability"]]);
  const [o] = cr.findingsIn((reviews[14][0] as { body: string }).body, 14, null);
  assert.deepEqual([o.title, o.path, o.text], ["Lock the request tables before planning the reset.", "backend/ingest/pipeline.go", "Two runs can claim the same row."]);
  assert.deepEqual(cr.findingsIn("Thanks for the fix!", 12, "a.go"), []);
});

test("learn: seeded comments grouped into rules with their counts, most PRs first, each citing at most 3 PRs; one-PR and one-off findings left out", async () => {
  const { gh, asked } = fakeGh();
  const l = await cr.learn(REPO, gh, { now: "2026-11-30T12:00:00Z" });
  assert.ok(asked.every((r) => !/state=open/.test(r)));
  assert.deepEqual(l.rules.map((r) => [r.id, r.findings, r.prs]), [
    ["CR-8", 4, [14, 13, 12, 11]], // atomic, serialize, race, lock (the re-raised claim once)
    ["CR-4", 2, [13, 12]],         // sensitive data
    ["CR-10", 2, [14, 11]],        // swallowed errors
  ]);
  assert.deepEqual([l.merged, l.findings, l.unmatched, l.first, l.last, l.newest], [4, 11, 1, 11, 14, "2026-11-04T00:00:00Z"]);
  const md = fs.readFileSync(path.join(HOME, "coderabbit", "hadrian-mtv-litt.md"), "utf8");
  assert.match(md, /^# CodeRabbit checklist · Hadrian-MTV\/litt$/m);
  assert.match(md, /^- \[ \] CR-8 Claims, retries and dedupe are atomic in the store: no check-then-act\. \(4 findings on 4 PRs: #14, #13, #12\)$/m);
  assert.match(md, /^- \[ \] CR-4 .* \(2 findings on 2 PRs: #13, #12\)$/m);
  assert.doesNotMatch(md, /CR-3|CR-2 /, "the fence and the test finding are on one PR each");
  for (const t of cr.THEMES) assert.ok(t.text.length <= 80 && !t.text.includes("\n"), `${t.id} is one short line`);
});

test("learn again: only a newly merged PR's reviews are read; the beat relearns after a merge and not before", async () => {
  const first = fakeGh();
  await cr.learn(REPO, first.gh);
  assert.deepEqual(first.asked.filter((r) => r.includes("/reviews")), [], "every merged PR's reviews were read on the first learn");
  const quiet = fakeGh();
  assert.deepEqual(await cr.beatCodeRabbit(quiet.gh), []);
  assert.equal(quiet.asked.length, 1, "one GET a learned repo when nothing merged");
  const next = fakeGh([...merged, { number: 16, merged_at: "2026-11-29T00:00:00Z" }]);
  const lines = await cr.beatCodeRabbit(next.gh, { now: "2026-11-30T13:00:00Z" });
  assert.deepEqual(lines, ["Hadrian-MTV/litt: relearned after #16 merged, 3 rules"]);
  assert.deepEqual(next.asked.filter((r) => r.includes("/reviews")), [`repos/${REPO}/pulls/16/reviews?per_page=100`]);
  assert.equal(cr.readChecklist(REPO)!.merged, 5);
});

test("the briefs: the Builder's and the Reviewer's on a LITT branch carry the checklist; the Reviewer is told to mark every line", () => {
  const b = checklistBlock(REPO, "builder").join("\n"), r = checklistBlock(REPO, "reviewer").join("\n");
  for (const x of [b, r]) {
    assert.match(x, /CodeRabbit's checklist for Hadrian-MTV\/litt, what it raised most on its last 5 merged PRs \(.*hadrian-mtv-litt\.md, learned 2026-11-30T13:00:00Z\):/);
    assert.match(x, /^- CR-8: Claims, retries and dedupe are atomic in the store: no check-then-act\. \(4 findings, #14, #13, #12\)$/m);
  }
  assert.match(r, /Mark each one before approving: one --criterion line each, pass, or n\/a/);
  assert.match(b, /Build so none of these comes back from CodeRabbit/);
  assert.deepEqual(checklistBlock("someone/else", "builder"), [], "no checklist before a repo's first learn");
});

/** A LITT loop with one item in review, its Reviewer woken by `done`. */
function inReview() {
  const c = { key: "ENTAPPS-221", workers: [], log: [], loop: newLoop("ENTAPPS-221", { repo: "/repos/litt", worktree: "/repos/litt-entapps-221", base: "abc" }) };
  const open = new Set<string>(); let n = 0;
  const io = {
    spawn: () => { const s = `wezterm:${++n}`; open.add(s); return s; }, tell: () => true, alive: (s: string | null) => !!s && open.has(s), close: () => {},
    brief: () => "", openPr: () => ({ number: 1, url: "u" }), baseOnMain: () => ({ ok: true, basedOn: null }), ping: () => {}, nudge: () => {}, now: () => "2026-11-30T12:00:00.000Z",
  };
  hand(c, "ENTAPPS-269", { lead: false }, io);
  done(c, "ENTAPPS-269", { summary: "did it", tests: "12 pass", report: "/r/1", outcome: "shipped" }, io);
  return { c, io, item: c.loop.items[0] };
}
const marks = [
  { id: "CR-8", verdict: "pass" as const, note: "claim.go uses one UPDATE … RETURNING" },
  { id: "CR-4", verdict: "n/a" as const, note: "the diff logs nothing" },
  { id: "CR-10", verdict: "pass" as const, note: "every err in handler.go is returned" },
];

test("review: a brief stamped with the checklist needs every CR line marked before approve; n/a with a reason counts", () => {
  const { c, io, item } = inReview();
  item.checklist = cr.stampOf(cr.readChecklist(REPO));
  assert.deepEqual([item.checklist!.version, item.checklist!.criteria.map((k) => k.id)], [cr.readChecklist(REPO)!.at, ["CR-8", "CR-4", "CR-10"]]);
  assert.throws(() => review(c, "ENTAPPS-269", "approve", "fine", io, [marks[0]]), /missing CR-4, CR-10/);
  const i = review(c, "ENTAPPS-269", "approve", "fine", io, marks);
  assert.deepEqual([i.rounds.at(-1)!.verdict, i.rounds.at(-1)!.criteria!.map((x) => x.id)], ["approved", ["CR-8", "CR-4", "CR-10"]]);
});

test("review: an in-flight review whose brief carried no checklist (no stamp) approves with no CR marks, though the repo has one now", () => {
  const { c, io, item } = inReview();
  assert.ok(cr.readChecklist(REPO)!.rules.length && !item.checklist);
  assert.equal(review(c, "ENTAPPS-269", "approve", "checked, 12 pass", io).rounds.at(-1)!.verdict, "approved");
});

test("the Reviewer's brief shows the checklist only when its item is stamped, and the stamped lines even after a relearn", () => {
  const { c, item } = inReview();
  assert.doesNotMatch(reviewerBriefLoop("ENTAPPS-221", c.loop, item), /CodeRabbit's checklist/);
  item.checklist = cr.stampOf(cr.readChecklist(REPO));
  const r = reviewerBriefLoop("ENTAPPS-221", c.loop, item);
  assert.match(r, /^- CR-8: Claims, retries .* \(4 findings, #14, #13, #12\)$/m);
  assert.match(r, /--criterion "AC-1 pass: <evidence>"/);
  item.checklist = { ...item.checklist!, version: "2026-11-01T00:00:00Z", criteria: item.checklist!.criteria.slice(0, 1) };
  const old = reviewerBriefLoop("ENTAPPS-221", c.loop, item);
  assert.match(old, /learned 2026-11-01T00:00:00Z\):\n- CR-8: Claims, retries and dedupe are atomic in the store: no check-then-act\.\nMark each one/);
  assert.equal(cr.stampOf(null), undefined);
});

test("group: at most MAX_RULES (8) rules, the most frequent; the least recurring fall off", () => {
  const titles = ["Restore the check.", "Specify a language for the fence.", "Sensitive Data Exposure", "Security Misconfiguration", "Authorization Bypass",
    "Injection", "Denial of Service", "Make the claim atomic.", "Drop the stale response.", "Do not swallow errors."];
  // Theme n is on n + 2 PRs: the fence's 3 and the guard's 2 are the two least frequent.
  const fs_ = titles.flatMap((title, n) => Array.from({ length: n + 2 }, (_, k) => ({ pr: 100 + k, title, category: null, severity: "Major", text: "", path: "x.go" })));
  const { rules } = cr.group(fs_);
  assert.equal(cr.MAX_RULES, 8);
  assert.deepEqual(rules.map((r) => [r.id, r.prs.length]), [["CR-10", 11], ["CR-9", 10], ["CR-8", 9], ["CR-7", 8], ["CR-17", 7], ["CR-6", 6], ["CR-5", 5], ["CR-4", 4]]);
});
