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

/** A fake Claude window: an input box that clears when submitted, `submitsAfter` presses in. */
function pane(submitsAfter: number) {
  let box = "", presses = 0;
  const keys: string[] = [], pastes: string[] = [];
  const screen = () => `✻ Worked for 3s\n────────\n❯ ${box}\n────────\n  ⏵⏵ auto mode on`;
  return {
    keys, pastes,
    io: {
      paste: (t: string) => { pastes.push(t); box += t; },
      key: (k: string) => { keys.push(k); if (k === SUBMIT && ++presses >= submitsAfter) box = ""; },
      screen, wait: () => {},
    },
  };
}

test("the submit keystroke is a newline, not a carriage return", () => {
  assert.equal(SUBMIT, "\n");
  const p = pane(1);
  typeAndSubmit(p.io, "Keep the rule");
  assert.deepEqual(p.keys, ["\n"], "one submit, and it's \\n");
  assert.ok(!p.keys.includes("\r"));
});

test("delivered on the first try: the box clears, one submit, 'sent'", () => {
  const p = pane(1);
  assert.equal(typeAndSubmit(p.io, "go ahead with commit B"), "sent");
  assert.deepEqual([p.pastes, p.keys.length], [["go ahead with commit B"], 1]);
});

test("delivered on the retry: still there after the first submit, gone after the second", () => {
  const p = pane(2);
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

test("the input box is read from the screen: the last ❯ line; empty is empty; no box is null", () => {
  assert.equal(promptLine("one\n❯ fix the whitespace-only text answer too\n────"), "fix the whitespace-only text answer too");
  assert.equal(promptLine("✻ done\n────\n❯\n────\n  ⏵⏵ auto mode on"), "");
  assert.equal(promptLine("╰──╯ 1 to review · 2 to send"), null, "a dialog has no input line");
  assert.equal(promptLine(null), null);
  assert.equal(stillTyped("Keep the rule: one shared", "Keep the rule: one shared pick per epic"), true, "a wrapped box shows the start");
  assert.equal(stillTyped("", "Keep the rule"), false);
  assert.equal(stillTyped("something else entirely", "Keep the rule"), false, "his own typing isn't our message");
  const long = "x".repeat(400);
  assert.equal(stillTyped(long.slice(0, 120), long), true);
});

test("a long message with newlines is pasted as one line", () => {
  const p = pane(1);
  typeAndSubmit(p.io, "From the director.\n\nLannon said:\n  go");
  assert.deepEqual(p.pastes, ["From the director. Lannon said: go"]);
});
