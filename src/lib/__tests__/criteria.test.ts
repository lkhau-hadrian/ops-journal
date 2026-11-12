// A sub-task's step contract and the Reviewer's sheet against it (#80, Trailboss's judge).
import assert from "node:assert/strict";
import test from "node:test";
import { parseContract, parseScore, pathsIn, sheetRefusal, sheetVerdict, touched, under } from "../criteria.ts";

const MD = `## What to build

1. The text box in its own component.

## Acceptance criteria

- [ ] Typing shows no lag; a React profile of one keystroke shows the list not rendering.
- [ ] \`npm test\` passes; a unit test for the slicing.
  It covers before and after.

## Do not touch

- How a message is typed into the window (\`POST\` on the same route).
- The transcript reader (\`src/lib/harvest.ts\` \`transcriptTurns\`) beyond what slicing needs.

## Note for whoever starts this

- Small change.`;

test("a GitHub issue body: a criterion per bullet, a wrapped line joins the one above, the section ends at the next heading", () => {
  const c = parseContract(MD, "#84", "t");
  assert.deepEqual(c.criteria.map((x) => [x.id, x.kind]), [["AC-1", "ac"], ["AC-2", "ac"], ["DNT-1", "dnt"], ["DNT-2", "dnt"]]);
  assert.equal(c.criteria[1].text, "`npm test` passes; a unit test for the slicing. It covers before and after.");
  assert.deepEqual(c.criteria[3].paths, ["src/lib/harvest.ts"]);
  assert.equal(c.criteria[2].paths, undefined, "POST isn't a path");
  assert.equal(c.noCriteria, undefined);
});

test("a Jira sub-task in wiki markup: h2./h3. headings, # numbered and * bullets, {{code}}", () => {
  const c = parseContract("Some words.\nh2. Acceptance criteria\n# {{npm test}} passes\n# The page loads\nh3. Do-not-touch\n* {{src/lib/inbox.ts}}\n* the chat route src/app/api/chat/\nh2. Notes\n* nothing", "ENTAPPS-301", "t");
  assert.deepEqual(c.criteria.map((x) => `${x.id} ${x.text}`), ["AC-1 `npm test` passes", "AC-2 The page loads", "DNT-1 `src/lib/inbox.ts`", "DNT-2 the chat route src/app/api/chat/"]);
  assert.deepEqual(c.criteria.slice(2).map((x) => x.paths), [["src/lib/inbox.ts"], ["src/app/api/chat/"]]);
  assert.equal(parseContract("*Acceptance criteria:*\n- it works", "X-1", "t").criteria[0].text, "it works", "a bold line is a heading too");
});

test("no Acceptance criteria heading is marked, so hand can warn; do-not-touch alone isn't enough", () => {
  assert.equal(parseContract("Just do the thing.", "X-1", "t").noCriteria, true);
  assert.equal(parseContract(null, "X-1", "t").noCriteria, true);
  assert.equal(parseContract("## Do not touch\n- `a/b.ts`", "X-1", "t").noCriteria, true);
});

test("do-not-touch as a fact: the diff's files against the listed paths", () => {
  assert.deepEqual(pathsIn("leave `src/lib/inbox.ts` and v2/src/app/api/ alone, and {{docs/*.md}}."), ["src/lib/inbox.ts", "docs/*.md", "v2/src/app/api/"]);
  assert.ok(under("src/lib/inbox.ts", "src/lib/inbox.ts"));
  assert.ok(under("v2/src/app/api/chat/route.ts", "v2/src/app/api/"));
  assert.ok(!under("src/lib/inbox.test.ts", "src/lib/inbox.ts"));
  assert.ok(under("docs/a.md", "docs/*.md") && !under("docs/x/a.md", "docs/*.md") && under("docs/x/a.md", "docs/**"));
  const cs = parseContract(MD, "#84", "t").criteria;
  assert.deepEqual(touched(["src/lib/harvest.ts", "src/lib/criteria.ts"], cs), [{ id: "DNT-2", files: ["src/lib/harvest.ts"] }]);
  assert.deepEqual(touched(["src/lib/criteria.ts"], cs), []);
});

test("a --criterion line: id, pass|fail|n/a, then the evidence", () => {
  assert.deepEqual(parseScore("AC-1 pass: npm test 214/214"), { id: "AC-1", verdict: "pass", note: "npm test 214/214" });
  assert.deepEqual(parseScore("dnt-2: FAIL — touches harvest.ts"), { id: "DNT-2", verdict: "fail", note: "touches harvest.ts" });
  assert.deepEqual(parseScore("AC-3 n/a Lannon checks the scroll by eye"), { id: "AC-3", verdict: "n/a", note: "Lannon checks the scroll by eye" });
  assert.equal(parseScore("AC-1 maybe"), null);
});

test("the sheet: every line has evidence; approve scores all and none fails (JR-4); changes may be partial", () => {
  const cs = parseContract(MD, "#84", "t").criteria;
  const all = (v: "pass" | "fail" | "n/a" = "pass") => cs.map((c) => ({ id: c.id, verdict: v, note: "read it" }));
  assert.equal(sheetRefusal(cs, all(), true), null);
  assert.match(sheetRefusal(cs, all().slice(1), true)!, /missing AC-1/);
  assert.match(sheetRefusal(cs, [{ ...all()[0], verdict: "fail" }, ...all().slice(1)], true)!, /AC-1 failed: the item can't be approved/);
  assert.equal(sheetRefusal(cs, [{ id: "AC-1", verdict: "fail", note: "x" }], false), null, "a send-back needn't score everything");
  assert.match(sheetRefusal(cs, [{ id: "AC-1", verdict: "pass", note: "" }], false)!, /AC-1 has no evidence/);
  assert.match(sheetRefusal(cs, [{ id: "AC-9", verdict: "pass", note: "x" }], false)!, /no criterion AC-9/);
  assert.match(sheetRefusal(cs, [all()[0], all()[0]], false)!, /AC-1 scored twice/);
  assert.equal(sheetRefusal([], [], true), null, "no criteria, no sheet: the notes alone, as before");
  // A pass on a do-not-touch the diff touches must name the file it read.
  const t = [{ id: "DNT-2", files: ["src/lib/harvest.ts"] }];
  assert.match(sheetRefusal(cs, all(), true, t)!, /DNT-2 is do-not-touch and the diff touches src\/lib\/harvest.ts/);
  assert.equal(sheetRefusal(cs, all().map((s) => (s.id === "DNT-2" ? { ...s, note: "harvest.ts: only the slice helper, as allowed" } : s)), true, t), null);
  assert.deepEqual([sheetVerdict(all()), sheetVerdict(all("n/a")), sheetVerdict([...all(), { id: "AC-1", verdict: "fail", note: "x" }]), sheetVerdict([])], ["pass", "pass", "fail", null]);
});
