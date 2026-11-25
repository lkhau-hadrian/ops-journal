// Restacking a planned ticket's steps (gh#174 piece 6, §4.4): when what a stacked step is built on
// merges (squashed into main) or is approved again at a new head, the step is moved onto the new
// base, and what the move means for its review is settled through the loop's own review() (DNT-1):
// the same patches carry the approval over as a round by Mission Control on the new head, so
// staleReview stays true to what was reviewed; new patches or a conflict go back to the Builder as a
// changes round with the reason. A step a Builder is on, or with work in its worktree, is never
// moved: the Builder's next `done` restacks it first. Dependents after what they're on, one pass.
// The git is handed in (plan-git.ts), so the rules run in tests on real repos or none.
import { review, sentBack, type Item, type Loop } from "./build-loop.ts";
import { log } from "./crew.ts";
import type { Plan, Stack, StepId } from "./plan.ts";
import type { Planned } from "./plan-cli.ts";
import type { Restack } from "./plan-git.ts";
import { changeWords, restackDue, restackStep } from "./plan-stack.ts";

/** The git a restack needs, for one step's worktree. */
export type RestackGit = {
  /** origin/main, fetched; null when origin can't be reached (nothing moves then). */
  main: () => string | null;
  /** The new base for what's left under the step: one head, several merged, or main when none are left. */
  base: (on: { step: StepId; head: string }[], main: string) => { sha: string } | { conflict: string[]; between: string[] };
  /** plan-git.ts restack, in the step's own worktree. */
  move: (l: Loop, step: StepId, oldBase: string, newBase: string) => Restack;
  now?: () => string;
};

export type Moved = { step: StepId; did: "carried" | "sent-back" | "moved" | "waits" | "stuck"; why: string };

/** The steps in the order they're built on each other: what a step is on comes before it. */
function order(p: Plan, stacks: Record<StepId, Stack>): StepId[] {
  const ids = p.steps.map((s) => s.id).filter((id) => stacks[id]);
  const out: StepId[] = [], seen = new Set<StepId>();
  const visit = (id: StepId) => { if (seen.has(id)) return; seen.add(id); for (const u of stacks[id]?.on ?? []) if (stacks[u.step]) visit(u.step); out.push(id); };
  ids.forEach(visit);
  return out;
}

/**
 * One pass over a planned ticket's stacked steps: each whose base changed is moved onto its new one,
 * or told why not. `only` limits it to one step (the Builder's done). Returns what happened to each.
 */
export function restackPlan(c: Planned, p: Plan, git: RestackGit, only?: StepId): Moved[] {
  const stacks = c.plan.stacks ?? {};
  const loops = c.plan.steps ?? {};
  const out: Moved[] = [];
  let main: string | null | undefined;
  for (const id of order(p, stacks)) {
    if (only && id !== only) continue;
    const st = stacks[id], l = loops[id], i = l?.items[0];
    if (!st || !l || !i || ["merged", "closed"].includes(i.state)) continue;
    const due = restackDue(st, loops);
    if (!due) continue;
    main ??= git.main();
    if (!main) { out.push({ step: id, did: "waits", why: "origin can't be reached: it's restacked next beat" }); continue; }
    const what = changeWords(due.changed, loops);
    const left = due.on.filter((u) => !due.changed.some((x) => x.step === u.step && x.now === "main"));
    const nb = left.length ? git.base(left, main) : { sha: main };
    if ("conflict" in nb) {
      (c.plan.stuck ??= {})[id] = `${nb.between.join(" and ")} don't merge cleanly any more (${nb.conflict.join(", ")}): it has nothing whole to be moved onto`;
      log(c, `${id} (${i.key}) can't be restacked after ${what}: ${nb.between.join(" and ")} don't merge cleanly (${nb.conflict.join(", ")}). Its work stays where it is.`, null, i.key);
      out.push({ step: id, did: "stuck", why: c.plan.stuck[id] });
      continue;
    }
    const r = git.move(l, id, st.base, nb.sha);
    const step = restackStep(i, r, what);
    const at = git.now?.() ?? new Date().toISOString();
    if (step.act === "wait") { out.push({ step: id, did: "waits", why: step.why }); continue; }
    // It moved (or was already there): the stack is the new one, with a record of the move.
    if (r.moved || (!r.moved && r.why === "already")) {
      const tag = r.moved ? r.tag : "";
      Object.assign(st, { base: nb.sha, on: left, at, restacks: [...(st.restacks ?? []), { at, from: (r as { was?: string }).was ?? i.rounds.at(-1)?.head ?? "", to: r.moved ? r.head : nb.sha, why: what, tag, same: r.moved ? r.same : true }] });
      l.base = nb.sha; // the review diff starts here now: only the step's own work
      if (c.plan.stuck?.[id]) delete c.plan.stuck[id];
    }
    if (step.act === "carry") {
      // Same patches on the new base: the approval stands, as a round on the new head so staleReview holds.
      carry(i, step.head, what, at);
      log(c, `${id} (${i.key}) was restacked after ${what}: the same patches on the new base, so its approval carries over (now at ${step.head.slice(0, 7)}). The old head is kept under ${(r as { tag: string }).tag}.`, null, i.key);
      out.push({ step: id, did: "carried", why: what });
    } else if (step.act === "send-back") {
      if (r.moved || (r as { why?: string }).why === "conflict") sendBack(l, i, step.why, at);
      log(c, `${id} (${i.key}) goes back to its Builder: ${step.why}.${(r as { tag?: string }).tag ? ` Its old head is kept under ${(r as { tag: string }).tag}.` : ""}`, null, i.key);
      out.push({ step: id, did: "sent-back", why: step.why });
    } else {
      if (r.moved) log(c, `${id} (${i.key}) was restacked after ${what}${i.state === "in review" ? "; the Reviewer reads the new diff" : ""}. The old head is kept under ${r.tag}.`, null, i.key);
      out.push({ step: id, did: "moved", why: what });
    }
  }
  return out;
}

/** The approval carried over: a round by Mission Control on the new head, the same verdict and sheet. */
function carry(i: Item, head: string, what: string, at: string) {
  const last = [...i.rounds].reverse().find((r) => r.verdict === "approved");
  i.rounds.push({ n: i.rounds.length + 1, at, verdict: "approved", notes: `Restacked by Mission Control after ${what}: the same patches on the new base, so the approval carries over.`, ...(last?.criteria ? { criteria: last.criteria } : {}), head });
  i.updated = at;
}

/**
 * Back to the Builder through the loop's own moves: an open PR is sent back the way GitHub sends one
 * back (sentBack, as a "behind" fact: what it's built on moved), and fixed on the same PR; an
 * approved step with no PR yet gets a changes round (review()).
 */
function sendBack(l: Loop, i: Item, why: string, at: string) {
  if (i.state === "pr-open" && i.pr) sentBack(l, i.key, { key: `restack:${i.pr.number}:${at}`, kind: "behind", text: why }, at);
  else if (i.state === "in review") review(l, i.key, "changes", `Mission Control: ${why}.`, at);
}
