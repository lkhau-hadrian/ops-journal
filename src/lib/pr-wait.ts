// A step's PR waits on another PR (1 Dec, ENTAPPS-320 S5 on Hadrian-MTV/litt#220): `ops plan hold <KEY> <step> --until <owner/repo>#<n>`.
// The beat's auto PR (gh#425) and `ops agent merge` refuse that step's PR while the other is open; it lifts itself once that one merges. Server only.
import { execFileSync } from "node:child_process";
import { log, type Crew } from "./crew.ts";

export type PrWait = { pr: string; because: string; by: string; at: string };
export const PR_REF = /^([\w.-]+\/[\w.-]+)#(\d+)$/, BRANCH_REF = /^([\w.-]+\/[\w.-]+):([\w./-]+)$/;
/** A PR's state by its branch (`owner/repo:branch`): merged when a PR from it merged, open while one is open or none exists yet. */
export function branchState(slug: string, branch: string): { state: string } | null {
  try {
    const raw = execFileSync("gh", ["pr", "list", "--repo", slug, "--head", branch, "--state", "all", "--json", "state", "--limit", "5"], { encoding: "utf8", timeout: 30_000 });
    const prs = JSON.parse(raw) as { state: string }[];
    return { state: prs.some((x) => x.state === "MERGED") ? "merged" : "open" };
  } catch { return null; }
}

/** Why a step's PR waits on another, or null. A merged one lifts the hold (said once); a PR GitHub can't be asked about keeps it. */
export function prWaitHold(c: Crew, step: string, state: (slug: string, n: number) => { state: string } | null): string | null {
  const w = (c.plan as { prWaits?: Record<string, PrWait> } | undefined)?.prWaits?.[step];
  if (!w) return null;
  const m = PR_REF.exec(w.pr), b = m ? null : BRANCH_REF.exec(w.pr);
  if (!m && !b) return null;
  const s = m ? state(m[1], Number(m[2])) : branchState(b![1], b![2]);
  if (s?.state === "merged") {
    delete (c.plan as { prWaits?: Record<string, PrWait> }).prWaits![step];
    log(c, `${step}'s PR hold is lifted: ${w.pr} merged.`);
    return null;
  }
  return `${step}'s PR waits on ${b ? `the PR from ${w.pr}` : w.pr} (${w.by}: "${w.because}"): it opens once that merges`;
}
