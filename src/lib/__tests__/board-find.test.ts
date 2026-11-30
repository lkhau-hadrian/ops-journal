// Row lookups stop at the board that has the row (gh#426): a stale cache made `ops chain director legal` fetch all 15 boards, 131 s under load.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

process.env.OPS_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-board-find-"));
process.env.OPS_BOARD_URL = "http://127.0.0.1:9"; // closed: a board fetched live comes back empty
const { boardCache, DEPT_NAMES, epicRow, epicTickets, epicOf, boardUp } = await import("../../cli/shared.ts");

const row = (key: string, o: Record<string, unknown> = {}) => ({ key, title: key, status: "To Do", statusCategory: "new", owner: "", epic: "", isEpic: false, planStart: "", planEnd: "", blockedBy: [], ...o });

test("an epic on a board already read is found without fetching any other department's board", () => {
  boardCache.set("legal", [row("ENTAPPS-292", { isEpic: true }), row("ENTAPPS-746", { epic: "ENTAPPS-292" }), row("ENTAPPS-737", { epic: "ENTAPPS-292" })]);
  assert.equal(epicRow("ENTAPPS-292")?.dept, "legal");
  assert.deepEqual(epicTickets("ENTAPPS-292").map((r) => r.key), ["ENTAPPS-746", "ENTAPPS-737"]);
  assert.equal(epicOf("ENTAPPS-746"), "ENTAPPS-292");
  assert.ok(boardUp());
  assert.deepEqual([...boardCache.keys()], ["legal"], "no other board was read");
});

test("a row on no board read yet reads the others one by one, and an unknown one reads them all", () => {
  assert.equal(epicRow("ENTAPPS-999"), null);
  assert.equal(boardCache.size, Object.keys(DEPT_NAMES).length);
});
