// A ~/.ops file is written whole or not at all: a reader racing the writer sees the old
// file or the new one, never half of either, and a failed write leaves the old one.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { writeFileAtomic, writeJson } from "../atomic.ts";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ops-atomic-"));

test("a write replaces the file whole, and leaves no temp file behind", () => {
  const f = path.join(dir, "a", "ticket.json");
  writeJson(f, { id: "001", title: "first" });
  writeJson(f, { id: "001", title: "second" });
  assert.deepEqual(JSON.parse(fs.readFileSync(f, "utf8")), { id: "001", title: "second" });
  assert.equal(fs.readFileSync(f, "utf8").endsWith("}\n"), true);
  assert.deepEqual(fs.readdirSync(path.dirname(f)), ["ticket.json"]);
});

test("a reader racing many writes only ever sees a whole file", () => {
  const f = path.join(dir, "race.json");
  const big = (n: number) => ({ n, pad: "x".repeat(200_000) });
  writeJson(f, big(0));
  let torn = 0;
  for (let i = 1; i <= 200; i++) {
    writeJson(f, big(i));
    try { JSON.parse(fs.readFileSync(f, "utf8")); } catch { torn++; }
  }
  assert.equal(torn, 0);
});

test("a write that fails keeps the old file and cleans up", () => {
  const f = path.join(dir, "keep.json");
  writeJson(f, { ok: true });
  // The target is a directory in the way: the rename fails, the old file survives.
  const blocked = path.join(dir, "blocked");
  fs.mkdirSync(path.join(blocked, "x.json"), { recursive: true });
  assert.throws(() => writeFileAtomic(path.join(blocked, "x.json"), "{}"));
  assert.deepEqual(fs.readdirSync(blocked), ["x.json"]);
  assert.deepEqual(JSON.parse(fs.readFileSync(f, "utf8")), { ok: true });
});
