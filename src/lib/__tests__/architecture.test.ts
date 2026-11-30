// The Architecture section (gh#358), against a seeded ~/.ops and a real git repo: a plan of 3 change
// sets, each squash-merged as its own commit on main (one unrelated commit between them), read from
// git at each merge commit and from a gh that only says which commit each PR merged as. The section
// names the parts each PR touched, its files and lines, the imports that now cross parts (TS and Go),
// and the files in no part; it goes to the epic's PM with a north star draft, and the north star
// itself isn't written. The worked example is the north star test's ENTAPPS-702.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "ops-arch-"));
process.env.OPS_HOME = home;
const ar = await import("../architecture-read.ts");
const { archLine, archText } = await import("../architecture.ts");
const { checkNorthStar } = await import("../northstar.ts");
const { propose } = await import("../northstar-cli.ts");
const { northStarFile } = await import("../roadmap-store.ts");
const { unread } = await import("../inbox.ts");
const { factParts } = await import("../framework-facts.ts");
const { newLoop } = await import("../build-loop.ts");
type Plan = import("../plan.ts").Plan;
type Planned = import("../plan-cli.ts").Planned;
type NorthStar = import("../northstar.ts").NorthStar;

const KEY = "ENTAPPS-536", EPIC = "ENTAPPS-702", T0 = "2026-11-29T17:00:00.000Z";
const API = "backend/internal/api", CR = "backend/clausereview", FE = "frontend/src/clausereview";

// ---- the repo: main before the plan, then three squash merges --------------------------------------

const repo = fs.mkdtempSync(path.join(os.tmpdir(), "litt-"));
const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], { cwd: repo, encoding: "utf8" }).trim();
const write = (files: Record<string, string | null>) => { for (const [f, s] of Object.entries(files)) { const p = path.join(repo, f); if (s === null) fs.rmSync(p); else { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s); } } };
const commit = (msg: string, files: Record<string, string | null>) => { write(files); git("add", "-A"); git("commit", "-qm", msg); return git("rev-parse", "HEAD"); };
git("init", "-q", "-b", "main");
commit("main before the plan", {
  "backend/go.mod": "module github.com/Hadrian-MTV/litt/backend\n\ngo 1.22\n",
  [`${API}/clausereview.go`]: "package api\n\nfunc Review() {}\n",
  [`${API}/legacy.go`]: "package api\n\nfunc Old() {}\n",
  [`${CR}/corpus.go`]: "package clausereview\n\nfunc Corpus() {}\n",
  [`${CR}/rules.go`]: "package clausereview\n\nfunc Rules() {}\n",
  [`${FE}/determination.ts`]: "export const determine = () => 1;\n",
  [`${FE}/store.ts`]: 'import { determine } from "./determination";\nexport const save = () => determine();\n', // records → determine, already
  "README.md": "# litt\n",
});
const base = git("rev-parse", "HEAD");
// S1: the determination is kept (a new import: determine → records, which the north star draws).
const s1 = commit("Records keep the determination (#101)", {
  [`${FE}/determination.ts`]: 'import { save } from "./store";\nexport const determine = () => 1;\nexport const keep = () => save();\n',
  [`${FE}/store.ts`]: 'import { determine } from "./determination";\nexport const save = () => determine();\nexport const list = () => [];\n',
});
// S2: the documents read the corpus and rules package (Go), legacy.go goes, classify.go is new and in no part.
const s2 = commit("Documents read the official text and the rules (#102)", {
  [`${API}/clausereview.go`]: 'package api\n\nimport "github.com/Hadrian-MTV/litt/backend/clausereview"\n\nfunc Review() { clausereview.Corpus(); clausereview.Rules() }\n',
  [`${API}/legacy.go`]: null,
  [`${API}/classify.go`]: "package api\n\nfunc Classify() {}\n",
});
commit("Someone else's README (#99)", { "README.md": "# litt\n\nLegal's tools.\n" }); // not the plan's: never counted
// S3: Stage 5's first file (in no part: the pushback part is planned, with no files), and a doc.
const s3 = commit("Pushback drafts from the determination (#103)", {
  [`${FE}/pushback.ts`]: 'import { determine } from "./determination";\nexport const pushback = () => determine();\n',
  "docs/pushback.md": "# Pushback\n",
});

// ---- ~/.ops: the plan, its crew, the kick-off naming the epic, the approved north star -------------

const PRS: Record<number, { sha: string; mergedAt: string; step: string }> = {
  101: { sha: s1, mergedAt: "2026-11-29T18:00:00Z", step: "S1" },
  102: { sha: s2, mergedAt: "2026-11-29T19:00:00Z", step: "S2" },
  103: { sha: s3, mergedAt: "2026-11-29T21:00:00Z", step: "S3" },
};
const url = (n: number) => `https://github.com/Hadrian-MTV/litt/pull/${n}`;
const plan: Plan = {
  key: KEY, revision: 2, status: "approved", written: T0, summary: "FAR/DFARS determination, kept and pushed back", questions: [], approved: { at: T0, revision: 2, words: "go" }, changes: [],
  design: { parts: [], links: [], machines: [] },
  steps: Object.entries(PRS).map(([, p], n) => ({ id: p.step, title: ["Records keep the determination", "Documents read the official text and the rules", "Pushback drafts from the determination"][n], subtask: `ENTAPPS-${537 + n}`, changes: [], depends_on: [], criteria: ["npm test"], size: { est: "S" as const } })),
};
const crewOf = (states: ("merged" | "pr-open")[]): Planned => {
  const steps = Object.fromEntries(Object.entries(PRS).map(([n, p], i) => {
    const l = newLoop(KEY, { repo, worktree: `${repo}-s${i + 1}`, base }, p.step);
    l.items.push({ key: `ENTAPPS-${537 + i}`, state: states[i], queued: T0, updated: p.mergedAt, rounds: [], pr: { number: Number(n), url: url(Number(n)), ...(states[i] === "merged" ? { merged: p.mergedAt } : {}) } });
    return [p.step, l];
  }));
  return { key: KEY, workers: [], log: [], plan: { since: T0, because: "go", steps } } as Planned;
};
const STAR: NorthStar = {
  epic: EPIC, dept: "legal", version: 1, status: "approved", written: T0, repo: "Hadrian-MTV/litt", read_from: { commit: base.slice(0, 7), date: "2026-11-29" },
  design: {
    parts: [
      { id: "documents", label: "Deal and documents", kind: "module", what: "Takes the deal's PDFs and finds their clauses.", files: [`${API}/clausereview.go`, `${API}/legacy.go`], lands: [] },
      { id: "corpus", label: "Official text", kind: "store", what: "Holds the FAR and DFARS text.", files: [`${CR}/corpus.go`], lands: [] },
      { id: "rules", label: "Legal's rules", kind: "store", what: "Legal's thresholds and clause rules.", files: [`${CR}/rules.go`], lands: [] },
      { id: "determine", label: "Determination", kind: "module", what: "Decides which clauses apply, and shows why.", files: [`${FE}/determination.ts`], lands: [] },
      { id: "records", label: "Records", kind: "store", what: "Keeps deals and decisions.", files: [`${FE}/store.ts`], lands: [] },
      { id: "pushback", label: "Stage 5", kind: "module", what: "Checks compliance and drafts pushback.", files: [], planned: true, lands: [] },
    ],
    links: [{ from: "documents", to: "determine" }, { from: "corpus", to: "determine" }, { from: "rules", to: "determine" }, { from: "determine", to: "pushback" }, { from: "determine", to: "records" }, { from: "bedrock", to: "documents" }],
    machines: [],
  },
  outside: [{ id: "bedrock", label: "Bedrock", what: "Reads the PDFs." }],
  history: [{ version: 1, at: T0, by: "Lannon", words: "yes", what: "approved" }],
};
const json = (f: string, x: unknown) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(x, null, 2)); };
json(path.join(home, "plans", `${KEY}.json`), plan);
json(path.join(home, "plans", `${KEY}.kickoff.json`), { key: KEY, pm: { epic: EPIC } });
json(path.join(home, "crew", `${KEY}.json`), crewOf(["merged", "merged", "merged"]));
json(northStarFile(EPIC), STAR);
const starBytes = fs.readFileSync(northStarFile(EPIC), "utf8");

/** The real world but gh: it only says which commit each PR merged as. */
const ghAsked: number[] = [];
const io = { ...(await ar.liveArchIo(repo)), now: () => "2026-11-29T22:00:00.000Z", slug: () => "Hadrian-MTV/litt", merge: (_slug: string, n: number) => { ghAsked.push(n); const p = PRS[n]; return p ? { number: n, url: url(n), title: `#${n}`, mergedAt: p.mergedAt, sha: p.sha } : null; } };

test("gh#358: a change set still open: no report yet, and the beat doesn't ask for one", () => {
  const open = crewOf(["merged", "merged", "pr-open"]);
  assert.equal(ar.allMerged(open, plan), false);
  assert.equal(ar.architectureDue(open, plan), false);
  assert.deepEqual(ar.changeSetsOf(open, plan).map((s) => s.state), ["merged", "merged", "open"]);
  assert.throws(() => ar.runArchitecture(KEY, { ...io, crew: () => open }), /1 of 3 change sets of ENTAPPS-536's plan are still open \(S3\)/);
  assert.equal(ar.allMerged(crewOf(["merged", "merged", "merged"]), plan), true, "the last merge is what the beat waits for");
});

test("gh#358 AC-1: the Architecture section names the parts, their files and lines, the new cross-part imports and what's in no part", () => {
  const { report: r } = ar.runArchitecture(KEY, io);
  assert.equal(r.base, base, "read from the commit before the first PR");
  assert.equal(r.head, s3, "to the last PR's merge commit");
  assert.deepEqual(r.prs.map((p) => [p.step, p.number]), [["S1", 101], ["S2", 102], ["S3", 103]]);
  // The parts, in the north star's order, with each file and its lines from git.
  assert.deepEqual(r.parts.map((p) => ({ id: p.id, files: p.files.map((f) => [f.path, f.change, f.add, f.del, f.prs]), lines: [p.add, p.del], added: p.added, removed: p.removed })), [
    { id: "documents", files: [[`${API}/clausereview.go`, "modified", 3, 1, [102]], [`${API}/legacy.go`, "removed", 0, 3, [102]]], lines: [3, 4], added: 0, removed: 1 },
    { id: "determine", files: [[`${FE}/determination.ts`, "modified", 2, 0, [101]]], lines: [2, 0], added: 0, removed: 0 },
    { id: "records", files: [[`${FE}/store.ts`, "modified", 1, 0, [101]]], lines: [1, 0], added: 0, removed: 0 },
  ]);
  // Every file the three PRs changed (the README between them isn't one), added and removed, with lines.
  assert.deepEqual(r.totals, { files: 7, added: 3, removed: 1, add: 12, del: 4 });
  // New links: imports that now cross parts. records → determine was there before, so it isn't new; Go's package import reaches both files.
  assert.deepEqual(r.links.map((l) => [l.from, l.to, l.drawn, l.via]), [
    ["documents", "corpus", false, [`${API}/clausereview.go → ${CR}/corpus.go`]],
    ["documents", "rules", false, [`${API}/clausereview.go → ${CR}/rules.go`]],
    ["determine", "records", true, [`${FE}/determination.ts → ${FE}/store.ts`]],
  ]);
  assert.deepEqual(r.gone, []);
  // In no part yet: code only (the doc isn't), each with where it most likely goes.
  assert.deepEqual(r.unplaced.map((u) => [u.path, u.add, u.suggest]), [
    [`${API}/classify.go`, 3, { part: "documents", why: "the files beside it" }],
    [`${FE}/pushback.ts`, 2, { part: "determine", why: "its imports: determine 1" }],
  ]);
  assert.equal(archLine(r), "3 parts touched (Deal and documents, Determination, Records), +3 files −1, +12 −4 lines, 3 new links, 2 files in no part");
  assert.deepEqual(ghAsked.sort(), [101, 102, 103], "gh only for the merge commits; the rest is git");
});

test("gh#358 AC-2: the PM's inbox gets the report, with a north star draft where a part changed shape", () => {
  const run = ar.runArchitecture(KEY, io, { send: true });
  assert.equal(run.pm, EPIC);
  assert.equal(run.told, true);
  const [msg, ...more] = unread(`pm.${EPIC}`);
  assert.equal(more.length, 0);
  assert.equal(msg.kind, "architecture");
  assert.equal(msg.key, `architecture:${KEY}:r2`);
  assert.match(msg.text, /ENTAPPS-536's plan r2 is done: 3 change sets merged \(#101, #102, #103\)\. Architecture, from git at [0-9a-f]{7}\.\.[0-9a-f]{7} against the north star v1:/);
  assert.match(msg.text, /- Parts touched: Deal and documents \(2 files, \+3 −4, 1 removed\); Determination \(1 file, \+2 −0\); Records \(1 file, \+1 −0\)/);
  assert.match(msg.text, /- Files: 7 \(3 added, 1 removed\), \+12 −4 lines: backend\/internal\/api\/legacy\.go \(removed\) \+0 −3/);
  assert.match(msg.text, /- New links: documents → corpus \(not on the north star\), .*; documents → rules \(not on the north star\), .*; determine → records, .*determination\.ts → .*store\.ts\n/);
  assert.match(msg.text, /- In no part: backend\/internal\/api\/classify\.go \(suggest documents, the files beside it\); frontend\/src\/clausereview\/pushback\.ts \(suggest determine/);
  assert.match(msg.text, /Your write-up's design part carries it as one line: "ENTAPPS-536: 3 parts touched/);
  // The draft: under ~/.ops/drafts, named for the ticket so the PM's own draft is never overwritten.
  const file = path.join(home, "drafts", EPIC, `northstar.${KEY}.json`);
  assert.equal(run.draft?.path, file);
  assert.ok(msg.text.includes(`ops northstar propose ${EPIC} --file ${file} --from "${KEY} r2"`));
  assert.match(msg.text, /It waits on Lannon's approve; nothing changes in the north star until then\./);
  const draft = JSON.parse(fs.readFileSync(file, "utf8"));
  const parts = Object.fromEntries((draft.design.parts as { id: string; files: string[] }[]).map((p) => [p.id, p.files]));
  assert.deepEqual(parts.documents, [`${API}/clausereview.go`, `${API}/classify.go`], "legacy.go left, classify.go joined the part beside it");
  assert.deepEqual(parts.determine, [`${FE}/determination.ts`, `${FE}/pushback.ts`]);
  assert.deepEqual(draft.design.links.slice(-2), [{ from: "documents", to: "corpus", label: "imports, new in ENTAPPS-536" }, { from: "documents", to: "rules", label: "imports, new in ENTAPPS-536" }]);
  assert.equal(draft.read_from.commit, s3.slice(0, 7));
  assert.deepEqual(checkNorthStar(draft).filter((f) => f.level === "error"), [], "the draft passes the check propose runs");
  assert.match(draft.what, /^From ENTAPPS-536's 3 merged change sets \(#101, #102, #103\): 2 parts changed, \+2 links$/);
  // Sent once: the crew records it, and the same report again is the same inbox file.
  const c = JSON.parse(fs.readFileSync(path.join(home, "crew", `${KEY}.json`), "utf8")) as Planned;
  assert.deepEqual(c.plan.architecture, { at: "2026-11-29T22:00:00.000Z", revision: 2, pm: EPIC, draft: file });
  assert.match(c.log.at(-1)!.text, /Every change set of ENTAPPS-536's plan merged: the Architecture section is in its completion report \(3 parts touched, 3 new links\), and went to ENTAPPS-702's project manager, with a north star draft/);
  assert.equal(ar.runArchitecture(KEY, io, { send: true }).told, false);
  assert.equal(unread(`pm.${EPIC}`).length, 1);
});

test("gh#358 AC-3: nothing is written to the north star; the draft only becomes a proposal, which still waits on his approve", () => {
  assert.equal(fs.readFileSync(northStarFile(EPIC), "utf8"), starBytes, "the north star file is byte for byte what it was");
  assert.deepEqual(fs.readdirSync(path.dirname(northStarFile(EPIC))), [`${EPIC}.northstar.json`], "no new version beside it");
  // What the PM does next, in a world of its own: the draft proposes as v2, proposed, and v1 stays the approved one.
  let cur: NorthStar | null = JSON.parse(starBytes);
  const draft = JSON.parse(fs.readFileSync(path.join(home, "drafts", EPIC, `northstar.${KEY}.json`), "utf8"));
  const x = propose(EPIC, draft, { now: () => T0, read: () => cur, version: (n) => (n === 1 ? JSON.parse(starBytes) : null), save: (ns) => { cur = ns; }, decide: () => assert.fail("a proposal decides nothing") }, `${KEY} r2`);
  assert.equal(x.northStar.status, "proposed");
  assert.equal(x.base?.version, 1);
});

test("gh#358: the write-ups: the ticket's design part carries the Architecture section, the PM's one line per finished ticket", () => {
  const r = ar.readArchitecture(KEY)!;
  assert.equal(r.key, KEY);
  const ticket = factParts({ subject: { kind: "ticket", id: KEY }, design: { key: KEY, revision: 2, parts: 0, links: 0, arch: r }, missing: [] });
  assert.equal(ticket.design?.line, `Architecture: ${archLine(r)}`);
  assert.match(ticket.design!.html!, /<h3>Architecture<\/h3>/);
  for (const s of ["Deal and documents", "backend/internal/api/legacy.go", "+3 −4", "determine → records", "documents → corpus (not on the north star)", "In no part yet", "suggest documents"]) assert.ok(ticket.design!.html!.includes(s.replace(/</g, "&lt;").replace(/>/g, "&gt;")), s);
  assert.deepEqual(ar.architecturesOf(EPIC).map((a) => a.key), [KEY]);
  const project = factParts({ subject: { kind: "project", id: EPIC }, design: { key: EPIC, revision: 0, parts: 0, links: 0, lines: [{ key: KEY, line: archLine(r) }] }, missing: [] });
  assert.equal(project.design?.line, "1 ticket done, what each did to the architecture");
  assert.ok(project.design!.html!.includes(`<strong>${KEY}</strong>: ${archLine(r)}`));
});

test("gh#358: with no north star yet, every code file is in no part and the PM is asked to draw one, with no draft", () => {
  const r = ar.runArchitecture(KEY, { ...io, northStar: () => null });
  assert.equal(r.draft, null);
  assert.deepEqual(r.report.parts, []);
  assert.equal(r.report.unplaced.length, 5, "the five code files the PRs left on main");
  assert.match(archText(r.report, {}), /Draw ENTAPPS-702's north star first \(ops northstar show ENTAPPS-702\), with these files in it\./);
});

// ---- retries (the director's word, 29 Nov): gh down or offline is asked again; no repo is recorded once and stops --------

/** A finished plan's crew held in memory, its saves counted, its change sets in `repoOf`'s repo. */
const held = (repoOf: (i: number) => string) => {
  const c = crewOf(["merged", "merged", "merged"]), saved: Planned[] = [];
  for (const [i, l] of Object.values(c.plan.steps!).entries()) l.repo = repoOf(i);
  return { c, saved, io: { ...io, crew: () => c, saveCrew: (x: Planned) => saved.push(JSON.parse(JSON.stringify(x))) } };
};

test("gh#358 retries: gh down records nothing, so the next beat asks again", () => {
  const h = held(() => repo);
  assert.throws(() => ar.runArchitecture(KEY, { ...h.io, merge: () => null }, { send: true }), (e: unknown) => e instanceof ar.Refused && !(e instanceof ar.Failed) && /gh didn't answer for Hadrian-MTV\/litt#101/.test((e as Error).message));
  assert.equal(h.c.plan.architecture, undefined);
  assert.deepEqual(h.saved, []);
  assert.equal(ar.architectureDue(h.c, plan), true, "still due: the next beat runs it again");
  // gh back: the same crew gets its report.
  assert.equal(ar.runArchitecture(KEY, h.io, { send: true }).report.parts.length, 3);
  const made = (h.c.plan as Planned["plan"]).architecture; // read again: the assert above narrowed it
  assert.ok(made && !made.failed, "made, not failed");
  assert.equal(ar.architectureDue(h.c, plan), false);
});

test("gh#358 retries: offline (a merge commit git doesn't have and can't fetch) records nothing either", () => {
  const h = held(() => repo), gone = "0123456789abcdef0123456789abcdef01234567";
  const merge = (_s: string, n: number) => ({ number: n, url: url(n), title: `#${n}`, mergedAt: PRS[n].mergedAt, sha: n === 102 ? gone : PRS[n].sha });
  assert.throws(() => ar.runArchitecture(KEY, { ...h.io, merge }, { send: true }), (e: unknown) => e instanceof ar.Refused && !(e instanceof ar.Failed) && /git couldn't fetch Hadrian-MTV\/litt for #102's merge commit \(offline\?\): the next beat tries again/.test((e as Error).message));
  assert.equal(h.c.plan.architecture, undefined);
  assert.equal(ar.architectureDue(h.c, plan), true);
});

test("gh#358 retries: the repo gone from the machine is recorded as failed once, with why, and the beat stops asking", () => {
  const h = held((i) => path.join(os.tmpdir(), `litt-gone-${i}`));
  assert.throws(() => ar.runArchitecture(KEY, h.io, { send: true }), (e: unknown) => e instanceof ar.Failed && /^ENTAPPS-536's repo isn't on this machine any more \(.*litt-gone-0, .*litt-gone-1, .*litt-gone-2\)$/.test((e as Error).message));
  assert.deepEqual({ ...h.c.plan.architecture, failed: undefined }, { at: "2026-11-29T22:00:00.000Z", revision: 2, pm: EPIC, failed: undefined });
  assert.match(h.c.plan.architecture!.failed!, /repo isn't on this machine any more/);
  assert.equal(h.saved.length, 1, "saved once");
  assert.match(h.c.log.at(-1)!.text, /couldn't be made: ENTAPPS-536's repo isn't on this machine any more .*Mission Control won't try again/);
  assert.equal(ar.architectureDue(h.c, plan), false, "the beat doesn't ask again");
  assert.equal(unread(`pm.${EPIC}`).length, 1, "and the PM wasn't told anything new");
  // Without --send (ops architecture printing), the same refusal records nothing.
  const dry = held((i) => path.join(os.tmpdir(), `litt-gone-${i}`));
  assert.throws(() => ar.runArchitecture(KEY, dry.io), ar.Failed);
  assert.equal(dry.c.plan.architecture, undefined);
});

test("gh#358 retries: a plan that names no repo is recorded as failed once, with why, and the beat stops asking", () => {
  const h = held(() => "");
  assert.throws(() => ar.runArchitecture(KEY, h.io, { send: true }), (e: unknown) => e instanceof ar.Failed && (e as Error).message === "ENTAPPS-536's plan names no repo for its merged change sets");
  assert.equal(h.c.plan.architecture?.failed, "ENTAPPS-536's plan names no repo for its merged change sets");
  assert.equal(h.saved.length, 1);
  assert.equal(ar.architectureDue(h.c, plan), false);
});
