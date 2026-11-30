// When main moves, open PRs follow (gh#415, FLOOR-12 of #396): after #203 merged on 30 Nov, #212 and
// #213 fell behind main and the PM routed "rebase onto main" by hand. Each beat reads every open PR's
// branch against origin/main. Behind, it's rebased in a scratch worktree (the Builder's is never
// touched until it's pushed):
//   clean        no conflict edits and no name declared twice (name-clash.ts): pushed at once where
//                Lannon's D2 switch is on for the repo; where it's off (the default) one Needs you row,
//                and his Push carries it to the PR. Either way its checks run again on the new head.
//   conflict     back to its Builder (woken as any send-back is) with the files and the PRs on main
//                that touched them; the fix goes through the Reviewer like any other. While it's out,
//                its files are held on the rebase board (rebase-board.ts), so a second PR's rebase on
//                the same files waits instead of racing it, and MC's hot files count it.
//   name clash   back to its Builder the same way: rename or reuse main's.
// Once per (PR head, main tip): a new head or a new main is read again. Pure: the beat hands in git.
import type { Clash } from "./name-clash.ts";
import type { ItemState } from "./build-loop.ts";

/** Where an open PR's branch stands against main (follow-git.ts followRead). */
export type FollowRead = {
  main: string; // origin/main's tip, just fetched
  head: string; // the worktree's HEAD
  remote: string | null; // the PR's branch on origin, null when origin has none
  dirty: number; // files changed or untracked in the worktree
  contains: boolean; // the PR's branch has main's tip in it
};

/** A rebase tried in a scratch worktree: the rebased head, or the files that conflicted. */
export type Tried = { clean: true; to: string } | { clean: false; files: string[] };

/** What was done about one (head, main) pair, kept on the item. */
export type Follow = {
  main: string; // main's tip it was read against
  from: string; // the PR's head then
  at: string;
  state: "pushed" | "asked" | "left" | "builder" | "clash" | "waits";
  to?: string; // the clean rebase's head
  after?: number[]; // the PRs main gained since the branch's base
  files?: string[]; // what conflicted
  with?: number[]; // the PRs on main that touched those files
  clash?: Clash[];
  why?: string; // waits: on what
};

export type FollowStep = { act: "none" } | { act: "clear" } | { act: "hold"; why: string } | { act: "rebase" };

/**
 * One beat's read of an item with an open PR. Only a PR at rest is moved (pr-open, its worktree at
 * the PR's head and clean): a Builder or Reviewer on it has its own round, and a stacked step is
 * restacked by its plan (plan-restack.ts). `prev` already settled this pair: nothing, unless it waited.
 */
export function followStep(prev: Follow | undefined, read: FollowRead | null, ctx: { state: ItemState; stacked?: boolean }): FollowStep {
  if (!read || !read.remote || ctx.stacked) return { act: "none" };
  if (read.contains) return prev ? { act: "clear" } : { act: "none" };
  if (ctx.state !== "pr-open") return { act: "none" };
  if (prev && prev.from === read.remote && prev.main === read.main && prev.state !== "waits") return { act: "none" };
  if (read.head !== read.remote || read.dirty) return { act: "hold", why: `its worktree has ${read.head !== read.remote ? "commits" : "files"} its PR's branch doesn't: it's rebased once that's pushed` };
  return { act: "rebase" };
}

const prs = (ns: number[] | undefined) => (ns?.length ? ns.map((n) => `#${n}`).join(", ") : "");
/** "after #203 merged", or "after main moved" when no PR is named. */
export const afterWords = (after: number[] | undefined) => (after?.length ? `after ${prs(after)} merged` : "after main moved");

/** The Builder's inbox message: what collided, with what, and what to do. */
export function conflictText(o: { sub: string; pr: number; main: string; f: Follow; ops?: string }): string {
  const what = o.f.state === "clash"
    ? `PR #${o.pr} rebases onto main (${o.main.slice(0, 7)}) without a conflict, but then declares ${o.f.clash!.length === 1 ? "a name" : "names"} main already has:\n${o.f.clash!.map((c) => `- ${c.name} (${c.lang === "go" ? "Go" : "TypeScript"} ${c.kind}) at ${c.file}:${c.line}, and on main at ${c.also.file}:${c.also.line}${c.also.pr ? ` (#${c.also.pr})` : ""}`).join("\n")}`
    : `PR #${o.pr} is behind main (${o.main.slice(0, 7)}) ${afterWords(o.f.after)}, and rebasing it conflicts in:\n${o.f.files!.map((x) => `- ${x}`).join("\n")}${o.f.with?.length ? `\nThose files were changed on main by ${prs(o.f.with)}: PR #${o.pr} collides with ${o.f.with.length === 1 ? "it" : "them"} there.` : ""}`;
  const fix = o.f.state === "clash" ? "Rebase onto origin/main (git fetch origin, git rebase origin/main), then rename yours or reuse main's, and run the tests again." : "Rebase onto origin/main (git fetch origin, git rebase origin/main), resolve each conflict keeping what both sides meant, and run the tests again.";
  return `Main moved under ${o.sub}: ${what}\n\n${fix} If keeping both isn't possible and it needs Lannon's call between the two PRs, ask him with ${o.ops ?? "ops"} agent ask, naming both PRs and the file. Commit, update your report, then run the done command again: the Reviewer checks the conflict edits, and Mission Control pushes it to PR #${o.pr}. You never push.`;
}

/** The Needs you row's words for a clean rebase waiting on Lannon's Push. */
export function askedRow(o: { pr: number; sub: string; f: Follow }): { title: string; detail: string } {
  return {
    title: `PR #${o.pr} fell behind main ${afterWords(o.f.after)}: rebased cleanly, push it?`,
    detail: `${o.sub}'s same commits on main's new tip (${o.f.main.slice(0, 7)}), no conflict edits, no name declared twice. Push replaces ${o.f.from.slice(0, 7)} with ${o.f.to!.slice(0, 7)} on the PR, and its checks run again. Asked because a clean rebase isn't pushed without you yet (D2).`,
  };
}
