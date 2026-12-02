// `ops agent push` (gh#509): a Builder's committed work goes up even when Mission Control refused its
// hand-in. It needs only the worktree: its branch pushed (never over a commit it doesn't have), its PR
// opened against main naming the sub-task, or the open one kept. No crew, plan, seat or desk has to
// line up; the next heartbeat adopts the PR (loop-beat.ts step 0, gh#446). Only Lannon's park holds it.
// The push runs inside ops, as Mission Control's own pushes do: the seat's window still never runs git push (TE-19).
import { Refused } from "./loop-cli.ts";

export type LeanPushIo = {
  git: (...args: string[]) => string;
  /** Pushes HEAD to origin's `branch`, refused when origin has a commit HEAD doesn't; returns HEAD. */
  push: (branch: string) => string;
  /** The open PR on the branch, or null. */
  openOf: (branch: string) => { number: number; url: string } | null;
  openPr: (branch: string, title: string, body: string) => { number: number; url: string };
  /** Lannon's park on the plan this branch is a step of (gh#436): his words, or null. */
  parked: (branch: string) => string | null;
};

const refuse = (m: string): never => { throw new Refused(m); };
const tryGit = (io: LeanPushIo, ...a: string[]) => { try { return io.git(...a); } catch { return null; } };

export function leanPush(sub: string | null, io: LeanPushIo): { branch: string; head: string; pr: { number: number; url: string }; already: boolean; commits: number } {
  const branch = tryGit(io, "rev-parse", "--abbrev-ref", "HEAD") ?? refuse("this isn't a git worktree: run it from your worktree");
  if (["HEAD", "main", "master"].includes(branch)) refuse(`you're on ${branch}: run it from your own branch's worktree`);
  const dirty = tryGit(io, "status", "--porcelain") ?? "";
  if (dirty) refuse(`uncommitted changes in the worktree:\n${dirty}\ncommit them (or drop them), then run push again`);
  const base = tryGit(io, "rev-parse", "--verify", "--quiet", "origin/main") ? "origin/main" : "main";
  const subjects = (tryGit(io, "log", "--reverse", "--format=%s", `${base}..HEAD`) ?? "").split("\n").filter(Boolean);
  if (!subjects.length) refuse(`nothing committed on ${branch} past ${base} yet: commit your work, then run push again`);
  const park = io.parked(branch);
  if (park) refuse(`${branch}'s plan is parked on Lannon's word ("${park}"): its work holds here until he un-parks it`);
  let head: string;
  try { head = io.push(branch); } catch (e) { return refuse(`couldn't push ${branch}: ${(e as Error).message.slice(0, 300)}. Tell your task lead: it can push and open the PR itself`); }
  const open = io.openOf(branch);
  if (open) return { branch, head, pr: open, already: true, commits: subjects.length };
  const title = `${sub ? `${sub}: ` : ""}${subjects[0]}`.slice(0, 200);
  const body = [`Pushed with \`ops agent push\` (gh#509): Mission Control couldn't take this step, so the work went up without it. The next heartbeat adopts this PR on ${sub ?? branch}; CodeRabbit and the PM review and merge it.`, "",
    "Commits:", ...subjects.map((s) => `- ${s}`)].join("\n");
  try { return { branch, head, pr: io.openPr(branch, title, body), already: false, commits: subjects.length }; }
  catch (e) { return refuse(`pushed ${branch}, but its PR didn't open: ${(e as Error).message.slice(0, 300)}. Tell your task lead: the branch is on origin, it opens the PR`); }
}
