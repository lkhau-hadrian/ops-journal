// `ops pr gate <n> [--repo .] [--post] [--json]` (gh#364): the PR's net-value block, head against where it left its base.
// It prints the block; only --post writes it into the PR body, replacing an earlier one. The Director's ship script
// runs it before merging. Its Speed line (gh#390) builds the app at head and at base and measures the latency
// budget (perf-cli.ts); --no-speed leaves it out.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkBlueprint } from "./blueprint.ts";
import { BLUEPRINT_DIR, readBlueprint, readFacts } from "./blueprint-read.ts";
import { importGraph } from "./imports.ts";
import { NoBudget, perf } from "./perf-cli.ts";
import { foldSplit, measure, render, withBlock, type Blueprint, type GraphOf, type Speed } from "./pr-gate.ts";

export class Refused extends Error {}
export type Opts = { repo: string; post: boolean; json: boolean; speed?: boolean; graphOf?: GraphOf; log?: (s: string) => void };
type Pr = { number: number; url: string; state: string; body: string; headRefOid: string; baseRefName: string; baseRefOid: string; mergeCommit: { oid: string } | null };

const run = (cmd: string, args: string[], cwd: string) => execFileSync(cmd, args, { cwd, encoding: "utf8", maxBuffer: 64 << 20, timeout: 60_000, stdio: ["ignore", "pipe", "pipe"] }).trim();
const has = (repo: string, ref: string) => { try { run("git", ["rev-parse", "-q", "--verify", `${ref}^{commit}`], repo); return true; } catch { return false; } };
const fetch = (repo: string, ...refs: string[]) => { try { run("git", ["fetch", "-q", "origin", ...refs], repo); } catch { /* no origin, or offline: what's here is used */ } };

/** Where the PR left its base: the merge's first parent once merged, else the base branch as origin has it. */
function baseOf(repo: string, pr: Pr): string {
  const merged = pr.state === "MERGED" && pr.mergeCommit?.oid;
  if (merged && !has(repo, merged)) fetch(repo, pr.baseRefName);
  if (!merged) fetch(repo, pr.baseRefName);
  const tip = [merged ? `${merged}^1` : null, `origin/${pr.baseRefName}`, pr.baseRefName, pr.baseRefOid].find((r) => r && has(repo, r));
  if (!tip) throw new Refused(`can't find #${pr.number}'s base ${pr.baseRefName} here: fetch it, or pass --repo the checkout it's on`);
  return run("git", ["merge-base", tip, pr.headRefOid], repo);
}

/** The import graph at the PR's head; null when it can't be read, and git grep stands in. */
export const graphAt: GraphOf = (repo, sha) => { try { return importGraph(repo, sha); } catch { return null; } };

/** `ops blueprint check` as the PR's head has it, in a throwaway worktree so the checkout is never touched.
 *  Merged, a file in no part is the fold's to place: not folded yet, not a problem. */
function blueprintAt(repo: string, head: string, merged: boolean): Blueprint {
  try { run("git", ["cat-file", "-e", `${head}:${BLUEPRINT_DIR}/blueprint.json`], repo); } catch { return null; }
  const wt = fs.mkdtempSync(path.join(os.tmpdir(), "ops-pr-gate-"));
  try {
    run("git", ["worktree", "add", "-q", "--detach", wt, head], repo);
    const bp = readBlueprint(wt);
    const problems = checkBlueprint(bp, readFacts(wt));
    return { version: bp.version, ...(merged ? foldSplit(problems) : { problems, unfolded: [] }) };
  } finally {
    try { run("git", ["worktree", "remove", "--force", wt], repo); } catch { fs.rmSync(wt, { recursive: true, force: true }); }
  }
}

/** The latency budget at head against base; a run that can't be made says why rather than failing the gate. */
async function speedOf(repo: string, base: string, head: string, o: Opts): Promise<Speed> {
  if (o.speed === false) return { off: "not measured (--no-speed)" };
  try { const r = await perf({ repo, head, base, cache: true, log: o.log }); return { rows: r.rows, samples: r.budget.samples, from: r.from, load: r.load }; }
  catch (e) { return { off: e instanceof NoBudget ? "no latency budget at head or in the checkout" : `not measured: ${(e as Error).message}` }; }
}

export async function gate(n: number, o: Opts): Promise<{ text: string; json: unknown }> {
  if (!Number.isInteger(n) || n < 1) throw new Refused("usage: ops pr gate <n> [--repo <checkout>] [--post] [--json] [--no-speed]");
  let repo: string;
  try { repo = run("git", ["rev-parse", "--show-toplevel"], o.repo); } catch { throw new Refused(`${o.repo} isn't a git checkout`); }
  let pr: Pr;
  try { pr = JSON.parse(run("gh", ["pr", "view", String(n), "--json", "number,url,state,body,headRefOid,baseRefName,baseRefOid,mergeCommit"], repo)) as Pr; }
  catch (e) { throw new Refused(`gh can't read PR #${n}: ${((e as { stderr?: string }).stderr ?? (e as Error).message).trim()}`); }
  if (!has(repo, pr.headRefOid)) fetch(repo, `pull/${n}/head`);
  if (!has(repo, pr.headRefOid)) throw new Refused(`can't fetch #${n}'s head ${pr.headRefOid.slice(0, 7)}`);
  const base = baseOf(repo, pr), net = measure(repo, base, pr.headRefOid, o.graphOf ?? graphAt), bp = blueprintAt(repo, pr.headRefOid, pr.state === "MERGED");
  const speed = await speedOf(repo, base, pr.headRefOid, o);
  const text = render(n, net, bp, speed);
  let posted: string | null = null;
  if (o.post) {
    const file = path.join(os.tmpdir(), `ops-pr-gate-${process.pid}-${n}.md`);
    fs.writeFileSync(file, withBlock(pr.body ?? "", text));
    try { run("gh", ["pr", "edit", String(n), "--body-file", file], repo); posted = pr.url; }
    catch (e) { throw new Refused(`gh didn't take the body for #${n}: ${((e as { stderr?: string }).stderr ?? (e as Error).message).trim()}`); }
    finally { fs.rmSync(file, { force: true }); }
  }
  return { text: posted ? `${text}\nposted to ${posted}` : text, json: { pr: n, url: pr.url, ...net, blueprint: bp, speed, posted } };
}
