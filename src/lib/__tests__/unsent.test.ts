// Text sitting in a window's input box that never went is an inbox line until the box clears
// (28 Oct: ten of Lannon's typed instructions sat in agent windows for hours).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

process.env.OPS_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-unsent-"));
const { dismissUnsent, openUnsent, refreshUnsent, scanUnsent, unsentText, unsentTitle } = await import("../unsent.ts");

const screen = (box: string) => `✻ Worked for 1m 8s · done 6:05 PM\n────────────\n❯ ${box}\n────────────\n  ⏵⏵ auto mode on`;

test("a typed line is unsent; a bare ❯, a [From …] line or a dialog isn't", () => {
  assert.equal(unsentText(screen("fix the whitespace-only text answer too, with a test")), "fix the whitespace-only text answer too, with a test");
  assert.equal(unsentText(screen("")), null);
  assert.equal(unsentText(screen("[From Mission Control · the reporting chain · not Lannon] Your report is due")), null);
  assert.equal(unsentText(screen("<pasted_content id=x>")), null);
  assert.equal(unsentText("╰──────╯ 1 to review · 2 to send · 0 to dismiss"), null);
  assert.equal(unsentText(screen("[Pasted text #1 +12 lines]")), "[Pasted text #1 +12 lines]", "a collapsed paste is typed text");
});

test("one line per window and text: it keeps its first-seen time while it sits, and clears when the box does", () => {
  const w = (box: string) => [{ surface: "wezterm:237", title: "Agent 14 · on ENTAPPS-321", screen: screen(box) }, { surface: "wezterm:159", title: "People Ops director", screen: screen("") }];
  const a = scanUnsent(w("fix the whitespace-only text answer too"), [], "2026-10-28T18:05:00Z");
  assert.equal(a.length, 1);
  assert.equal(unsentTitle(a[0]), "Unsent in Agent 14 · on ENTAPPS-321: 'fix the whitespace-only text answer too'");
  const b = scanUnsent(w("fix the whitespace-only text answer too"), a, "2026-10-28T19:05:00Z");
  assert.equal(b[0].since, "2026-10-28T18:05:00Z", "the same text an hour later is the same line");
  assert.deepEqual(scanUnsent(w(""), b), [], "the box cleared: the line goes");
  assert.equal(scanUnsent(w("something new"), b)[0].text, "something new", "other text: a new line");
});

test("Dismiss quiets a line while its text still sits; the same text sitting again later is new", () => {
  const w = [{ surface: "wezterm:191", title: "ENTAPPS-221 task lead", screen: screen("Keep the rule") }];
  const [u] = refreshUnsent(w);
  assert.equal(openUnsent().length, 1);
  dismissUnsent(u.id);
  assert.equal(openUnsent().length, 0);
  refreshUnsent(w);
  assert.equal(openUnsent().length, 0, "still sitting, still dismissed");
  refreshUnsent([{ ...w[0], screen: screen("") }]);
  refreshUnsent(w);
  assert.equal(openUnsent().length, 1, "it cleared and came back: a new line");
});
