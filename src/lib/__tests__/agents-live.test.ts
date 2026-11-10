// When an agent that ended its turn is really waiting on Lannon: a question, options he
// can press, or a plain request. A filed report, an echo or a status line is just idle.
import assert from "node:assert/strict";
import test from "node:test";
import { askIn } from "../agents-live.ts";

test("numbered options at the end are an ask", () => {
  const t = "Franklin's summary is approved.\n\n1. Open a pull request\n2. Merge it into my local checkout\n3. Tell me more";
  assert.equal(askIn(t), "Franklin's summary is approved.");
});

test("a numbered list of findings mid-reply is not an ask", () => {
  const t = "I fixed both points and sent it back for review. Agent 7 is checking it again.\n1. **Test count:** signals.test.ts has 14 tests, not 18. The report now says 14, which is what the file has and what the run printed.\n2. **Screenshots:** retaken against the new build, both before and after, and the report links them.";
  assert.equal(askIn(t), null);
});

test("a closing question, or a plain request for his word, is an ask", () => {
  assert.equal(askIn("Three runs took 9 to 20 minutes.\nShould I send the setup questions to Christen?"), "Should I send the setup questions to Christen?");
  assert.equal(askIn("The branch is ready. Say go and I'll open the PR."), "The branch is ready. Say go and I'll open the PR.");
  assert.equal(askIn("I'm still waiting on you for one thing: a screenshot of the final screen."), "I'm still waiting on you for one thing: a screenshot of the final screen.");
});

test("a filed report that ends by citing its source is not an ask", () => {
  assert.equal(askIn("I filed the VP report. Nothing has moved since Friday, and every open item is waiting on you.\n\"Source: ops brief ENTAPPS-194 (journal, log, and the PR #60 evidence).\""), null);
  assert.equal(askIn("Report filed. (Was anything else needed?)"), null);
});

test("reports, echoes and status lines are not asks", () => {
  assert.equal(askIn("Report filed."), null);
  assert.equal(askIn("Echo, no action."), null);
  assert.equal(askIn("This one is my own reply echoed back by Mission Control, so there's nothing new."), null);
  assert.equal(askIn("No change since the last report; everything still waits on Monica."), null);
});
