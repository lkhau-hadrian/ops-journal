// Two writers on one ~/.ops file never lose each other's updates: the lock keeps read → change
// → save whole, a dead holder's lock is taken over, a live one is waited for and named, and a
// crew save takes the lock only to read again and apply its own changes (docs/trailboss.md take 1).
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

process.env.OPS_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-lock-"));
const { withLock } = await import("../lock.ts");
const { readCrew, saveCrew, log, rebase } = await import("../crew.ts");
const { beatLoop } = await import("../loop-beat.ts");
const { newLoop } = await import("../build-loop.ts");
import type { Crew } from "../crew.ts";
import type { LoopIo } from "../loop-beat.ts";

const writer = path.join(import.meta.dirname, "lock-writer.ts");
const race = (mode: string, file: string, rounds = 50) => Promise.all(["a", "b"].map((tag) => new Promise<void>((done, fail) => {
  const p = spawn(process.execPath, ["--no-warnings", writer, mode, file, tag, String(rounds)], { env: process.env, stdio: ["ignore", "ignore", "inherit"] });
  p.on("exit", (code) => (code === 0 ? done() : fail(new Error(`${mode} writer ${tag} exited ${code}`))));
})));
const counter = (name: string) => { const f = path.join(process.env.OPS_HOME!, name); fs.writeFileSync(f, JSON.stringify({ n: 0 })); return f; };
const count = (f: string) => (JSON.parse(fs.readFileSync(f, "utf8")) as { n: number }).n;

test("two processes, 50 rounds each of read → wait → change → save: with the lock none is lost; without it some are", async () => {
  const locked = counter("locked.json"), bare = counter("bare.json");
  await race("lock", locked);
  await race("none", bare);
  assert.equal(count(locked), 100);
  assert.ok(count(bare) < 100, `without the lock ${count(bare)} of 100 survived`);
  assert.equal(fs.existsSync(`${locked}.lock`), false, "the lock is released");
});

test("two processes saving one crew file, each waiting between its read and its save: every line lands", async () => {
  await race("crew", "ENTAPPS-900");
  const lines = readCrew("ENTAPPS-900").log.map((e) => e.text);
  for (const tag of ["a", "b"]) assert.equal(lines.filter((t) => t.startsWith(`${tag} `)).length, 50, tag);
});

test("a lock left by a process that died is taken over", () => {
  const f = counter("dead.json");
  const gone = spawnSync(process.execPath, ["-e", "console.log(process.pid)"], { encoding: "utf8" }).stdout.trim();
  fs.writeFileSync(`${f}.lock`, `${gone} ${new Date().toISOString()}\n`);
  assert.equal(withLock(f, () => "mine", { timeoutMs: 500 }), "mine");
  assert.equal(fs.existsSync(`${f}.lock`), false);
});

test("a lock held by a live process is waited for, then a clear error names the holder", async () => {
  const f = counter("live.json");
  const holder = spawn(process.execPath, ["-e", "setTimeout(() => {}, 10000)"]);
  try {
    fs.writeFileSync(`${f}.lock`, `${holder.pid} ${new Date().toISOString()}\n`);
    const t0 = Date.now();
    assert.throws(() => withLock(f, () => 0, { timeoutMs: 300 }), new RegExp(`live\\.json is locked by process ${holder.pid} \\(still running`));
    assert.ok(Date.now() - t0 >= 300, "it waited");
    fs.rmSync(`${f}.lock`); // the holder lets go
    assert.equal(withLock(f, () => 1, { timeoutMs: 300 }), 1);
  } finally { holder.kill(); }
});

test("the agent says done while the heartbeat is mid-beat: the heartbeat's save keeps the agent's word", () => {
  const c0: Crew = { key: "ENTAPPS-901", workers: [], log: [], loop: newLoop("ENTAPPS-901", { repo: "/r", worktree: "/w", base: "abc" }) };
  c0.loop!.items.push({ key: "A-1", state: "building", queued: "2026-11-10T09:00:00.000Z", started: "2026-11-10T09:00:00.000Z", updated: "2026-11-10T09:00:00.000Z" } as never);
  saveCrew(c0);
  const beat = readCrew("ENTAPPS-901"); // the heartbeat reads, then spends seconds on GitHub and windows
  const agent = readCrew("ENTAPPS-901");
  agent.loop!.items[0].state = "in review"; agent.loop!.items[0].updated = "2026-11-10T09:30:00.000Z";
  log(agent, "Builder finished A-1");
  saveCrew(agent);
  beat.loop!.items[0].updated = "2026-11-10T09:31:00.000Z"; // both touched this one: the file (the agent) wins
  beat.loop!.items[0].quiet = { lastMove: "2026-11-10T09:00:00.000Z" };
  log(beat, "Builder on A-1: 1 new commit");
  beat.told = "2026-11-10T09:31:00.000Z";
  saveCrew(beat, { fileWins: true });
  const now = readCrew("ENTAPPS-901");
  assert.equal(now.loop!.items[0].state, "in review", "not put back to building");
  assert.equal(now.loop!.items[0].updated, "2026-11-10T09:30:00.000Z");
  assert.deepEqual(now.loop!.items[0].quiet, { lastMove: "2026-11-10T09:00:00.000Z" });
  assert.deepEqual(now.log.map((e) => e.text), ["Builder finished A-1", "Builder on A-1: 1 new commit"]);
  assert.equal(now.told, "2026-11-10T09:31:00.000Z");
});

test("rebase: a reorder of the queue stands; a list one side cleared keeps what the other added", () => {
  const base = { items: [{ key: "A" }, { key: "B" }, { key: "C" }], pendingAsk: ["q1"] as string[] | undefined };
  const ours = { items: [{ key: "C" }, { key: "A" }, { key: "B" }], pendingAsk: undefined };
  const theirs = { items: [{ key: "A" }, { key: "B" }, { key: "C" }, { key: "D" }], pendingAsk: ["q1", "q2"] };
  assert.deepEqual(rebase(base, ours, theirs), { items: [{ key: "C" }, { key: "A" }, { key: "B" }, { key: "D" }], pendingAsk: ["q2"] });
});

test("the heartbeat holds a crew's lock well under a second: no GitHub call and no typing happens inside it", () => {
  const key = "ENTAPPS-902", lock = path.join(process.env.OPS_HOME!, "crew", `${key}.json.lock`);
  const c0: Crew = { key, workers: [], log: Array.from({ length: 3000 }, (_, n) => ({ ts: new Date(Date.UTC(2026, 10, 1, 0, n)).toISOString(), text: `line ${n} `.repeat(8) })), loop: newLoop(key, { repo: "/r", worktree: "/w", base: "abc" }) };
  c0.loop!.items.push({ key: "A-1", state: "pr-open", pr: { number: 7, url: "u" }, queued: "2026-11-10T09:00:00.000Z", updated: "2026-11-10T09:00:00.000Z" } as never);
  saveCrew(c0);
  const c = readCrew(key) as Crew & { loop: NonNullable<Crew["loop"]> };
  const outside: string[] = [];
  const free = (what: string) => { outside.push(`${what}: ${fs.existsSync(lock) ? "locked" : "free"}`); };
  const io: LoopIo = {
    spawn: () => "", tell: () => { free("tell"); return true; }, alive: () => true, close: () => {}, brief: () => "",
    openPr: () => ({ number: 0, url: "" }), baseOnMain: () => ({ ok: true, basedOn: null }), ping: () => {}, nudge: () => {},
    prState: () => { free("gh"); return { state: "open", mergedAt: null }; }, reset: () => ({ tag: null, leftovers: false }),
    lead: () => "wezterm:lead", at: "2026-11-10T10:00:00.000Z",
  };
  beatLoop(c, io);
  assert.deepEqual(outside, ["gh: free", "tell: free"]);
  const other = readCrew(key); log(other, "an agent's line"); saveCrew(other); // so the heartbeat's save has a rebase to do
  const t0 = performance.now();
  saveCrew(c, { fileWins: true });
  const ms = performance.now() - t0;
  assert.ok(ms < 250, `held for ${Math.round(ms)} ms`);
  assert.equal(readCrew(key).log.length, 3001);
});
