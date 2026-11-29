// An epic's north star (gh#326, docs/task-lead-workshop.md §1): propose checks the draft with #174's
// P-DESIGN rules; only Lannon approves, pinned to the version proposed; approving writes one decision
// line and one history entry and keeps the version before on disk; a Mission Control epic reads the
// master blueprint and is never written. The worked example is the wireframes' ENTAPPS-702.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { Blueprint } from "../blueprint.ts";
import type { Decision } from "../decisions.ts";
import { approvedOf, checkNorthStar, diffNorthStar, MC_POINTER, northStarToVerify, partsLine, starOfBlueprint, type NorthStar } from "../northstar.ts";
import { approve, propose, Refused, refuseVersion, show, type NorthStarIo } from "../northstar-cli.ts";

const EPIC = "ENTAPPS-702";
const V1 = {
  dept: "legal", repo: "Hadrian-MTV/litt", read_from: { commit: "a85a04e", date: "2026-11-29" },
  design: {
    parts: [
      { id: "documents", label: "Deal and documents", kind: "module", what: "Takes the deal's PDFs and finds their clauses.", files: ["backend/internal/api/clausereview.go"] },
      { id: "corpus", label: "Official text", kind: "store", what: "Holds the FAR and DFARS text and its past versions.", files: ["clausereview/corpus.go"] },
      { id: "rules", label: "Legal's rules", kind: "store", what: "Legal's thresholds, clause rules and facts.", files: ["clausereview/rules.go"] },
      { id: "determine", label: "Determination", kind: "module", what: "Decides which clauses apply, and shows why.", files: ["frontend/src/clausereview/determination.ts"] },
      { id: "records", label: "Records", kind: "store", what: "Keeps deals and decisions.", files: ["clausereview/store.go"] },
      { id: "pushback", label: "Stage 5", kind: "module", what: "Checks compliance and drafts pushback.", files: [], planned: true },
    ],
    links: [{ from: "documents", to: "determine", label: "the clauses found" }, { from: "corpus", to: "determine" }, { from: "rules", to: "determine" }, { from: "determine", to: "pushback" }, { from: "determine", to: "records" }, { from: "bedrock", to: "documents" }],
    machines: [],
  },
  outside: [{ id: "bedrock", label: "Bedrock", what: "Reads the PDFs." }],
};
/** v2: 536's plan asks for Box classification, feeding Deal and documents. */
const V2 = { ...V1, design: { ...V1.design, parts: [...V1.design.parts, { id: "classify", label: "Box classification", kind: "external", what: "Reads the ITAR or CUI label Box puts on a file.", files: [] }], links: [...V1.design.links, { from: "classify", to: "documents" }] } };

/** A fake world: the current version and the kept ones in memory, every decision and PM message counted. */
function world(at = "2026-11-29T18:00:00.000Z") {
  let cur: NorthStar | null = null;
  const kept = new Map<number, NorthStar>(), decided: Omit<Decision, "ts">[] = [], told: string[] = [], clock = { at };
  const copy = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
  const io: NorthStarIo = {
    now: () => clock.at,
    read: () => (cur ? copy(cur) : null),
    version: (n) => (cur?.version === n && cur.status === "approved" ? copy(cur) : kept.has(n) ? copy(kept.get(n)!) : null),
    save: (ns) => { if (cur?.status === "approved" && cur.version < ns.version) kept.set(cur.version, copy(cur)); cur = copy(ns); },
    decide: (d) => decided.push(d),
    tellPm: (text) => told.push(text),
  };
  return { io, decided, told, clock, kept, cur: () => cur };
}
const refused = (fn: () => unknown, re: RegExp) => assert.throws(fn, (e: unknown) => e instanceof Refused && re.test((e as Error).message));

test("northstar: propose checks the draft with P-DESIGN: a link to a part that isn't drawn is refused, with its reason", () => {
  const w = world(), broken = { ...V1, design: { ...V1.design, links: [...V1.design.links, { from: "determine", to: "ledger" }] } };
  refused(() => propose(EPIC, broken, w.io), /the north star is refused:\n- the link determine → ledger names ledger, a part that isn't drawn/);
  assert.equal(w.cur(), null);
  assert.deepEqual(checkNorthStar(broken).filter((f) => f.level === "error").map((f) => f.rule), ["P-DESIGN"]);
  // Two parts with one id, a machine move to a state it doesn't have, and a part with no sentence.
  const dup = { ...V1, design: { ...V1.design, parts: [...V1.design.parts, V1.design.parts[0]], machines: [{ of: "deal", start: "new", states: ["new", "done"], moves: [{ from: "new", to: "sent", on: "send" }] }] } };
  assert.deepEqual(checkNorthStar(dup).map((f) => f.text), ["two parts are called documents", "deal's move new → sent names sent, which isn't one of its states"]);
  assert.match(checkNorthStar({ ...V1, design: { ...V1.design, parts: [{ ...V1.design.parts[0], what: "" }] } })[0].text, /documents has no what/);
});

test("northstar: propose saves v1 proposed with its history line and the needs-you mark; nothing is approved yet", () => {
  const w = world(), { northStar: ns, base } = propose(EPIC, V1, w.io);
  assert.deepEqual([ns.version, ns.status, ns.dept, ns.design.parts.length, base], [1, "proposed", "legal", 6, null]);
  assert.deepEqual(ns.history, [{ version: 1, at: w.clock.at, by: "the project manager", words: "", what: "6 parts, drawn from Hadrian-MTV/litt at a85a04e" }]);
  assert.deepEqual(northStarToVerify(ns), { revision: 1, since: w.clock.at, words: "North star to verify" });
  assert.equal(approvedOf(ns, w.io.version), null);
  assert.deepEqual(w.decided, []);
});

test("northstar: approve is pinned to the proposed version, and refused from a seat", () => {
  const w = world();
  propose(EPIC, V1, w.io); approve(EPIC, 1, "yes, v1", w.io);
  propose(EPIC, V2, w.io, "ENTAPPS-536 r1, S10");
  refused(() => approve(EPIC, 3, "go", w.io), /v3 is not the proposed version: v2 is/);
  refused(() => approve(EPIC, 1, "go", w.io), /v1 is not the proposed version: v2 is/);
  assert.equal(w.cur()!.status, "proposed");
  // The seat refusal is ops.ts's: an agent's env never approves, and nothing is written.
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ns-seat-")), ops = path.join(import.meta.dirname, "..", "..", "cli", "ops.ts");
  const r = spawnSync(process.execPath, ["--no-warnings", ops, "northstar", "approve", EPIC, "--version", "2"], { env: { ...process.env, OPS_HOME: home, OPS_SEAT: "x", OPS_ROLE: "", OPS_WORKER: "" }, encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /approving a north star is Lannon's word/);
  assert.equal(fs.existsSync(path.join(home, "roadmaps")), false);
});

test("northstar: approving writes one decision line and one history entry, and the version before stays", () => {
  const w = world();
  propose(EPIC, V1, w.io); approve(EPIC, 1, "yes, v1", w.io);
  propose(EPIC, V2, w.io, "ENTAPPS-536 r1, S10");
  const before = w.cur()!.history.length, decisions = w.decided.length;
  w.clock.at = "2026-11-30T17:00:00.000Z";
  const { northStar: v2 } = approve(EPIC, 2, "Box labels are in Phase 1", w.io);
  assert.deepEqual([v2.version, v2.status, v2.from], [2, "approved", ["ENTAPPS-536 r1, S10"]]);
  assert.equal(v2.history.length, before + 1);
  assert.deepEqual(v2.history.at(-1), { version: 2, at: "2026-11-30T17:00:00.000Z", by: "Lannon", words: "Box labels are in Phase 1", what: "approved" });
  assert.equal(w.decided.length, decisions + 1);
  assert.deepEqual(w.decided.at(-1), { key: EPIC, id: "northstar-approve:ENTAPPS-702:v2", question: "Approve ENTAPPS-702's north star v2", options: [], recommend: null, choice: null, answer: "Box labels are in Phase 1", by: "Lannon", from: "the project manager" });
  assert.equal(w.kept.get(1)?.version, 1);
  assert.equal(w.kept.get(1)?.design.parts.length, 6);
  assert.equal(w.cur()!.history.filter((h) => h.what === "approved").length, 2);
  // Approving it again changes nothing.
  assert.equal(approve(EPIC, 2, "again", w.io).already, true);
  assert.equal(w.decided.length, decisions + 1);
});

test("northstar: v2's diff against v1, in one line, and the history line propose writes", () => {
  const w = world();
  propose(EPIC, V1, w.io); approve(EPIC, 1, "yes", w.io);
  const { northStar: v2, base } = propose(EPIC, V2, w.io, "ENTAPPS-536 r1, S10");
  const d = diffNorthStar(base!, v2);
  assert.deepEqual([d.added.map((p) => p.id), d.dropped, d.changed, d.links], [["classify"], [], [], { added: ["classify → documents"], dropped: [] }]);
  assert.equal(partsLine(d), "+1 part (Box classification), +1 link");
  assert.deepEqual(v2.history.at(-1), { version: 2, at: w.clock.at, by: "the project manager", words: "", what: "+1 part (Box classification), +1 link", from: "ENTAPPS-536 r1, S10" });
  // A second proposal while v2 waits replaces it, with both plans that asked.
  const again = propose(EPIC, V2, w.io, "ENTAPPS-701 r2, S3").northStar;
  assert.deepEqual([again.version, again.from], [2, ["ENTAPPS-536 r1, S10", "ENTAPPS-701 r2, S3"]]);
  assert.match(show(EPIC, w.io).text, /waits on Lannon: v2, \+1 part \(Box classification\), \+1 link, for ENTAPPS-536 r1, S10; ENTAPPS-701 r2, S3/);
});

test("northstar: refuse drops the proposal, brings the approved version back, and keeps the line", () => {
  const w = world();
  propose(EPIC, V1, w.io); approve(EPIC, 1, "yes", w.io);
  propose(EPIC, V2, w.io);
  refused(() => refuseVersion(EPIC, 2, "  ", w.io), /say his words/);
  const back = refuseVersion(EPIC, 2, "Box isn't in Phase 1", w.io, "lannon");
  assert.deepEqual([back.version, back.status, back.design.parts.length], [1, "approved", 6]);
  assert.deepEqual(back.history.map((h) => `v${h.version} ${h.what}`), ["v1 6 parts, drawn from Hadrian-MTV/litt at a85a04e", "v1 approved", "v2 +1 part (Box classification), +1 link", "v2 refused"]);
  assert.match(w.told.at(-1)!, /He refused ENTAPPS-702's north star v2: "Box isn't in Phase 1"\. v1 stays the north star/);
  // The next proposal is v2 again.
  assert.equal(propose(EPIC, V2, w.io).northStar.version, 2);
  // Refusing a first version leaves no north star, and nothing approved.
  const w2 = world();
  propose(EPIC, V1, w2.io);
  assert.equal(refuseVersion(EPIC, 1, "not yet", w2.io).status, "refused");
  assert.equal(approvedOf(w2.cur(), w2.io.version), null);
});

test("northstar: a Mission Control epic reads the master blueprint's 17 parts, and propose on it is refused with the fold pointer", () => {
  const bp = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "..", "..", "..", "docs", "blueprint", "blueprint.json"), "utf8")) as Blueprint;
  const ns = starOfBlueprint("gh#195", bp);
  assert.deepEqual([ns.design.parts.length, ns.outside.length, ns.status, ns.version], [17, 5, "approved", bp.version]);
  assert.deepEqual(checkNorthStar(ns).filter((f) => f.level === "error"), []);
  const w = world(), io = { ...w.io, blueprint: () => bp };
  assert.match(show("gh#195", io).text, /north star v\d+ · approved · the master blueprint/);
  assert.equal(show("gh#195", io).northStar!.design.parts.length, 17);
  refused(() => propose("gh#195", V1, io), new RegExp(MC_POINTER.replace(/[()]/g, "\\$&")));
  refused(() => approve("gh#195", 1, "go", io), /fold the change \(ops blueprint fold\) and open its PR/);
  assert.equal(w.cur(), null);
  // The command says so before it reads any draft.
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ns-mc-")), ops = path.join(import.meta.dirname, "..", "..", "cli", "ops.ts");
  const r = spawnSync(process.execPath, ["--no-warnings", ops, "northstar", "propose", "gh#195", "--file", path.join(home, "none.json")], { env: { ...process.env, OPS_HOME: home }, encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Mission Control's north star is the blueprint: fold the change \(ops blueprint fold\) and open its PR/);
});

test("northstar: through the real store, v1 is kept on disk as v2 is proposed and approved", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ns-store-")), ops = path.join(import.meta.dirname, "..", "..", "cli", "ops.ts");
  const draft = path.join(home, "draft.json"), env = { ...process.env, OPS_HOME: home, OPS_SEAT: "", OPS_ROLE: "", OPS_WORKER: "" };
  const run = (...args: string[]) => spawnSync(process.execPath, ["--no-warnings", ops, "northstar", ...args], { env, encoding: "utf8" });
  fs.writeFileSync(draft, JSON.stringify(V1));
  for (const args of [["propose", EPIC, "--file", draft], ["approve", EPIC, "--version", "1"]]) assert.equal(run(...args).status, 0);
  fs.writeFileSync(draft, JSON.stringify(V2));
  assert.equal(run("propose", EPIC, "--file", draft, "--from", "ENTAPPS-536 r1, S10").status, 0);
  const r = run("approve", EPIC, "--version", "2", "--because", "Box labels are in Phase 1");
  assert.equal(r.status, 0, r.stderr);
  const dir = path.join(home, "roadmaps"), read = (f: string) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as NorthStar;
  assert.deepEqual(fs.readdirSync(dir).sort(), ["ENTAPPS-702.northstar.json", "ENTAPPS-702.northstar.v1.json"]);
  assert.deepEqual([read("ENTAPPS-702.northstar.json").version, read("ENTAPPS-702.northstar.json").status, read("ENTAPPS-702.northstar.v1.json").version], [2, "approved", 1]);
  const lines = fs.readFileSync(path.join(home, "decisions", "ENTAPPS-702.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as Decision);
  assert.deepEqual(lines.map((d) => d.id), ["northstar-approve:ENTAPPS-702:v1", "northstar-approve:ENTAPPS-702:v2"]);
  assert.match(run("show", EPIC).stdout, /ENTAPPS-702 · north star v2 · approved/);
});
