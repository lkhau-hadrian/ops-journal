// One unreadable ticket file (a writer halfway through it) skips that ticket for this read and
// is logged once; the other tickets, and the pages that list them, carry on.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

process.env.OPS_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-store-"));
const { createTicket, listTickets } = await import("../store.ts");

test("listTickets with one truncated file among good ones returns the good ones, and logs the bad one once", (t) => {
  const a = createTicket({ title: "first" }), b = createTicket({ title: "second" });
  const bad = path.join(process.env.OPS_HOME!, "tickets", "003.json");
  fs.writeFileSync(bad, fs.readFileSync(path.join(process.env.OPS_HOME!, "tickets", `${a.id}.json`), "utf8").slice(0, 40));
  const said = t.mock.method(console, "error", () => {});
  assert.deepEqual(listTickets().map((x) => x.title), ["first", "second"]);
  assert.deepEqual(listTickets().map((x) => x.id), [a.id, b.id]);
  assert.equal(said.mock.calls.length, 1, "logged once");
  assert.match(String(said.mock.calls[0].arguments[0]), /003\.json/);
});
