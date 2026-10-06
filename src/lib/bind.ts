// bind — work out which ticket a terminal belongs to, so nobody has to declare it.
//
// Lannon's worktrees are already named after the issue they serve
// (~/repos/nexus-820 on feat/activity-history-expansion-820 → ticket 027, alias gh#820),
// so the binding is almost always derivable. `ops start` stays as the override for
// when it isn't.
import fs from "node:fs";
import path from "node:path";
import { getTicket, listProjects, listTickets, runningSegment } from "./store.ts";
import { gitInfo, sh } from "./harvest.ts";
import type { Ticket } from "./types.ts";

export type Guess = {
  ticket: Ticket;
  confidence: "exact" | "strong" | "weak";
  why: string;
};

// Issue numbers a ticket answers to: gh#820 → "820", ENTAPPS-19 → "19" is NOT taken
// (a Jira key is not a worktree suffix), so only gh# aliases yield a bare number.
function issueNumbers(t: Ticket): string[] {
  return t.aliases.flatMap((a) => {
    const m = /^gh#(\d+)$/i.exec(a.trim());
    return m ? [m[1]] : [];
  });
}

// Trailing number in a branch or directory name: feat/activity-history-expansion-820 → "820".
function trailingNumber(s: string | null | undefined): string | null {
  if (!s) return null;
  const m = /(\d+)[a-z]?$/.exec(s.trim());
  return m ? m[1] : null;
}

function openTickets(): Ticket[] {
  return listTickets().filter((t) => t.status === "open");
}

// Every guess the evidence supports, best first. Callers take [0] or ask the user.
export function guessTickets(cwd: string, branch?: string | null): Guess[] {
  const open = openTickets();
  if (!open.length) return [];
  const g = branch === undefined ? gitInfo(cwd).branch : branch;
  const dir = path.basename(cwd);
  const out: Guess[] = [];
  const seen = new Set<string>();
  const add = (t: Ticket, confidence: Guess["confidence"], why: string) => {
    if (seen.has(t.id)) return;
    seen.add(t.id);
    out.push({ ticket: t, confidence, why });
  };

  // 1. A ticket already running in this exact cwd — resuming, not starting.
  for (const t of open) {
    const seg = runningSegment(t);
    if (seg?.cwd === cwd) add(t, "exact", `already running in ${dir}`);
  }

  // 2. Branch matches a branch this ticket has worked on before.
  if (g) {
    for (const t of open) {
      if (t.segments.some((s) => s.git_branch === g)) add(t, "exact", `branch ${g} seen on this ticket`);
    }
  }

  // 3. Issue number in the branch or directory matches a gh# alias.
  const nums = [trailingNumber(g), trailingNumber(dir)].filter(Boolean) as string[];
  for (const n of nums) {
    for (const t of open) {
      if (issueNumbers(t).includes(n)) add(t, "strong", `#${n} in ${g === null ? dir : g} matches alias gh#${n}`);
    }
  }

  // 4. Same cwd as an earlier segment — right repo, can't tell which issue.
  for (const t of open) {
    if (t.segments.some((s) => s.cwd === cwd)) add(t, "weak", `worked in ${dir} before`);
  }

  // 5. Project repo matches and exactly one open ticket belongs to it.
  const proj = listProjects().find((p) => p.repo && (cwd === p.repo || cwd.startsWith(p.repo + path.sep)));
  if (proj) {
    const mine = open.filter((t) => t.project_id === proj.id);
    if (mine.length === 1) add(mine[0], "weak", `only open ticket in project ${proj.name}`);
  }

  const rank = { exact: 0, strong: 1, weak: 2 };
  return out.sort((a, b) => rank[a.confidence] - rank[b.confidence]);
}

// The one binding we'd act on without asking. Weak guesses never auto-bind:
// a wrong segment is worse than no segment, because it attributes work to the
// wrong ticket and the journal then reasons from it.
export function inferTicket(cwd: string, branch?: string | null): Guess | null {
  const all = guessTickets(cwd, branch);
  const confident = all.filter((x) => x.confidence !== "weak");
  if (!confident.length) return null;
  // Ambiguity is not a binding: two strong candidates means ask.
  if (confident.length > 1 && confident[0].confidence === confident[1].confidence) return null;
  return confident[0];
}

// The worktrees git knows for a repo, as absolute paths. Empty when the repo is not a git
// checkout or git is unavailable; never throws.
export function listWorktrees(repo: string): string[] {
  const out = sh("git worktree list --porcelain", repo);
  return out ? out.split("\n").filter((l) => l.startsWith("worktree ")).map((l) => l.slice("worktree ".length).trim()) : [];
}

// Where a ticket's work lives, so `ops start <id>` records the segment there no matter
// which directory it was typed in. In order: the most recent segment cwd that still
// exists on disk; then a worktree of the project repo whose name ends in one of the
// ticket's gh# issue numbers (the same rule the auto-binder reads the other way, so a
// brand-new ticket with no history still lands in its own folder); then the project
// repo itself. Null when none is known — then the caller keeps the current directory.
// Pure: the disk check and the worktree lister are injected so it can be tested.
export function ticketHome(
  t: { segments: { cwd: string | null }[]; project_id: string | null; aliases?: string[] },
  projectRepo: (id: string) => string | null,
  exists: (p: string) => boolean = (p) => { try { return fs.existsSync(p); } catch { return false; } },
  worktrees: (repo: string) => string[] = listWorktrees,
): string | null {
  for (let i = t.segments.length - 1; i >= 0; i--) {
    const c = t.segments[i].cwd;
    if (c && exists(c)) return c;
  }
  const repo = t.project_id ? projectRepo(t.project_id) : null;
  if (!repo || !exists(repo)) return null;
  // Compare as numbers: the folder is zero-padded (ops-journal-039) and the alias is not (gh#39).
  const nums = new Set(issueNumbers({ aliases: t.aliases ?? [] } as Ticket).map(Number));
  if (nums.size) {
    const hit = worktrees(repo).find((w) => { const n = trailingNumber(path.basename(w)); return n !== null && nums.has(Number(n)) && exists(w); });
    if (hit) return hit;
  }
  return repo;
}

// Resolve a ticket ref the way the CLI does, but tolerate a missing one.
export function ticketOrInferred(ref: string | undefined, cwd: string): Ticket | null {
  if (ref) return getTicket(ref) ?? null;
  return inferTicket(cwd)?.ticket ?? null;
}

// Is this transcript still being written to? Used by idle expiry.
export function transcriptMtime(ref: string | null): number | null {
  if (!ref || !fs.existsSync(ref)) return null;
  return fs.statSync(ref).mtimeMs;
}

// ---------- idle expiry ----------
// A segment's honest end is the last moment work actually happened, not the moment
// someone remembered to type `ops stop`. We take the latest of: the last transcript
// turn, the last commit, and the transcript file's mtime.
export function lastActivityAt(seg: { started_at: string; session_ref: string | null; cwd: string | null; commits: { at: string }[] }): string {
  const marks: string[] = [seg.started_at];
  const mt = transcriptMtime(seg.session_ref);
  if (mt) marks.push(new Date(mt).toISOString());
  for (const c of seg.commits) if (c.at) marks.push(c.at);
  return marks.sort().at(-1)!;
}

// Minutes of silence before a running segment is considered abandoned: five
// hours, so a long read, a meeting or a slow review doesn't stop the clock.
export const IDLE_MINUTES = Number(process.env.OPS_IDLE_MINUTES ?? 300);

export function idleMinutes(seg: Parameters<typeof lastActivityAt>[0], nowIso: string): number {
  return (+new Date(nowIso) - +new Date(lastActivityAt(seg))) / 60000;
}
