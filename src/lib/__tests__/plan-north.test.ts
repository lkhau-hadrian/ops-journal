// Plans aligned to the epic's north star (gh#327, docs/task-lead-workshop.md §2): each design part
// names the north-star part it builds on (P-NORTH), or proposes one; a proposal goes to the PM as the
// next north-star version and holds only its own steps until Lannon approves it; a refusal tells the
// Planner and the next revision has to redraw it. The worked example is 536's plan under ENTAPPS-702.
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { readBlueprint } from "../blueprint-read.ts";
import type { Crew } from "../crew.ts";
import { checkNorth, northSection, starOfBlueprint, type NorthStar } from "../northstar.ts";
import { approve as approveStar, propose as proposeStar, refuseVersion, type NorthStarIo } from "../northstar-cli.ts";
import { nextSteps, northHeld, stepState, type Part, type Plan } from "../plan.ts";
import { approve, liftHeld, northRefused, propose, Refused, start, type Planned, type PlanIo } from "../plan-cli.ts";

const T0 = "2026-11-29T18:00:00.000Z", EPIC = "ENTAPPS-702", KEY = "ENTAPPS-536";
const part = (id: string, label: string, kind: string, what: string, files: string[], o: object = {}) => ({ id, label, kind, what, files, lands: [], ...o });
/** 702's v1, approved: the wireframes' parts. */
const V1: NorthStar = {
  epic: EPIC, dept: "legal", version: 1, status: "approved", written: T0, repo: "Hadrian-MTV/litt", read_from: { commit: "a85a04e", date: "2026-11-29" },
  design: {
    parts: [
      part("documents", "Deal and documents", "module", "Takes the deal's PDFs and finds their clauses.", ["clausereview.go"]),
      part("corpus", "Official text", "store", "Holds the FAR and DFARS text.", ["corpus.go"]),
      part("determine", "Determination", "module", "Decides which clauses apply.", ["determination.ts"]),
      part("pushback", "Stage 5", "module", "Checks compliance and drafts pushback.", [], { planned: true }),
    ] as NorthStar["design"]["parts"],
    links: [{ from: "documents", to: "determine", label: "the clauses found" }, { from: "corpus", to: "determine" }, { from: "determine", to: "pushback" }],
    machines: [],
  },
  outside: [{ id: "bedrock", label: "Bedrock", what: "Reads the PDFs." }],
  history: [{ version: 1, at: T0, by: "Lannon", words: "approved", what: "approved" }],
};
const subs = [{ key: "ENT-1", open: true }, { key: "ENT-2", open: true }, { key: "ENT-3", open: true }];
const step = (id: string, depends_on: string[], subtask: string) => ({ id, title: `Step ${id}`, subtask, changes: [`src/${id}.ts`], depends_on, criteria: [`npm test: ${id}`], size: { est: "S", loc: 80 } });
const ASK = { id: "classify", label: "Box classification", kind: "external", what: "Reads the ITAR or CUI label Box puts on a file.", links: [{ from: "classify", to: "documents", label: "the label" }], why: "570 reads the label Box sets" };
/** S1 on Official text, S2 on a part the north star hasn't got, S3 on Determination after S1. */
const draft = (parts?: Part[]) => ({
  summary: "536's rules first.", steps: [step("S1", [], "ENT-1"), step("S2", [], "ENT-2"), step("S3", ["S1"], "ENT-3")],
  design: { parts: parts ?? [
    { id: "text", label: "Corpus reader", kind: "module", steps: ["S1"], builds_on: ["corpus"] },
    { id: "label", label: "Box labels a file ITAR or CUI", kind: "external", steps: ["S2"], propose: ASK },
    { id: "why", label: "Why it applies", kind: "ui", steps: ["S3"], builds_on: ["determine"] },
  ], links: [] },
});

/** The north star's world in memory (northstar-cli), and a plan's world (plan-cli) wired to it as ops.ts wires them. */
function world() {
  let cur: NorthStar | null = JSON.parse(JSON.stringify(V1)), file: Plan | null = null;
  const kept = new Map<number, NorthStar>(), pm: string[] = [], told: string[] = [];
  const copy = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
  const ns: NorthStarIo = {
    now: () => T0, read: () => (cur ? copy(cur) : null),
    version: (n) => (cur?.version === n && cur.status === "approved" ? copy(cur) : kept.has(n) ? copy(kept.get(n)!) : null),
    save: (x) => { if (cur?.status === "approved" && cur.version < x.version) kept.set(cur.version, copy(cur)); cur = copy(x); },
    decide: () => {}, tellPm: (t) => pm.push(t),
  };
  const approved = () => (cur?.status === "approved" ? copy(cur) : kept.get((cur?.version ?? 1) - 1) ?? null);
  const open = new Set<string>();
  const io: PlanIo = {
    read: () => (file ? copy(file) : null), save: (p) => { file = copy(p); }, subtasks: () => subs, worktree: () => "/w",
    spawn: () => { open.add("tmux:p1"); return "tmux:p1"; }, brief: () => "brief", tell: (s, t) => { told.push(t); return open.has(s); },
    alive: (s) => !!s && open.has(s), close: () => {}, ping: () => {}, lead: () => {}, now: () => T0,
    north: () => ({ epic: EPIC, star: approved(), proposed: cur?.status === "proposed" ? copy(cur) : null }),
    proposeNorth: (e, d, from) => { const x = proposeStar(e, d, ns, from).northStar; pm.push(`asked: ${from}`); return x; },
  };
  const c = { key: KEY, workers: [], log: [] } as Crew;
  start(c, { lead: false, because: "plan it" }, io);
  return { io, ns, c: c as Planned, cur: () => cur, plan: () => file!, pm, told, approved };
}
const refused = (fn: () => unknown, re: RegExp) => assert.throws(fn, (e: unknown) => e instanceof Refused && re.test((e as Error).message));

test("north: a part that builds on nothing, or on a part the north star hasn't got, is refused with P-NORTH and its reason", () => {
  const f = checkNorth([{ id: "reader", label: "Box classification reader", kind: "module" }, { id: "intake", label: "Intake", kind: "module", builds_on: ["intake"] }] as Part[], { epic: EPIC, star: V1 });
  assert.deepEqual(f.map((x) => [x.rule, x.level, x.text]), [
    ["P-NORTH", "error", `the part "Box classification reader" builds on no part of ${EPIC}'s north star: name one in builds_on, or propose one`],
    ["P-NORTH", "error", `the part intake builds on "intake", which isn't a part of ${EPIC}'s north star (its parts: documents, corpus, determine, pushback)`],
  ]);
  const w = world();
  refused(() => propose(w.c, draft([{ id: "reader", label: "Box classification reader", kind: "module", steps: ["S1", "S2", "S3"] }] as Part[]), w.io), /the plan is refused \(1 problem\):\n- the part "Box classification reader" builds on no part of ENTAPPS-702's north star/);
  assert.equal(w.plan().revision, 0, "nothing proposed");
});

test("north: building on a part with no code yet is a P-NORTH-PLANNED warning; an outside thing counts; no north star is one warning", () => {
  const f = checkNorth([{ id: "s11", label: "Pushback drafts", kind: "module", steps: ["S11"], builds_on: ["pushback", "bedrock"] }] as Part[], { epic: EPIC, star: V1 });
  assert.deepEqual(f.map((x) => [x.rule, x.level, x.text]), [["P-NORTH-PLANNED", "warn", "S11 builds on pushback, which has no code yet: S11 is where it starts"]]);
  assert.deepEqual(checkNorth([{ id: "x", label: "X", kind: "ui" }] as Part[], { epic: EPIC, star: null }).map((x) => [x.rule, x.level, x.text]), [["P-NORTH", "warn", `${EPIC} has no north star yet: the plan isn't checked against one`]]);
});

test("north: a part that proposes saves with a warning, makes v2 proposed naming its plan and step, and holds only its steps", () => {
  const w = world();
  const r = propose(w.c, draft(), w.io);
  assert.equal(r.plan.revision, 1);
  assert.deepEqual(r.warnings.filter((x) => x.rule === "P-NORTH").map((x) => x.text), [`"Box labels a file ITAR or CUI" proposes a north-star part, Box classification: it goes to the project manager, and S2 waits on Lannon's word`]);
  const v2 = w.cur()!;
  assert.deepEqual([v2.version, v2.status, v2.from], [2, "proposed", [`${KEY} r1, S2`]]);
  assert.deepEqual(v2.design.parts.find((p) => p.id === "classify"), { id: "classify", label: "Box classification", kind: "external", what: ASK.what, files: [], planned: true, lands: [] });
  assert.ok(v2.design.links.some((l) => l.from === "classify" && l.to === "documents"));
  assert.deepEqual(w.pm, [`asked: ${KEY} r1, S2`]);
  assert.deepEqual(w.c.plan.north, { epic: EPIC, waits: [{ star: "classify", label: "Box classification", part: "label", steps: ["S2"], version: 2 }] });
  // Approve the plan: S1 starts, S2 waits on the north-star change, S3 waits on S1.
  approve(w.c, 1, { lead: false, because: "go" }, w.io);
  const run = { steps: {}, north: northHeld(w.c.plan) };
  assert.deepEqual(nextSteps(w.plan(), run).start, ["S1"]);
  const boxes = stepState(w.plan(), run);
  assert.deepEqual([boxes.S2.state, boxes.S2.word], ["waiting", "waits on the north star"]);
  assert.equal(boxes.S3.word, "waits on S1");
  // Lannon approves v2: the next beat's lift frees S2, and 536 lands on the new part.
  approveStar(EPIC, 2, "yes, Box's label", w.ns);
  assert.deepEqual(w.cur()!.design.parts.find((p) => p.id === "classify")!.lands, [KEY]);
  assert.equal(liftHeld(w.c, w.approved()), true);
  assert.equal(w.c.plan.north, undefined);
  assert.deepEqual(nextSteps(w.plan(), { steps: {}, north: northHeld(w.c.plan) }).start, ["S1", "S2"]);
  assert.match(w.c.log.at(-1)!.text, /approved ENTAPPS-702's north star v2 with Box classification: S2 can start/);
});

test("north: a refused proposal tells the Planner, keeps its step held, and the next revision that asks again is refused", () => {
  const w = world();
  propose(w.c, draft(), w.io);
  refuseVersion(EPIC, 2, "Box doesn't label files yet", w.ns, "lannon");
  assert.deepEqual(northRefused(w.c, EPIC, 2, "Box doesn't label files yet", w.io), ["classify"]);
  assert.match(w.told.at(-1)!, /Lannon refused the north-star part 'Box classification': "Box doesn't label files yet"\. Redraw "label" on the parts there are, or send a Change\./);
  assert.deepEqual(northHeld(w.c.plan), ["S2"], "still held");
  assert.equal(liftHeld(w.c, w.approved()), false, "v1 hasn't got it: nothing lifts");
  w.c.plan.ask = undefined;
  const io = { ...w.io, read: () => ({ ...w.plan(), status: "changes" as const }) };
  refused(() => propose(w.c, draft(), io), /Lannon refused the north-star part "Box classification": "Box doesn't label files yet"\. Draw "Box labels a file ITAR or CUI" on the parts there are/);
  // Redrawn on the parts there are: it passes, and the hold goes.
  const redrawn = draft().design.parts.map((p) => (p.id === "label" ? { id: "label", label: "Box labels, read in documents", kind: "module", steps: ["S2"], builds_on: ["documents"] } : p)) as Part[];
  propose(w.c, draft(redrawn), io);
  assert.deepEqual(northHeld(w.c.plan), []);
});

test("north: a proposal whose links name a part the north star hasn't got is refused before anything is saved", () => {
  const w = world(), bad = draft().design.parts.map((p) => (p.propose ? { ...p, propose: { ...ASK, links: [{ from: "classify", to: "ledger" }] } } : p)) as Part[];
  refused(() => propose(w.c, draft(bad), w.io), /the north-star part "Box classification" can't join ENTAPPS-702's north star: the link classify → ledger names ledger, a part that isn't drawn/);
  assert.equal(w.cur()!.version, 1, "no proposal made");
});

test("north: the Planner's brief carries the approved north star, never a proposed one; none is one line", () => {
  const brief = northSection(EPIC, V1).join("\n");
  assert.match(brief, /^The north star \(ENTAPPS-702 v1\)/);
  assert.match(brief, /- corpus \(store\) Official text: Holds the FAR and DFARS text\. Files: corpus\.go\./);
  assert.match(brief, /- pushback \(module\) Stage 5: Checks compliance and drafts pushback\. No code yet\./);
  assert.match(brief, /Links: Deal and documents → Determination: the clauses found; Official text → Determination; Determination → Stage 5\./);
  assert.match(brief, /Outside: bedrock \(Bedrock: Reads the PDFs\.\)\./);
  assert.match(brief, /write their ids in the part's builds_on\. If what you draw belongs to none of them, don't stretch one to fit\. Put propose on the part instead/);
  // The plan's world gives the brief the approved version: with v2 proposed, v1 is what it reads.
  const w = world();
  propose(w.c, draft(), w.io);
  assert.equal(w.cur()!.status, "proposed");
  const shown = northSection(EPIC, w.io.north!()!.star).join("\n");
  assert.match(shown, /ENTAPPS-702 v1/);
  assert.doesNotMatch(shown, /Box classification/);
  assert.deepEqual(northSection(EPIC, null), [`The north star: ${EPIC} has no approved north star yet, so the plan isn't checked against one. Leave builds_on out.`]);
});

test("north: a Mission Control plan is checked against the blueprint's parts; a new part goes in its blueprint change, never propose", () => {
  const star = starOfBlueprint("gh#327", readBlueprint(path.resolve(import.meta.dirname, "../../..")));
  assert.equal(star.design.parts.length, 17);
  const ctx = { epic: "gh#327", star, issue: true };
  assert.deepEqual(checkNorth([{ id: "x", label: "X", kind: "module", builds_on: ["intake"] }] as Part[], ctx).map((f) => f.rule + ": " + f.text.split(" (")[0]), [`P-NORTH: the part x builds on "intake", which isn't a part of Mission Control's blueprint`]);
  assert.deepEqual(checkNorth([{ id: "x", label: "X", kind: "module", builds_on: ["plans", "workshop"] }] as Part[], ctx), []);
  assert.deepEqual(checkNorth([{ id: "x", label: "X", kind: "module", builds_on: ["newpart"] }] as Part[], { ...ctx, added: ["newpart"] }), [], "a part its blueprint change adds");
  assert.match(checkNorth([{ id: "x", label: "X", kind: "module", propose: ASK }] as Part[], ctx).map((f) => f.text).join("\n"), /proposes "Box classification", but Mission Control's north star is the blueprint: add the part in the plan's blueprint change/);
  assert.match(northSection("gh#327", star, true)[0], /^The north star \(Mission Control's master blueprint v\d+\)/);
});
