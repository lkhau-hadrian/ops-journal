// A message typed into a window is checked, not trusted: after the submit keystroke (a
// newline: "\r" leaves the text sitting in a Claude window's input box, 28 Oct) the box is
// read back; still there, one more submit; still there, "undelivered", and it becomes an
// inbox line with Send. Ten of Lannon's messages sat unsent for hours before this.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

process.env.OPS_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-delivery-"));
const { SUBMIT, promptLine, stillTyped, typeAndSubmit } = await import("../surface.ts");
const { deliver, openUndelivered, closeUndelivered, undeliveredTitle } = await import("../undelivered.ts");

/** A fake Claude window: a paste shows in its box; a key in `clearsOn` clears it, `submitsAfter` presses in. */
function pane(submitsAfter: number, clearsOn: string[] = [SUBMIT]) {
  let box = "", presses = 0;
  const keys: string[] = [], pastes: string[] = [];
  const screen = () => `✻ Worked for 3s\n────────\n❯ ${box}\n────────\n  ⏵⏵ auto mode on`;
  return {
    keys, pastes,
    io: {
      paste: (t: string) => { pastes.push(t); box += t; },
      key: (k: string) => { keys.push(k); if (clearsOn.includes(k) && ++presses >= submitsAfter) box = ""; },
      screen, wait: () => {},
    },
  };
}

test("the submit keystroke is Enter (a carriage return); a newline is tried once if Enter leaves it", () => {
  assert.equal(SUBMIT, "\r");
  const p = pane(1);
  typeAndSubmit(p.io, "Keep the rule");
  assert.deepEqual(p.keys, ["\r"], "one Enter");
  const q = pane(1, ["\n"]); // a build that only submits on a newline
  assert.equal(typeAndSubmit(q.io, "Keep the rule"), "sent");
  assert.deepEqual(q.keys, ["\r", "\n"]);
});

test("Enter waits for the paste to show in the box: a paste that never lands is undelivered, and no Enter is pressed", () => {
  const keys: string[] = [];
  const io = { paste: () => {}, key: (k: string) => keys.push(k), screen: () => "────\n❯\n────", wait: () => {} };
  assert.equal(typeAndSubmit(io, "From the VP: go"), "undelivered");
  assert.deepEqual(keys, []);
});

test("delivered on the first try: the box clears, one submit, 'sent'", () => {
  const p = pane(1);
  assert.equal(typeAndSubmit(p.io, "go ahead with commit B"), "sent");
  assert.deepEqual([p.pastes, p.keys.length], [["go ahead with commit B"], 1]);
});

test("delivered on the retry: still there after Enter, gone after the second key", () => {
  const p = pane(2, ["\r", "\n"]);
  assert.equal(typeAndSubmit(p.io, "From the Legal director. Lannon said: go"), "sent");
  assert.equal(p.keys.length, 2, "exactly one retry");
});

test("undelivered: still in the box after two submits, and it becomes an inbox line with Send", () => {
  const p = pane(99);
  assert.equal(typeAndSubmit(p.io, "Keep the rule: one shared pick per epic"), "undelivered");
  assert.equal(p.keys.length, 2, "two submits, no more");
  // through the receipt: recorded once, titled as the inbox shows it
  const r = deliver((_s, t) => typeAndSubmit(pane(99).io, t), "wezterm:191", "Keep the rule: one shared pick per epic", { seat: "ENTAPPS-221 task lead", via: "ops tell" });
  assert.equal(r, "undelivered");
  const open = openUndelivered();
  assert.equal(open.length, 1);
  assert.equal(undeliveredTitle(open[0]), "Undelivered to ENTAPPS-221 task lead: 'Keep the rule: one shared pick per epic'");
  assert.deepEqual([open[0].surface, open[0].via, open[0].tries], ["wezterm:191", "ops tell", 1]);
  // the same message again is the same line, one more try
  deliver(() => "undelivered", "wezterm:191", "Keep the rule: one shared pick per epic", { seat: "ENTAPPS-221 task lead", via: "ops tell" });
  assert.deepEqual([openUndelivered().length, openUndelivered()[0].tries], [1, 2]);
  // a delivered one leaves nothing behind
  deliver(() => "sent", "wezterm:5", "ok", { seat: "VP", via: "the heartbeat" });
  assert.equal(openUndelivered().length, 1);
  // Send succeeded (or Dismiss): off the inbox
  closeUndelivered(open[0].id, "sent");
  assert.equal(openUndelivered().length, 0);
});

test("the input box is read from the screen: between the last two rules; empty is empty; no box is null", () => {
  assert.equal(promptLine("one\n────\n❯ fix the whitespace-only text answer too\n────"), "fix the whitespace-only text answer too");
  assert.equal(promptLine("✻ done\n────\n❯\n────\n  ⏵⏵ auto mode on"), "");
  assert.equal(promptLine("╰──╯ 1 to review · 2 to send"), null, "a dialog has no input line");
  assert.equal(promptLine(null), null);
  assert.equal(stillTyped("Keep the rule: one shared", "Keep the rule: one shared pick per epic"), true, "a wrapped box shows the start");
  assert.equal(stillTyped("", "Keep the rule"), false);
  // A screenshot dropped in the app: its path shows in the box as Claude's image chip.
  const shot = "What colour is this? /Users/x/.ops/artifacts/238/drop-20261108T223739-1.png";
  assert.equal(stillTyped("[Image #1]What colour is this?", shot), true, "text and the image chip");
  assert.equal(stillTyped("[Image #1]", "/Users/x/.ops/artifacts/238/drop-1.png"), true, "an image on its own");
  assert.equal(stillTyped("something else entirely", "Keep the rule"), false, "his own typing isn't our message");
  const long = "x".repeat(400);
  assert.equal(stillTyped(long.slice(0, 120), long), true);
});

test("a long message with newlines is pasted as one line", () => {
  const p = pane(1);
  typeAndSubmit(p.io, "From the director.\n\nLannon said:\n  go");
  assert.deepEqual(p.pastes, ["From the director. Lannon said: go"]);
});

test("only into an empty box: text already sitting there, or a dialog over the box, is undelivered with nothing typed", () => {
  const typed: string[] = [];
  const io = (screen: string) => ({ paste: (t: string) => typed.push(t), key: (k: string) => typed.push(k), screen: () => screen, wait: () => {} });
  assert.equal(typeAndSubmit(io("✻ done\n────\n❯ my own half-typed note\n────\n  ⏵⏵ auto mode on"), "From the director: go"), "undelivered");
  const dialog = "⏺ Echo, no action.\n\n❯ [From Mission Control · the reporting chain] Your task lead report is due\n  done.\n╭────╮\n│ 1 to review · 2 to send · 0 to dismiss │\n╰────╯\n  Update available!\n───── People Ops director session ─";
  assert.equal(promptLine(dialog), null, "an old ❯ turn above a dialog is not the input box");
  assert.equal(typeAndSubmit(io(dialog), "go"), "undelivered");
  assert.deepEqual(typed, [], "nothing was pasted or pressed");
});

test("a long paste Claude collapses still counts as sitting there; a wrapped box is read whole", () => {
  assert.equal(stillTyped("[Pasted text #1 +3 lines]", "a very long brief"), true);
  const wrapped = "✻ done\n─────\n❯ From the Legal director. Lannon said: retarget #84 to main\n  before he merges it.\n─────\n  ⏵⏵ auto mode on";
  assert.equal(promptLine(wrapped), "From the Legal director. Lannon said: retarget #84 to main before he merges it.");
  assert.equal(stillTyped(promptLine(wrapped), "From the Legal director. Lannon said: retarget #84 to main before he merges it."), true);
});

// ── queued: Claude shows its hint in the box when it takes a message for after this turn ──
const { arrivedIn, settleUndelivered, addUndelivered, readUndelivered } = await import("../undelivered.ts");

test("a queued receipt is quiet for twenty minutes, then shown if it never arrived", () => {
  deliver(() => "queued", "wezterm:242", "Your vp report is due (a director reported)", { seat: "VP", via: "the heartbeat" });
  const q = readUndelivered().at(-1)!;
  assert.equal(q.queued, true);
  assert.equal(openUndelivered().some((u) => u.id === q.id), false, "not in the inbox while it's on its way");
  assert.equal(openUndelivered(undefined, Date.parse(q.ts) + 21 * 60_000).some((u) => u.id === q.id), true, "twenty minutes and still not arrived: shown");
});

test("a receipt is settled when the message shows up in the seat's transcript (and Send can't type it twice)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ops-tx-"));
  const tx = path.join(dir, "s.jsonl");
  const typed = "2026-10-28T20:20:51.000Z";
  fs.writeFileSync(tx, [
    JSON.stringify({ type: "user", timestamp: "2026-10-28T19:00:00.000Z", message: { content: "an older turn" } }),
    JSON.stringify({ type: "assistant", timestamp: "2026-10-28T20:21:00.000Z", message: { content: [{ type: "text", text: "ok" }] } }),
    JSON.stringify({ type: "user", timestamp: "2026-10-28T20:21:29.000Z", message: { content: "<pasted_content id=\"x\">\n[From Mission Control · the reporting chain · not Lannon] Your vp report is due (a director reported). Refresh first\n</pasted_content>" } }),
  ].join("\n") + "\n");
  assert.equal(arrivedIn(tx, "[From Mission Control · the reporting chain · not Lannon] Your vp report is due (a director reported). Refresh first", typed), "2026-10-28T20:21:29.000Z");
  assert.equal(arrivedIn(tx, "something it never got", typed), null);
  assert.equal(arrivedIn(tx, "an older turn", typed), null, "a turn from before it was typed doesn't count");
  const u = addUndelivered({ surface: "wezterm:7", text: "[From Mission Control · the reporting chain · not Lannon] Your vp report is due (a director reported). Refresh first", seat: "VP", via: "the heartbeat" });
  (u as { first?: string }).first = typed;
  const all = readUndelivered(); all.find((x) => x.id === u.id)!.first = typed; fs.writeFileSync(path.join(process.env.OPS_HOME!, "undelivered.json"), JSON.stringify(all));
  assert.equal(settleUndelivered((s) => (s === "wezterm:7" ? tx : null)) >= 1, true);
  const done = readUndelivered().find((x) => x.id === u.id)!;
  assert.deepEqual([!!done.sent, done.arrived], [true, "2026-10-28T20:21:29.000Z"]);
  assert.equal(openUndelivered().some((x) => x.id === u.id), false, "off the inbox");
});

test("Claude's queued hint is not typed text: an empty box with a message waiting, read as queued", async () => {
  const { hasQueued } = await import("../surface.ts");
  const { unsentText } = await import("../unsent.ts");
  const s = "✶ Zigzagging… (2m 45s · thinking with max effort)\n────\n❯ Press up to edit queued messages\n────\n  ⏵⏵ auto mode on";
  assert.equal(promptLine(s), "", "an empty box");
  assert.equal(hasQueued(s), true);
  assert.equal(unsentText(s), null, "never an Unsent line");
  let box = "";
  const io = { paste: (t: string) => { box = t; }, key: () => { box = "Press up to edit queued messages"; }, screen: () => `✶ Zigzagging… (9s)\n────\n❯ ${box}\n────`, wait: () => {} };
  assert.equal(typeAndSubmit(io, "From the VP: go"), "queued", "taken into the queue, shown by the hint");
});

test("a stale │ border on the box's lines (left by a redraw) is not text", () => {
  const s = "────── People Ops director session ─│\n❯                                         │\n  [From Mission Control · the reporting chain] Your task lead report is due\n  (it's been an hour).\n──────────────────";
  assert.equal(promptLine(s), "[From Mission Control · the reporting chain] Your task lead report is due (it's been an hour).");
});

test("a heartbeat reminder is settled by a newer one of its kind that arrived (it says everything the old one did)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ops-tx2-"));
  const tx = path.join(dir, "s.jsonl");
  fs.writeFileSync(tx, JSON.stringify({ type: "user", timestamp: "2026-10-29T15:34:39.000Z", message: { content: "[From Mission Control · the reporting chain · not Lannon] Your director report is due (it's been two hours). Refresh first" } }) + "\n");
  const u = addUndelivered({ surface: "wezterm:224", text: "[From Mission Control · the reporting chain · not Lannon] Your director report is due (a project manager below you reported). Refresh first", seat: "Legal director", via: "the heartbeat" });
  const all = readUndelivered(); all.find((x) => x.id === u.id)!.first = "2026-10-29T03:57:43.000Z"; fs.writeFileSync(path.join(process.env.OPS_HOME!, "undelivered.json"), JSON.stringify(all));
  settleUndelivered((s) => (s === "wezterm:224" ? tx : null));
  assert.equal(readUndelivered().find((x) => x.id === u.id)!.arrived, "2026-10-29T15:34:39.000Z");
  // Lannon's own words are never settled by something else arriving
  const mine = addUndelivered({ surface: "wezterm:224", text: "[From Mission Control · the reporting chain] a typed note", seat: "Legal director", via: "the app" });
  settleUndelivered((s) => (s === "wezterm:224" ? tx : null));
  assert.equal(!!readUndelivered().find((x) => x.id === mine.id)!.sent, false);
});
