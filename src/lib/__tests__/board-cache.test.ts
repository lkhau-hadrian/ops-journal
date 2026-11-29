// The heartbeat's board cache (gh#320): read only while fresh (two beats) and only for the app it came from.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
process.env.OPS_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-board-cache-"));
const { boardCacheFile, readBoardCache, saveBoardCache } = await import("../board-cache.ts");

const APP = "http://localhost:3010", at = new Date("2026-11-29T12:00:00Z"), rows = [{ key: "ENTAPPS-320", epic: "ENTAPPS-292" }];
const min = (n: number) => at.getTime() + n * 60_000;

test("gh#320: a board the heartbeat saved reads back until two beats have passed, then it's stale", () => {
  saveBoardCache("legal", rows, { from: APP, every: 600, at });
  assert.deepEqual(readBoardCache("legal", APP, min(1)), rows);
  assert.deepEqual(readBoardCache("legal", APP, min(20)), rows, "two 10-minute beats");
  assert.equal(readBoardCache("legal", APP, min(21)), null);
});

test("gh#320: another app's board, a missing file or a torn one is no board", () => {
  saveBoardCache("legal", rows, { from: APP, every: 600, at });
  assert.equal(readBoardCache("legal", "http://127.0.0.1:9", min(1)), null, "a test or preview pointed elsewhere never reads the live app's board");
  assert.equal(readBoardCache("finance", APP, min(1)), null);
  fs.writeFileSync(boardCacheFile("hex"), "{ not json");
  assert.equal(readBoardCache("hex", APP, min(1)), null);
});

test("gh#320: the file is written whole, nothing left beside it", () => {
  saveBoardCache("people-ops", rows, { from: APP, every: 600, at });
  assert.deepEqual(fs.readdirSync(path.dirname(boardCacheFile("people-ops"))).filter((f) => f.includes(".tmp-")), []);
});
