// gh#412 (FLOOR-9): a question asked in a seat's own terminal menu is a Needs you row with its
// options, the recommended first; Lannon's click is that option's one keypress into that pane, and
// the row clears once the pane leaves the menu. Text left unsent in a seat's box past two minutes is
// flagged to its task lead once, never sent. The screens are Claude Code 2.1.286's own, captured
// from a real AskUserQuestion menu on 30 Nov. The end-to-end tests run on a tmux server of their own.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-choice-"));
process.env.OPS_HOME = HOME;
process.env.OPS_TMUX_LABEL = `mc-test-choice-${process.pid}`;
const { choiceLine, choose, keysFor, menuOn, ordered, readChoices, refreshChoices, scanChoices, seatName, settleChoices } = await import("../choice.ts");
const { dueFlags, flagUnsent, readUnsent, refreshUnsent, scanUnsent } = await import("../unsent.ts");
const { post, seatOf, unread } = await import("../inbox.ts");
const { readDecisions } = await import("../decisions.ts");
const tmux = await import("../tmux.ts");
const { windowScreens } = await import("../windows.ts");
type ChooseIo = import("../choice.ts").ChooseIo;

const RULE = "─".repeat(120);
// One question, three options (ENTAPPS-831's "S1 scope", as its Builder asked it).
const S1 = [RULE, " ☐ S1 scope", "", "Which scope for S1?", "", "❯ 1. Narrow (Recommended)", "     Only the API route", "  2. Wide", "     Route and UI", "  3. Defer", "     Wait for the PM", "  4. Type something.", RULE, "  5. Chat about this", "", "Enter to select · ↑/↓ to navigate · Esc to cancel", "", ""].join("\n");
// Two questions: the first page, then the pick-several second.
const TABS = [RULE, "←  ☐ Colour  ☐ Extras  ✔ Submit  →", "", "Which colour?", "", "❯ 1. Red (Recommended)", "     Red", "  2. Blue", "     Blue", "  3. Type something.", RULE, "  4. Chat about this", "", "Enter to select · Tab/Arrow keys to navigate · Esc to cancel"].join("\n");
const MULTI = [RULE, "←  ☒ Colour  ☐ Extras  ✔ Submit  →", "Which extras?", "❯ 1. [ ] Tests", "         Tests", "  2. [ ] Docs", "         Docs", "  3. [ ] Screenshots", "         Screenshots", "  4. [ ] Type something", "     Submit", RULE, "  5. Chat about this", "Enter to select · Tab/Arrow keys to navigate · Esc to cancel"].join("\n");
const BOX = (text: string) => `⏺ Done.\n${RULE}\n❯ ${text}\n${RULE}\n  ⏵⏵ auto mode on`;
const B831 = "seat:ENTAPPS-831:S1:builder";
const T0 = "2026-11-30T22:00:00.000Z";
const plus = (min: number) => new Date(Date.parse(T0) + min * 60_000).toISOString();

test("a choice menu at the bottom of a screen: its question, its options with what each means, ❯ on the first, the free-text rows left out", () => {
  const m = menuOn(S1)!;
  assert.equal(m.header, "S1 scope");
  assert.equal(m.question, "Which scope for S1?");
  assert.deepEqual(m.options.map((o) => [o.n, o.label, o.desc, o.recommended]), [[1, "Narrow (Recommended)", "Only the API route", true], [2, "Wide", "Route and UI", false], [3, "Defer", "Wait for the PM", false]]);
  assert.equal(m.cursor, 1);
  assert.equal(m.multi, false);
  const t = menuOn(TABS)!;
  assert.equal(t.header, "Colour · Extras", "the tabs of several questions, Submit left out");
  assert.equal(t.question, "Which colour?");
  assert.equal(t.options.length, 2);
  const x = menuOn(MULTI)!;
  assert.equal(x.multi, true, "a pick-several page");
  assert.deepEqual(x.options.map((o) => o.label), ["Tests", "Docs", "Screenshots"]);
});

test("no menu: one answered and left in the scrollback, a bare input box, a permission dialog", () => {
  assert.equal(menuOn(`${S1}\n⏺ User answered Claude's questions:\n  ⎿  · Which scope for S1? → Wide\n${BOX("")}`), null, "its footer isn't the last line drawn");
  assert.equal(menuOn(BOX("")), null);
  assert.equal(menuOn(null), null);
  const perm = [RULE, " Bash command", "", "   git push origin main", "", " Do you want to proceed?", " ❯ 1. Yes", "   2. No", "", " Esc to cancel · Enter to select"].join("\n");
  assert.equal(menuOn(perm), null, "a permission dialog is the dialog ping's, not a question row");
});

test("the recommended option first; the keypress for each: Enter on ❯'s option, else its digit, never more than one option", () => {
  const later = menuOn(S1.replace("❯ 1. Narrow (Recommended)", "  1. Narrow").replace("  3. Defer", "  3. Defer (Recommended)"))!;
  assert.deepEqual(ordered(later).map((o) => o.n), [3, 1, 2], "the recommended one first, the rest in the menu's order");
  const m = menuOn(S1)!;
  assert.equal(keysFor(m, 1), "\r", "option 1, ❯ on it: exactly one Enter");
  assert.equal(keysFor(m, 2), "2", "a digit chooses and submits in Claude's menu");
  assert.equal(keysFor(m, 4), null, "Type something isn't a button here");
  assert.equal(keysFor({ cursor: 10, options: [{ n: 10, label: "x", desc: "", recommended: false }, { n: 12, label: "y", desc: "", recommended: false }] }, 12), "\x1b[B\x1b[B\r");
  assert.equal(seatName(B831), "ENTAPPS-831 S1 Builder");
});

test("one row per pane and menu: it keeps its first-seen time while it sits, clears when the pane leaves it or closes, stays when the pane couldn't be read", () => {
  const w = (screen: string | null) => [{ surface: "tmux:mc-1-s_b", title: "ENTAPPS-831 S1 Builder", seat: B831, key: "ENTAPPS-831", screen }, { surface: "tmux:mc-1-s_r", title: "Reviewer", seat: null, key: null, screen: BOX("") }];
  const a = scanChoices(w(S1), [], T0);
  assert.equal(a.length, 1);
  assert.equal(scanChoices(w(S1), a, plus(10))[0].since, T0, "the same menu ten minutes on is the same row");
  assert.deepEqual(scanChoices(w(BOX("")), a, plus(10)), [], "the pane left its menu: the row goes");
  assert.equal(scanChoices(w(null), a, plus(10)).length, 1, "unread is no answer: the row stays");
  assert.deepEqual(scanChoices([], a, plus(10)), [], "the pane closed: the row goes");
  assert.notEqual(scanChoices(w(TABS), a, plus(10))[0].id, a[0].id, "another question in the same pane is its own row");
  const line = choiceLine(a[0]);
  assert.equal(line.title, "ENTAPPS-831 S1 Builder is asking in its window: S1 scope: Which scope for S1?");
  assert.match(line.detail, /No default: its window waits on this menu until you choose, and nothing is pressed for you/);
});

test("a click presses once, only into the same menu still there; a second click while it's taking it is refused; a moved-on pane gets no key", () => {
  const fake = (screens: (string | null)[]) => { const pressed: string[] = []; let i = 0; const io: ChooseIo = { screen: () => screens[Math.min(i++, screens.length - 1)], press: (_s, k) => { pressed.push(k); return true; }, wait: () => {} }; return { io, pressed }; };
  const seed = (screen: string) => refreshChoices([{ surface: "tmux:mc-1-s_b", title: "ENTAPPS-831 S1 Builder", seat: B831, key: "ENTAPPS-831", screen }], T0)[0];
  let c = seed(S1);
  const slow = fake([S1, S1]); // the window hasn't redrawn yet
  assert.deepEqual(choose(c.id, 2, slow.io, plus(1)), { ok: true, cleared: false, option: c.options[1] });
  assert.deepEqual(slow.pressed, ["2"]);
  assert.equal(readChoices()[0].sent?.n, 2, "kept, marked sent, until a read finds the menu gone");
  const again = fake([S1, S1]);
  const r = choose(c.id, 1, again.io, plus(1.5));
  assert.equal(r.ok, false);
  assert.deepEqual(again.pressed, [], "no second keypress into a menu still taking the first");
  fs.rmSync(path.join(HOME, "choices.json")); // a fresh row for the same menu
  c = seed(S1);
  const moved = fake([TABS]);
  const m = choose(c.id, 1, moved.io, plus(2));
  assert.equal(m.ok, false);
  assert.deepEqual(moved.pressed, [], "the pane shows another question now: nothing pressed");
  assert.deepEqual(readChoices(), [], "and the stale row goes");
  c = seed(MULTI);
  const multi = fake([MULTI]);
  assert.equal(choose(c.id, 1, multi.io, plus(3)).ok, false, "a pick-several page isn't answered by one keypress");
  assert.deepEqual(multi.pressed, []);
  fs.rmSync(path.join(HOME, "choices.json"));
});

test("AC-2: unsent text in a seat's box past two minutes tells its task lead once, and nothing is ever typed or sent", () => {
  const w = (text: string) => [
    { surface: "tmux:mc-2-s_b", title: "ENTAPPS-746 S1 Builder", seat: "seat:ENTAPPS-746:S1:builder", key: "ENTAPPS-746", screen: BOX(text) },
    { surface: "tmux:mc-2-s_l", title: "ENTAPPS-746 task lead", seat: null, key: null, screen: BOX("my own half-typed note") }, // a task lead's own box: Needs you only
  ];
  const a = scanUnsent(w("go with option b and keep the tests"), [], T0);
  assert.equal(dueFlags(a, plus(1.5)).length, 0, "under two minutes: not yet");
  assert.deepEqual(dueFlags(a, plus(2.5)).map((u) => u.key), ["ENTAPPS-746"], "only the seat under a task lead");
  // Against the store, as the beat does it: scan, then flag with the inbox's own post.
  refreshUnsent(w("go with option b and keep the tests"));
  const all = readUnsent();
  for (const u of all) u.since = T0;
  fs.writeFileSync(path.join(HOME, "unsent.json"), JSON.stringify(all));
  const told: string[] = [];
  const toLead = (key: string, text: string, msgKey: string) => { const lead = seatOf({ role: "manager", key })!; told.push(lead); post(lead, { kind: "unsent", key: msgKey, text }); return true; };
  assert.equal(flagUnsent(toLead, plus(3)).length, 1);
  refreshUnsent(w("go with option b and keep the tests")); // the next beat: still sitting
  assert.equal(flagUnsent(toLead, plus(13)).length, 0, "told once, not every beat");
  assert.deepEqual(told, ["ENTAPPS-746.task-lead"]);
  const msgs = unread("ENTAPPS-746.task-lead");
  assert.equal(msgs.length, 1);
  assert.match(msgs[0].text, /sat unsent in ENTAPPS-746 S1 Builder's input box for 3 minutes: 'go with option b and keep the tests'\. Nothing was sent\./);
  assert.ok(readUnsent().find((u) => u.key === "ENTAPPS-746")?.flagged, "the line is marked told");
});

// ---------- end to end, on a tmux server of its own ----------

const have = !!tmux.tmuxBin();
const wait = (ms: number) => new Promise((f) => setTimeout(f, ms));
async function until(f: () => boolean, ms = 4000) { const end = Date.now() + ms; while (Date.now() < end) { if (f()) return true; await wait(50); } return f(); }
before(() => { if (have) tmux.killServerForTests(); });
after(() => { if (have) tmux.killServerForTests(); });

// A stand-in Builder at a menu: it draws the screen, logs every byte it's sent as hex, and on each one
// leaves the menu for an empty input box (as Claude does: a cleared screen alone stays in tmux's history).
function seatAt(name: string, screen: string, seat: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ops-choice-pane-"));
  const keys = path.join(dir, "keys"), file = path.join(dir, "screen");
  fs.writeFileSync(file, screen); fs.writeFileSync(keys, "");
  const js = `const fs=require("fs");process.stdout.write(fs.readFileSync(${JSON.stringify(file)},"utf8").replace(/\\n/g,"\\r\\n"));process.stdin.setRawMode(true);process.stdin.on("data",(d)=>{fs.appendFileSync(${JSON.stringify(keys)},d.toString("hex"));process.stdout.write("\\x1b[2J\\x1b[H"+${JSON.stringify(BOX("").replace(/\n/g, "\r\n"))});});setInterval(()=>{},1e6);`;
  tmux.startSession({ name, cwd: dir, command: [process.execPath, "-e", js], ticket: "366", segment: name.slice(-6), seat, cols: 140, rows: 40 });
  return keys;
}

test("AC-1: a seeded pane at a 3-option menu is one Needs you row; option 1 sends exactly one Enter to that pane; the row clears once the menu is gone", { skip: !have }, async () => {
  const keys = seatAt("mc-366-s_menu01", S1, B831);
  seatAt("mc-366-s_idle01", BOX(""), "seat:ENTAPPS-831:S1:reviewer"); // another seat, at its empty box: no row
  assert.ok(await until(() => (tmux.capture("mc-366-s_menu01") ?? "").includes("Enter to select")), "the pane drew its menu");
  const rows = refreshChoices(windowScreens([], tmux.listSessions()));
  assert.equal(rows.length, 1, "one row, for the pane at the menu");
  const [c] = rows;
  assert.equal(c.surface, "tmux:mc-366-s_menu01");
  assert.equal(c.title, "ENTAPPS-831 S1 Builder");
  assert.equal(c.key, "ENTAPPS-831");
  assert.deepEqual(ordered(c).map((o) => `${o.n}. ${o.label}`), ["1. Narrow (Recommended)", "2. Wide", "3. Defer"]);
  assert.equal(settleChoices().length, 1, "Needs you's own read keeps it while the menu sits");
  const r = choose(c.id, 1);
  assert.equal(r.ok, true);
  await wait(400);
  assert.equal(fs.readFileSync(keys, "utf8"), "0d", "exactly one Enter reached the pane, nothing else");
  assert.equal(r.ok && r.cleared, true, "the pane left its menu");
  assert.deepEqual(readChoices(), [], "and the row is gone");
  assert.deepEqual(settleChoices(), []);
  assert.equal(readDecisions("ENTAPPS-831").at(-1)?.answer, "1. Narrow (Recommended)", "the decision log has it, so the seat isn't asked again");
});

test("an unwatched seat's pane is read for unsent text too, with its seat and ticket", { skip: !have }, async () => {
  seatAt("mc-366-s_box001", BOX("the answer 746 typed and never sent"), "seat:ENTAPPS-746:S1:builder");
  assert.ok(await until(() => (tmux.capture("mc-366-s_box001") ?? "").includes("never sent")));
  const u = scanUnsent(windowScreens([], tmux.listSessions()), [], T0).find((x) => x.surface === "tmux:mc-366-s_box001");
  assert.equal(u?.text, "the answer 746 typed and never sent");
  assert.equal(u?.key, "ENTAPPS-746");
  assert.equal(u?.title, "ENTAPPS-746 S1 Builder");
});
