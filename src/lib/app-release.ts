// app-release — Mission Control's app as a production build (gh#189). Each version is built
// into v2/.releases/<id>/ beside the one serving, so a pull on main never touches the page
// Lannon has open. The server on :3010 (src/cli/app-serve.ts) moves to a new version only once
// it has built and answers; a failed build leaves the running one as it is. `ops app update`
// and the header's Update chip both come through here. Server only.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { readJson, writeJson } from "./atomic.ts";
import { withLock } from "./lock.ts";
import { OPS_HOME } from "./store.ts";

export const APP_PORT = Number(process.env.MC_PORT) || 3010;
/** The checkout the app runs from: this one, or MC_APP_REPO (tests, a preview). */
export const appRepo = (own: string) => path.resolve(process.env.MC_APP_REPO ?? own);
/** The server's state, the update's progress and the build logs: ~/.ops/app. */
export const appDir = () => process.env.OPS_APP_DIR ?? path.join(OPS_HOME, "app");
export const releasesOf = (repo: string) => path.join(repo, "v2", ".releases");
/** What a commit must touch to change what the app serves: a docs-only merge asks for no update. */
export const APP_PATHS = ["v2", "src", "package.json", "package-lock.json"];
const BUILD_TIMEOUT = 10 * 60_000;
const SWAP_TIMEOUT = 150_000;

export type ReleaseMeta = { id: string; sha: string; builtAt: string; dirty: string[] };
export type Backend = { id: string; sha: string; port: number; pid: number; at: string };
export type Swap = { id: string; state: "starting" | "done" | "failed"; why?: string; at: string };
export type ServeState = { pid: number; port: number; repo: string; current: Backend | null; swap: Swap | null };
export type UpdateState = { pid: number; state: "building" | "swapping" | "done" | "failed"; from: string; id?: string; sha?: string; why?: string; at: string };
export type Built = { ok: true; id: string; sha: string; dirty: string[]; ms: number; log: string } | { ok: false; why: string; log?: string };

const ID = /^[0-9a-f]{7,40}-\d{14}$/;
export const isReleaseId = (id: string) => ID.test(id);
/** A version's name: the commit it was built from and when, newest sorting last. */
export const releaseId = (sha: string, at = new Date()) => `${sha.slice(0, 9)}-${at.toISOString().replace(/\D/g, "").slice(0, 14)}`;

const git = (repo: string, args: string[]) => {
  const r = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8", timeout: 20_000 });
  return r.status === 0 ? r.stdout.trim() : null;
};
export const alive = (pid: number | undefined) => { if (!pid) return false; try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; } };

/** The environment for a build or a server: the caller's, without a running Next server's own settings. */
export function cleanAppEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out = {} as NodeJS.ProcessEnv;
  for (const [k, v] of Object.entries(env)) if (!/^(__NEXT|NEXT_(?!TELEMETRY)|MC_DIST$|MC_RELEASE|PORT$|NODE_ENV$|TURBOPACK)/.test(k)) out[k] = v;
  return out;
}

/** Why a build failed, in a few lines: the first error and what follows it, else the end of the log. */
export function whyFailed(log: string): string {
  const lines = log.replace(/\x1b\[[0-9;]*m/g, "").split("\n").map((l) => l.trimEnd());
  const at = lines.findIndex((l) => /Type error|error TS\d|Failed to compile|Module not found|Build error occurred|^Error:|\bError: /.test(l));
  const pick = at >= 0 ? lines.slice(at, at + 8) : lines.filter(Boolean).slice(-12);
  return pick.filter(Boolean).join("\n").slice(0, 1500);
}

/** Every built version in this checkout, newest first. */
export function listReleases(repo: string): ReleaseMeta[] {
  const root = releasesOf(repo);
  let names: string[] = [];
  try { names = fs.readdirSync(root); } catch { return []; }
  return names.filter((n) => isReleaseId(n) && fs.existsSync(path.join(root, n, "BUILD_ID")))
    .map((n) => readMeta(repo, n) ?? { id: n, sha: "", builtAt: "", dirty: [] })
    .sort((a, b) => b.id.slice(-14).localeCompare(a.id.slice(-14)));
}
export function readMeta(repo: string, id: string): ReleaseMeta | null {
  try { return readJson<ReleaseMeta>(path.join(releasesOf(repo), id, "mc-release.json")); } catch { return null; }
}

/** Versions to delete: all but the newest `n`, never one in `keep` (serving, or just retired). */
export const toPrune = (newestFirst: string[], keep: string[], n = 3) => newestFirst.filter((id, i) => i >= n && !keep.includes(id));
export function pruneReleases(repo: string, keep: string[]) {
  for (const id of toPrune(listReleases(repo).map((r) => r.id), keep)) fs.rmSync(path.join(releasesOf(repo), id), { recursive: true, force: true });
}

/** A file under a version's static folder, or null if the path would leave it. */
export function staticFile(releaseDir: string, rel: string): string | null {
  const root = path.resolve(releaseDir, "static");
  const f = path.resolve(root, rel);
  if (!f.startsWith(root + path.sep)) return null;
  try { return fs.statSync(f).isFile() ? f : null; } catch { return null; }
}

/** Builds what the checkout holds now into a new version beside the running one. Never touches the running one. */
export async function buildRelease(repo: string, o: { onLine?: (line: string) => void } = {}): Promise<Built> {
  const sha = git(repo, ["rev-parse", "HEAD"]);
  if (!sha) return { ok: false, why: `${repo} isn't a git checkout` };
  const id = releaseId(sha), rel = path.join(".releases", id), dir = path.join(repo, "v2", rel);
  const dirty = (git(repo, ["status", "--porcelain", "--", ...APP_PATHS]) ?? "").split("\n").filter(Boolean).map((l) => l.slice(3));
  const log = path.join(appDir(), "builds", `${id}.log`);
  fs.mkdirSync(path.dirname(log), { recursive: true });
  const bin = process.env.MC_NEXT_BIN ?? path.join(repo, "node_modules", "next", "dist", "bin", "next");
  // next build points next-env.d.ts at this version's types; put it back, so the checkout's typecheck never names a pruned version.
  const envDts = path.join(repo, "v2", "next-env.d.ts");
  const dts = fs.existsSync(envDts) ? fs.readFileSync(envDts, "utf8") : null;
  const t0 = Date.now();
  const r = await run(process.execPath, [bin, "build"], { cwd: path.join(repo, "v2"), env: { ...cleanAppEnv(process.env), MC_DIST: rel, NEXT_PUBLIC_MC_RELEASE: id } }, o.onLine);
  fs.writeFileSync(log, r.out);
  if (dts !== null) fs.writeFileSync(envDts, dts);
  const fail = (why: string): Built => { fs.rmSync(dir, { recursive: true, force: true }); return { ok: false, why, log }; };
  if (r.code !== 0) return fail(whyFailed(r.out) || `next build stopped (${r.code ?? "timed out"})`);
  if (!fs.existsSync(path.join(dir, "BUILD_ID"))) return fail("next build finished but wrote no BUILD_ID");
  if (git(repo, ["rev-parse", "HEAD"]) !== sha) return fail("main moved while it was building (a pull?): run the update again");
  writeJson(path.join(dir, "mc-release.json"), { id, sha, builtAt: new Date().toISOString(), dirty } satisfies ReleaseMeta);
  return { ok: true, id, sha, dirty, ms: Date.now() - t0, log };
}

function run(cmd: string, args: string[], o: { cwd: string; env: NodeJS.ProcessEnv }, onLine?: (line: string) => void): Promise<{ code: number | null; out: string }> {
  return new Promise((done) => {
    const p = spawn(cmd, args, { ...o, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    const take = (b: Buffer) => { const s = b.toString(); out += s; onLine?.(s); };
    p.stdout.on("data", take); p.stderr.on("data", take);
    const t = setTimeout(() => p.kill("SIGKILL"), BUILD_TIMEOUT);
    p.on("error", (e) => { out += `\nError: ${e.message}`; });
    p.on("close", (code) => { clearTimeout(t); done({ code, out }); });
  });
}

const stateFile = () => path.join(appDir(), "state.json");
const updateFile = () => path.join(appDir(), "update.json");
export const wantFile = () => path.join(appDir(), "want.json");
const read = <T>(f: string): T | null => { try { return readJson<T>(f); } catch { return null; } };
export const readState = () => read<ServeState>(stateFile());
export const writeState = (s: ServeState) => writeJson(stateFile(), s);
/** The last update's progress; one that says it's running but whose process is gone has failed. */
export function readUpdate(): UpdateState | null {
  const u = read<UpdateState>(updateFile());
  if (u && (u.state === "building" || u.state === "swapping") && !alive(u.pid)) return { ...u, state: "failed", why: "the update stopped before it finished" };
  return u;
}
const writeUpdate = (u: UpdateState) => writeJson(updateFile(), u);

/** Takes the one update slot, or says who holds it. */
export function claimUpdate(from: string): { ok: true } | { ok: false; why: string } {
  return withLock(updateFile(), () => {
    const u = readUpdate();
    if (u && (u.state === "building" || u.state === "swapping")) return { ok: false as const, why: `an update is already running (since ${u.at}, from ${u.from})` };
    writeUpdate({ pid: process.pid, state: "building", from, at: new Date().toISOString() });
    return { ok: true as const };
  });
}

/** Commits on the checkout's HEAD beyond `sha` that change the app; null when git can't say. */
export function aheadOf(repo: string, sha: string): { head: string; ahead: number } | null {
  const head = git(repo, ["rev-parse", "HEAD"]);
  if (!head || !sha) return null;
  if (head === sha) return { head, ahead: 0 };
  const n = git(repo, ["rev-list", "--count", `${sha}..${head}`, "--", ...APP_PATHS]);
  return n === null ? null : { head, ahead: Number(n) || 0 };
}

/** Asks the running server to move to version `id`, and waits for its answer. */
export async function requestSwap(id: string): Promise<{ ok: true; state: ServeState } | { ok: false; why: string }> {
  const s = readState();
  if (!s || !alive(s.pid)) return { ok: false, why: "no Mission Control server is running to take it (the app job starts it: scripts/service/app-v2.sh)" };
  writeJson(wantFile(), { id, at: new Date().toISOString() });
  process.kill(s.pid, "SIGHUP");
  const until = Date.now() + SWAP_TIMEOUT;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, 400));
    const now = readState();
    if (now?.swap?.id === id && now.swap.state === "done") return { ok: true, state: now };
    if (now?.swap?.id === id && now.swap.state === "failed") return { ok: false, why: now.swap.why ?? "the new version didn't start" };
    if (!now || !alive(now.pid)) return { ok: false, why: "the Mission Control server stopped while it swapped" };
  }
  return { ok: false, why: `the server didn't answer within ${SWAP_TIMEOUT / 1000}s` };
}

/** `ops app update`: build beside the running version, then swap it in. Either step failing leaves the running one serving. */
export async function updateApp(repo: string, o: { from: string; onLine?: (line: string) => void }): Promise<{ ok: true; id: string; sha: string; dirty: string[]; ms: number } | { ok: false; why: string; log?: string }> {
  const claim = claimUpdate(o.from);
  if (!claim.ok) return claim;
  const at = () => new Date().toISOString();
  const base = { pid: process.pid, from: o.from };
  const fail = (why: string, extra: Partial<UpdateState> = {}, log?: string) => { writeUpdate({ ...base, ...extra, state: "failed", why, at: at() }); return { ok: false as const, why, log }; };
  try {
    const b = await buildRelease(repo, { onLine: o.onLine });
    if (!b.ok) return fail(`the build failed: ${b.why}`, {}, b.log);
    writeUpdate({ ...base, state: "swapping", id: b.id, sha: b.sha, at: at() });
    const s = await requestSwap(b.id);
    if (!s.ok) return fail(s.why, { id: b.id, sha: b.sha });
    writeUpdate({ ...base, state: "done", id: b.id, sha: b.sha, at: at() });
    return { ok: true, id: b.id, sha: b.sha, dirty: b.dirty, ms: b.ms };
  } catch (e) {
    return fail((e as Error).message);
  }
}
