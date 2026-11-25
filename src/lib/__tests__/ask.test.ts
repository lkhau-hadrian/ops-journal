// gh#171 (Trailboss grill): every question carries options, a recommendation and a default; the
// default applies at --by (4 hours, never before 9am Pacific on a working day); a must-ask never
// defaults; every answer is a line in the ticket's decision log, and briefs carry the last ones.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
process.env.OPS_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-ask-"));
const { choiceOf, defaultBy, defaultDue, fallbackLine, parseAsk, parseBy, whenText } = await import("../ask.ts");
const { addDecision, decidedLines, decisionOf, readDecisions } = await import("../decisions.ts");
type Ask = import("../ask.ts").Ask;

const full = { question: "Clamp or equal height?", options: "Clamp | Equal height | Leave it", recommend: "b", because: "fewer jumps at 1280", default: "b", from: "the Builder" };
// Tue 24 Nov 2026, 10:00 Pacific (PST, UTC-8).
const TUE_10 = "2026-11-24T18:00:00.000Z";

test("refused without options, a recommendation, its reason or a default; each with a one-line reason", () => {
  const no = (x: Partial<typeof full> & { mustAsk?: boolean }) => parseAsk({ ...full, ...x }, "q_1", TUE_10) as string;
  assert.match(no({ options: undefined }), /^refused: every question comes with its options, a recommendation and a default/);
  assert.match(no({ options: "just one" }), /two or more options/);
  assert.match(no({ recommend: undefined }), /--recommend/);
  assert.match(no({ recommend: "z" }), /isn't one of the options \(a to c\)/);
  assert.match(no({ because: " " }), /--because/);
  assert.match(no({ default: undefined }), /--default <letter> \(or --must-ask/);
  for (const r of [no({ options: undefined }), no({ default: undefined })]) assert.ok(!r.includes("\n"), "one line");
  const m = parseAsk({ ...full, default: undefined, mustAsk: true }, "q_1", TUE_10) as Ask;
  assert.deepEqual([m.mustAsk, m.default, m.by], [true, null, null], "a must-ask needs no default");
});

test("with them: the question record, its default four hours on, the recommendation and default by index", () => {
  const a = parseAsk(full, "q_1", TUE_10) as Ask;
  assert.deepEqual([a.options, a.recommend, a.default, a.by, a.from], [["Clamp", "Equal height", "Leave it"], 1, 1, "2026-11-24T22:00:00.000Z", "the Builder"]);
  assert.equal(fallbackLine(a, Date.parse(TUE_10)), "Goes with (b) Equal height at 2:00pm");
});

test("one word is enough: a letter, a number or the option's words", () => {
  const o = ["Clamp", "Equal height"];
  assert.deepEqual(["a", "B", "(b)", "2", "b.", "equal height", "c", "3", "sure"].map((w) => choiceOf(w, o)), [0, 1, 1, 1, 1, 1, null, null, null]);
});

test("the default's time: 4 hours, kept inside his day; never overnight earlier than 9am Pacific the next working day", () => {
  const pt = (iso: string) => whenText(new Date(defaultBy(Date.parse(iso))).toISOString(), Date.parse(iso));
  assert.equal(pt(TUE_10), "2:00pm", "inside the day: four hours on");
  assert.equal(pt("2026-11-24T22:00:00.000Z"), "6:00pm", "2pm ask → 6pm, the end of his day");
  assert.equal(pt("2026-11-25T00:00:00.000Z"), "Wed 9:00am", "4pm ask → not 8pm: 9am the next day");
  assert.equal(pt("2026-11-25T10:00:00.000Z"), "9:00am", "2am ask → 6am → 9am that morning");
  assert.equal(pt("2026-11-28T00:00:00.000Z"), "Mon 9:00am", "Friday 4pm → Monday 9am");
  assert.equal(new Date(defaultBy(Date.parse("2026-11-28T00:00:00.000Z"))).toISOString(), "2026-11-30T17:00:00.000Z");
  assert.equal(new Date(defaultBy(Date.parse("2026-07-10T23:00:00.000Z"))).toISOString(), "2026-07-13T16:00:00.000Z", "summer time: 9am PDT is 16:00 UTC");
});

test("--by: a wait, a Pacific clock time (tomorrow once it has passed), or ISO; never the past", () => {
  const at = Date.parse(TUE_10);
  assert.equal(new Date(parseBy("90m", at) as number).toISOString(), "2026-11-24T19:30:00.000Z");
  assert.equal(new Date(parseBy("3:40pm", at) as number).toISOString(), "2026-11-24T23:40:00.000Z");
  assert.equal(new Date(parseBy("9am", at) as number).toISOString(), "2026-11-25T17:00:00.000Z", "9am has passed today: tomorrow's");
  assert.equal(new Date(parseBy("2026-11-24T20:00:00Z", at) as number).toISOString(), "2026-11-24T20:00:00.000Z");
  assert.match(parseBy("2026-11-01T00:00:00Z", at) as string, /later than now/);
  assert.match(parseBy("soonish", at) as string, /can't read --by/);
});

test("due only when open, not a must-ask, and past its time", () => {
  const a = parseAsk({ ...full, by: "2h" }, "q_1", TUE_10) as Ask;
  assert.deepEqual([defaultDue(a, "2026-11-24T19:59:00.000Z"), defaultDue(a, "2026-11-24T20:00:00.000Z"), defaultDue(undefined, "2027-01-01T00:00:00.000Z")], [false, true, false]);
  const m = parseAsk({ ...full, mustAsk: true }, "q_2", TUE_10) as Ask;
  assert.equal(defaultDue(m, "2027-01-01T00:00:00.000Z"), false);
});

test("the decision log: append-only per ticket, printed oldest first; a brief carries the last 20 and says never to ask again", () => {
  const a = parseAsk({ ...full, changes: "tile height" }, "q_9", TUE_10) as Ask;
  assert.deepEqual(decidedLines("TEST-9"), [], "no log: no section");
  addDecision(decisionOf("TEST-9", "TEST-10", a, { choice: 1, by: "Lannon" }, "2026-11-24T19:00:00.000Z"));
  addDecision(decisionOf("TEST-9", "TEST-10", { ...a, id: "q_10", question: "Which colour?" }, { choice: 0, by: "default" }, "2026-11-24T23:00:00.000Z"));
  fs.appendFileSync(path.join(process.env.OPS_HOME!, "decisions", "TEST-9.jsonl"), "not json\n");
  const all = readDecisions("TEST-9");
  assert.deepEqual(all.map((d) => [d.id, d.answer, d.by]), [["q_9", "(b) Equal height", "Lannon"], ["q_10", "(a) Clamp", "default"]], "a bad line is skipped, never the rest");
  const lines = decidedLines("TEST-9");
  assert.match(lines[1], /^Already decided on this ticket \(2 decisions; `ops decisions TEST-9` has them all\)\. Don't ask any of these again:$/);
  assert.equal(lines[2], `- 2026-11-24 · TEST-10 · "Clamp or equal height?" → (b) Equal height (Lannon) · changes: tile height`);
  assert.match(lines[3], /→ \(a\) Clamp \(defaulted: no answer in time\)/);
  for (let i = 0; i < 25; i++) addDecision(decisionOf("TEST-9", undefined, { ...a, id: `q_x${i}`, question: `Q${i}` }, { choice: 0, by: "Lannon" }));
  const last = decidedLines("TEST-9");
  assert.equal(last.length, 22, "a blank, the heading and 20 lines");
  assert.match(last[1], /the last 20 of 27/);
  assert.match(last.at(-1)!, /"Q24"/);
});

test("ops decide's line: the question as asked and his answer, by letter or in his words; --defaulted needs an option; refused without options or an answer", async () => {
  const { decideOf, decidedBefore } = await import("../decisions.ts");
  const base = { question: "Open the PR now or after the copy review?", options: "Now | After the copy review", recommend: "b", because: "Legal reads the words first", from: "the task lead" };
  const d = decideOf("TEST-20", { ...base, answer: "a", subtask: "TEST-21" }, "q_d1", TUE_10);
  assert.ok(typeof d !== "string");
  assert.deepEqual([d.choice, d.answer, d.by, d.from, d.subtask, d.recommend, d.ts], [0, "(a) Now", "Lannon", "the task lead", "TEST-21", 1, TUE_10]);
  const words = decideOf("TEST-20", { ...base, answer: "neither: wait for Christen" }, "q_d2", TUE_10);
  assert.ok(typeof words !== "string");
  assert.deepEqual([words.choice, words.answer], [null, "neither: wait for Christen"]);
  const def = decideOf("TEST-20", { ...base, answer: "b", defaulted: true }, "q_d3", TUE_10);
  assert.ok(typeof def !== "string" && def.by === "default");
  assert.match(decideOf("TEST-20", { ...base, answer: "maybe", defaulted: true }, "q_d4", TUE_10) as string, /--defaulted means it went with one of the options/);
  assert.match(decideOf("TEST-20", { ...base, options: undefined, answer: "a" }, "q_d5", TUE_10) as string, /^refused: log the question as it was asked/);
  assert.match(decideOf("TEST-20", { ...base, answer: " " }, "q_d6", TUE_10) as string, /--answer/);
  assert.match(decideOf("TEST-20", { ...base, recommend: undefined, answer: "a" }, "q_d7", TUE_10) as string, /--recommend/);
  addDecision(d);
  assert.equal(decidedBefore("TEST-20", "  open the PR now or after the copy review? ")?.answer, "(a) Now");
  assert.equal(decidedBefore("TEST-20", "Something else?"), null);
});
