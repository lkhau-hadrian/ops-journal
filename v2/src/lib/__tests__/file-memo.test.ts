// A read kept until its files change (gh#395): no second read while the folder's mtime holds; a write into it reads again.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { byMtime, forgetFileMemo } from "../file-memo.ts";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-file-memo-"));
const count = () => fs.readdirSync(dir).length;
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test("kept while nothing in the folder is written; read again once a file is renamed into it", () => {
  forgetFileMemo();
  let reads = 0;
  const read = () => byMtime("t:1", [dir], () => { reads++; return count(); });
  assert.equal(read(), 0);
  assert.equal(read(), 0);
  assert.equal(reads, 1, "the second ask is the kept answer");
  // As every ~/.ops write goes: a temp file renamed over the name (atomic.ts).
  const was = fs.statSync(dir).mtimeMs;
  while (fs.statSync(dir).mtimeMs === was) { fs.writeFileSync(path.join(dir, "a.json.tmp"), "{}"); fs.renameSync(path.join(dir, "a.json.tmp"), path.join(dir, "a.json")); }
  assert.equal(read(), 1);
  assert.equal(reads, 2);
});

test("read again after maxMs even with nothing written", () => {
  forgetFileMemo();
  let t = 0, reads = 0;
  const read = () => byMtime("t:2", [dir], () => ++reads, { maxMs: 1000, now: () => t });
  read(); t = 999; read();
  assert.equal(reads, 1);
  t = 1000; read();
  assert.equal(reads, 2);
});

test("a missing path is a state of its own: it appearing reads again", () => {
  forgetFileMemo();
  const f = path.join(dir, "later");
  let reads = 0;
  const read = () => byMtime("t:3", [f], () => ++reads);
  read(); read();
  assert.equal(reads, 1);
  fs.mkdirSync(f);
  read();
  assert.equal(reads, 2);
});
