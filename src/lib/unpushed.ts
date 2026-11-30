// No invisible work (gh#414, FLOOR-11 of #396): a fix committed in a step's worktree but never
// pushed made PR #210 look broken for hours (df4fe33, ahead by 1, its Builder idle). Each beat
// reads the worktree of every item with an open PR: commits ahead of its branch on origin,
// uncommitted files, and the last push. 30 minutes unpushed with the Builder idle, or 60 minutes
// since GitHub sent it back with no push since, is one message to the task lead. The floor's
// Builder card and `ops chain pm` say it in words. Pure and client-safe: the beat hands in git's read.

export const UNPUSHED_MIN = 30, CHANGES_MIN = 60;

/** What git says about a worktree against its branch on origin (loop-git.ts pushRead). */
export type PushRead = {
  head: string;
  ahead: number; // commits on HEAD that origin's branch doesn't have
  oldest: string | null; // when the oldest of them was committed
  dirty: number; // files changed or untracked, not committed
  lastPush: string | null; // when origin's branch last moved here (its reflog)
};

/** What the beat keeps on the item, and when the task lead was told for this head. */
export type Unpushed = {
  head: string; ahead: number; since: string | null; dirty: number; lastPush: string | null;
  changes: string | null; // GitHub sent it back at this time, and nothing was pushed since
  state?: string; // the item's state when read, for the line
  flagged?: { at: string; head: string; why: "idle" | "changes" };
};

export type PushFlag = { why: "idle" | "changes"; minutes: number; idle: number | null };

const minsSince = (iso: string, at: string) => Math.max(0, Math.round((Date.parse(at) - Date.parse(iso)) / 60_000));
const newest = (xs: (string | null | undefined)[]) => xs.filter((x): x is string => !!x).sort().at(-1) ?? null;

/**
 * One beat's read of an item with an open PR. `builder`: the Builder's last commit or word; `sent`:
 * GitHub's newest send-back; `pushed`: Mission Control's own last push. A read of null (git couldn't
 * say) keeps what was known. Told once per head: a new commit or a push starts a fresh stretch.
 */
export function pushStep(prev: Unpushed | undefined, read: PushRead | null, ctx: { builder: string | null; sent: string | null; pushed: string | null; state?: string }, at: string): { unpushed: Unpushed | undefined; flag: PushFlag | null } {
  if (!read) return { unpushed: prev, flag: null };
  const lastPush = newest([read.lastPush, ctx.pushed]);
  const changes = ctx.sent && (!lastPush || lastPush < ctx.sent) ? ctx.sent : null;
  if (!read.ahead && !read.dirty && !changes) return { unpushed: undefined, flag: null };
  const u: Unpushed = { head: read.head, ahead: read.ahead, since: read.ahead ? read.oldest : null, dirty: read.dirty, lastPush, changes, ...(ctx.state ? { state: ctx.state } : {}) };
  const told = prev?.flagged && prev.flagged.head === read.head && (!lastPush || lastPush <= prev.flagged.at) ? prev.flagged : undefined;
  if (told) return { unpushed: { ...u, flagged: told }, flag: null };
  const idle = ctx.builder ? minsSince(ctx.builder, at) : null;
  if (u.ahead && u.since && minsSince(u.since, at) >= UNPUSHED_MIN && (idle === null || idle >= UNPUSHED_MIN)) return { unpushed: u, flag: { why: "idle", minutes: minsSince(u.since, at), idle } };
  if (changes && minsSince(changes, at) >= CHANGES_MIN) return { unpushed: u, flag: { why: "changes", minutes: minsSince(changes, at), idle } };
  return { unpushed: u, flag: null };
}

/** "40 min", "2 h 5 min". */
export const minWord = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`);

/** The words on the floor's Builder card and in `ops chain pm`: "fix committed, not pushed (40 min)". Null when there's nothing to say. */
export function unpushedLine(u: Unpushed | undefined, at: string | number = Date.now()): string | null {
  if (!u) return null;
  const now = typeof at === "number" ? new Date(at).toISOString() : at;
  const parts: string[] = [];
  if (u.ahead && u.since) parts.push(`${u.ahead === 1 ? "fix committed" : `${u.ahead} commits`}, not pushed (${minWord(minsSince(u.since, now))})`);
  else if (u.changes) parts.push(`changes requested, no push for ${minWord(minsSince(u.changes, now))}`);
  if (u.dirty) parts.push(`${u.dirty} file${u.dirty === 1 ? "" : "s"} uncommitted`);
  return parts.join(" · ") || null;
}

/** The task lead's message: what's sitting where, how long, and what it takes to reach the PR. */
export function unpushedText(o: { key: string; step?: string; sub: string; pr: number; worktree: string; u: Unpushed; flag: PushFlag; at: string }): string {
  const { u, flag } = o, where = `${o.key}${o.step ? ` ${o.step}` : ""} (${o.sub})`;
  const what = u.ahead ? `${u.ahead === 1 ? "1 commit" : `${u.ahead} commits`} up to ${u.head.slice(0, 7)} ${u.ahead === 1 ? "is" : "are"} in ${o.worktree} but not on PR #${o.pr}` : `nothing has been pushed to PR #${o.pr}`;
  const since = flag.why === "changes" ? `GitHub sent it back ${minWord(flag.minutes)} ago and ${what}` : `${what}, for ${minWord(flag.minutes)}`;
  const idle = flag.idle === null ? "The Builder's last move isn't on record" : `The Builder has been idle ${minWord(flag.idle)}`;
  const dirty = u.dirty ? ` ${u.dirty} file${u.dirty === 1 ? " is" : "s are"} uncommitted there too.` : "";
  return `[From Mission Control's heartbeat · not Lannon] Not pushed on ${where}: ${since}. ${idle}; the item is ${u.state ?? "open"}.${dirty} PR #${o.pr} shows the old head until it's pushed, so it reads as broken or stale. See that it's pushed (through review, or as the playbook allows). Tell Lannon in one line only if it needs him.`;
}
