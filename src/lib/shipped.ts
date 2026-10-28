// What shipped on a Jira ticket: the pull requests whose title names it or one of its
// sub-tasks ("[ENTAPPS-144] fix(nda): …"), across the repos its project works in. Read from
// GitHub with gh, cached for two minutes so the map stays fast. Server only.
import { execFileSync } from "node:child_process";

export type Shipped = { number: number; title: string; url: string; state: "merged" | "open" | "closed"; at: string; key: string; repo: string };

const cache = new Map<string, { at: number; prs: Shipped[] }>();
const TTL = 120_000;

function list(repo: string): Shipped[] {
  const hit = cache.get(repo);
  if (hit && Date.now() - hit.at < TTL) return hit.prs;
  let raw = "[]";
  try { raw = execFileSync("gh", ["pr", "list", "--repo", repo, "--state", "all", "--limit", "200", "--json", "number,title,url,state,mergedAt,createdAt"], { encoding: "utf8", timeout: 20_000, stdio: ["ignore", "pipe", "ignore"] }); } catch { /* offline or no access: nothing shipped to show */ }
  const prs = (JSON.parse(raw) as { number: number; title: string; url: string; state: string; mergedAt: string | null; createdAt: string }[]).flatMap((p) => {
    const key = p.title.match(/\[([A-Z][A-Z0-9]+-\d+)\]/)?.[1] ?? ""; // "" : a PR that names no Jira key (kept for prStates; shippedFor wants a key)
    const state = p.state === "MERGED" ? "merged" : p.state === "OPEN" ? "open" : "closed";
    return [{ number: p.number, title: p.title.replace(/^\s*\[[^\]]+\]\s*/, ""), url: p.url, state, at: p.mergedAt ?? p.createdAt, key, repo } as Shipped];
  });
  cache.set(repo, { at: Date.now(), prs });
  return prs;
}

/** A repo's PRs by number, from the same two-minute cache: one gh call per repo, however many items ask. */
export function prStates(repo: string): Map<number, { state: Shipped["state"]; at: string }> {
  return new Map(list(repo).map((p) => [p.number, { state: p.state, at: p.at }]));
}

/** PRs for these Jira keys (the ticket and its sub-tasks), newest first. Closed-unmerged ones are left out. */
export function shippedFor(repos: string[], keys: string[]): Shipped[] {
  const want = new Set(keys);
  return repos.flatMap(list).filter((p) => want.has(p.key) && p.state !== "closed").sort((a, b) => b.at.localeCompare(a.at));
}

/** "Hadrian-MTV/litt" from a checkout's origin. */
export function repoSlug(dir: string): string | null {
  try { return execFileSync("git", ["-C", dir, "remote", "get-url", "origin"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim().replace(/^.*github\.com[:/]/, "").replace(/\.git$/, "") || null; } catch { return null; }
}
