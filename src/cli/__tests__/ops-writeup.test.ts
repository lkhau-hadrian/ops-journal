// `ops writeup` through the real `ops` (gh#227): one of Mission Control's issues, so no Jira. Twice
// gives the same section, the second with nothing new and no version; a seat's stands words land;
// a facts part can't be written by a seat. Scratch HOME and ~/.ops, a fake gh.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-writeup-")), BIN = path.join(HOME, "bin"), OPS_HOME = path.join(HOME, ".ops");
const OPS = path.join(import.meta.dirname, "..", "ops.ts");
for (const d of [BIN, OPS_HOME]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), `#!/bin/sh\ncase "$1 $2" in\n  "issue view") echo "One living write-up" ;;\n  *) echo "[]" ;;\nesac\n`);
fs.chmodSync(path.join(BIN, "gh"), 0o755);
const env = { ...process.env, HOME, OPS_HOME, OPS_DOCS: path.join(OPS_HOME, "docs"), PATH: `${BIN}:${process.env.PATH}`, OPS_SEAT: "pm:mc", OPS_ROLE: "", OPS_WORKER: "" };
const ops = (...args: string[]) => JSON.parse(execFileSync("node", ["--no-warnings", OPS, ...args], { encoding: "utf8", env, cwd: HOME, stdio: ["ignore", "pipe", "pipe"] }));
const fails = (...args: string[]) => { try { execFileSync("node", ["--no-warnings", OPS, ...args], { encoding: "utf8", env, cwd: HOME, stdio: ["ignore", "pipe", "pipe"] }); return ""; } catch (e) { return String((e as { stderr?: string }).stderr); } };

test("ops writeup gh#227 twice gives the same section id both times; the second writes nothing new", () => {
  const a = ops("writeup", "gh#227", "--outlook", "on track", "--line", "Store and CLI built");
  const b = ops("writeup", "GH#227", "--outlook", "on track", "--line", "Store and CLI built");
  assert.deepEqual([a.subject, a.doc, a.section, a.made, a.version], ["ticket:gh#227", "mc/mc", "wu-ticket-gh-227", true, 1]);
  assert.deepEqual([b.section, b.made, b.wrote, b.version], [a.section, false, false, 1]);
  const m = JSON.parse(fs.readFileSync(path.join(OPS_HOME, "docs", "mc", "mc", "doc.json"), "utf8"));
  const s = m.sections.filter((x: { subject?: string }) => x.subject === "ticket:gh#227");
  assert.equal(s.length, 1);
  assert.equal(s[0].title, "gh#227 One living write-up");
  const html = fs.readFileSync(path.join(OPS_HOME, "docs", "mc", "mc", "s", a.section, "v1.html"), "utf8");
  assert.match(html, /<section data-part="stands" data-ink="part:stands"><h2>Where it stands<\/h2><p class="part-line"><span class="chip c-ok">on track<\/span> <span class="lede">Store and CLI built<\/span><\/p><\/section>/);
  const c = ops("writeup", "gh#227", "--line", "PR open");
  assert.deepEqual([c.section, c.wrote, c.version], [a.section, true, 2]);
});

test("a seat can't write a facts part, and --part needs its --html", () => {
  fs.writeFileSync(path.join(HOME, "f.html"), "<ul><li>PR 1</li></ul>");
  assert.match(fails("writeup", "gh#227", "--part", "changes", "--html", path.join(HOME, "f.html")), /--part changes: only stands and risks are words/);
  assert.match(fails("writeup", "gh#227", "--part", "risks"), /each --part needs its --html <file>, in pairs/);
  const r = ops("writeup", "gh#227", "--part", "risks", "--html", path.join(HOME, "f.html"));
  assert.equal(r.version, 3);
});

test("--dry prints the parts and the page, and writes nothing", () => {
  const d = ops("writeup", "gh#228", "--outlook", "at risk", "--line", "waits on 227", "--dry");
  assert.deepEqual([d.dry, d.subject, d.parts], [true, "ticket:gh#228", ["stands"]]);
  assert.match(d.html, /data-part="stands"/);
  const m = JSON.parse(fs.readFileSync(path.join(OPS_HOME, "docs", "mc", "mc", "doc.json"), "utf8"));
  assert.equal(m.sections.some((x: { subject?: string }) => x.subject === "ticket:gh#228"), false);
});
