// gh#189: the app on :3010 serves a built version, and moves to a new one only through
// `ops app update`. These are its rules: how a version is named and pruned, what a build
// failure says, which env reaches a build, and how far main is ahead.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { aheadOf, cleanAppEnv, isReleaseId, releaseId, staticFile, toPrune, whyFailed } from "../app-release.ts";

test("a version is named by its commit and when it was built, and sorts by when", () => {
  const id = releaseId("e2bf7e3a1b2c3d4e5f", new Date("2026-11-25T22:30:05Z"));
  assert.equal(id, "e2bf7e3a1-20261125223005");
  assert.ok(isReleaseId(id));
  assert.ok(!isReleaseId("../e2bf7e3a1-20261125223005"), "a name with a path in it is never a version");
  assert.ok(!isReleaseId("h2"));
});

test("pruning keeps the newest three, and never the one serving or the one just retired", () => {
  const newest = ["f-6", "e-5", "d-4", "c-3", "b-2", "a-1"];
  assert.deepEqual(toPrune(newest, []), ["c-3", "b-2", "a-1"]);
  assert.deepEqual(toPrune(newest, ["b-2"]), ["c-3", "a-1"], "an old version still serving is kept");
  assert.deepEqual(toPrune(newest.slice(0, 2), []), []);
});

test("a failed build says why: the first error and the lines under it, without colour codes", () => {
  const log = "▲ Next.js 16\n  Creating an optimized production build ...\n\x1b[31mFailed to compile.\x1b[0m\n\n./v2/src/components/nav.tsx:12:3\nType error: Cannot find name 'Bel'.\n\n> Build error occurred\n";
  const why = whyFailed(log);
  assert.match(why, /^Failed to compile\./);
  assert.match(why, /nav\.tsx:12:3/);
  assert.match(why, /Cannot find name 'Bel'/);
  assert.doesNotMatch(why, /\x1b/);
  assert.equal(whyFailed("one\ntwo\n"), "one\ntwo", "with no error line, the end of the log");
});

test("a build or a server never inherits a running Next server's own settings", () => {
  const env = cleanAppEnv({ HOME: "/h", PATH: "/bin", OPS_HOME: "/o", NODE_ENV: "production", PORT: "3010", __NEXT_PRIVATE_X: "1", NEXT_RUNTIME: "nodejs", MC_DIST: ".releases/x", MC_RELEASE: "x", MC_RELEASE_SHA: "y", NEXT_TELEMETRY_DISABLED: "1" } as NodeJS.ProcessEnv);
  assert.deepEqual(Object.keys(env).sort(), ["HOME", "NEXT_TELEMETRY_DISABLED", "OPS_HOME", "PATH"]);
});

test("a static file is served only from inside the version's static folder", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mc-rel-"));
  fs.mkdirSync(path.join(dir, "static", "chunks"), { recursive: true });
  fs.writeFileSync(path.join(dir, "static", "chunks", "a.js"), "x");
  fs.writeFileSync(path.join(dir, "BUILD_ID"), "secret");
  assert.equal(staticFile(dir, "chunks/a.js"), path.join(dir, "static", "chunks", "a.js"));
  assert.equal(staticFile(dir, "../BUILD_ID"), null);
  assert.equal(staticFile(dir, "chunks/missing.js"), null);
  assert.equal(staticFile(dir, "chunks"), null, "a folder isn't a file");
});

test("main is ahead only by commits that change the app: a docs-only merge asks for no update", () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "mc-ahead-"));
  const g = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.email=t@t", "-c", "user.name=t", ...a], { encoding: "utf8" }).trim();
  g("init", "-q", "-b", "main");
  fs.mkdirSync(path.join(repo, "v2"));
  fs.writeFileSync(path.join(repo, "v2", "a.ts"), "1");
  g("add", "."); g("commit", "-qm", "one");
  const built = g("rev-parse", "HEAD");
  assert.deepEqual(aheadOf(repo, built), { head: built, ahead: 0 });
  fs.mkdirSync(path.join(repo, "docs"));
  fs.writeFileSync(path.join(repo, "docs", "n.md"), "x");
  g("add", "."); g("commit", "-qm", "docs");
  assert.equal(aheadOf(repo, built)?.ahead, 0, "docs only");
  fs.writeFileSync(path.join(repo, "v2", "a.ts"), "2");
  g("add", "."); g("commit", "-qm", "app");
  assert.equal(aheadOf(repo, built)?.ahead, 1);
  assert.equal(aheadOf(repo, ""), null);
});
