// ops perf: the latency budget, measured (gh#390).
import { execFileSync } from "node:child_process";
import path from "node:path";
import { type Args, str, out, die } from "../shared.ts";

export const cmds = {
  // ops perf [--base <sha>] [--repo <checkout>] [--key <KEY>] [--epic <EPIC>] [--json] (gh#390): v2 built from the
  // checkout as it is and started on a free port against a scratch copy of ~/.ops (no tokens, actions off); each
  // path in docs/latency-budget.json warmed, its median of 5 against its budget. --base builds that commit too,
  // in a throwaway worktree, and flags a path more than 25% slower. Never :3010, never the real ~/.ops.
  perf(a) {
    let repo: string;
    try { repo = execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: path.resolve(str(a.repo) ?? "."), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); }
    catch { return die(`${str(a.repo) ?? "."} isn't a git checkout`); }
    const keys = { ...(str(a.key) ? { KEY: str(a.key)! } : {}), ...(str(a.epic) ? { EPIC: str(a.epic)! } : {}) };
    return Promise.all([import("../../lib/perf-cli.ts"), import("../../lib/perf.ts")]).then(async ([p, t]) => {
      let r: Awaited<ReturnType<typeof p.perf>>;
      try { r = await p.perf({ repo, base: str(a.base), keys, log: a.json === true ? undefined : (s) => console.error(`ops perf: ${s}`) }); }
      catch (e) { return die(e instanceof p.NoBudget ? e.message : `ops perf: ${(e as Error).message}`); }
      if (a.json === true) return out(r);
      const bad = r.rows.filter((x) => x.flag !== "pass").length;
      console.log(`${repo} at ${r.head.slice(0, 7)} (the checkout as it is)${r.base ? ` against ${r.base.slice(0, 7)}` : ""}: warm median of ${r.budget.samples}, measured in ${Math.round(r.ms / 1000)}s, load ${r.load.avg} on ${r.load.cores} cores`);
      console.log(t.table(r.rows));
      const noisy = t.busy(r.load);
      console.log(`${bad ? `${bad} of ${r.rows.length} paths flagged` : `all ${r.rows.length} paths within budget`}${noisy ? ` (${noisy})` : ""}`);
      if (bad) process.exitCode = 1;
    });
  },
} satisfies Record<string, (a: Args) => void>;
