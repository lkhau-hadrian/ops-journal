// The app `ops perf` measures (gh#390): v2 built from a tree and started on a free port, against a scratch copy of
// ~/.ops with no tokens, secrets or webhooks, actions off and Jira pointed at a closed port. Another commit is a
// throwaway worktree under v2/.perf (inside the checkout, so its node_modules resolve). Never :3010, never the
// real ~/.ops: the copy is read from it, nothing is written to it. Server only.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { APP_PORT, cleanAppEnv } from "./app-release.ts";
import { OPS_HOME } from "./store.ts";

export const PERF_DIR = (repo: string) => path.join(repo, "v2", ".perf");
const READY_MS = 120_000, BUILD_MS = 10 * 60_000;
const CLOSED = "http://127.0.0.1:9"; // discard: refused at once, nothing leaves the machine

// Left out of the copy: credentials by name anywhere, and what no budgeted path reads (releases, backups, images, the venv).
const SECRET = /token|secret|webhook|credential|password|\.pem$|\.key$|^\.env|^\.curl-|^jira\.url$/i;
const SKIP_TOP = new Set(["app", "artifacts", "backups", "bin", "kbd-venv", "pm-tools", "src"]);
const SKIP_ANY = /^(?:node_modules|\.git)$|\.(?:app|log|png|jpe?g|gif|webp|pdf|mp4|mov|zip|tgz|sqlite-wal)$/i;
const BIG = 8 << 20;

/** Whether a file of ~/.ops (its path inside it) goes in the scratch copy. Symlinks never do: one could write through. */
export function copied(rel: string, st: fs.Stats): boolean {
  if (st.isSymbolicLink()) return false;
  const parts = rel.split(path.sep), name = parts.at(-1)!;
  if (parts.length === 1 && SKIP_TOP.has(name)) return false;
  if (SECRET.test(name) || SKIP_ANY.test(name)) return false;
  return !st.isFile() || st.size <= BIG;
}

/** A scratch copy of `from` (the real ~/.ops) in a new temp folder. */
export function scratchOps(from = OPS_HOME): string {
  const to = fs.mkdtempSync(path.join(os.tmpdir(), "ops-perf-home-"));
  if (fs.existsSync(from)) fs.cpSync(from, to, { recursive: true, filter: (src) => src === from || copied(path.relative(from, src), fs.lstatSync(src)) });
  return to;
}

/** The env the app and the tree's `ops` run in: the caller's without its seat, session, ops settings or anything
 *  secret, then the scratch home, actions off, Jira closed, the board on the perf port. */
export function perfEnv(home: string, port: number): NodeJS.ProcessEnv {
  const env = {} as NodeJS.ProcessEnv;
  for (const [k, v] of Object.entries(cleanAppEnv(process.env))) if (!/^(?:OPS_|MC_|CLAUDE|JIRA_|PM_JIRA_)|TOKEN|SECRET|WEBHOOK|PASSWORD|API_KEY/i.test(k) || /^(?:GH|GITHUB)_TOKEN$/.test(k)) env[k] = v;
  return { ...env, OPS_HOME: home, OPS_PREVIEW: "1", OPS_TMUX: "0", MC_PORT: String(port), OPS_BOARD_URL: `http://127.0.0.1:${port}`, JIRA_URL: CLOSED, PM_JIRA_URL: CLOSED };
}

/** A free port on this machine, never the live app's. */
export async function freePort(): Promise<number> {
  for (;;) {
    const p = await new Promise<number>((done, fail) => { const s = net.createServer(); s.once("error", fail); s.listen(0, "127.0.0.1", () => { const n = (s.address() as net.AddressInfo).port; s.close(() => done(n)); }); });
    if (p !== APP_PORT && p !== 3010) return p;
  }
}

const nextBin = (repo: string) => process.env.MC_NEXT_BIN ?? path.join(repo, "node_modules", "next", "dist", "bin", "next");
const git = (repo: string, args: string[]) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60_000 }).trim();

/** A commit's tree for measuring: a detached worktree under v2/.perf, its Turbopack root moved to the checkout
 *  (Turbopack won't read node_modules outside its root). `drop` removes it. */
export function treeAt(repo: string, sha: string): { tree: string; drop: () => void } {
  const tree = path.join(PERF_DIR(repo), `wt-${sha.slice(0, 12)}-${process.pid}`);
  fs.mkdirSync(PERF_DIR(repo), { recursive: true });
  git(repo, ["worktree", "add", "-q", "--detach", tree, sha]);
  const drop = () => { try { git(repo, ["worktree", "remove", "--force", tree]); } catch { fs.rmSync(tree, { recursive: true, force: true }); try { git(repo, ["worktree", "prune"]); } catch { /* gone */ } } };
  const cfg = path.join(tree, "v2", "next.config.ts");
  if (fs.existsSync(cfg)) {
    const was = fs.readFileSync(cfg, "utf8"), now = was.replace(/root:\s*path\.join\(__dirname,\s*"\.\."\)/, `root: ${JSON.stringify(repo)}`);
    if (now === was && /turbopack/.test(was)) { drop(); throw new Error(`${sha.slice(0, 7)}'s v2/next.config.ts has a Turbopack root ops perf can't move`); }
    fs.writeFileSync(cfg, now);
  }
  return { tree, drop };
}

export type App = { port: number; tree: string; env: NodeJS.ProcessEnv; stop: () => void };

/** `next build` then `next start` of tree/v2 on a free port. The build goes to v2/.perf/dist-<pid>, and
 *  next-env.d.ts is put back, so the checkout's own .next and typecheck are left as they were. `app: "v1"` is the
 *  repo root's app instead, built into v2/.perf too (ops audit, gh#402); `env` is added to the build's and server's. */
export async function startApp(repo: string, tree: string, home: string, log: (s: string) => void = () => {}, o: { app?: "v1" | "v2"; env?: Record<string, string> } = {}): Promise<App & { cwd: string; dist: string }> {
  const port = await freePort(), env = perfEnv(home, port), v1 = o.app === "v1", cwd = v1 ? tree : path.join(tree, "v2");
  const dist = path.join(...(v1 ? ["v2", ".perf", `v1-dist-${process.pid}-${port}`] : [".perf", `dist-${process.pid}-${port}`])), appEnv = { ...env, ...o.env, MC_DIST: dist };
  const envDts = path.join(cwd, "next-env.d.ts"), dts = fs.existsSync(envDts) ? fs.readFileSync(envDts, "utf8") : null;
  // next build adds its distDir's types to tsconfig.json's include: put it back as it was.
  const tsconfig = path.join(cwd, "tsconfig.json"), tsc = fs.existsSync(tsconfig) ? fs.readFileSync(tsconfig, "utf8") : null;
  const t = Date.now();
  const built = await new Promise<{ code: number | null; out: string }>((done) => {
    const c = spawn(process.execPath, [nextBin(repo), "build"], { cwd, env: appEnv, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    c.stdout.on("data", (d: Buffer) => { out += d; }); c.stderr.on("data", (d: Buffer) => { out += d; });
    const kill = setTimeout(() => c.kill("SIGKILL"), BUILD_MS);
    c.on("close", (code) => { clearTimeout(kill); done({ code, out }); });
  });
  if (dts === null) fs.rmSync(envDts, { force: true }); else fs.writeFileSync(envDts, dts);
  if (tsc !== null && fs.readFileSync(tsconfig, "utf8") !== tsc) fs.writeFileSync(tsconfig, tsc);
  const rmDist = () => fs.rmSync(path.join(cwd, dist), { recursive: true, force: true });
  if (built.code !== 0) { rmDist(); throw new Error(`next build failed: ${built.out.trim().split("\n").slice(-4).join(" / ").slice(0, 400)}`); }
  log(`built in ${((Date.now() - t) / 1000).toFixed(0)}s; starting on :${port}`);
  // Its own process group, so the server and anything it starts stop together.
  const child: ChildProcess = spawn(process.execPath, [nextBin(repo), "start", "-p", String(port), "-H", "127.0.0.1"], { cwd, env: { ...appEnv, NODE_ENV: "production" }, stdio: "ignore", detached: true });
  const stop = () => { try { process.kill(-child.pid!, "SIGTERM"); } catch { /* gone */ } setTimeout(() => { try { process.kill(-child.pid!, "SIGKILL"); } catch { /* gone */ } }, 3000).unref(); rmDist(); };
  const until = Date.now() + READY_MS;
  while (Date.now() < until) {
    if (child.exitCode !== null) { stop(); throw new Error(`next start stopped (exit ${child.exitCode})`); }
    if (await answers(port, v1 ? "/api/projects" : "/api/app")) return { port, tree, env, stop, cwd, dist: path.join(cwd, dist) };
    await new Promise((r) => setTimeout(r, 250));
  }
  stop();
  throw new Error(`the app didn't answer on :${port} within ${READY_MS / 1000}s`);
}

/** Any answer at all on /api/app (v1: /api/projects): the server is up. */
const answers = (port: number, p = "/api/app") => new Promise<boolean>((done) => {
  const r = http.get({ host: "127.0.0.1", port, path: p, agent: false, timeout: 5000 }, (res) => { res.resume(); done(true); });
  r.on("timeout", () => r.destroy()); r.on("error", () => done(false));
});
