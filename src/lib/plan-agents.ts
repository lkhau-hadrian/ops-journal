// Who runs a plan (gh#193, docs/ticket-workshop.md §3, §5): the orchestration the Planner proposes
// beside the steps and the design, and the edits Lannon makes to it before he approves. Most of
// who works is fixed by how #174 runs (one task lead, one Planner, one shared Reviewer, a Builder
// seat per step); a plan carries only what can vary: how many Builders at once, and the checks.
//
//   checkAgents  refuses an orchestration with a cap outside 1–3, a check placed at no step, a check
//                with no criteria or no brief, an end check on one branch, an integration check
//                with one step (the O- rules); warns when the cap can never fill
//   applyEdits   his edits (add, change, remove a check; the cap; a step's dependencies), pure:
//                the result goes through checkPlan like any proposal, and is saved as r+1
//   agentGraph   the nodes and who hands what to whom, drawn from the plan: edges aren't stored,
//                so the picture can't disagree with what runs (as the step graph is drawn from depends_on)
//   agentView    what the canvas draws of it (gh#356): the template's boxes and wires at any size, no
//                check on it (the Reviewer's box says how many; the inspector lists them)
//   agentStates  each node in the step boxes' own states and words (stepState), so the two agree
//   linked       what lights together when he hovers a step, a node or a timeline row
//
// A plan from before #193 has no `agents`: cap 3, no checks, today's behaviour. A Mission Control
// issue's plan (key gh#<n>, plan.ts isIssueKey) runs on one branch, as plan-issue.ts runs it: one
// Builder takes the steps one at a time, no shared Reviewer, no checks. Client-safe; plan.ts calls
// checkAgents from checkPlan, and this file reads only isIssueKey from it, inside functions.
import { isIssueKey, type Box, type BoxState, type DeskView, type Finding, type Plan, type PlanStep, type StepId } from "./plan.ts";

export type CheckId = string;
export const CHECK_ID = /^C[1-9]\d*$/;
/**
 * A check's role is an open list (gh#193 193-5): any short lowercase name, hyphenated (researcher,
 * architect, test-writer, security-review…). CHECK_KINDS are the ones Mission Control knows, each
 * with its word and default brief: the editor lists them, so a kind added here (gh#289) appears there
 * with no other change. Any other role name passes the check and reads as its own name.
 */
export const CHECK_ROLE = /^[a-z][a-z0-9-]{1,31}$/;
export const CHECK_KINDS: Record<string, { word: string; brief: string }> = {
  verify: { word: "verifier", brief: "Open the step's approved head and check what its criteria say: the screens at 1512 and 1920, light and dark, for a UI step" },
  review: { word: "second reviewer", brief: "A second look at the step's criteria, in a conversation of its own, after the shared Reviewer" },
  // The kinds the evidence supports (gh#288, gh#289): a test writer before a step, a security reviewer after one, an integration check at the end.
  tests: { word: "test writer", brief: "Before the step's Builder starts: write failing tests from its criteria, which its Builder then makes pass" },
  security: { word: "security reviewer", brief: "The step's diff against a fixed threat list (injection and exec, authz, SSRF, secrets, Host and Origin, path traversal): a file and line for each finding, no style" },
  integrate: { word: "integration check", brief: "Once every step is approved: the full suite and the story's criteria on the top of the stack, and the steps' diffs side by side for choices that conflict" },
};
/** A role in words: "verifier", "second reviewer", or the name itself ("security review"). */
export const checkWord = (kind: string) => CHECK_KINDS[kind]?.word ?? kind.replace(/-/g, " ");
export const END = "end" as const;
/** The step a check sits at (after or before it); null for one at the end. */
export const checkStep = (c: Pick<Check, "after" | "before">): StepId | null => c.before ?? (c.after === END ? null : c.after ?? null);
/** The step a check runs after, or null: one before a step or at the end isn't run after a step (its runner is #288's later work). */
export const afterStep = (c: Pick<Check, "after">): StepId | null => (c.after && c.after !== END ? c.after : null);
/** Where a check sits, in words: "after S2", "before S2", "at the end". */
export const whereWord = (c: Pick<Check, "after" | "before">) => (c.before ? `before ${c.before}` : c.after === END ? "at the end" : `after ${c.after}`);
export const CAPS = [1, 2, 3, 4, 5, 6] as const;
/** Builders at once: a ticket's plan up to 3; a master plan's (gh#460), a steady pool over a whole epic's phases, up to 6. */
export const PLAN_CAP = 3, MASTER_CAP = 6;
export const RUNNERS = ["steps", "one-branch"] as const;

/**
 * A seat he or the Planner adds, at one place (gh#289): `after` a step, once the Reviewer approves it,
 * on that approved head; `before` a step, before its Builder starts (a test writer); or `after: "end"`,
 * once every step is approved (an integration check). A plan from before gh#289 has `after` a step only.
 */
export type Check = {
  id: CheckId;
  kind: string; // its role: verify, review, tests, security, integrate, or any other (CHECK_ROLE); its brief says what it does
  after?: StepId | typeof END;
  before?: StepId;
  brief: string;
  criteria: string[];
  blocks: boolean; // the steps waiting on `after` wait for it to pass too
  by: "planner" | "lannon";
};
/** steps: each step its own loop, Builders side by side up to the cap, one shared Reviewer (#174). one-branch: one Builder, the steps in turn (gh#191). */
export type Orchestration = { runner: (typeof RUNNERS)[number]; cap: (typeof CAPS)[number]; checks: Check[]; why?: string };
type Planish = Pick<Plan, "agents"> & { key?: string };
/** Who runs a plan: its own orchestration; none (a plan from before #193) is plan-run's CAP and no checks; an issue's is one branch, one Builder. */
export function agentsOf(p: Planish): Orchestration {
  if (p.key && isIssueKey(p.key)) return { runner: "one-branch", cap: 1, checks: [], ...(p.agents?.why ? { why: p.agents.why } : {}) };
  return p.agents ? { ...p.agents, runner: p.agents.runner ?? "steps" } : { runner: "steps", cap: 3, checks: [] };
}

const err = (rule: string, text: string, step?: StepId): Finding => ({ rule, level: "error", text, ...(step ? { step } : {}) });
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const isText = (x: unknown): x is string => typeof x === "string";
const texts = (x: unknown) => Array.isArray(x) && x.every(isText);
const nth = ["no", "one", "two", "three"];

/** Which steps reach which, through depends_on (a step reaches what waits on it). */
function reach(steps: Pick<PlanStep, "id" | "depends_on">[]): Map<StepId, Set<StepId>> {
  const after = new Map<StepId, StepId[]>(steps.map((s) => [s.id, []]));
  for (const s of steps) for (const d of s.depends_on) after.get(d)?.push(s.id);
  const out = new Map<StepId, Set<StepId>>();
  for (const s of steps) {
    const seen = new Set<StepId>(), todo = [...after.get(s.id)!];
    while (todo.length) { const x = todo.pop()!; if (!seen.has(x)) { seen.add(x); todo.push(...(after.get(x) ?? [])); } }
    out.set(s.id, seen);
  }
  return out;
}

/** The most steps that can ever run side by side: the widest set where none waits on another (Dilworth, by matching). */
export function widest(steps: Pick<PlanStep, "id" | "depends_on">[]): number {
  const r = reach(steps), ids = steps.map((s) => s.id), match = new Map<StepId, StepId>();
  const tryAt = (a: StepId, seen: Set<StepId>): boolean => {
    for (const b of r.get(a) ?? []) {
      if (seen.has(b)) continue;
      seen.add(b);
      if (!match.has(b) || tryAt(match.get(b)!, seen)) { match.set(b, a); return true; }
    }
    return false;
  };
  let n = 0;
  for (const a of ids) if (tryAt(a, new Set())) n++;
  return ids.length - n;
}

/** The O- rules (docs/ticket-workshop.md §3.4), on the plan's `agents`; checkPlan adds them to its own. `issue`: a Mission Control issue's plan, which runs on one branch. */
export function checkAgents(raw: unknown, steps: Pick<PlanStep, "id" | "depends_on">[], issue = false, max: number = PLAN_CAP): Finding[] {
  if (!isObj(raw)) return [err("O-SHAPE", "the agents aren't { cap, checks }")];
  if (typeof raw.cap !== "number" || !Array.isArray(raw.checks)) return [err("O-SHAPE", "the agents aren't { cap, checks }")];
  if (raw.why !== undefined && !isText(raw.why)) return [err("O-SHAPE", "the agents' why isn't text")];
  if (raw.runner !== undefined && !RUNNERS.includes(raw.runner as Orchestration["runner"])) return [err("O-SHAPE", `the agents' runner isn't ${RUNNERS.join(" or ")}`)];
  const out: Finding[] = [];
  raw.checks.forEach((c, n) => {
    const name = isObj(c) && isText(c.id) && c.id.trim() ? c.id : `check ${n + 1}`;
    if (!isObj(c)) return out.push(err("O-SHAPE", `${name} isn't an object`));
    for (const f of ["id", "brief"] as const) if (!isText(c[f])) out.push(err("O-SHAPE", `${name}'s ${f} isn't text`));
    for (const f of ["after", "before"] as const) if (c[f] !== undefined && !isText(c[f])) out.push(err("O-SHAPE", `${name}'s ${f} isn't text`));
    if ((c.after === undefined) === (c.before === undefined)) out.push(err("O-SHAPE", `${name} needs one place: after a step (or "end"), or before a step`));
    if (!isText(c.kind) || !CHECK_ROLE.test(c.kind)) out.push(err("O-SHAPE", `${name}'s kind isn't a role name: lowercase, hyphens for spaces (verify, review, security-review)`));
    if (!texts(c.criteria)) out.push(err("O-SHAPE", `${name}'s criteria isn't a list of text`));
    if (c.blocks !== undefined && typeof c.blocks !== "boolean") out.push(err("O-SHAPE", `${name}'s blocks isn't true or false`));
    if (c.by !== undefined && c.by !== "planner" && c.by !== "lannon") out.push(err("O-SHAPE", `${name}'s by isn't planner or lannon`));
  });
  if (out.length) return out;
  const checks = raw.checks as Check[];
  const fits = Number.isInteger(raw.cap) && raw.cap >= 1 && raw.cap <= max;
  if (!fits) out.push(err("O-CAP", `the cap is ${raw.cap}: Builders at once is ${max === PLAN_CAP ? "1, 2 or 3" : `1 to ${max}`}`));
  // One branch (a GitHub issue's plan): one Builder takes the steps in turn, and nothing else runs.
  const one = raw.runner === "one-branch" || issue;
  if (one && raw.cap !== 1 && fits) out.push(err("O-CAP", `the cap is ${raw.cap}, but a one-branch plan has one Builder: the cap is 1`));
  for (const c of one ? checks : []) out.push(c.after === END
    ? err("O-END", `${c.id} runs at the end, but a one-branch plan is one branch: its PR is the end, with no steps' branches to bring together`)
    : err("O-RUNNER", `${c.id} can't run: a one-branch plan has one Builder and no checks`));
  const ids = new Set<string>(), stepIds = new Set(steps.map((s) => s.id));
  for (const c of checks) {
    if (!CHECK_ID.test(c.id)) out.push(err("O-IDS", `${c.id} isn't a check id: name checks C1, C2, …`));
    if (ids.has(c.id)) out.push(err("O-IDS", `two checks are called ${c.id}`));
    ids.add(c.id);
    const at = checkStep(c) ?? undefined;
    if (c.before !== undefined && !stepIds.has(c.before)) out.push(err("O-BEFORE", `${c.id} runs before ${c.before}, which isn't a step`));
    if (c.after !== undefined && c.after !== END && !stepIds.has(c.after)) out.push(err("O-AT", `${c.id} runs after ${c.after}, which isn't a step`));
    if (c.kind === "integrate" && steps.length < 2) out.push(err("O-INTEGRATE", `${c.id} is an integration check, but the plan has one step: there's nothing to bring together`, at));
    if (!c.criteria.some((x) => x.trim())) out.push(err("O-CRITERIA", `${c.id} has no criteria: say what it passes on`, at));
    if (!c.brief.trim()) out.push(err("O-BRIEF", `${c.id} has no brief: say what it does`, at));
  }
  // The cap can never fill: only when the steps don't go round in a circle (D-ACYCLIC says that).
  const r = reach(steps);
  if (!one && ![...r].some(([id, to]) => to.has(id))) {
    const w = widest(steps), idle = (raw.cap as number) - w;
    if (idle > 0 && w > 0) out.push({ rule: "O-IDLE", level: "warn", text: `the cap is ${raw.cap}, but at most ${nth[w] ?? w} step${w === 1 ? "" : "s"} can run at once: ${idle === 1 ? "one Builder" : `${nth[idle]} Builders`} would never start` });
  }
  return out;
}

/** The orchestration as saved, once it passes: blocks defaults to true, by to the Planner. */
export const readAgents = (raw: Orchestration): Orchestration => ({
  runner: raw.runner ?? "steps", cap: raw.cap, ...(raw.why ? { why: raw.why } : {}),
  checks: raw.checks.map((c) => ({ id: c.id, kind: c.kind, ...(c.before !== undefined ? { before: c.before } : { after: c.after }), brief: c.brief.trim(), criteria: c.criteria.filter((x) => x.trim()), blocks: c.blocks ?? true, by: c.by ?? "planner" })),
});

// ── his edits, before he approves (§5) ──────────────────────────────────────────

export type Edit =
  | { op: "add-check"; check: Pick<Check, "kind" | "after" | "before" | "brief" | "criteria"> & { blocks?: boolean } }
  | { op: "check"; id: CheckId; kind?: Check["kind"]; after?: StepId | typeof END; before?: StepId; brief?: string; criteria?: string[]; blocks?: boolean }
  | { op: "remove-check"; id: CheckId }
  | { op: "cap"; cap: number }
  | { op: "depends"; step: StepId; depends_on: StepId[] };

/** The highest check number in use: new checks count up from it, so one removed in the same edit isn't reused. */
const topCheck = (cs: Pick<Check, "id">[]) => Math.max(0, ...cs.map((c) => Number(c.id.slice(1)) || 0));

/**
 * His edits on a plan, in order, as a new plan (the caller runs checkPlan on it and saves it as
 * r+1). An edit naming a check or a step that isn't there is skipped and said in `problems`; the
 * rest still apply. Nothing about revision or status changes here.
 */
export function applyEdits<P extends Pick<Plan, "steps" | "agents"> & { key?: string }>(p: P, edits: Edit[]): { plan: P; problems: string[] } {
  const o = agentsOf(p);
  let cap: number = o.cap;
  let checks = o.checks.map((c) => ({ ...c, criteria: [...c.criteria] }));
  let steps = p.steps.map((s) => ({ ...s, depends_on: [...s.depends_on] }));
  const problems: string[] = [];
  let top = topCheck(checks);
  for (const e of edits) {
    if (e.op === "add-check") checks.push({ id: `C${++top}`, kind: e.check.kind, ...(e.check.before !== undefined ? { before: e.check.before } : { after: e.check.after }), brief: e.check.brief, criteria: [...e.check.criteria], blocks: e.check.blocks ?? true, by: "lannon" });
    else if (e.op === "check") {
      const c = checks.find((x) => x.id === e.id);
      if (!c) { problems.push(`there's no check ${e.id} to change`); continue; }
      Object.assign(c, Object.fromEntries(Object.entries({ kind: e.kind, after: e.after, before: e.before, brief: e.brief, criteria: e.criteria, blocks: e.blocks }).filter(([, v]) => v !== undefined)));
      if (e.after !== undefined) delete c.before; else if (e.before !== undefined) delete c.after; // a check sits in one place
    } else if (e.op === "remove-check") {
      if (!checks.some((x) => x.id === e.id)) { problems.push(`there's no check ${e.id} to remove`); continue; }
      checks = checks.filter((x) => x.id !== e.id);
    } else if (e.op === "cap") cap = e.cap;
    else if (e.op === "depends") {
      if (!steps.some((s) => s.id === e.step)) { problems.push(`there's no step ${e.step} to change`); continue; }
      steps = steps.map((s) => (s.id === e.step ? { ...s, depends_on: [...new Set(e.depends_on)] } : s));
    }
  }
  return { plan: { ...p, steps, agents: { ...o, cap: cap as Orchestration["cap"], checks } }, problems };
}

/** His edits in a line, for the plan's change record and what the Planner hears. */
export function editWords(before: Pick<Plan, "steps" | "agents"> & { key?: string }, edits: Edit[]): string {
  const cap0 = agentsOf(before).cap;
  let top = topCheck(agentsOf(before).checks);
  const said: string[] = [];
  for (const e of edits) {
    if (e.op === "add-check") { const w = checkWord(e.check.kind); said.push(`added C${++top}, ${/^[aeiou]/.test(w) ? "an" : "a"} ${w} ${whereWord(e.check)}`); }
    else if (e.op === "check") said.push(`changed ${e.id}`);
    else if (e.op === "remove-check") said.push(`removed ${e.id}`);
    else if (e.op === "cap") said.push(`Builders at once ${cap0} → ${e.cap}`);
    else said.push(e.depends_on.length ? `${e.step} now waits on ${e.depends_on.join(", ")}` : `${e.step} now waits on nothing`);
  }
  return said.join("; ");
}

// ── the agent graph (§3.2) ──────────────────────────────────────────────────────

export type NodeKind = "lead" | "planner" | "lane" | "reviewer" | "check" | "you";
/** `at`: a check before its step, or at the end (its steps are then every step); absent, after its step. */
export type AgentNode = { id: string; kind: NodeKind; label: string; steps: StepId[]; at?: "before" | "end" };
export type AgentEdge = { from: string; to: string; label: string; back?: boolean };
export const laneId = (n: number) => `lane:${n}`;
export const checkNode = (id: CheckId) => `check:${id}`;

/**
 * The agents and their hand-offs. `lanes` says which Builder slot each step builds in (the
 * timeline's forecast, plan-time.ts); a step with none goes in the first lane. A lane is a slot,
 * not a seat: each step keeps its own Builder seat, as #174 runs it.
 */
export function agentGraph(p: Pick<Plan, "steps" | "agents" | "revision"> & { key?: string }, lanes: Record<StepId, number> = {}): { nodes: AgentNode[]; edges: AgentEdge[] } {
  const o = agentsOf(p), one = o.runner === "one-branch";
  const laneOf = (s: StepId) => Math.min(o.cap, Math.max(1, lanes[s] ?? 1));
  const nodes: AgentNode[] = [
    { id: "lead", kind: "lead", label: "Task lead", steps: [] },
    { id: "planner", kind: "planner", label: "Planner", steps: [] },
    ...Array.from({ length: o.cap }, (_, i) => ({ id: laneId(i + 1), kind: "lane" as const, label: `Builder ${i + 1}`, steps: p.steps.filter((s) => laneOf(s.id) === i + 1).map((s) => s.id) })),
    ...(one ? [] : [{ id: "reviewer", kind: "reviewer" as const, label: "Reviewer", steps: p.steps.map((s) => s.id) }]),
    // Its place shows in its word ("waits for S2's turn", "waits for every step") and its wires; the label stays short.
    ...o.checks.map((c): AgentNode => ({ id: checkNode(c.id), kind: "check", label: `${c.id} · ${checkWord(c.kind)}`,
      ...(c.before ? { steps: [c.before], at: "before" as const } : c.after === END ? { steps: p.steps.map((s) => s.id), at: "end" as const } : { steps: [c.after!] }) })),
    { id: "you", kind: "you", label: "You", steps: [] },
  ];
  const edges = new Map<string, AgentEdge>();
  const add = (e: AgentEdge) => { const k = `${e.from}>${e.to}`, had = edges.get(k); edges.set(k, had ? { ...had, label: [had.label, e.label].filter(Boolean).join(" · ") } : e); };
  add({ from: "lead", to: "planner", label: "kick-off payload" });
  add({ from: "planner", to: "lead", label: p.revision ? `plan r${p.revision}` : "the plan", back: true });
  for (let i = 1; i <= o.cap; i++) {
    add({ from: "lead", to: laneId(i), label: one ? "the steps, in turn" : "step brief" });
    if (one) continue;
    add({ from: laneId(i), to: "reviewer", label: "diff of the step" });
    add({ from: "reviewer", to: laneId(i), label: "changes", back: true });
  }
  let gate = false; // an end check that blocks stands between the Reviewer and you
  for (const c of o.checks) {
    const n = checkNode(c.id);
    if (c.before) {
      // Before a step: the task lead hands it the step's criteria; what it writes is what the step's Builder starts on.
      add({ from: "lead", to: n, label: `${c.before}'s criteria` });
      add({ from: n, to: laneId(laneOf(c.before)), label: c.blocks ? `passes: ${c.before} starts on it` : `for ${c.before}` });
    } else if (c.after === END) {
      // At the end: every step approved, then it runs on the top of the stack; a fail goes to the task lead (triage).
      add({ from: "reviewer", to: n, label: "every step approved" });
      add({ from: n, to: "lead", label: "fails: to triage", back: true });
      if (c.blocks) { gate = true; add({ from: n, to: "you", label: "passes: PR ready" }); }
    } else {
      const s0 = c.after!;
      add({ from: "reviewer", to: n, label: `approved ${s0}` });
      add({ from: n, to: laneId(laneOf(s0)), label: `fails: ${s0} back`, back: true });
      if (c.blocks) for (const s of p.steps.filter((x) => x.depends_on.includes(s0))) add({ from: n, to: laneId(laneOf(s.id)), label: `passes: ${s.id} may start` });
    }
  }
  if (one) add({ from: laneId(1), to: "you", label: "the PR, on your word" });
  else if (!gate) add({ from: "reviewer", to: "you", label: "PR ready" });
  return { nodes, edges: [...edges.values()] };
}

/**
 * The graph as the canvas draws it (gh#356): the template's, however big the plan. Only the task lead,
 * the Planner, the lanes, the Reviewer and You, and only the template's wires (kick-off payload, plan rN,
 * step brief, diff of the step, PR ready): no check, and no fail, pass or back wire. The checks are the
 * Reviewer box's words and the inspector's list.
 */
export function agentView(g: { nodes: AgentNode[]; edges: AgentEdge[] }): { nodes: AgentNode[]; edges: AgentEdge[] } {
  const isCheck = (id: string) => id.startsWith("check:");
  const edges = g.edges.filter((e) => !isCheck(e.from) && !isCheck(e.to) && (!e.back || e.from === "planner"));
  // An end check that blocks took the PR ready wire (agentGraph): on the canvas it's the Reviewer's again.
  const gated = g.nodes.some((n) => n.kind === "reviewer") && !edges.some((e) => e.to === "you");
  return { nodes: g.nodes.filter((n) => n.kind !== "check"), edges: gated ? [...edges, { from: "reviewer", to: "you", label: "PR ready" }] : edges };
}

export type AgentState = BoxState | "idle";
/** What a check has done so far on its step's approved head (piece 7 keeps it on the crew file). */
export type CheckRun = { state: "running" | "passed" | "failed" | "rerun"; at: string };

/** Every node's state and words, from the step boxes (stepState), the plan's status, the desk and the checks. */
export function agentStates(
  p: Pick<Plan, "status" | "revision" | "steps" | "agents">, boxes: Record<StepId, Box>, graph: { nodes: AgentNode[] },
  desk?: DeskView, checks: Record<CheckId, CheckRun> = {},
): Record<string, { state: AgentState; word: string }> {
  const st = (s: StepId) => boxes[s]?.state;
  const out: Record<string, { state: AgentState; word: string }> = {};
  for (const n of graph.nodes) {
    if (n.kind === "planner") out[n.id] = p.status === "approved" ? { state: "done", word: `r${p.revision} approved` } : p.status === "proposed" ? { state: "waiting", word: `r${p.revision} proposed · waits on you` } : { state: "building", word: p.status === "changes" ? `redrawing r${p.revision}` : "drawing the plan" };
    else if (n.kind === "lead") {
      const all = p.steps.map((s) => st(s.id));
      out[n.id] = all.includes("stuck") ? { state: "stuck", word: "a step is stuck: triage" } : all.some((x) => x === "building" || x === "in review") ? { state: "building", word: "steps at work" } : all.length && all.every((x) => x === "done") ? { state: "done", word: "every step merged" } : { state: "idle", word: p.status === "approved" ? "waiting on steps" : "waits on the plan" };
    } else if (n.kind === "lane") {
      const now = n.steps.find((s) => ["building", "in review", "stuck"].includes(st(s) ?? ""));
      const next = n.steps.find((s) => ["waiting", "ready"].includes(st(s) ?? ""));
      out[n.id] = now ? { state: st(now)!, word: `${now} · ${boxes[now].word.toLowerCase()}${next ? ` · next ${next}` : ""}` }
        : next ? { state: "waiting", word: `next ${next}` }
        : n.steps.length ? { state: "done", word: `${n.steps.join(", ")} done` } : { state: "idle", word: "no step for this slot" };
    } else if (n.kind === "reviewer") {
      const line = desk?.line.length ?? 0;
      out[n.id] = desk?.on ? { state: "in review", word: `reviewing ${desk.on}${line ? ` · ${line} in line` : ""}` } : { state: "idle", word: "idle" };
    } else if (n.kind === "check") {
      const id = n.id.slice("check:".length), r = checks[id], s0 = n.steps[0];
      const done = (s: StepId) => st(s) === "approved" || st(s) === "done";
      out[n.id] = r?.state === "running" ? { state: "building", word: n.at === "end" ? "running on the top of the stack" : `running ${n.at === "before" ? "for" : "on"} ${s0}` }
        : r?.state === "passed" ? { state: "done", word: "passed" }
        : r?.state === "failed" ? { state: "waiting", word: n.at === "end" ? "failed: to triage" : n.at === "before" ? `failed: ${s0} waits` : `failed: ${s0} back to its Builder` }
        : n.at === "end" ? (n.steps.length && n.steps.every(done) ? { state: "ready", word: "starts now" } : { state: "waiting", word: "waits for every step" })
        : n.at === "before" ? (st(s0) === "ready" ? { state: "ready", word: "starts now" } : st(s0) === "waiting" || !st(s0) ? { state: "waiting", word: `waits for ${s0}'s turn` } : { state: "done", word: `${s0} under way` })
        : done(s0) ? { state: "ready", word: "starts now" } : { state: "waiting", word: `waits for ${s0}` };
    } else {
      const prs = p.steps.filter((s) => st(s.id) === "approved" && boxes[s.id].pr).length;
      out[n.id] = prs ? { state: "waiting", word: `${prs} PR${prs === 1 ? "" : "s"} to merge` } : { state: "idle", word: "each merge is your word" };
    }
  }
  return out;
}

export type Focus = { kind: "step"; id: StepId } | { kind: "node"; id: string } | { kind: "row"; id: StepId | CheckId };
/** What lights with what he's hovering or has focused: steps (boxes), nodes, timeline rows (a step's id or a check's). */
export function linked(f: Focus | null, graph: { nodes: AgentNode[] }, boxes: Record<StepId, Box> = {}): { steps: StepId[]; nodes: string[]; rows: string[] } {
  if (!f) return { steps: [], nodes: [], rows: [] };
  const checks = graph.nodes.filter((n) => n.kind === "check");
  const lane = (s: StepId) => graph.nodes.find((n) => n.kind === "lane" && n.steps.includes(s))?.id;
  const ofStep = (s: StepId) => {
    const cs = checks.filter((c) => c.at !== "end" && c.steps[0] === s);
    const nodes = [lane(s), ...cs.map((c) => c.id), boxes[s]?.state === "in review" ? "reviewer" : undefined].filter((x): x is string => !!x);
    return { steps: [s], nodes, rows: [s, ...cs.map((c) => c.id.slice("check:".length))] };
  };
  const ofCheck = (nodeId: string) => { const c = checks.find((x) => x.id === nodeId)!; return { steps: c.steps, nodes: [nodeId, ...new Set(c.steps.map(lane))].filter((x): x is string => !!x), rows: [nodeId.slice("check:".length), ...c.steps] }; };
  if (f.kind === "step") return ofStep(f.id);
  if (f.kind === "row") return CHECK_ID.test(f.id) && checks.some((c) => c.id === checkNode(f.id)) ? ofCheck(checkNode(f.id)) : ofStep(f.id);
  const n = graph.nodes.find((x) => x.id === f.id);
  if (!n) return { steps: [], nodes: [], rows: [] };
  if (n.kind === "check") return ofCheck(n.id);
  if (n.kind === "lane") return { steps: n.steps, nodes: [n.id], rows: n.steps };
  if (n.kind === "reviewer") { const s = n.steps.filter((x) => boxes[x]?.state === "in review"); return { steps: s, nodes: [n.id], rows: s }; }
  if (n.kind === "you") { const s = Object.keys(boxes).filter((x) => boxes[x].state === "approved" && boxes[x].pr); return { steps: s, nodes: [n.id], rows: s }; }
  return { steps: [], nodes: [n.id], rows: [] };
}
