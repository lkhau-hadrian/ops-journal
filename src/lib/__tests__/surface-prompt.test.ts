// A Claude window stopped at a startup prompt is told apart from one that is running, from
// its screen text, so the map can say "waiting at the trust question" and answer it.
import assert from "node:assert/strict";
import test from "node:test";
import { promptOn } from "../surface.ts";

const TRUST = `Mission Control · opening the Director · EntApps…
 Accessing workspace:
 /Users/lannon.khau
 Quick safety check: Is this a project you created or one you trust? (Like your own code, a well-known open source project, or work from your team).
 Claude Code'll be able to read, edit, and execute files here.
 Security guide
 ❯ No, exit
   Yes, I trust this folder
 Enter to confirm · Esc to cancel`;

test("the trust-this-folder question is a prompt the app can answer", () => {
  const p = promptOn(TRUST);
  assert.equal(p?.prompt, "Waiting at the trust-this-folder question");
  assert.equal(p?.answer, "\x1b[B\r", "Down to Yes, then Enter");
});

test("a running Claude at its own input line is not a prompt", () => {
  assert.equal(promptOn("✻ Churned for 14s · done 9:22 AM\n❯ \n  ⏵⏵ auto mode on (shift+tab to cycle) · ← 2 agents"), null);
  assert.equal(promptOn(null), null);
});

test("a login screen is a prompt the app can only point at", () => {
  const p = promptOn("Please run /login\nSelect login method:\n ❯ 1. Claude account with subscription\n   2. Anthropic Console account");
  assert.equal(p?.prompt, "Needs a login");
  assert.equal(p?.answer, "");
});

const PERMISSION = (cmd: string) => `⏺ Pushing the branch.
╭──────────────────────────────────────────────────────────────╮
│ Bash command                                                 │
│                                                              │
│   ${cmd}
│   Push the branch to origin                                  │
│                                                              │
│ Do you want to proceed?                                      │
│ ❯ 1. Yes                                                     │
│   2. Yes, and don't ask again for git push commands          │
│   3. No, and tell Claude what to do differently (esc)        │
╰──────────────────────────────────────────────────────────────╯`;

test("a permission dialog is read with its words, so the same one reads the same and another doesn't", () => {
  const p = promptOn(PERMISSION("git push origin agent/entapps-221"));
  assert.equal(p?.kind, "permission");
  assert.equal(p?.prompt, "Waiting for a permission answer");
  assert.equal(p?.text, "Bash command · git push origin agent/entapps-221 Push the branch to origin · Do you want to proceed?");
  assert.equal(promptOn(PERMISSION("git push origin agent/entapps-221"))?.text, p?.text);
  assert.notEqual(promptOn(PERMISSION("rm -rf node_modules"))?.text, p?.text);
});

test("an edit's \"Do you want to make this edit?\" is a permission dialog too", () => {
  const p = promptOn("╭───────╮\n│ Edit file src/lib/quiet.ts │\n│ │\n│ Do you want to make this edit to quiet.ts? │\n│ ❯ 1. Yes │\n│   2. No │\n╰───────╯");
  assert.equal(p?.kind, "permission");
  assert.match(p!.text, /^Edit file src\/lib\/quiet\.ts · Do you want to make this edit to quiet\.ts\?$/);
});

test("a dialog answered and left in the scrollback, with the input box below it, is not one", () => {
  assert.equal(promptOn(`${PERMISSION("git push")}\n⏺ Pushed.\n${"─".repeat(40)}\n❯ \n${"─".repeat(40)}\n  ⏵⏵ auto mode on`), null);
});

test("today's dialogs set the command off with ╌ dividers: each is a break, not words (gh#149)", () => {
  const p = promptOn(` Create file\n ../tmp/notes.md\n${"╌".repeat(40)}\n  1 hello\n${"╌".repeat(40)}\n Do you want to create notes.md?\n ❯ 1. Yes\n   3. No`);
  assert.equal(p?.text, "Create file ../tmp/notes.md · 1 hello · Do you want to create notes.md?");
});
