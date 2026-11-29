// A strict verifier (gh#290): a pass needs evidence per criterion, for any kind of check in any place;
// on a ui or route step the check starts the app and screenshots it, and a page that errors fails
// with its console attached. The last test runs a real Next app seeded with a server import in a client component.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { enqueue, newLoop, type Loop } from "../build-loop.ts";
import { evidenceGate, panicCause, panicLogs, readEvidence, serverErrors, uiStep, type Evidence } from "../check-evidence.ts";
import { defaultStart, shoot, shotEvidence, SIZES } from "../check-shot.ts";
import type { Check } from "../plan-agents.ts";
import type { Plan, PlanStep } from "../plan.ts";
import type { Planned } from "../plan-cli.ts";
import { checkBrief, checkVerdict, startChecks } from "../plan-check.ts";

const T0 = "2026-11-29T17:00:00.000Z";
const REPO = path.resolve(import.meta.dirname, "../../..");
const step = (id: string, depends_on: string[] = []): PlanStep => ({ id, title: `Step ${id}`, subtask: `ENT-1${id.slice(1)}`, changes: [`src/${id}.ts`], depends_on, criteria: [`npm test: ${id}`], size: { est: "S", loc: 80 } });
const STEPS = [step("S1"), step("S2", ["S1"]), step("S3", ["S1"])];
const verify = (o: Partial<Check> = {}): Check => ({ id: "C1", kind: "verify", after: "S3", brief: "Open the request page", criteria: ["The request page loads", "The status chip reads Open"], blocks: true, by: "lannon", ...o });
const plan = (checks: Check[]): Plan => ({ key: "ENT-10", revision: 2, status: "approved", written: T0, summary: "", steps: STEPS, design: { parts: [{ id: "page", label: "Request page", kind: "ui", steps: ["S3"] }, { id: "lib", label: "move.ts", kind: "module", steps: ["S1"] }], links: [], machines: [] }, questions: [], approved: { at: T0, revision: 2, words: "go" }, changes: [], agents: { runner: "steps", cap: 3, checks } });
const approvedLoop = (id: string, head: string): Loop => {
  const l = newLoop("ENT-10", { repo: "/r/app", worktree: `/r/app-ent-10-${id.toLowerCase()}`, base: "main0" }, id);
  const i = enqueue(l, `ENT-1${id.slice(1)}`, "plan", T0);
  i.state = "in review";
  i.rounds.push({ n: 1, at: T0, verdict: "approved", notes: "ok", head });
  return l;
};
const crew = (): Planned => ({ key: "ENT-10", workers: [], log: [], plan: { since: T0, because: "go", steps: { S3: approvedLoop("S3", "h3") } } });
const started = (p: Plan) => { const c = crew(); startChecks(c, p, { worktree: () => "/r/wt", spawn: () => "tmux:c1", brief: () => "b", now: () => T0 }); return c; };
/** A running check placed anywhere (gh#289): before a step or at the end have no runner yet, so its record is seeded. */
const seeded = (id: string) => { const c = crew(); (c.plan.checks ??= {})[id] = { state: "running", head: "h9", at: T0, seat: { id: `seat:ENT-10:${id}:check`, worktree: "/r/wt", surface: null, history: [] }, rounds: [] }; return c; };
const BOTH: Evidence[] = [{ criterion: 1, command: "curl -s -o /dev/null -w '%{http_code}' localhost:3010/requests/7", output: "200" }, { criterion: 2, command: "grep -o 'chip-open' page.html", output: "chip-open" }];

test("290 AC-1: a pass with no evidence is refused; with evidence for one criterion of two, still refused; with both, it passes", () => {
  const p = plan([verify()]), c = started(p);
  assert.throws(() => checkVerdict(c, p, "C1", "pass", "looks good", {}), /a pass needs evidence for each criterion: --evidence <evidence\.json>.*criteria 1–2/);
  assert.equal(c.plan.checks!.C1.state, "running", "refused: nothing recorded");
  assert.throws(() => checkVerdict(c, p, "C1", "pass", "looks good", {}, [BOTH[0]]), /nothing shows 2 \("The status chip reads Open"\)/);
  assert.throws(() => checkVerdict(c, p, "C1", "pass", "looks good", {}, [...BOTH, { criterion: 3, command: "x", output: "y" }]), /there's no criterion 3: this check has 2/);
  checkVerdict(c, p, "C1", "pass", "page loads, chip reads Open", {}, BOTH);
  assert.equal(c.plan.checks!.C1.state, "passed");
  assert.deepEqual(c.plan.checks!.C1.rounds[0].evidence, BOTH, "the evidence is kept on the round");
});

test("290: --evidence holds for every kind and place of check: before a step, at the end, a role of its own", () => {
  for (const ch of [verify({ id: "C2", kind: "tests", after: undefined, before: "S2", criteria: ["Failing tests for S2's criteria"] }), verify({ id: "C3", kind: "integrate", after: "end", criteria: ["npm test passes on the top of the stack"] }), verify({ id: "C4", kind: "security-review", after: "S1", criteria: ["No path traversal"] })]) {
    const p = plan([ch]), c = seeded(ch.id);
    assert.throws(() => checkVerdict(c, p, ch.id, "pass", "fine", {}), /a pass needs evidence for each criterion.*criterion 1\b/, `${ch.id}: no evidence, no pass`);
    checkVerdict(c, p, ch.id, "pass", "fine", {}, [{ criterion: 1, command: "npm test", output: "# pass 12\n# fail 0" }]);
    assert.equal(c.plan.checks![ch.id].state, "passed", ch.id);
  }
  // A fail needs evidence of what failed; one before a step or at the end sends nothing back (no step to go back to).
  const p = plan([verify({ id: "C3", kind: "integrate", after: "end", criteria: ["npm test passes"] })]), c = seeded("C3");
  assert.throws(() => checkVerdict(c, p, "C3", "fail", "two tests fail", {}), /a fail needs evidence of what failed/);
  checkVerdict(c, p, "C3", "fail", "two tests fail", {}, [{ criterion: 1, command: "npm test", output: "# fail 2" }]);
  assert.match(c.log.at(-1)!.text, /^C3 failed at the end on h9: two tests fail\.$/);
});

test("290: the evidence file is read strictly: a command needs its output, a screenshot must be there and be an image", () => {
  const there = (f: string) => f === "/shots/ok.png";
  assert.deepEqual(readEvidence({ nope: 1 }, there).problems, ['the evidence isn\'t a list: [{ "criterion": 1, "command": "…", "output": "…" }, { "criterion": 2, "screenshot": "/abs/shot.png" }]']);
  const r = readEvidence([{ criterion: 1, command: "npm test" }, { criterion: 2, screenshot: "/shots/gone.png" }, { criterion: 2, screenshot: "/shots/notes.txt" }, { command: "x", output: "y" }, { criterion: 1, screenshot: "/shots/ok.png" }], there);
  assert.deepEqual(r.problems, [
    "entry 1 (criterion 1) shows nothing: give the command and its output, or a screenshot",
    "entry 2's screenshot /shots/gone.png isn't there",
    "entry 3's screenshot /shots/notes.txt isn't a PNG, JPEG or WebP",
    "entry 4 has no criterion: say which, 1 for the first",
  ]);
  assert.deepEqual(readEvidence({ evidence: [{ criterion: 1, screenshot: "/shots/ok.png" }] }, there), { evidence: [{ criterion: 1, screenshot: "/shots/ok.png" }], problems: [] });
  // A console with errors in it is a fail, never a pass.
  assert.match(evidenceGate("pass", ["page loads"], [{ criterion: 1, screenshot: "/shots/ok.png", url: "/r", console: ["browser: Hydration failed"] }])!, /criterion 1's evidence shows errors on \/r: browser: Hydration failed\. That's a fail/);
});

test("290: a ui or route step's brief starts the app and screenshots it; any other step's brief asks for commands and output", () => {
  const p = plan([verify(), verify({ id: "C2", after: "S1" })]);
  assert.equal(uiStep(p, "S3"), true);
  assert.equal(uiStep(p, "S1"), false);
  assert.equal(uiStep(p, null), false);
  const ui = checkBrief("ENT-10", verify(), STEPS[2], "h3abcdef", "/r/wt", "ops", uiStep(p, "S3"));
  assert.match(ui, /a pass is refused unless it shows each criterion \(1–2\)/);
  assert.match(ui, /ops agent shoot ENT-10 C1 --criterion <n> --url <path> --into evidence\.json/);
  assert.match(ui, /Any error in that console is a fail, never a pass/);
  assert.match(ui, /ops agent check ENT-10 C1 pass --notes ".*" --evidence evidence\.json/);
  const lib = checkBrief("ENT-10", verify({ id: "C2", after: "S1" }), STEPS[0], "h1abcdef", "/r/wt", "ops", uiStep(p, "S1"));
  assert.doesNotMatch(lib, /agent shoot/);
  assert.match(lib, /"command": "npm test", "output"/);
});

test("290: the app's log errors, after it said it was ready, colours and Turbopack's report link dropped", () => {
  const log = ["\x1b[32m✓\x1b[39m Starting...", "Error: an old one, before ready", "✓ Ready in 256ms", "FATAL: An unexpected Turbopack error occurred.", "To help make Turbopack better, report this error by clicking here: https://x", "- the chunking context (unknown) does not support external modules (request: node:fs)", " GET / 500 in 1190ms", " GET / 200 in 12ms", " GET / 500 in 6ms", "\x1b[31m⨯\x1b[39m Module not found: Can't resolve 'fs'", "⨯ Module not found: Can't resolve 'fs'"].join("\n");
  assert.deepEqual(serverErrors(log), ["FATAL: An unexpected Turbopack error occurred.", "- the chunking context (unknown) does not support external modules (request: node:fs)", "GET / 500", "⨯ Module not found: Can't resolve 'fs'"]);
});

test("290: a Turbopack panic's cause comes from the log file the app's output points at", () => {
  assert.deepEqual(panicLogs("FATAL: x. A panic log has been written to /tmp/next-panic-ab.log.\nagain /tmp/next-panic-ab.log"), ["/tmp/next-panic-ab.log"]);
  const file = ["-----", "Failed to write app endpoint /page", "", "Caused by:", "- the chunking context (unknown) does not support external modules (request: node:fs)", "", "Debug info:", "- Execution of make_chunks failed", "-----", "Failed to write app endpoint /page", "", "Caused by:", "- the chunking context (unknown) does not support external modules (request: node:fs)"].join("\n");
  assert.deepEqual(panicCause(file), ["Failed to write app endpoint /page", "the chunking context (unknown) does not support external modules (request: node:fs)"]);
});

test("290 AC-2 seeded fixture: a server import in a client component fails the check, with the console output attached", { timeout: 240_000 }, async () => {
  // A real Next app under the repo (Turbopack won't follow a symlinked node_modules out of its root), seeded with the bug.
  const dir = path.join(REPO, ".fixtures", `c290-${process.pid}-${Date.now().toString(36)}`);
  const out = path.join(dir, "shots");
  fs.mkdirSync(path.join(dir, "app"), { recursive: true });
  fs.mkdirSync(path.join(dir, "lib"), { recursive: true });
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "c290-fixture", private: true, dependencies: { next: "*" } }));
  fs.writeFileSync(path.join(dir, "app", "layout.tsx"), "export default function L({ children }: { children: React.ReactNode }) { return <html><body>{children}</body></html>; }\n");
  fs.writeFileSync(path.join(dir, "app", "page.tsx"), 'import Chip from "./chip";\nexport default function P() { return <main><h1>Request 7</h1><Chip /></main>; }\n');
  fs.writeFileSync(path.join(dir, "lib", "store.ts"), 'import fs from "node:fs";\nexport const status = () => (fs.existsSync("/") ? "Open" : "Closed");\n');
  const chip = (seeded: boolean) => fs.writeFileSync(path.join(dir, "app", "chip.tsx"), seeded ? '"use client";\nimport { status } from "../lib/store";\nexport default function Chip() { return <span className="chip-open">{status()}</span>; }\n' : '"use client";\nexport default function Chip() { return <span className="chip-open">Open</span>; }\n');
  const start = `${path.join(REPO, "node_modules", ".bin", "next")} dev --port {port}`;
  const p = plan([verify({ criteria: ["The request page loads with no errors in the console"] })]);
  try {
    assert.equal(defaultStart(dir), "next dev --port {port}", "a Next app at the worktree's root starts with next dev");
    chip(true);
    const bad = await shoot({ cwd: dir, start, route: "/", out, name: "seeded", sizes: [SIZES[0]] });
    assert.equal(bad.status, 500, `the seeded page errors:\n${bad.log.slice(-1500)}`);
    assert.ok(bad.console.some((l) => /node:fs/.test(l)), `the console names the server import:\n${bad.console.join("\n")}`);
    assert.ok(bad.shots.length === 1 && fs.existsSync(bad.shots[0]), "and it's screenshotted");
    const ev = shotEvidence(1, "ops agent shoot ENT-10 C1 --criterion 1 --url /", bad);
    assert.deepEqual(readEvidence([ev], (f) => fs.existsSync(f)).problems, [], "a shot is evidence as it stands");

    const c = started(p);
    assert.throws(() => checkVerdict(c, p, "C1", "pass", "page renders", {}, [ev]), /criterion 1's evidence shows errors on \/: .*That's a fail/);
    checkVerdict(c, p, "C1", "fail", "The request page 500s: chip.tsx is a client component importing lib/store.ts, which uses node:fs", {}, [ev]);
    const run = c.plan.checks!.C1, i = c.plan.steps!.S3.items[0];
    assert.equal(run.state, "failed");
    assert.ok(run.rounds[0].evidence![0].console!.some((l) => /node:fs/.test(l)), "the console output is on the check's round");
    assert.equal(i.state, "changes", "the step goes back to its Builder");
    assert.match(i.rounds.at(-1)!.notes ?? "", /^Check C1 \(the verifier after S3\): The request page 500s[^\n]*\nIts evidence:\ncriterion 1: \/ \(.*seeded-1512-light\.png\): console: .*node:fs/);

    // Fixed (no server import), the same page is clean, and the same evidence passes.
    chip(false);
    const good = await shoot({ cwd: dir, start, route: "/", out, name: "fixed", sizes: [SIZES[0]] });
    assert.deepEqual([good.status, good.console], [200, []], good.log.slice(-1500));
    const c2 = started(p);
    checkVerdict(c2, p, "C1", "pass", "page loads, console clean", {}, [shotEvidence(1, "ops agent shoot ENT-10 C1 --criterion 1 --url /", good)]);
    assert.equal(c2.plan.checks!.C1.state, "passed");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    try { fs.rmdirSync(path.join(REPO, ".fixtures")); } catch {}
  }
});
