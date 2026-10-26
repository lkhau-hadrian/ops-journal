// The delivery report: validated before it renders, and rendered the same way every time.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

process.env.OPS_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-report-"));
const { validateReport, renderReport, publishReport, updateReport } = await import("../report.ts");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "draft-"));
// Real-looking captures: the PNG signature and a few KB, the floor a report accepts.
const png = (name: string) => fs.writeFileSync(path.join(dir, name), Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(4000)]));
png("after.png"); png("before.png"); png("main.png");
fs.writeFileSync(path.join(dir, "fake.png"), "not an image");
fs.writeFileSync(path.join(dir, "tiny.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]));
const meta = { key: "ENTAPPS-99", subtask: "ENTAPPS-124", subtaskTitle: "LITT search needs 3 characters", agent: "Agent 1", branch: "agent/x", commits: [], at: "2026-10-20T02:25:00.000Z" };

test("a report missing what matters is refused, with reasons it can act on", () => {
  assert.deepEqual(validateReport({ outcome: "shipped" }, dir), ["title is missing", "summary is missing", "a shipped report needs checks: what you ran and the result", "screenshots are required: capture the real page (Playwright) and list them in shots or before_after"]);
  assert.match(validateReport({ title: "x", outcome: "nope", summary: "y" }, dir)[0], /outcome must be one of/);
});

test("screenshots are required on every report, and must be real captures", () => {
  const base = { title: "x", summary: "y" };
  const checks = [{ name: "t", result: "ok", passed: true }];
  // none at all: refused, even when there was nothing to change
  assert.match(validateReport({ ...base, outcome: "already-done" }, dir).join(), /screenshots are required/);
  // a shipped change needs a before and an after, not just a shot
  assert.match(validateReport({ ...base, outcome: "shipped", checks, shots: [{ file: "after.png", caption: "after" }] }, dir).join(), /needs before_after/);
  // placeholders and missing captions are refused
  assert.deepEqual(validateReport({ ...base, outcome: "already-done", shots: [{ file: "missing.png", caption: "c" }] }, dir), ["screenshot missing.png not found"]);
  assert.deepEqual(validateReport({ ...base, outcome: "already-done", shots: [{ file: "fake.png", caption: "c" }] }, dir), ["screenshot fake.png isn't a PNG or JPEG"]);
  assert.match(validateReport({ ...base, outcome: "already-done", shots: [{ file: "tiny.png", caption: "c" }] }, dir)[0], /only 7 bytes/);
  assert.deepEqual(validateReport({ ...base, outcome: "already-done", shots: [{ file: "main.png", caption: " " }] }, dir), ["screenshot main.png needs a caption saying what it shows"]);
  // what passes
  assert.deepEqual(validateReport({ ...base, outcome: "already-done", shots: [{ file: "main.png", caption: "live on main" }] }, dir), []);
  assert.deepEqual(validateReport({ ...base, outcome: "shipped", checks, before_after: [{ before: { file: "before.png", caption: "on main" }, after: { file: "after.png", caption: "on the branch" } }] }, dir), []);
});

test("the page escapes the worker's text and keeps only bold and code", () => {
  const html = renderReport({ title: "<script>x</script>", outcome: "shipped", summary: "**Three** letters, `minChars`", checks: [{ name: "Unit tests", result: "295 passed", passed: true }] }, meta);
  assert.doesNotMatch(html, /<script>x/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /<b>Three<\/b> letters, <code>minChars<\/code>/);
  assert.match(html, /1\/1 checks passed/);
  assert.match(html, /No commits: nothing needed changing/);
});

test("publishing copies screenshots beside the page; a review re-renders it", () => {
  const out = publishReport({ title: "Done", outcome: "shipped", summary: "s", checks: [{ name: "t", result: "ok", passed: true }], shots: [{ file: "after.png", caption: "after" }] }, meta, dir, "r1");
  assert.ok(fs.existsSync(path.join(out, "index.html")));
  assert.ok(fs.existsSync(path.join(out, "after.png")));
  assert.match(fs.readFileSync(path.join(out, "index.html"), "utf8"), /src="after.png"/);
  updateReport(out, { review: { by: "Agent 2", verdict: "approve", notes: "checked" }, manager: { ready: true, why: "tests ran", evidence: ["1 commit"] } });
  const html = fs.readFileSync(path.join(out, "index.html"), "utf8");
  assert.match(html, /Agent 2<\/b> · <span class="pass">approved/);
  assert.match(html, /Ready to merge/);
});
