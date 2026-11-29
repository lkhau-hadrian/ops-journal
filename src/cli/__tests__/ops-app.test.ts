// gh#189 end to end: app-serve on a spare port, serving a built version; `ops app update`
// builds beside it and swaps; a broken build leaves the old version serving and says why; a
// version that won't start is never swapped in. A scratch checkout and ~/.ops, and a fake
// `next` (MC_NEXT_BIN) whose build writes a version and whose start answers /api/app with it.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-app-"));
const REPO = path.join(HOME, "repo"), OPS_HOME = path.join(HOME, ".ops"), APP = path.join(OPS_HOME, "app");
const SRC = path.resolve(import.meta.dirname, "../..");
const FAKE = path.join(HOME, "fake-next.mjs");
// build: writes <MC_DIST>/BUILD_ID and a chunk, or fails if v2/BROKEN exists.
// start: answers every path with its own MC_RELEASE; exits at once if v2/NOSTART exists.
fs.writeFileSync(FAKE, `import fs from "node:fs"; import http from "node:http"; import path from "node:path";
const [cmd, , port] = process.argv.slice(2);
if (cmd === "build") {
  if (fs.existsSync("BROKEN")) { console.log("Creating an optimized production build ..."); console.error("Failed to compile.\\n./src/x.tsx:3:1\\nType error: nope"); process.exit(1); }
  const d = process.env.MC_DIST; fs.mkdirSync(path.join(d, "static", "chunks"), { recursive: true });
  fs.writeFileSync(path.join(d, "BUILD_ID"), "b"); fs.writeFileSync(path.join(d, "static", "chunks", process.env.NEXT_PUBLIC_MC_RELEASE + ".js"), "chunk");
} else {
  if (fs.existsSync("NOSTART")) { console.error("Error: cannot start"); process.exit(1); }
  http.createServer((q, r) => { r.setHeader("content-type", "application/json"); r.end(JSON.stringify({ release: process.env.MC_RELEASE, path: q.url })); }).listen(Number(port), "127.0.0.1");
}`);
fs.mkdirSync(path.join(REPO, "v2"), { recursive: true });
const g = (...a: string[]) => execFileSync("git", ["-C", REPO, "-c", "user.email=t@t", "-c", "user.name=t", ...a], { encoding: "utf8" }).trim();
g("init", "-q", "-b", "main");
fs.writeFileSync(path.join(REPO, "v2", "page.ts"), "1");
g("add", "."); g("commit", "-qm", "one");
fs.writeFileSync(path.join(REPO, ".git", "info", "exclude"), "v2/.releases/\nv2/BROKEN\nv2/NOSTART\n");

const free = () => new Promise<number>((ok) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const p = (s.address() as net.AddressInfo).port; s.close(() => ok(p)); }); });
// No seat env: these runs are Lannon's own terminal (or the header's POST), even when the suite runs in a seat.
const env = (port: number) => ({ ...process.env, HOME, OPS_HOME, MC_PORT: String(port), MC_NEXT_BIN: FAKE, MC_APP_REPO: REPO, OPS_SEAT: "", OPS_ROLE: "", OPS_WORKER: "" });
const ask = (port: number, p = "/api/app") => new Promise<{ release: string; path: string } | null>((ok) => {
  http.get({ host: "127.0.0.1", port, path: p, agent: false }, (r) => { let b = ""; r.on("data", (c) => (b += c)); r.on("end", () => { try { ok(JSON.parse(b)); } catch { ok(null); } }); }).on("error", () => ok(null));
});
const until = async (f: () => Promise<boolean>, ms = 20_000) => { const t = Date.now() + ms; while (Date.now() < t) { if (await f()) return; await new Promise((r) => setTimeout(r, 150)); } throw new Error("timed out"); };
// This repo's real `ops` and app-serve, pointed at the scratch checkout (MC_APP_REPO).
const opsAs = (port: number, as: Record<string, string>, ...a: string[]) => spawnSync(process.execPath, ["--no-warnings", path.join(SRC, "cli", "ops.ts"), ...a], { env: { ...env(port), ...as }, encoding: "utf8", timeout: 60_000 });
const ops = (port: number, ...a: string[]) => opsAs(port, {}, ...a);
const doctorLine = (port: number) => ops(port, "doctor").stdout.split("\n").find((l) => l.includes(`:${port} `)) ?? "";

test("a seat can't update the app without Lannon's words (gh#211)", async () => {
  const port = await free();
  for (const as of [{ OPS_ROLE: "pm" }, { OPS_SEAT: "seat:ENTAPPS-1:builder" }, { OPS_WORKER: "w_1" }] as Record<string, string>[]) {
    const r = opsAs(port, as, "app", "update", "--quiet");
    assert.equal(r.status, 1, JSON.stringify(as));
    assert.match(r.stderr, /only on Lannon's word: pass --because/);
  }
  assert.equal(opsAs(port, { OPS_ROLE: "pm" }, "app", "update", "--because", "  ").status, 1, "blank words aren't his word");
  assert.ok(!fs.existsSync(path.join(APP, "update.json")), "a refused update never claims the build");
  assert.match(doctorLine(port), new RegExp(`^· :${port} is not a release`), "doctor says so when nothing answers");
});

test("serve a build, update to a new one, refuse a broken build and a version that won't start", { timeout: 120_000 }, async () => {
  const port = await free();
  const front = spawn(process.execPath, ["--no-warnings", path.join(SRC, "cli", "app-serve.ts")], { env: env(port), stdio: ["ignore", "pipe", "pipe"] });
  let said = ""; front.stdout.on("data", (d) => (said += d)); front.stderr.on("data", (d) => (said += d));
  try {
    // First start: no version yet, so it builds one and serves it.
    await until(async () => !!(await ask(port))?.release);
    const first = (await ask(port))!.release;
    assert.match(first, new RegExp(`^${g("rev-parse", "HEAD").slice(0, 9)}-\\d{14}$`));

    // A commit on main changes nothing being served (no watcher, no reload).
    fs.writeFileSync(path.join(REPO, "v2", "page.ts"), "2");
    g("commit", "-qam", "two");
    await new Promise((r) => setTimeout(r, 500));
    assert.equal((await ask(port))!.release, first, "a pull on main leaves the served version alone");
    const status = JSON.parse(ops(port, "app", "status").stdout);
    assert.equal(status.main_ahead, 1);

    // ops app update: builds beside it, swaps, and the port now answers with the new version.
    const up = ops(port, "app", "update", "--quiet");
    assert.equal(up.status, 0, up.stderr);
    const second = JSON.parse(up.stdout).serving;
    assert.notEqual(second, first);
    assert.equal((await ask(port))!.release, second);
    assert.equal(JSON.parse(ops(port, "app", "status").stdout).main_ahead, 0);
    // The open page's code from the old version still loads (served from disk).
    const oldChunk = await new Promise<number>((ok) => http.get({ host: "127.0.0.1", port, path: `/_next/static/chunks/${first}.js`, agent: false }, (r) => { r.resume(); ok(r.statusCode ?? 0); }));
    assert.equal(oldChunk, 200);

    // A broken build: says why, exits non-zero, and the running version keeps serving.
    fs.writeFileSync(path.join(REPO, "v2", "BROKEN"), "");
    const bad = ops(port, "app", "update", "--quiet");
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /not updated, the running version keeps serving/);
    assert.match(bad.stderr, /Type error: nope/);
    assert.equal((await ask(port))!.release, second);
    assert.equal(JSON.parse(fs.readFileSync(path.join(APP, "update.json"), "utf8")).state, "failed");
    assert.equal(fs.readdirSync(path.join(REPO, "v2", ".releases")).length, 2, "the broken build left no version behind");
    fs.rmSync(path.join(REPO, "v2", "BROKEN"));

    // Built but won't start: never swapped in.
    fs.writeFileSync(path.join(REPO, "v2", "NOSTART"), "");
    const dead = ops(port, "app", "update", "--quiet");
    assert.equal(dead.status, 1);
    assert.match(dead.stderr, /stopped as it started/);
    fs.rmSync(path.join(REPO, "v2", "NOSTART"));
    assert.equal((await ask(port))!.release, second, "the version that wouldn't start never took the port");

    // A seat with his words updates, and the update records them; doctor names the release.
    const asked = opsAs(port, { OPS_ROLE: "pm" }, "app", "update", "--quiet", "--because", "Lannon: update the app");
    assert.equal(asked.status, 0, asked.stderr);
    const third = JSON.parse(asked.stdout).serving;
    assert.equal((await ask(port))!.release, third);
    assert.equal(JSON.parse(fs.readFileSync(path.join(APP, "update.json"), "utf8")).from, `pm, on Lannon's word: "Lannon: update the app"`);
    assert.match(doctorLine(port), new RegExp(`^✓ :${port} is release ${third}`));
  } finally {
    front.kill("SIGTERM");
    await new Promise((r) => front.once("exit", r));
  }
  if (process.env.DEBUG_APP) console.log(said);
});
