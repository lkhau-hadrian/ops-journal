// A seat stopped on a permission prompt is one Needs you row, Lannon's click answers it in that window,
// and nothing is allowed without his recorded D1 answer (gh#417, FLOOR-14).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

process.env.OPS_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-permission-"));
const { alwaysPattern, answerKeys, dialogOn, permissionLine, permissionPanes, permit, readPermissions, refreshPermissions, roleOf, scanPermissions, settlePermissions } = await import("../permission.ts");
const { D1, allowedBy, answerD1, readAllowList } = await import("../allow-list.ts");
const { readDecisions } = await import("../decisions.ts");
const { menuOn, seatName } = await import("../choice.ts");

const DIALOG = (cmd: string, cursor = 1) => `⏺ Reading my inbox.
╭──────────────────────────────────────────────────────────────╮
│ Bash command                                                 │
│                                                              │
│   ${cmd}
│   Read the task lead's inbox                                 │
│                                                              │
│ Do you want to proceed?                                      │
│ ${cursor === 1 ? "❯" : " "} 1. Yes                                                     │
│ ${cursor === 2 ? "❯" : " "} 2. Yes, and don't ask again for ops inbox commands in /Users/x/repos/litt │
│   3. No, and tell Claude what to do differently (esc)        │
╰──────────────────────────────────────────────────────────────╯`;
const BOX = "✻ Worked for 1m 8s\n────────────\n❯ \n────────────\n  ⏵⏵ auto mode on";
const LEAD = { surface: "tmux:mc-293-lead", title: "ENTAPPS-293 task lead" };
const T = (m: number) => new Date(Date.parse("2026-11-30T20:00:00Z") + m * 60_000).toISOString();

test("a permission dialog is read in parts: the tool, the command, its options and where ❯ is", () => {
  const d = dialogOn(DIALOG("ops inbox"))!;
  assert.equal(d.tool, "Bash command");
  assert.equal(d.command, "ops inbox");
  assert.deepEqual(d.options.map((o) => o.n), [1, 2, 3]);
  assert.equal(d.options[0].label, "Yes");
  assert.equal(d.cursor, 1);
  assert.equal(dialogOn(BOX), null, "a seat at its own input box isn't at a prompt");
  assert.equal(dialogOn(`${DIALOG("ops inbox")}\n⏺ Done.\n${BOX}`), null, "a prompt answered and left in the scrollback isn't one");
});

test("AC-1: a seeded seat on a permission prompt is one row naming the command, and stays one row beat after beat", () => {
  const screens = [{ ...LEAD, screen: DIALOG("ops inbox") }, { surface: "wezterm:12", title: "Legal director", screen: BOX }];
  const a = refreshPermissions(screens, T(0));
  assert.equal(a.length, 1);
  assert.equal(a[0].role, "task lead");
  assert.equal(a[0].key, "ENTAPPS-293", "the ticket comes from the window's name when the seat has none");
  const { title, detail } = permissionLine(a[0], { d1: null, entries: [] });
  assert.equal(title, "ENTAPPS-293 task lead can't read its inbox");
  assert.match(detail, /^Bash command: ops inbox\. /);
  assert.match(detail, /nothing is pressed for you/);
  assert.match(detail, /Always also puts `ops inbox` on your allow-list for task leads/);
  const b = refreshPermissions(screens, T(10));
  assert.equal(b.length, 1, "the same prompt next beat is the same row");
  assert.equal(b[0].since, T(0), "and keeps its first-seen time");
});

test("a pane that leaves the prompt drops its row; one that couldn't be read keeps it", () => {
  const prev = scanPermissions(permissionPanes([{ ...LEAD, screen: DIALOG("ops inbox") }]).panes, [], [], T(0));
  const unread = permissionPanes([{ ...LEAD, screen: null }]);
  assert.equal(scanPermissions(unread.panes, unread.unread, prev, T(1)).length, 1, "unread is no answer");
  const left = permissionPanes([{ ...LEAD, screen: BOX }]);
  assert.deepEqual(scanPermissions(left.panes, left.unread, prev, T(1)), [], "the prompt is gone: so is the row");
  const other = permissionPanes([{ ...LEAD, screen: DIALOG("rm -rf dist") }]);
  const next = scanPermissions(other.panes, other.unread, prev, T(2));
  assert.equal(next.length, 1);
  assert.notEqual(next[0].id, prev[0].id, "a different prompt in the same pane is a new row");
});

test("who a seat is, from its seat id or its window's name", () => {
  assert.equal(roleOf({ seat: "seat:ENTAPPS-831:S1:builder", title: "" }), "Builder");
  assert.equal(roleOf({ seat: "seat:gh#417:planner", title: "" }), "Planner");
  assert.equal(roleOf({ seat: "agent:a3", title: "Agent 3 · on ENTAPPS-143" }), "agent");
  assert.equal(roleOf({ title: "ENTAPPS-292 project manager" }), "project manager");
  assert.equal(roleOf({ title: "Legal director" }), "director");
  assert.equal(roleOf({ title: "VP" }), "VP");
  assert.equal(roleOf({ title: "a shell" }), null);
});

test("Always allows a command's leading words, only for ops, gh or git, never a compound line", () => {
  assert.equal(alwaysPattern("ops inbox"), "ops inbox");
  assert.equal(alwaysPattern("ops agent close 412-b"), "ops agent close");
  assert.equal(alwaysPattern("gh pr create --title \"x\" --body y"), "gh pr create");
  assert.equal(alwaysPattern("git push origin agent/entapps-221"), "git push");
  assert.equal(alwaysPattern("cd /x && ops inbox"), null);
  assert.equal(alwaysPattern("rm -rf dist"), null);
  assert.equal(alwaysPattern("ops"), null);
  assert.equal(alwaysPattern(null), null);
});

/** A fake window: its screen, what was pressed and typed in it, and what the next press does to it. */
function pane(screen: string, after: (keys: string) => string) {
  const io = { screen: screen as string | null, pressed: [] as string[], typed: [] as string[] };
  return Object.assign(io, { io: { screen: () => io.screen, press: (_: string, k: string) => { io.pressed.push(k); io.screen = after(k); return true; }, type: (_: string, t: string) => { io.typed.push(t); return "sent"; }, wait: () => {} } });
}

test("AC-1: Allow once presses exactly one Enter in that window, the row clears, and the decision is logged", () => {
  const [row] = refreshPermissions([{ ...LEAD, screen: DIALOG("ops inbox") }], T(0));
  const w = pane(DIALOG("ops inbox"), () => BOX);
  const r = permit(row.id, "once", w.io, T(1));
  assert.deepEqual(r, { ok: true, cleared: true });
  assert.deepEqual(w.pressed, ["\r"], "❯ was on Yes: one Enter, nothing else");
  assert.deepEqual(w.typed, []);
  assert.equal(readPermissions().length, 0);
  const d = readDecisions("ENTAPPS-293").at(-1)!;
  assert.equal(d.answer, "Allow once");
  assert.equal(d.by, "Lannon");
});

test("a prompt that moved on takes no keypress; an unread window takes none either", () => {
  const [row] = refreshPermissions([{ ...LEAD, screen: DIALOG("ops inbox") }], T(0));
  const unread = pane(DIALOG("ops inbox"), () => BOX);
  unread.screen = null;
  assert.equal(permit(row.id, "once", unread.io, T(1)).ok, false);
  assert.deepEqual(unread.pressed, []);
  const moved = pane(DIALOG("git push"), () => BOX);
  const r = permit(row.id, "once", moved.io, T(1));
  assert.equal(r.ok, false);
  assert.deepEqual(moved.pressed, [], "never a key into a different prompt");
  assert.equal(readPermissions().length, 0, "and the stale row goes");
});

test("No is Esc, and the seat is told so it doesn't sit at an empty box", () => {
  const [row] = refreshPermissions([{ ...LEAD, screen: DIALOG("gh pr create --fill") }], T(0));
  const w = pane(DIALOG("gh pr create --fill"), () => BOX);
  assert.equal(permit(row.id, "no", w.io, T(1)).ok, true);
  assert.deepEqual(w.pressed, ["\x1b"]);
  assert.equal(w.typed.length, 1);
  assert.match(w.typed[0], /^\[From Lannon, via Needs you\] No to `gh pr create --fill`/);
});

test("a click the window hasn't taken yet keeps the row, marked sent, and a second click waits", () => {
  const [row] = refreshPermissions([{ ...LEAD, screen: DIALOG("ops inbox") }], T(0));
  const w = pane(DIALOG("ops inbox"), () => DIALOG("ops inbox"));
  const r = permit(row.id, "once", w.io, T(1));
  assert.deepEqual(r, { ok: true, cleared: false });
  assert.deepEqual(w.pressed, ["\r"]);
  assert.equal(readPermissions()[0].sent?.answer, "once");
  assert.match(permissionLine(readPermissions()[0]).detail, /You answered Allow once; it clears once the window takes it\./);
  assert.equal(permit(row.id, "once", w.io, T(1.5)).ok, false, "no second keypress inside a minute");
  assert.equal(w.pressed.length, 1);
  refreshPermissions([{ ...LEAD, screen: BOX }], T(2));
  assert.equal(settlePermissions(() => ({ screen: BOX }), T(2)).length, 0);
});

test("AC-2: nothing is allowed before his D1 answer; Always and D1 are his clicks, and only they add to the list", () => {
  assert.equal(readAllowList().d1, null);
  for (const o of D1.options) for (const e of o.entries) assert.equal(allowedBy(readAllowList(), "task lead", e.command), null, `${e.command} is only proposed`);
  // No scan, settle or line ever presses a key: only permit() does, and only on a click.
  const [row] = refreshPermissions([{ ...LEAD, screen: DIALOG("ops agent close 293-b") }], T(0));
  assert.equal(permit(row.id, "always", pane(DIALOG("rm -rf dist"), () => BOX).io, T(1)).ok, false);
  assert.equal(readAllowList().entries.length, 0, "a click that pressed nothing adds nothing");
  const [again] = refreshPermissions([{ ...LEAD, screen: DIALOG("ops agent close 293-b") }], T(2));
  const w = pane(DIALOG("ops agent close 293-b"), () => BOX);
  const r = permit(again.id, "always", w.io, T(3));
  assert.equal(r.ok && r.allowed?.command, "ops agent close");
  assert.deepEqual(w.pressed, ["\r"], "Always answers this prompt as Yes, once: it never presses 'don't ask again', which writes a setting");
  assert.deepEqual(allowedBy(readAllowList(), "task lead", "ops agent close 1"), readAllowList().entries[0]);
  assert.equal(allowedBy(readAllowList(), "Builder", "ops agent close 1"), null, "for task leads only");
  assert.equal(allowedBy(readAllowList(), "task lead", "ops inbox"), null, "D1 still unanswered");

  const a = answerD1(D1.recommend, T(4));
  assert.equal(a.ok, true);
  assert.ok(allowedBy(readAllowList(), "Builder", "ops inbox --peek"), "ops inbox for every agent");
  assert.ok(allowedBy(readAllowList(), "task lead", "ops agent wake 293-b"));
  assert.equal(allowedBy(readAllowList(), "task lead", "gh pr create"), null, "the recommended answer keeps gh pr create with the PM");
  assert.equal(readAllowList().entries.filter((e) => e.command === "ops agent close").length, 1, "his Always and D1 don't double up");
  assert.equal(answerD1(1, T(5)).ok, false, "D1 is answered once");
  assert.equal(readDecisions("gh#417").at(-1)?.id, "D1");
  assert.match(permissionLine({ ...again, command: "ops inbox" }).detail, /`ops inbox` is on your allow-list \(D1\); seats still ask/);
});

test("keys: Allow is option 1 as choice.ts presses it (Enter on ❯, else its digit); No is Esc", () => {
  const d = dialogOn(DIALOG("ops inbox"))!;
  assert.equal(answerKeys(d, "once"), "\r");
  assert.equal(answerKeys({ ...d, cursor: 2 }, "always"), "1");
  assert.equal(answerKeys(d, "no"), "\x1b");
  assert.equal(answerKeys({ ...d, options: [] }, "once"), null, "a dialog with no option 1 is never pressed");
});

test("FLOOR-9's detector and this one split a pane's prompt: a permission dialog is never a choice menu, and a menu never a permission", () => {
  const MENU = ["─".repeat(40), " ☐ S1 scope", "", "Which scope for S1?", "", "❯ 1. Narrow (Recommended)", "  2. Wide", "", "Enter to select · ↑/↓ to navigate · Esc to cancel"].join("\n");
  assert.equal(menuOn(DIALOG("ops inbox")), null, "choice.ts steps aside for a permission dialog");
  assert.ok(dialogOn(DIALOG("ops inbox")));
  assert.ok(menuOn(MENU));
  assert.equal(dialogOn(MENU), null, "and this never files a choice menu");
  assert.equal(refreshPermissions([{ surface: "tmux:mc-831-s1", title: "ENTAPPS-831 S1 Builder", screen: MENU }], T(0)).length, 0);
});

test("a tmux seat no window shows, as windowScreens reads it (seat id, ticket, its seat's name), is a row with its role", () => {
  const seat = "seat:ENTAPPS-831:S1:builder";
  const [row] = refreshPermissions([{ surface: "tmux:mc-831-s1", title: seatName(seat), seat, key: "ENTAPPS-831", screen: DIALOG("git push origin agent/entapps-831-s1") }], T(0));
  assert.equal(row.role, "Builder");
  assert.equal(row.key, "ENTAPPS-831");
  assert.equal(permissionLine(row, { d1: null, entries: [] }).title, "ENTAPPS-831 S1 Builder can't push its branch");
  refreshPermissions([], T(1));
});
