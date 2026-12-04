// The section frame's helper (doc-frame.ts) as the browser runs it: Read aloud's text keeps every letter.
import assert from "node:assert/strict";
import test from "node:test";
import { withHelper } from "../doc-frame.ts";

test("Read aloud's block text keeps its s's: the whitespace pattern survives the template string (4 Dec)", () => {
  const page = withHelper("<html><head></head><body><p>x</p></body></html>", "sid");
  const src = page.slice(page.indexOf("function own"), page.indexOf("function readable"));
  const own = new Function(`${src}; return own;`)() as (x: unknown) => string;
  const node = { cloneNode: () => ({ querySelectorAll: () => [], textContent: "This  clause\n applies to subcontracts " }) };
  assert.equal(own(node), "This clause applies to subcontracts");
});
