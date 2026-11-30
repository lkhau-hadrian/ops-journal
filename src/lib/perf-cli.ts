// `ops perf [--base <sha>]` and `ops pr gate`'s Speed line (gh#390): the budget read at head, the app started
// at head (the checkout as it is, or a commit) and at base when there is one, each path's warm median taken across
// both, then everything stopped and removed. A head with no budget (one from before gh#390) is measured by the
// checkout's. A head and base pair is kept an hour under v2/.perf/results.
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BUDGET_FILE, measure, parseBudget, rows, type Budget, type Result, type Row } from "./perf.ts";
import { PERF_DIR, scratchOps, startApp, treeAt, type App } from "./perf-app.ts";

export class NoBudget extends Error {}
export type PerfOpts = { repo: string; head?: string; base?: string; keys?: Record<string, string>; cache?: boolean; log?: (s: string) => void };
/** The machine's busiest 1-minute load average seen over the run, and its cores: a busy machine makes noisy numbers. */
export type Load = { avg: number; cores: number };
export type Perf = { head: string; base: string | null; budget: Budget; from: "head" | "checkout"; rows: Row[]; ms: number; load: Load; cached?: true };
const KEEP_MS = 60 * 60_000;

const git = (repo: string, args: string[]) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60_000 }).trim();

/** The budget as head has it, else the checkout's: the commit's file, or the checkout's when there's no commit. */
function budgetAt(repo: string, head?: string): { raw: string; budget: Budget; from: Perf["from"] } {
  const own = () => fs.readFileSync(path.join(repo, BUDGET_FILE), "utf8");
  if (head) { try { const raw = git(repo, ["show", `${head}:${BUDGET_FILE}`]); return { raw, budget: parseBudget(raw), from: "head" }; } catch { /* none at head */ } }
  let raw: string;
  try { raw = own(); } catch { throw new NoBudget(`no ${BUDGET_FILE} ${head ? `at ${head.slice(0, 7)} or ` : ""}in the checkout`); }
  return { raw, budget: parseBudget(raw), from: head ? "checkout" : "head" };
}

export async function perf(o: PerfOpts): Promise<Perf> {
  const t0 = Date.now(), log = o.log ?? (() => {});
  const head = o.head ? git(o.repo, ["rev-parse", o.head]) : git(o.repo, ["rev-parse", "HEAD"]);
  const base = o.base ? git(o.repo, ["rev-parse", o.base]) : null;
  const { raw, budget: b0, from } = budgetAt(o.repo, o.head);
  const budget = { ...b0, keys: { ...b0.keys, ...o.keys } };
  const key = crypto.createHash("sha1").update(`${head} ${base} ${raw} ${JSON.stringify(budget.keys)}`).digest("hex").slice(0, 16);
  const file = path.join(PERF_DIR(o.repo), "results", `${key}.json`);
  if (o.cache && o.head) {
    try { const k = JSON.parse(fs.readFileSync(file, "utf8")) as Perf & { at: number }; if (Date.now() - k.at < KEEP_MS) return { head, base, budget, from, rows: k.rows, ms: k.ms, load: k.load, cached: true }; } catch { /* none kept */ }
  }
  const drops: (() => void)[] = [];
  const done = () => { for (const d of drops.splice(0).reverse()) { try { d(); } catch { /* best effort */ } } };
  const quit = () => { done(); process.exit(130); };
  process.once("SIGINT", quit); process.once("SIGTERM", quit);
  try {
    const at = async (sha: string | null, name: string): Promise<App> => {
      const t = sha ? treeAt(o.repo, sha) : { tree: o.repo, drop: () => {} };
      drops.push(t.drop);
      const home = scratchOps();
      drops.push(() => fs.rmSync(home, { recursive: true, force: true }));
      log(`${name}: building ${sha ? sha.slice(0, 7) : "the checkout"} against a scratch ~/.ops`);
      return startApp(o.repo, t.tree, home, (s) => log(`${name}: ${s}`)).then((a) => { drops.push(a.stop); return a; });
    };
    // Built side by side; a base that won't build is every path's "didn't build", a head that won't is the run's end.
    const [h, w] = await Promise.allSettled([at(o.head ? head : null, "head"), ...(base ? [at(base, "base")] : [])]);
    if (h.status === "rejected") throw h.reason;
    const apps = [h.value, ...(w?.status === "fulfilled" ? [w.value] : [])];
    let avg = os.loadavg()[0];
    const got = await measure(apps, budget, { onPath: (id) => { avg = Math.max(avg, os.loadavg()[0]); log(`measuring ${id}`); } });
    avg = Math.max(avg, os.loadavg()[0]);
    const baseOf: Result[] | undefined = !base ? undefined : w?.status === "fulfilled" ? got[1] : budget.paths.map((p) => ({ id: p.id, ms: null, samples: [], why: `base didn't start: ${(w?.reason as Error)?.message ?? "?"}` }));
    const r: Perf = { head, base, budget, from, rows: rows(budget, got[0], baseOf), ms: Date.now() - t0, load: { avg: Math.round(avg * 10) / 10, cores: os.cpus().length } };
    if (o.head) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify({ ...r, at: Date.now() })); }
    return r;
  } finally {
    process.off("SIGINT", quit); process.off("SIGTERM", quit);
    done();
  }
}
