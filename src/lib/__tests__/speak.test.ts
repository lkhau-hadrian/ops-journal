// Read aloud's text rules (speak.ts): keys as words, symbols spoken, furniture dropped, long text in pieces.
import assert from "node:assert/strict";
import test from "node:test";
import { pieces, speakable } from "../speak.ts";

test("a key reads as words, a PR as its number, arrows and separators as speech", () => {
  assert.equal(speakable("ENTAPPS-536 · Phase 1 → waits on Sean (#243)"), "entapps 536, Phase 1 to waits on Sean (number 243)");
  assert.equal(speakable("FAR & DFARS — the rulebook"), "FAR and DFARS, the rulebook");
  assert.equal(speakable("See https://github.com/x/y/pull/9 for **more** 🚀"), "See for more");
  assert.equal(speakable("52.204-21 stays a clause number"), "52.204-21 stays a clause number");
});

test("nothing worth saying is nothing", () => {
  assert.equal(speakable(" · — → "), "");
  assert.deepEqual(pieces("✅"), []);
});

test("a long paragraph is cut after sentences, each piece under the limit", () => {
  const s = "This sentence is about sixty characters long, give or take. ".repeat(25);
  const p = pieces(s);
  assert.ok(p.length > 1 && p.every((x) => x.length <= 240 && /\.$/.test(x)), JSON.stringify(p.map((x) => x.length)));
  assert.equal(p.join(" "), speakable(s));
});
