// Repo harvester: the part of the field journal that watches git and gh, not
// the conversation. Runs on start/stop/close and every heartbeat. Writes only
// facts to the ticket: commits, PRs with CI state, and changelog events.
import { commitsSince, sh } from "./harvest.ts";
import { newId, now } from "./store.ts";
import type { ChangeEvent, Flag, PR, Segment, Ticket } from "./types.ts";

export function addChange(t: Ticket, e: Omit<ChangeEvent, "id">) {
  if (e.ref && t.changelog.some((c) => c.kind === e.kind && c.ref === e.ref)) return; // idempotent per (kind, ref)
  t.changelog.push({ id: newId("c_"), ...e });
  t.changelog.sort((a, b) => a.ts.localeCompare(b.ts));
}

type GhPr = { number: number; title: string; state: string; url: string; headRefName: string; createdAt: string; mergedAt: string | null; statusCheckRollup?: { conclusion?: string; status?: string; state?: string }[] };

function ciOf(p: GhPr): PR["ci"] {
  const checks = p.statusCheckRollup ?? [];
  if (checks.length === 0) return null;
  const concl = checks.map((c) => (c.conclusion ?? c.state ?? "").toUpperCase());
  if (concl.some((c) => ["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED"].includes(c))) return "failure";
  if (concl.every((c) => ["SUCCESS", "NEUTRAL", "SKIPPED"].includes(c))) return "success";
  return "pending";
}

// PRs for the branches this ticket has worked on.
export function harvestPRs(t: Ticket, cwd: string) {
  const branches = [...new Set(t.segments.map((s) => s.git_branch).filter((b): b is string => !!b && b !== "HEAD" && b !== "main" && b !== "master"))];
  const raw = sh(`gh pr list --state all --limit 30 --json number,title,state,url,headRefName,createdAt,mergedAt,statusCheckRollup`, cwd);
  if (!raw) return;
  let all: GhPr[] = [];
  try { all = JSON.parse(raw); } catch { return; }
  const mine = all.filter((p) => branches.includes(p.headRefName) || t.aliases.includes(`gh#${p.number}`) || t.prs.some((x) => x.number === p.number));
  for (const p of mine) {
    const state: PR["state"] = p.state === "MERGED" ? "merged" : p.state === "CLOSED" ? "closed" : "open";
    const ci = ciOf(p);
    const prev = t.prs.find((x) => x.number === p.number);
    const ts = now();
    if (!prev) {
      t.prs.push({ number: p.number, title: p.title, state, url: p.url, branch: p.headRefName, ci, created_at: p.createdAt, merged_at: p.mergedAt, last_change: ts });
      addChange(t, { ts: p.createdAt, kind: "pr.open", text: `PR #${p.number} opened: ${p.title}`, ref: `pr${p.number}`, url: p.url });
      if (state === "merged") addChange(t, { ts: p.mergedAt ?? ts, kind: "pr.merged", text: `PR #${p.number} merged`, ref: `pr${p.number}m`, url: p.url });
      if (state === "closed") addChange(t, { ts, kind: "pr.closed", text: `PR #${p.number} closed without merge`, ref: `pr${p.number}c`, url: p.url });
      if (ci === "failure") addChange(t, { ts, kind: "ci.fail", text: `CI red on PR #${p.number}`, ref: `ci${p.number}f${ts.slice(0, 13)}`, url: p.url });
      if (ci === "success") addChange(t, { ts, kind: "ci.pass", text: `CI green on PR #${p.number}`, ref: `ci${p.number}s`, url: p.url });
      continue;
    }
    if (prev.state !== state) {
      if (state === "merged") addChange(t, { ts: p.mergedAt ?? ts, kind: "pr.merged", text: `PR #${p.number} merged`, ref: `pr${p.number}m`, url: p.url });
      if (state === "closed") addChange(t, { ts, kind: "pr.closed", text: `PR #${p.number} closed without merge`, ref: `pr${p.number}c`, url: p.url });
      prev.last_change = ts;
    }
    if (prev.ci !== ci && ci) {
      addChange(t, { ts, kind: ci === "failure" ? "ci.fail" : ci === "success" ? "ci.pass" : "ci.pass", text: `CI ${ci === "failure" ? "red" : ci === "success" ? "green" : "pending"} on PR #${p.number}`, ref: `ci${p.number}${ci[0]}${ts.slice(0, 13)}`, url: p.url });
      prev.last_change = ts;
    }
    prev.state = state; prev.ci = ci; prev.merged_at = p.mergedAt; prev.title = p.title;
  }
}

// Commits in the segment's window → changelog. Also records docs/design
// changes as one event per file.
export function harvestCommits(t: Ticket, seg: Segment) {
  if (!seg.cwd) return;
  seg.commits = commitsSince(seg.cwd, seg.started_at, seg.ended_at);
  const remote = sh("gh repo view --json url -q .url", seg.cwd);
  for (const c of seg.commits) {
    const stat = sh(`git show --stat --format='' ${c.sha} | tail -1`, seg.cwd);
    addChange(t, { ts: c.at, kind: "commit", text: `${c.subject}${stat ? " · " + stat.trim() : ""}`, ref: c.sha, url: remote ? `${remote}/commit/${c.sha}` : undefined, segment_id: seg.id });
    const docs = sh(`git show --name-only --format='' ${c.sha} | grep -Ei '^(docs|design|designs|adr|infra)/|\\.md$' | head -8`, seg.cwd);
    for (const f of docs.split("\n").filter(Boolean)) addChange(t, { ts: c.at, kind: "docs", text: `${f} changed in ${c.sha}`, ref: `${c.sha}:${f}`, segment_id: seg.id });
  }
}

export function harvestRepo(t: Ticket, seg: Segment | null) {
  const cwd = seg?.cwd ?? t.segments.at(-1)?.cwd;
  if (!cwd) return;
  if (seg) harvestCommits(t, seg);
  harvestPRs(t, cwd);
}

export { loopStep, openFlags } from "./loop.ts";

export function raiseFlag(t: Ticket, text: string, entryId: string): Flag {
  const f: Flag = { id: `F${t.flags.length + 1}`, ts: now(), text, entry_id: entryId, resolved_by: null, resolved_at: null };
  t.flags.push(f);
  return f;
}
export function resolveFlags(t: Ticket, ids: string[], entryId: string) {
  for (const f of t.flags) if (ids.includes(f.id) && !f.resolved_by) { f.resolved_by = entryId; f.resolved_at = now(); }
}
