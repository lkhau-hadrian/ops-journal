// When main moves, open PRs follow (gh#415, FLOOR-12): seeded as 30 Nov went, on scratch repos (a bare
// origin, a checkout that merges to main, a worktree per step). #203 merges; #212 and #213 are open on
// ENTAPPS-293's S1 and S2. The beat reads and moves git for real; the windows and the task lead are stood in for.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-follow-"));
process.env.OPS_HOME = HOME;
Object.assign(process.env, { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" });
const { beatLoop } = await import("../loop-beat.ts");
const { newLoop, stepBranch } = await import("../build-loop.ts");
const { answerRebase, followRead, mergedSince, pushRebased, tryRebase } = await import("../follow-git.ts");
const { askedRow, followStep, conflictText } = await import("../follow-main.ts");
const { holdLine, holdRebase, readRebases, releaseRebase } = await import("../rebase-board.ts");
const { clashLine, goDecls, nameClashes, tsDecls } = await import("../name-clash.ts");
const { merge } = await import("../loop-cli.ts");
const { readCrew, saveCrew } = await import("../crew.ts");
const { boardFiles, rebaseHolds } = await import("../hot-files.ts");
type LoopIo = import("../loop-beat.ts").LoopIo;
type C = import("../crew.ts").Crew & { loop: import("../build-loop.ts").Loop };

const KEY = "ENTAPPS-293";
const g = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const write = (dir: string, files: Record<string, string>) => { for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); } };
const AT = "2026-11-30T22:00:00.000Z";

/** A bare origin and a checkout on main with a shared file and a Go package. */
function seed() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "follow-git-")), origin = path.join(dir, "litt.git"), repo = path.join(dir, "litt");
  execFileSync("git", ["init", "--quiet", "--bare", "--initial-branch=main", origin]);
  execFileSync("git", ["clone", "--quiet", origin, repo], { stdio: "ignore" });
  g(repo, "switch", "--quiet", "-c", "main");
  write(repo, { "shared.txt": "one\ntwo\nthree\n", "pkg/base.go": "package pkg\n\ntype Base struct{}\n", "web/rows.ts": "export const rows = 1;\n" });
  g(repo, "add", "."); g(repo, "commit", "--quiet", "-m", "base"); g(repo, "push", "--quiet", "-u", "origin", "main");
  return { dir, repo };
}
/** An open PR's branch off main, pushed, and its step's worktree. */
function pr(s: { dir: string; repo: string }, step: string, files: Record<string, string>) {
  const branch = stepBranch(KEY, step), wt = path.join(s.dir, `litt-${step.toLowerCase()}`);
  g(s.repo, "switch", "--quiet", "-c", branch, "origin/main"); write(s.repo, files); g(s.repo, "add", "."); g(s.repo, "commit", "--quiet", "-m", `${step} work`);
  g(s.repo, "push", "--quiet", "-u", "origin", branch); g(s.repo, "switch", "--quiet", "main");
  g(s.repo, "worktree", "add", "--quiet", wt, branch);
  return { branch, wt, head: g(wt, "rev-parse", "HEAD") };
}
/** A PR squash-merged to main on GitHub: one commit whose subject ends (#n). */
function merged(s: { repo: string }, n: number, files: Record<string, string>) {
  g(s.repo, "switch", "--quiet", "main"); g(s.repo, "pull", "--quiet", "--ff-only");
  write(s.repo, files); g(s.repo, "add", "."); g(s.repo, "commit", "--quiet", "-m", `Add the row document (#${n})`); g(s.repo, "push", "--quiet", "origin", "main");
  return g(s.repo, "rev-parse", "HEAD");
}
const originHead = (s: { repo: string }, branch: string) => g(s.repo, "ls-remote", "origin", `refs/heads/${branch}`).split(/\s/)[0];
const contains = (s: { repo: string }, branch: string) => { g(s.repo, "fetch", "--quiet", "origin"); try { g(s.repo, "merge-base", "--is-ancestor", "origin/main", `origin/${branch}`); return true; } catch { return false; } };

/** ENTAPPS-293's step on PR #n, pr-open and at rest. */
function crewOn(repo: string, wt: string, step: string, n: number, sub: string): C {
  const l = newLoop(KEY, { repo, worktree: wt, base: g(wt, "merge-base", "HEAD", "origin/main") }, step);
  l.items = [{ key: sub, state: "pr-open", queued: AT, updated: AT, rounds: [{ n: 1, at: AT, verdict: "approved" }], pr: { number: n, url: `https://github.com/Hadrian-MTV/litt/pull/${n}` } }];
  return { key: KEY, workers: [], log: [], loop: l };
}

/** The beat's world: real git through follow-git, D2 as given; every message to a person or seat recorded. */
function world(c: C, on: boolean) {
  const l = c.loop, said: { to: string; text: string; kind?: string }[] = [], spawned: string[] = [];
  const io: LoopIo = {
    spawn: (role) => { spawned.push(role); return `tmux:${role}`; }, tell: (s, text, msg) => { said.push({ to: s || msg?.seat || "", text, kind: msg?.kind }); return true; }, alive: () => false, close: () => {},
    brief: () => "", openPr: () => { throw new Error("no PR opens here"); }, baseOnMain: () => ({ ok: true, basedOn: null }),
    ping: (p) => { said.push({ to: "Lannon", text: p.title }); }, nudge: (w) => { said.push({ to: "task lead", text: w }); },
    prState: () => ({ state: "open", mergedAt: null }), reset: () => ({ tag: null, leftovers: false }),
    lead: () => null, quietLead: true, at: AT,
    toLead: (text) => { said.push({ to: "task lead", text }); return true; },
    director: (text) => { said.push({ to: "director", text }); return true; },
    follow: {
      read: () => followRead(l.worktree, l.branch),
      rebase: (from, main) => tryRebase(l.worktree, l.branch, from, main),
      clash: (from, main) => nameClashes(l.worktree, from, main),
      mergedSince: (from, main, files) => mergedSince(l.worktree, from, main, files),
      push: (from, to) => pushRebased(l.worktree, l.branch, from, to),
      on,
      hold: (i, files) => { const by = holdRebase({ repo: l.repo, key: c.key, sub: i.key, pr: i.pr!.number, files }); return by ? holdLine(files, by) : null; },
      release: (i) => { if (i.pr) releaseRebase(l.repo, i.pr.number); },
    },
  };
  return { io, said, spawned };
}

test("AC-1: #203 merges, and #212 (D2 on) is rebased onto main and pushed by the next beat, with no message to anyone", () => {
  const s = seed();
  const p = pr(s, "S1", { "web/table.ts": "export const table = 2;\n" });
  merged(s, 203, { "web/doc.ts": "export const doc = 3;\n" });
  assert.equal(contains(s, p.branch), false, "behind main after #203");
  const c = crewOn(s.repo, p.wt, "S1", 212, "ENTAPPS-294"), w = world(c, true);
  beatLoop(c, w.io);
  const i = c.loop.items[0];
  assert.equal(contains(s, p.branch), true, "origin's branch has main in it now");
  assert.equal(i.follow?.state, "pushed");
  assert.deepEqual(i.follow?.after, [203]);
  assert.equal(originHead(s, p.branch), i.follow?.to);
  assert.equal(g(p.wt, "rev-parse", "HEAD"), i.follow?.to, "the Builder's worktree is at the pushed head");
  assert.equal(i.state, "pr-open");
  assert.equal(i.pushed?.sha, i.follow?.to);
  assert.equal(c.loop.base, g(s.repo, "rev-parse", "origin/main"), "the review diff starts on main now");
  assert.deepEqual(w.said, [], "no PM, task lead, director, Builder or Lannon message");
  assert.match(c.log.at(-1)!.text, /PR #212 for ENTAPPS-294 was rebased onto main .* with no conflict edits and pushed/);
  assert.equal(g(p.wt, "rev-parse", `refs/ops/follow/${p.branch}-was-${p.head.slice(0, 7)}`), p.head, "the old head is kept");
  // The next beat: up to date, the follow clears, nothing moves.
  beatLoop(c, w.io);
  assert.equal(c.loop.items[0].follow, undefined);
});

test("D2 off: the clean rebase waits on Lannon's Push (the Needs you row), nothing is pushed; his click pushes it", () => {
  const s = seed();
  const p = pr(s, "S1", { "web/table.ts": "export const table = 2;\n" });
  merged(s, 203, { "web/doc.ts": "export const doc = 3;\n" });
  const c = crewOn(s.repo, p.wt, "S1", 212, "ENTAPPS-294"), w = world(c, false);
  beatLoop(c, w.io);
  const f = c.loop.items[0].follow!;
  assert.equal(f.state, "asked");
  assert.equal(originHead(s, p.branch), p.head, "nothing pushed");
  assert.equal(g(p.wt, "rev-parse", "HEAD"), p.head, "the Builder's worktree didn't move");
  assert.match(c.log.at(-1)!.text, /D2 is off for this repo, so it waits on Lannon's Push on Needs you/);
  // The Needs you row (v2 inbox.ts) in his words: which PR, what it fell behind, what Push does.
  const row = askedRow({ pr: 212, sub: "Survives a restart (ENTAPPS-294)", f });
  assert.equal(row.title, "PR #212 fell behind main after #203 merged: rebased cleanly, push it?");
  assert.match(row.detail, new RegExp(`^Survives a restart \\(ENTAPPS-294\\)'s same commits on main's new tip \\(${f.main.slice(0, 7)}\\), no conflict edits, no name declared twice\\. Push replaces ${p.head.slice(0, 7)} with ${f.to!.slice(0, 7)} on the PR, and its checks run again\\.`));
  // Asked once: the next beat with nothing new does nothing.
  const n = c.log.length;
  beatLoop(c, w.io);
  assert.equal(c.log.length, n);
  // His click, as /api/rebase carries it: a stale row (another sha) is refused; the row's own pushes.
  const k = `${KEY}-d2off`;
  saveCrew({ ...c, key: k });
  assert.equal(answerRebase(k, "ENTAPPS-294", "abcdef0", "push").ok, false);
  const r = answerRebase(k, "ENTAPPS-294", f.to!.slice(0, 7), "push");
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(originHead(s, p.branch), f.to);
  const saved = readCrew(k).plan?.steps?.S1 ?? readCrew(k).loop!;
  assert.equal(saved.items[0].follow?.state, "pushed");
  assert.equal(answerRebase(k, "ENTAPPS-294", f.to!.slice(0, 7), "push").ok, false, "once only");
});

test("a conflict goes back to the Builder, woken, with the file and the PR it collides with; a second PR on the same file waits on the board", () => {
  fs.rmSync(path.join(HOME, "rebases.json"), { force: true });
  const s = seed();
  const a = pr(s, "S1", { "shared.txt": "one\nTWO from 212\nthree\n" });
  const b = pr(s, "S2", { "shared.txt": "one\ntwo from 213\nthree\n" });
  merged(s, 203, { "shared.txt": "one\n2 from 203\nthree\n" });
  const c1 = crewOn(s.repo, a.wt, "S1", 212, "ENTAPPS-294"), w1 = world(c1, true);
  beatLoop(c1, w1.io);
  const i = c1.loop.items[0];
  assert.equal(i.follow?.state, "builder");
  assert.deepEqual(i.follow?.files, ["shared.txt"]);
  assert.deepEqual(i.follow?.with, [203]);
  assert.equal(i.state, "changes", "sent back like any GitHub send-back");
  assert.equal(originHead(s, a.branch), a.head, "nothing pushed");
  const msg = w1.said.find((x) => x.kind === "github")!;
  assert.match(msg.text, /rebasing it conflicts in:\n- shared\.txt\nThose files were changed on main by #203: PR #212 collides with it there/);
  assert.match(msg.text, /the Reviewer checks the conflict edits/);
  assert.deepEqual(w1.spawned, ["builder"], "its Builder woken");
  assert.deepEqual(readRebases().map((h) => [h.pr, h.files]), [[212, ["shared.txt"]]]);
  // #213 conflicts on the same file: it waits for #212's rebase instead of racing it.
  const c2 = crewOn(s.repo, b.wt, "S2", 213, "ENTAPPS-295"), w2 = world(c2, true);
  beatLoop(c2, w2.io);
  assert.equal(c2.loop.items[0].follow?.state, "waits");
  assert.match(c2.loop.items[0].follow!.why!, /waits on shared\.txt: PR #212's rebase \(ENTAPPS-293\) holds it until it's pushed/);
  assert.equal(c2.loop.items[0].state, "pr-open");
  assert.deepEqual(w2.said, []);
  // Hot files count it (MC's repo): a hold on a board file.
  const hot = boardFiles()[0];
  assert.deepEqual(rebaseHolds([{ repo: "/r", key: KEY, step: "S1", sub: "X", pr: 212, files: [hot, "a.txt"], since: AT }], () => true).map((h) => [h.file, h.step]), [[hot, "S1's rebase (PR #212)"]]);
  // #212's Builder rebases and it's pushed: its hold goes, and #213 goes to its own Builder next beat.
  g(a.wt, "fetch", "--quiet", "origin"); g(a.wt, "reset", "--quiet", "--hard", "origin/main"); write(a.wt, { "shared.txt": "one\n2 from 203, TWO from 212\nthree\n" });
  g(a.wt, "commit", "--quiet", "-am", "S1 work, rebased"); g(a.wt, "push", "--quiet", "--force", "origin", a.branch);
  Object.assign(i, { state: "pr-open" });
  beatLoop(c1, w1.io);
  assert.equal(i.follow, undefined);
  assert.deepEqual(readRebases(), []);
  beatLoop(c2, w2.io);
  assert.equal(c2.loop.items[0].follow?.state, "builder");
});

test("a worktree with work its PR doesn't have isn't moved: it waits, said once", () => {
  const s = seed();
  const p = pr(s, "S1", { "web/table.ts": "export const table = 2;\n" });
  merged(s, 203, { "web/doc.ts": "export const doc = 3;\n" });
  write(p.wt, { "web/table.ts": "export const table = 22;\n" });
  const c = crewOn(s.repo, p.wt, "S1", 212, "ENTAPPS-294"), w = world(c, true);
  beatLoop(c, w.io); beatLoop(c, w.io);
  assert.equal(c.loop.items[0].follow?.state, "waits");
  assert.equal(c.log.filter((e) => /is behind main/.test(e.text)).length, 1);
  assert.equal(originHead(s, p.branch), p.head);
});

test("AC-2: a duplicate type name is flagged before gh pr create: Go in the same package, TypeScript exported by both sides meanwhile", () => {
  const s = seed();
  const p = pr(s, "S1", { "pkg/row.go": "package pkg\n\n// RowDocument is one row.\ntype RowDocument struct{}\n\nfunc (r RowDocument) Name() string { return \"\" }\n", "web/table.ts": "export type RowDocument = { id: string };\nexport type Props = {};\n" });
  merged(s, 203, { "pkg/doc.go": "package pkg\n\nimport \"fmt\"\n\nvar _ = fmt.Sprint\n\ntype (\n\tRowDocument struct{}\n\tOther int\n)\n", "web/doc.ts": "export interface RowDocument { id: string }\n", "web/other.ts": "export type Props = {};\n" });
  g(p.wt, "fetch", "--quiet", "origin");
  const cs = nameClashes(p.wt, "HEAD", "origin/main");
  // RowDocument's method isn't a name; Go's breaks the build, TypeScript's (both sides exporting it meanwhile) is said.
  assert.deepEqual(cs.map((x) => [x.lang, x.name, x.file, x.also.file, x.also.pr, x.breaks]), [["go", "RowDocument", "pkg/row.go", "pkg/doc.go", 203, true], ["ts", "RowDocument", "web/table.ts", "web/doc.ts", 203, false], ["ts", "Props", "web/table.ts", "web/other.ts", 203, false]]);
  assert.equal(clashLine(cs[0]), "RowDocument (Go type) at pkg/row.go:4 is already declared at pkg/doc.go:8 on main (#203), same package: it won't compile");
  // The loop's PR: refused before the push and gh pr create; with the task lead's reason, it opens.
  const c = crewOn(s.repo, p.wt, "S1", 0, "ENTAPPS-294");
  Object.assign(c.loop.items[0], { state: "in review", pr: undefined });
  let opened = 0;
  const io = { ...world(c, false).io, openPr: () => { opened++; return { number: 214, url: "u" }; }, nameClash: () => nameClashes(p.wt, "HEAD", "origin/main") };
  assert.throws(() => merge(c, "ENTAPPS-294", { lead: true, because: "Lannon: open it" }, { title: "t", body: "b" }, io), /PR not opened: the branch declares a name main already has:\n- RowDocument \(Go type\) at pkg\/row\.go:4/);
  assert.equal(opened, 0);
  merge(c, "ENTAPPS-294", { lead: true, because: "Lannon: open it", namesOk: "reuse lands in the next PR" }, { title: "t", body: "b" }, io);
  assert.equal(opened, 1);
  assert.ok(c.log.some((e) => /exports TypeScript names that main also started exporting while it was open: RowDocument \(web\/doc\.ts, #203\), Props \(web\/other\.ts, #203\)/.test(e.text)));
});

test("main gains the same name: the rebase is clean but goes back to the Builder, not pushed", () => {
  const s = seed();
  const p = pr(s, "S1", { "pkg/row.go": "package pkg\n\ntype RowDocument struct{}\n" });
  merged(s, 203, { "pkg/doc.go": "package pkg\n\ntype RowDocument struct{ ID string }\n" });
  const c = crewOn(s.repo, p.wt, "S1", 210, "ENTAPPS-294"), w = world(c, true);
  beatLoop(c, w.io);
  assert.equal(c.loop.items[0].follow?.state, "clash");
  assert.equal(originHead(s, p.branch), p.head);
  assert.match(w.said.find((x) => x.kind === "github")!.text, /declares a name main already has:\n- RowDocument \(Go type\) at pkg\/row\.go:3, and on main at pkg\/doc\.go:3 \(#203\)/);
});

test("GitHub's conflict at a head the follow settled isn't sent to the Builder again", () => {
  const s = seed();
  const p = pr(s, "S1", { "web/table.ts": "export const table = 2;\n" });
  merged(s, 203, { "web/doc.ts": "export const doc = 3;\n" });
  const c = crewOn(s.repo, p.wt, "S1", 212, "ENTAPPS-294"), w = world(c, false);
  const facts = { state: "open", head: p.head, conflict: true, mergeable: false, ci: "success", failing: [], unresolved: 0, label: {}, said: [], threads: [], decision: null, reviews: [], merge: "dirty", base: null } as const;
  beatLoop(c, { ...w.io, facts: () => ({ ...facts, failing: [], label: {}, said: [], threads: [], reviews: [] }) });
  assert.equal(c.loop.items[0].follow?.state, "asked");
  assert.equal(c.loop.items[0].state, "pr-open");
  assert.equal(w.said.filter((x) => x.kind === "github").length, 0);
});

test("followStep: once per (head, main); a Builder or Reviewer on it, or a stacked step, isn't moved", () => {
  const read = { main: "m2", head: "h1", remote: "h1", dirty: 0, contains: false };
  assert.deepEqual(followStep(undefined, read, { state: "pr-open" }), { act: "rebase" });
  assert.deepEqual(followStep({ main: "m2", from: "h1", at: AT, state: "asked" }, read, { state: "pr-open" }), { act: "none" });
  assert.deepEqual(followStep({ main: "m1", from: "h1", at: AT, state: "left" }, read, { state: "pr-open" }), { act: "rebase" }, "main moved again: asked again");
  assert.deepEqual(followStep({ main: "m2", from: "h1", at: AT, state: "waits" }, read, { state: "pr-open" }), { act: "rebase" }, "a wait is tried again");
  assert.deepEqual(followStep(undefined, read, { state: "changes" }), { act: "none" });
  assert.deepEqual(followStep(undefined, read, { state: "pr-open", stacked: true }), { act: "none" });
  assert.deepEqual(followStep({ main: "m2", from: "h1", at: AT, state: "builder" }, { ...read, contains: true }, { state: "changes" }), { act: "clear" });
  assert.equal(followStep(undefined, { ...read, head: "h2" }, { state: "pr-open" }).act, "hold");
  assert.deepEqual(followStep(undefined, null, { state: "pr-open" }), { act: "none" });
  assert.match(conflictText({ sub: "X-1", pr: 212, main: "abcdef0123", f: { main: "abcdef0123", from: "h", at: AT, state: "builder", files: ["a.go"], with: [203, 204] } }), /changed on main by #203, #204: PR #212 collides with them there/);
});

test("goDecls and tsDecls: top level only, methods and indented names left out", () => {
  const go = goDecls("package pkg\n\nfunc init() {}\nfunc New() *T { return nil }\nfunc (t *T) Method() {}\nfunc Map[K comparable](k K) {}\ntype T struct {\n\tInner int\n}\nvar a, b = 1, 2\nconst (\n\tX = iota\n\tY\n)\n");
  assert.equal(go.pkg, "pkg");
  assert.deepEqual(go.decls.map((d) => `${d.kind} ${d.name}`), ["func New", "func Map", "type T", "var a", "var b", "const X", "const Y"]);
  const ts = tsDecls("export type A = 1;\ninterface B {}\nexport default function C() {}\nexport async function* D() {}\n  const nested = 1;\nexport declare const E: number;\nexport abstract class F {}\n");
  assert.deepEqual(ts.map((d) => `${d.exported ? "export " : ""}${d.kind} ${d.name}`), ["export type A", "interface B", "export function C", "export function D", "export const E", "export class F"]);
});
