// Claude shows a faint guess at your next message in an empty input box. Read as plain text it
// looked like a typed, unsent message: ops tell refused to type there and the inbox listed it as
// unsent (58 times on 29 Oct). These screens are the real bytes from those windows.
import assert from "node:assert/strict";
import test from "node:test";
import { promptLine, typeAndSubmit, withoutSuggestion, type PaneIO } from "../surface.ts";
import { unsentText } from "../unsent.ts";

const RULE = "\x1b(B\x1b[0m\x1b[38:2::136:136:136m" + "─".repeat(60) + "\r";
const box = (inner: string) => [RULE, inner, RULE, "  ⏵⏵ auto mode on (shift+tab to cycle)\r"].join("\n");

// Pane 227, 29 Oct: the box held only Claude's suggestion, drawn faint (SGR 2).
const SUGGESTED = box("\x1b[39m❯ \x1b(B\x1b[0;2myes go ahead and build it\r");
// The same box with text someone typed: bright, not faint.
const TYPED = box("\x1b[38:2::80:80:80m\x1b[48:2::55:55:55m❯ \x1b[38:2::255:255:255mFrom the ENTAPPS-221 task lead, a real message\x1b[39m\x1b[K\r");
const EMPTY = box("\x1b[39m❯ \r");

test("a box holding only Claude's faint suggestion reads as empty", () => {
  assert.equal(promptLine(withoutSuggestion(SUGGESTED)), "");
  assert.equal(unsentText(withoutSuggestion(SUGGESTED)), null, "not listed as unsent");
});

test("text someone typed still reads as typed, so it is never sent over or lost", () => {
  assert.equal(promptLine(withoutSuggestion(TYPED)), "From the ENTAPPS-221 task lead, a real message");
  assert.equal(unsentText(withoutSuggestion(TYPED)), "From the ENTAPPS-221 task lead, a real message");
});

test("an empty box and plain text are unchanged", () => {
  assert.equal(promptLine(withoutSuggestion(EMPTY)), "");
  assert.equal(withoutSuggestion("plain\r\ntext"), "plain\ntext");
});

test("colour codes with 256-colour and truecolour arguments don't switch faint on by accident", () => {
  // 38;5;2 is colour 2, and 38;2;2;2;2 is RGB 2,2,2: neither is SGR 2.
  assert.equal(withoutSuggestion("\x1b[38;5;2mA\x1b[38;2;2;2;2mB\x1b[0m"), "AB");
  assert.equal(withoutSuggestion("\x1b[2mgone\x1b[22mkept"), "kept");
});

test("a message is delivered into a box showing a suggestion", () => {
  // The window: a faint suggestion until our paste replaces it, then empty once Enter sends it.
  let screen = SUGGESTED;
  const io: PaneIO = {
    paste: (t) => { screen = box(`\x1b[39m❯ \x1b[38:2::255:255:255m${t}\x1b[39m\r`); },
    key: () => { screen = EMPTY; },
    screen: () => withoutSuggestion(screen),
    wait: () => {},
  };
  assert.equal(typeAndSubmit(io, "From the ENTAPPS-292 project manager. Skip item 1."), "sent");
});
