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
  assert.equal(p?.answer, "\x1b[B\n", "Down to Yes, then submit (a newline)");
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
