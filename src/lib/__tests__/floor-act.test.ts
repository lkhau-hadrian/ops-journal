// He works through his PM (gh#419, FLOOR-16): each ops floor action against a fake world. Every one is refused
// without his words (nothing carried, nothing logged), logs them, reaches its seat, and is done only once the
// seat is seen to have acted; a PM stays in its own project, a seat never carries his words.
import assert from "node:assert/strict";
import test from "node:test";
import type { Decision } from "../decisions.ts";
import * as floor from "../floor-act.ts";
import { dialogOn } from "../permission.ts";

const PM: floor.Sender = { role: "pm", scope: "ENTAPPS-292", from: "seat" };
const WORDS = 'yes, approve it: "ship r2"';

// The screens as Claude Code draws them (choice.test.ts's, captured 30 Nov): read by promptOn and menuOn, the floor's only readers.
const RULE = "─".repeat(120);
const DIALOG = [RULE, " Bash command", "", "   ops inbox", "   Read the task lead's inbox", "", " Do you want to proceed?", " ❯ 1. Yes", "   2. Yes, and don't ask again for ops inbox commands in /Users/x/repo", "   3. No, and tell Claude what to do differently (esc)", "", " Esc to cancel · Tab to amend"].join("\n");
const MENU = [RULE, " ☐ S1 scope", "", "Which scope for S1?", "", "❯ 1. Narrow (Recommended)", "     Only the API route", "  2. Wide", "     Route and UI", "  3. Defer", "  4. Type something.", RULE, "  5. Chat about this", "", "Enter to select · ↑/↓ to navigate · Esc to cancel"].join("\n");
const ANSWERED = `⏺ Done.\n${RULE}\n❯ \n${RULE}\n  ⏵⏵ auto mode on`;

/** A world where every call is recorded, and each seat acts on its next look (after `lag` looks). */
function fake(lag = 0) {
  const calls: string[] = [], logs: Decision[] = [];
  // What a carry starts, the seat does on a later look: `lag` looks after it was carried.
  const pending: { fn: () => void; left: number }[] = [];
  const later = (fn: () => void) => { if (lag === 0) fn(); else pending.push({ fn, left: lag }); };
  const look = () => { for (const p of pending.splice(0)) if (--p.left <= 0) p.fn(); else pending.push(p); };
  const screens: Record<string, string | null> = { "tmux:mc-293-s_a": DIALOG, "tmux:mc-831-s_b": MENU };
  const plan = { status: "proposed", revision: 2 }, road = { approved: null as number | null }, star = { status: "proposed", version: 3 };
  let ask: floor.OpenAsk | null = { key: "ENTAPPS-831", seat: "ENTAPPS-831.S1.builder", question: "S1 scope?", options: ["One page", "Two steps"], tell: (x) => { calls.push(`tell ${x}`); later(() => { ask = null; }); return "typed in and sent"; } };
  let pr: floor.PrNow = { state: "open", head: "abc1234def", ci: "success", mergeable: true, merge: "clean", unresolved: 0, decision: null, holding: 0 };
  let jira = { name: "In Progress", done: false };
  const rules = [{ id: "r_1", rule: "check commits", scope: "all" }, { id: "r_2", rule: "check commits first", scope: "all" }];
  const docs = new Set<string>();
  const rows = new Map<string, string | null>([["tmux:mc-293-s_a", "ops inbox"]]); // the beat filed 293's dialog (permission.ts)
  const jump = { key: "ENTAPPS-746", epic: "ENTAPPS-292", state: "held", why: ["ENTAPPS-744 is in flight on every part"] }; // a held jump (gh#422)
  const w: floor.World = {
    epicOf: (k) => (k.startsWith("ENTAPPS-8") || k === "ENTAPPS-737" || k === "ENTAPPS-293" ? "ENTAPPS-292" : k === "ENTAPPS-292" ? "ENTAPPS-292" : "ENTAPPS-999"),
    plan: { read: () => { look(); return plan; }, approve: async (k, n) => { calls.push(`approve plan ${k} r${n}`); later(() => { plan.status = "approved"; }); return "S1 started"; } },
    roadmap: { read: () => road, approve: async (k, n) => { calls.push(`approve roadmap ${k} r${n}`); road.approved = n; return "approved"; } },
    northstar: { read: () => star, approve: (k, v) => { calls.push(`approve northstar ${k} v${v}`); star.status = "approved"; return "approved"; } },
    ask: (id) => { look(); return ask && id === "q_abc" ? ask : null; },
    seat: (ref) => (ref === "ENTAPPS-293.task-lead" ? { seat: ref, surface: "tmux:mc-293-s_a", key: "ENTAPPS-293" } : ref === "ENTAPPS-831.S1.builder" ? { seat: ref, surface: "tmux:mc-831-s_b", key: "ENTAPPS-831" } : null),
    screen: (s) => { look(); return screens[s] ?? null; },
    press: (s, keys) => { calls.push(`press ${s} ${JSON.stringify(keys)}`); later(() => { screens[s] = ANSWERED; }); return true; },
    permission: {
      row: (s) => (s === "tmux:mc-293-s_a" && rows.has(s) && screens[s] === DIALOG ? { id: "tmux:mc-293-s_a|ab12", text: dialogOn(DIALOG)!.text, command: rows.get(s)!, tool: "Bash command", role: "task lead" } : null),
      permit: (id, answer) => { calls.push(`permit ${id} ${answer}`); later(() => { screens["tmux:mc-293-s_a"] = ANSWERED; }); return { ok: true, cleared: false }; },
    },
    pick: (s, m, n) => { calls.push(`pick ${s} ${n} of "${m.question}"`); later(() => { screens[s] = ANSWERED; }); return true; },
    pr: {
      now: () => pr, key: () => "ENTAPPS-831", his: (slug) => slug === "Hadrian-MTV/infra",
      merge: (slug, n, sha) => { calls.push(`merge ${slug}#${n} ${sha}`); pr = { ...pr, state: "merged" }; return true; },
      tell: (key, text) => { calls.push(`inbox ${key}.task-lead ${text.slice(0, 30)}`); return `${key}.task-lead`; },
    },
    jira: { parent: (s) => (s === "ENTAPPS-845" ? "ENTAPPS-831" : null), status: () => jira, done: (s) => { calls.push(`done ${s}`); jira = { name: "Done", done: true }; return "moved"; } },
    doc: { append: (d) => { calls.push(`append ${d}`); docs.add("legal/running:s_1:1"); return { doc: "legal/running", section: "s_1", version: 1, title: "Floor plan" }; }, has: (d, s, v) => docs.has(`${d}:${s}:${v}`) },
    jump: { read: (id) => { look(); return id === "j_1" ? jump : null; }, pick: (id, c) => { calls.push(`pick jump ${id} ${c}`); if (c === "cancel") jump.state = "cancelled"; }, start: (k) => { calls.push(`kickoff ${k} --jump`); later(() => { jump.state = "started"; }); return "Jumped ENTAPPS-746"; } },
    rules: { read: () => rules, add: (r) => { const id = `r_${rules.length + 1}`; rules.push({ id, rule: r.rule, scope: r.scope }); calls.push(`rule ${r.rule} why=${r.why}`); return { id }; }, remove: (id) => { rules.splice(rules.findIndex((r) => r.id === id), 1); calls.push(`rm ${id}`); } },
  };
  const io: floor.FloorIo = { log: (d) => { const l = { ...d, ts: "2026-11-30T12:00:00Z" } as Decision; logs.push(l); return l; }, id: () => `f_${logs.length + 1}`, wait: () => calls.push("wait"), tries: 3 };
  return { w, io, calls, logs, screens, plan, road, star, rules, rows };
}

/** Each action, built fresh on its own world. */
const ACTIONS: { name: string; seat: RegExp; build: (w: floor.World) => floor.Step; did: RegExp }[] = [
  { name: "approve plan", seat: /ENTAPPS-831's plan/, build: (w) => floor.approveStep(w, "plan", "ENTAPPS-831", 2), did: /approve plan ENTAPPS-831 r2/ },
  { name: "approve roadmap", seat: /roadmap/, build: (w) => floor.approveStep(w, "roadmap", "ENTAPPS-292", 4), did: /approve roadmap ENTAPPS-292 r4/ },
  { name: "approve north star", seat: /north star/, build: (w) => floor.approveStep(w, "northstar", "ENTAPPS-292", 3), did: /approve northstar ENTAPPS-292 v3/ },
  { name: "answer a filed question", seat: /ENTAPPS-831\.S1\.builder/, build: (w) => floor.answerStep(w, "q_abc", "b"), did: /tell b/ },
  { name: "answer a terminal menu", seat: /ENTAPPS-831\.S1\.builder/, build: (w) => floor.answerStep(w, "menu:ENTAPPS-831.S1.builder", "1"), did: /pick tmux:mc-831-s_b 1 of "Which scope for S1\?"/ },
  { name: "permit", seat: /ENTAPPS-293\.task-lead/, build: (w) => floor.permitStep(w, "ENTAPPS-293.task-lead", "once"), did: /permit tmux:mc-293-s_a\|ab12 once/ },
  { name: "merge", seat: /ENTAPPS-831\.task-lead/, build: (w) => floor.mergeStep(w, "Hadrian-MTV/litt", 412), did: /merge Hadrian-MTV\/litt#412 abc1234def/ },
  { name: "done", seat: /Jira/, build: (w) => floor.doneStep(w, "ENTAPPS-845"), did: /done ENTAPPS-845/ },
  { name: "append", seat: /legal\/running/, build: (w) => floor.appendStep(w, "legal", PM), did: /append legal/ },
  { name: "rule", seat: /playbook/, build: (w) => floor.ruleStep(w, undefined, undefined, "all", PM), did: /rule yes, approve it/ },
  { name: "jump", seat: /ENTAPPS-746's kick-off/, build: (w) => floor.jumpStep(w, "j_1", "side"), did: /kickoff ENTAPPS-746 --jump/ },
  { name: "fold", seat: /playbook/, build: (w) => floor.foldStep(w, ["r_1", "r_2"], "Check for a commit first", undefined, PM), did: /rm r_1/ },
];

for (const x of ACTIONS) {
  test(`${x.name}: refused without his words; nothing carried, nothing logged`, async () => {
    for (const none of [undefined, "", "   ", '""', "<his words, quoted>"]) {
      const f = fake();
      await assert.rejects(floor.carryOut(x.build(f.w), none, PM, false, f.io), /only on Lannon's word/);
      assert.deepEqual(f.logs, [], "nothing logged");
      assert.deepEqual(f.calls, [], "nothing carried");
    }
  });
  test(`${x.name}: his words logged, carried to its seat, done once the seat is seen to act`, async () => {
    const f = fake(1); // the seat acts on the second look
    const r = await floor.carryOut(x.build(f.w), `"${x.name === "permit" ? "yes, allow it once" : WORDS}"`, PM, false, f.io);
    assert.equal(r.ok, true, r.note);
    assert.match(r.seat, x.seat);
    assert.ok(f.calls.some((c) => x.did.test(c)), `carried: ${f.calls.join(" | ")}`);
    assert.ok(r.confirmed, "confirmed");
    assert.match(r.note, /^Done: /);
    assert.equal(f.logs.length, 1);
    const l = f.logs[0];
    assert.equal(l.words, x.name === "permit" ? "yes, allow it once" : WORDS, "his words, one pair of outer quotes trimmed");
    assert.equal(l.by, "Lannon");
    assert.equal(l.floor, x.name.startsWith("approve") ? "approve" : x.name.startsWith("answer") ? "answer" : x.name);
    assert.match(l.from, /the ENTAPPS-292 project manager, through ops floor/);
    assert.match(l.answer, /on his word: "/);
  });
}

test("not seen to act: carried and logged, but not done (ok false), after every look", async () => {
  const f = fake(99);
  const r = await floor.carryOut(floor.approveStep(f.w, "plan", "ENTAPPS-831", 2), WORDS, PM, false, f.io);
  assert.equal(r.ok, false);
  assert.equal(r.confirmed, null);
  assert.match(r.note, /isn't seen to have acted yet \(3 looks\)/);
  assert.equal(f.logs.length, 1, "his words are kept");
  assert.equal(f.calls.filter((c) => c === "wait").length, 2);
});

test("who carries: a seat never, a session with no lead role never, a PM only in its own project; a director or the VP anywhere", async () => {
  const f = fake();
  await assert.rejects(floor.carryOut(floor.approveStep(f.w, "plan", "ENTAPPS-831", 2), WORDS, PM, true, f.io), /never carries Lannon's words/);
  await assert.rejects(floor.carryOut(floor.approveStep(f.w, "plan", "ENTAPPS-831", 2), WORDS, null, false, f.io), /none of them/);
  await assert.rejects(floor.carryOut(floor.approveStep(f.w, "plan", "ENTAPPS-777", 2), WORDS, PM, false, f.io), /in ENTAPPS-999, not in ENTAPPS-292/);
  assert.deepEqual([f.calls, f.logs], [[], []]);
  const dir = await floor.carryOut(floor.approveStep(f.w, "plan", "ENTAPPS-777", 2), WORDS, { role: "director", scope: "legal", from: "env" }, false, f.io);
  assert.equal(dir.ok, true);
  assert.match(dir.by, /the legal director/);
});

test("approve: the revision he saw, never another", () => {
  const f = fake();
  assert.throws(() => floor.approveStep(f.w, "plan", "ENTAPPS-831", NaN), /--revision <n>/);
});

test("answer: an id that's closed or unknown is refused; his own words go as they are", async () => {
  const f = fake();
  assert.throws(() => floor.answerStep(f.w, "q_gone", "a"), /no open question q_gone/);
  assert.throws(() => floor.answerStep(f.w, "q_abc", " "), /what did he answer/);
  const r = await floor.carryOut(floor.answerStep(f.w, "q_abc", "neither, keep it simple"), WORDS, PM, false, f.io);
  assert.equal(r.ok, true);
  assert.ok(f.calls.includes("tell neither, keep it simple"));
});

test("a terminal menu: menuOn's options, by number or by words; the pick goes through FLOOR-9's own press; anything else refused", async () => {
  const f = fake();
  await floor.carryOut(floor.answerStep(f.w, "menu:ENTAPPS-831.S1.builder", "2"), WORDS, PM, false, f.io);
  assert.deepEqual(f.calls.filter((c) => c.startsWith("pick") || c.startsWith("press")), ['pick tmux:mc-831-s_b 2 of "Which scope for S1?"'], "one pick, never a raw key");
  const g = fake();
  await floor.carryOut(floor.answerStep(g.w, "menu:ENTAPPS-831.S1.builder", "Defer"), WORDS, PM, false, g.io);
  assert.ok(g.calls.includes('pick tmux:mc-831-s_b 3 of "Which scope for S1?"'), "the option's own words pick it");
  const h = fake();
  assert.throws(() => floor.answerStep(h.w, "menu:ENTAPPS-831.S1.builder", "maybe"), /picks none of[\s\S]*1\. Narrow \(Recommended\) · 2\. Wide · 3\. Defer/);
  assert.throws(() => floor.answerStep(h.w, "menu:ENTAPPS-831.S1.builder", "4"), /picks none of/, "Type something is answered in words, in its chat");
  assert.throws(() => floor.answerStep(h.w, "menu:ENTAPPS-293.task-lead", "1"), /isn't at a menu now \(it's a permission dialog/);
  assert.throws(() => floor.answerStep(h.w, "menu:nobody", "1"), /no live window for nobody/);
  // The pane moved on between his answer and the carry: nothing is picked.
  const step = floor.answerStep(h.w, "menu:ENTAPPS-831.S1.builder", "1");
  h.screens["tmux:mc-831-s_b"] = ANSWERED;
  await assert.rejects(floor.carryOut(step, WORDS, PM, false, h.io), /moved on from that menu; nothing was pressed/);
  assert.equal(h.calls.filter((c) => c.startsWith("pick")).length, 0);
  assert.deepEqual(h.logs, []);
});

test("permit: his explicit choice only, through the row the beat filed and permission.ts's permit(); no default, his words must say it, the dialog he saw", async () => {
  const f = fake();
  assert.throws(() => floor.permitStep(f.w, "ENTAPPS-293.task-lead", undefined), /there is no default[\s\S]*`ops inbox`/, "no choice: refused, naming the command");
  assert.throws(() => floor.permitStep(f.w, "ENTAPPS-293.task-lead", "yes"), /once, always or no/);
  assert.throws(() => floor.permitStep(f.w, "ENTAPPS-293.task-lead", "once", "git push --force"), /isn't the one he answered/);
  await assert.rejects(floor.carryOut(floor.permitStep(f.w, "ENTAPPS-293.task-lead", "always"), "yes, allow it", PM, false, f.io), /read as "once", not "always"/);
  await assert.rejects(floor.carryOut(floor.permitStep(f.w, "ENTAPPS-293.task-lead", "once"), "hmm, let me think", PM, false, f.io), /don't say once, always or no/);
  assert.deepEqual([f.calls.filter((c) => c.startsWith("permit") || c.startsWith("press")), f.logs], [[], []], "nothing answered, nothing logged");
  const r = await floor.carryOut(floor.permitStep(f.w, "ENTAPPS-293.task-lead", "always", "ops inbox"), "always allow task leads to read their inbox", PM, false, f.io);
  assert.equal(r.ok, true);
  assert.deepEqual(f.calls.filter((c) => c.startsWith("permit") || c.startsWith("press")), ["permit tmux:mc-293-s_a|ab12 always"], "permission.ts's answer, never a key of the floor's own");
  assert.match(r.did, /`ops inbox` put on his allow-list \(a proposal: no setting is written\)/);
  const g = fake();
  const no = await floor.carryOut(floor.permitStep(g.w, "ENTAPPS-293.task-lead", "no"), "no, don't let it", PM, false, g.io);
  assert.deepEqual([no.ok, no.did], [true, "refused, and told why"]);
});

test("permit refuses what permission.ts can't carry: a dialog not filed yet, always on a command with no allow-list line, a pane that moved on", async () => {
  const f = fake();
  f.rows.clear();
  assert.throws(() => floor.permitStep(f.w, "ENTAPPS-293.task-lead", "once"), /isn't on Needs you yet: the next beat files it/);
  const g = fake();
  g.rows.set("tmux:mc-293-s_a", "cd x && rm -rf y");
  assert.throws(() => floor.permitStep(g.w, "ENTAPPS-293.task-lead", "always"), /can only be allowed once or refused, never always/);
  const h = fake();
  assert.throws(() => floor.permitStep(h.w, "ENTAPPS-831.S1.builder", "once"), /isn't at a permission dialog now/);
  const step = floor.permitStep(h.w, "ENTAPPS-293.task-lead", "once");
  const refused: floor.World = { ...h.w, permission: { ...h.w.permission, permit: () => ({ ok: false, status: 409, error: "its window has moved on from that prompt; nothing was pressed" }) } };
  await assert.rejects(floor.carryOut({ ...step, carry: floor.permitStep(refused, "ENTAPPS-293.task-lead", "once").carry }, "yes", PM, false, h.io), /moved on from that prompt; nothing was pressed \(ENTAPPS-293\.task-lead\)/);
  assert.deepEqual(h.logs, []);
});

test("saidPermit: his words, read for once, always or no", () => {
  assert.equal(floor.saidPermit("Don't ask again for ops inbox"), "always");
  assert.equal(floor.saidPermit("No, deny it"), "no");
  assert.equal(floor.saidPermit("don't"), "no");
  assert.equal(floor.saidPermit("yes go ahead"), "once");
  assert.equal(floor.saidPermit("whatever you think"), null);
});

test("merge: never on a repo whose merges are his; only once GitHub says it's clean", () => {
  const f = fake();
  assert.throws(() => floor.mergeStep(f.w, "Hadrian-MTV/infra", 9), /merges are Lannon's own/);
  const dirty: floor.World = { ...f.w, pr: { ...f.w.pr, now: () => ({ state: "open", head: "x", ci: "failure", mergeable: true, merge: "blocked", unresolved: 2, decision: "changes", holding: 1 }) } };
  assert.throws(() => floor.mergeStep(dirty, "Hadrian-MTV/litt", 412), /checks are failure; its merge state is blocked; 2 review threads are open; a review asks for changes/);
  assert.throws(() => floor.mergeStep(f.w, "litt", 412), /<owner\/repo>#<n>/);
});

test("done: a key that isn't a sub-task is refused before anything moves", () => {
  const f = fake();
  assert.throws(() => floor.doneStep(f.w, "ENTAPPS-999"), /isn't a Jira sub-task/);
});

test("rule and fold: his words are the rule when none is named; fold needs two ids that exist and one scope", async () => {
  const f = fake();
  const r = await floor.carryOut(floor.ruleStep(f.w, "Check for a commit first", undefined, "legal", PM), WORDS, PM, false, f.io);
  assert.match(r.did, /"Check for a commit first"/);
  assert.ok(f.calls.some((c) => c.includes(`why=Lannon: "${WORDS}"`)), "his words kept as the why");
  assert.throws(() => floor.foldStep(f.w, ["r_1"], "x", undefined, PM), /two or more/);
  assert.throws(() => floor.foldStep(f.w, ["r_1", "r_9"], "x", undefined, PM), /no rule r_9/);
  assert.throws(() => floor.foldStep(f.w, ["r_1", "r_2"], undefined, undefined, PM), /--into/);
  assert.throws(() => floor.foldStep(f.w, ["r_1", "r_3"], "x", undefined, PM), /all and legal: say which with --scope/);
});
