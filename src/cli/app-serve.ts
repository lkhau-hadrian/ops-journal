#!/usr/bin/env node
// app-serve — Mission Control on :3010 as a production build (gh#189). A small front on the
// port that hands every request to one `next start` running a built version from
// v2/.releases/<id> on a private port. Nothing here watches the checkout: a `git pull` on main
// changes nothing Lannon sees. `ops app update` builds the next version beside this one, then
// sends SIGHUP; the front starts the new version, waits until it answers, moves the port to it
// in one step and lets the old one finish what it's serving. A version that won't start is
// stopped and the old one keeps serving. The open page's code stays loadable: static chunks
// from the last few versions are served from disk.
//
//   node --no-warnings src/cli/app-serve.ts        (scripts/service/app-v2.sh; MC_PORT, OPS_APP_DIR, MC_APP_REPO for a preview)
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { APP_PORT, alive, appRepo, appDir, buildRelease, cleanAppEnv, listReleases, pruneReleases, readMeta, readState, releasesOf, staticFile, wantFile, writeState, type Backend, type ServeState, type Swap } from "../lib/app-release.ts";
import { readJson } from "../lib/atomic.ts";

const REPO = appRepo(path.join(import.meta.dirname, "../.."));
const NEXT = process.env.MC_NEXT_BIN ?? path.join(REPO, "node_modules", "next", "dist", "bin", "next");
const READY_MS = 120_000; // a new version answers within this or it isn't swapped in
const GRACE_MS = 60_000; // the old version finishes its requests (a chat send, a launch) before it stops
const log = (m: string) => console.log(`${new Date().toISOString()} app-serve: ${m}`);

type Live = Backend & { child: ChildProcess; tail: string[] };
type Child = ChildProcess & { stdout: NodeJS.ReadableStream; stderr: NodeJS.ReadableStream };
let current: Live | null = null;
let swap: Swap | null = null;
let building = false;
let quitting = false;
const retiring = new Set<Live>();

const save = () => writeState({ pid: process.pid, port: APP_PORT, repo: REPO, current: current && { id: current.id, sha: current.sha, port: current.port, pid: current.pid, at: current.at }, swap } satisfies ServeState);

const freePort = () => new Promise<number>((done, fail) => {
  const s = net.createServer();
  s.once("error", fail);
  s.listen(0, "127.0.0.1", () => { const p = (s.address() as net.AddressInfo).port; s.close(() => done(p)); });
});

/** Starts version `id` on a private port and resolves once it answers, or rejects saying why. */
async function startBackend(id: string): Promise<Live> {
  const meta = readMeta(REPO, id);
  const port = await freePort();
  const env = { ...cleanAppEnv(process.env), NODE_ENV: "production" as const, MC_DIST: path.join(".releases", id), MC_RELEASE: id, MC_RELEASE_SHA: meta?.sha ?? "" };
  const child = spawn(process.execPath, [NEXT, "start", "-p", String(port), "-H", "127.0.0.1"], { cwd: path.join(REPO, "v2"), env, stdio: ["ignore", "pipe", "pipe"] }) as Child;
  const b: Live = { id, sha: meta?.sha ?? "", port, pid: child.pid ?? 0, at: new Date().toISOString(), child, tail: [] };
  const take = (d: Buffer) => { const s = d.toString(); process.stdout.write(s.replace(/^/gm, `[${id.slice(0, 9)}] `)); b.tail.push(...s.split("\n").filter(Boolean)); b.tail.splice(0, Math.max(0, b.tail.length - 30)); };
  child.stdout.on("data", take); child.stderr.on("data", take);
  child.on("exit", (code: number | null, sig: string | null) => onExit(b, code, sig));
  const until = Date.now() + READY_MS;
  while (Date.now() < until) {
    if (child.exitCode !== null || child.signalCode) throw new Error(`it stopped as it started: ${b.tail.slice(-6).join(" / ") || `exit ${child.exitCode ?? child.signalCode}`}`);
    if (await answers(port)) {
      // The map's first read builds the org's picture: done here, so the page's next poll is quick.
      await get(port, "/api/flow?range=86400000", 60_000).catch(() => {});
      return b;
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  stop(b, 0);
  throw new Error(`it didn't answer within ${READY_MS / 1000}s`);
}

function get(port: number, p: string, ms: number): Promise<number> {
  return new Promise((done, fail) => {
    const r = http.get({ host: "127.0.0.1", port, path: p, headers: { host: `localhost:${APP_PORT}` }, timeout: ms, agent: false }, (res) => { res.resume(); res.on("end", () => done(res.statusCode ?? 0)); });
    r.on("timeout", () => r.destroy(new Error("timeout")));
    r.on("error", fail);
  });
}
const answers = (port: number) => get(port, "/api/app", 5000).then((c) => c === 200, () => false);

function stop(b: Live, after: number) {
  retiring.add(b);
  setTimeout(() => {
    if (b.child.exitCode === null) b.child.kill("SIGTERM");
    setTimeout(() => { if (b.child.exitCode === null) b.child.kill("SIGKILL"); }, 10_000).unref();
  }, after).unref();
}

// The serving version stopped by itself: start it again (the port answers 503 meanwhile).
let restarts = 0;
function onExit(b: Live, code: number | null, sig: string | null) {
  if (retiring.delete(b) || b !== current || quitting) return;
  log(`version ${b.id} stopped (${code ?? sig}); starting it again`);
  current = null; save();
  const wait = Math.min(30_000, 1000 * 2 ** restarts++);
  setTimeout(() => void serve(b.id).then(() => { restarts = 0; }, (e) => log(`couldn't start ${b.id} again: ${(e as Error).message}`)), wait);
}

/** Moves the port to version `id`. The old version serves until the new one answers, and after. */
async function serve(id: string): Promise<void> {
  if (current?.id === id) { swap = { id, state: "done", at: new Date().toISOString() }; save(); return; }
  swap = { id, state: "starting", at: new Date().toISOString() }; save();
  try {
    if (!fs.existsSync(path.join(releasesOf(REPO), id, "BUILD_ID"))) throw new Error(`no built version ${id}`);
    const b = await startBackend(id);
    const old = current;
    current = b; // one assignment: every request from here on goes to the new version
    swap = { id, state: "done", at: new Date().toISOString() }; save();
    log(`serving ${id}${old ? ` (was ${old.id}, stopping in ${GRACE_MS / 1000}s)` : ""}`);
    if (old) stop(old, GRACE_MS);
    pruneReleases(REPO, [id, ...(old ? [old.id] : [])]);
  } catch (e) {
    swap = { id, state: "failed", why: (e as Error).message, at: new Date().toISOString() }; save();
    log(`didn't swap to ${id}: ${(e as Error).message}${current ? `; ${current.id} keeps serving` : ""}`);
    throw e;
  }
}

// SIGHUPs line up: a second update waits for the first swap to finish.
let queue: Promise<void> = Promise.resolve();
const wanted = (): string | null => { try { return readJson<{ id: string }>(wantFile()).id; } catch { return null; } };
process.on("SIGHUP", () => { const id = wanted(); if (id) queue = queue.then(() => serve(id)).catch(() => {}); });
const quit = () => { quitting = true; for (const b of [current, ...retiring]) if (b && b.child.exitCode === null) b.child.kill("SIGTERM"); setTimeout(() => process.exit(0), 300).unref(); };
process.on("SIGTERM", quit); process.on("SIGINT", quit);

const TYPES: Record<string, string> = { ".js": "application/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".map": "application/json", ".json": "application/json", ".woff2": "font/woff2", ".woff": "font/woff", ".svg": "image/svg+xml", ".png": "image/png", ".txt": "text/plain; charset=utf-8" };

/** A static chunk from the serving version, else from an older one still on disk (an open page's lazy code). */
function fromDisk(url: string): string | null {
  const rel = decodeURIComponent(url.split("?")[0].slice("/_next/static/".length));
  const ids = [current?.id, ...listReleases(REPO).map((r) => r.id)].filter((x): x is string => !!x);
  for (const id of new Set(ids)) { const f = staticFile(path.join(releasesOf(REPO), id), rel); if (f) return f; }
  return null;
}

const WAITING = `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="4"><title>Mission Control</title><body style="font:15px system-ui;padding:40px;color:#334">Mission Control is starting its first version… this page looks again in a few seconds.</body>`;

const front = http.createServer((req, res) => {
  const url = req.url ?? "/";
  if (url.startsWith("/_next/static/") && (req.method === "GET" || req.method === "HEAD")) {
    const f = fromDisk(url);
    if (f) {
      res.writeHead(200, { "Content-Type": TYPES[path.extname(f)] ?? "application/octet-stream", "Content-Length": fs.statSync(f).size, "Cache-Control": "public, max-age=31536000, immutable" });
      if (req.method === "HEAD") return res.end();
      return void fs.createReadStream(f).pipe(res);
    }
  }
  const b = current;
  if (!b) { res.writeHead(503, { "Content-Type": "text/html; charset=utf-8", "Retry-After": "4", "Cache-Control": "no-store" }); return res.end(WAITING); }
  // A connection per request: a pooled one can be closed by the version just as it's reused (a 502 for nothing).
  const up = http.request({ host: "127.0.0.1", port: b.port, method: req.method, path: url, headers: req.headers, agent: false }, (r) => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res); });
  up.on("error", (e) => { if (!res.headersSent) res.writeHead(502, { "Content-Type": "text/plain" }); res.end(`Mission Control's server didn't answer: ${e.message}`); });
  req.pipe(up);
  res.on("close", () => { if (!res.writableFinished) up.destroy(); });
});
// A WebSocket on the port goes through as raw bytes (the live terminal has its own port; this is for anything else).
front.on("upgrade", (req, sock, head) => {
  const b = current;
  if (!b) return sock.destroy();
  const up = net.connect(b.port, "127.0.0.1", () => {
    up.write(`${req.method} ${req.url} HTTP/1.1\r\n${Object.entries(req.headers).flatMap(([k, v]) => ([] as string[]).concat(v ?? []).map((x) => `${k}: ${x}`)).join("\r\n")}\r\n\r\n`);
    if (head.length) up.write(head);
    up.pipe(sock); sock.pipe(up);
  });
  up.on("error", () => sock.destroy()); sock.on("error", () => up.destroy());
});

function listen() {
  front.once("error", (e: NodeJS.ErrnoException) => {
    if (e.code !== "EADDRINUSE") throw e;
    log(`:${APP_PORT} is taken (the old dev server still stopping?); trying again in 2s`);
    setTimeout(listen, 2000);
  });
  // This machine only, as the terminal server does: never the LAN.
  front.listen(APP_PORT, "127.0.0.1", () => log(`listening on 127.0.0.1:${APP_PORT} for ${REPO}`));
}

// A version left running by a front that was killed outright: only a Next server, never a reused pid.
function sweep() {
  const was = readState()?.current;
  if (!was?.pid || !alive(was.pid) || was.pid === process.pid) return;
  const cmd = spawnSync("ps", ["-o", "command=", "-p", String(was.pid)], { encoding: "utf8" }).stdout ?? "";
  if (/next-server|next(\.js)? start/.test(cmd)) { log(`stopping version ${was.id} left from the last run (pid ${was.pid})`); try { process.kill(was.pid, "SIGTERM"); } catch {} }
}

async function main() {
  fs.mkdirSync(appDir(), { recursive: true });
  const last = readState();
  sweep();
  listen();
  // The version that was serving, else the newest built; the very first start builds one.
  const built = listReleases(REPO).map((r) => r.id);
  let id = [wanted(), last?.current?.id, built[0]].find((x) => x && built.includes(x)) ?? null;
  if (!id) {
    log("no built version yet: building the first one");
    building = true;
    const b = await buildRelease(REPO);
    building = false;
    if (!b.ok) { log(`the first build failed: ${b.why}`); process.exit(1); }
    id = b.id;
  }
  swap = null;
  await serve(id).catch(() => {
    // That version won't start: try the newest other one rather than serve nothing.
    const other = listReleases(REPO).map((r) => r.id).find((x) => x !== id);
    return other ? serve(other) : Promise.reject(new Error("no version would start"));
  });
}
main().catch((e) => { log(`${(e as Error).message}${building ? " (while building)" : ""}`); process.exit(1); });
