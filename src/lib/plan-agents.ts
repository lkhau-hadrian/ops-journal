// Who runs a plan (gh#193, docs/ticket-workshop.md §3, §5): the orchestration the Planner proposes
// beside the steps and the design, and the edits Lannon makes to it before he approves. Most of
// who works is fixed by how #174 runs (one task lead, one Planner, one shared Reviewer, a Builder
// seat per step); a plan carries only what can vary: how many Builders at once, and the checks.
//
//   checkAgents  refuses an orchestration with a cap outside 1–3, a check after no step, a check
//                with no criteria or no brief (the O- rules); warns when the cap can never fill
//   applyEdits   his edits (add, change, remove a check; the cap; a step's dependencies), pure:
//                the result goes through checkPlan like any proposal, and is saved as r+1
//   agentGraph   the nodes and who hands what to whom, drawn from the plan: edges aren't stored,
//                so the picture can't disagree with what runs (as the step graph is drawn from depends_on)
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
};
/** A role in words: "verifier", "second reviewer", or the name itself ("security review"). */
export const checkWord = (kind: string) => CHECK_KINDS[kind]?.word ?? kind.replace(/-/g, " ");
export const CAPS = [1, 2, 3] as const;
export const RUNNERS = ["steps", "one-branch"] as const;

/** A seat he or the Planner adds: it runs once `after` is approved by the Reviewer, on that approved head. */
export type Check = {
  id: CheckId;
  kind: string; // its role: verify, review, or any other (CHECK_ROLE); its brief says what it does
  after: StepId;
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
export function checkAgents(raw: unknown, steps: Pick<PlanStep, "id" | "depends_on">[], issue = false): Finding[] {
  if (!isObj(raw)) return [err("O-SHAPE", "the agents aren't { cap, checks }")];
  if (typeof raw.cap !== "number" || !Array.isArray(raw.checks)) return [err("O-SHAPE", "the agents aren't { cap, checks }")];
  if (raw.why !== undefined && !isText(raw.why)) return [err("O-SHAPE", "the agents' why isn't text")];
  if (raw.runner !== undefined && !RUNNERS.includes(raw.runner as Orchestration["runner"])) return [err("O-SHAPE", `the agents' runner isn't ${RUNNERS.join(" or ")}`)];
  const out: Finding[] = [];
  raw.checks.forEach((c, n) => {
    const name = isObj(c) && isText(c.id) && c.id.trim() ? c.id : `check ${n + 1}`;
    if (!isObj(c)) return out.push(err("O-SHAPE", `${name} isn't an object`));
    for (const f of ["id", "after", "brief"] as const) if (!isText(c[f])) out.push(err("O-SHAPE", `${name}'s ${f} isn't text`));
    if (!isText(c.kind) || !CHECK_ROLE.test(c.kind)) out.push(err("O-SHAPE", `${name}'s kind isn't a role name: lowercase, hyphens for spaces (verify, review, security-review)`));
    if (!texts(c.criteria)) out.push(err("O-SHAPE", `${name}'s criteria isn't a list of text`));
    if (c.blocks !== undefined && typeof c.blocks !== "boolean") out.push(err("O-SHAPE", `${name}'s blocks isn't true or false`));
    if (c.by !== undefined && c.by !== "planner" && c.by !== "lannon") out.push(err("O-SHAPE", `${name}'s by isn't planner or lannon`));
  });
  if (out.length) return out;
  const checks = raw.checks as Check[];
  if (!(CAPS as readonly number[]).includes(raw.cap)) out.push(err("O-CAP", `the cap is ${raw.cap}: Builders at once is 1, 2 or 3`));
  // One branch (a GitHub issue's plan): one Builder takes the steps in turn, and nothing else runs.
  const one = raw.runner === "one-branch" || issue;
  if (one && raw.cap !== 1 && (CAPS as readonly number[]).includes(raw.cap)) out.push(err("O-CAP", `the cap is ${raw.cap}, but a one-branch plan has one Builder: the cap is 1`));
  if (one) for (const c of checks) out.push(err("O-RUNNER", `${c.id} can't run: a one-branch plan has one Builder and no checks`));
  const ids = new Set<string>(), stepIds = new Set(steps.map((s) => s.id));
  for (const c of checks) {
    if (!CHECK_ID.test(c.id)) out.push(err("O-IDS", `${c.id} isn't a check id: name checks C1, C2, …`));
    if (ids.has(c.id)) out.push(err("O-IDS", `two checks are called ${c.id}`));
    ids.add(c.id);
    if (!stepIds.has(c.after)) out.push(err("O-AT", `${c.id} runs after ${c.after}, which isn't a step`));
    if (!c.criteria.some((x) => x.trim())) out.push(err("O-CRITERIA", `${c.id} has no criteria: say what it passes on`, c.after));
    if (!c.brief.trim()) out.push(err("O-BRIEF", `${c.id} has no brief: say what it does`, c.after));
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
  checks: raw.checks.map((c) => ({ id: c.id, kind: c.kind, after: c.after, brief: c.brief.trim(), criteria: c.criteria.filter((x) => x.trim()), blocks: c.blocks ?? true, by: c.by ?? "planner" })),
});

// ── his edits, before he approves (§5) ──────────────────────────────────────────

export type Edit =
  | { op: "add-check"; check: Pick<Check, "kind" | "after" | "brief" | "criteria"> & { blocks?: boolean } }
  | { op: "check"; id: CheckId; kind?: Check["kind"]; after?: StepId; brief?: string; criteria?: string[]; blocks?: boolean }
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
    if (e.op === "add-check") checks.push({ id: `C${++top}`, kind: e.check.kind, after: e.check.after, brief: e.check.brief, criteria: [...e.check.criteria], blocks: e.check.blocks ?? true, by: "lannon" });
    else if (e.op === "check") {
      const c = checks.find((x) => x.id === e.id);
      if (!c) { problems.push(`there's no check ${e.id} to change`); continue; }
      Object.assign(c, Object.fromEntries(Object.entries({ kind: e.kind, after: e.after, brief: e.brief, criteria: e.criteria, blocks: e.blocks }).filter(([, v]) => v !== undefined)));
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
    if (e.op === "add-check") said.push(`added C${++top}, a ${checkWord(e.check.kind)} after ${e.check.after}`);
    else if (e.op === "check") said.push(`changed ${e.id}`);
    else if (e.op === "remove-check") said.push(`removed ${e.id}`);
    else if (e.op === "cap") said.push(`Builders at once ${cap0} → ${e.cap}`);
    else said.push(e.depends_on.length ? `${e.step} now waits on ${e.depends_on.join(", ")}` : `${e.step} now waits on nothing`);
  }
  return said.join("; ");
}

// ── the agent graph (§3.2) ──────────────────────────────────────────────────────

export type NodeKind = "lead" | "planner" | "lane" | "reviewer" | "check" | "you";
export type AgentNode = { id: string; kind: NodeKind; label: string; steps: StepId[] };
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
    ...o.checks.map((c) => ({ id: checkNode(c.id), kind: "check" as const, label: `${c.id} · ${checkWord(c.kind)}`, steps: [c.after] })),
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
  for (const c of o.checks) {
    add({ from: "reviewer", to: checkNode(c.id), label: `approved ${c.after}` });
    add({ from: checkNode(c.id), to: laneId(laneOf(c.after)), label: `fails: ${c.after} back`, back: true });
    if (c.blocks) for (const s of p.steps.filter((x) => x.depends_on.includes(c.after))) add({ from: checkNode(c.id), to: laneId(laneOf(s.id)), label: `passes: ${s.id} may start` });
  }
  add(one ? { from: laneId(1), to: "you", label: "the PR, on your word" } : { from: "reviewer", to: "you", label: "PR ready" });
  return { nodes, edges: [...edges.values()] };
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
      const id = n.id.slice("check:".length), r = checks[id], after = n.steps[0];
      out[n.id] = r?.state === "running" ? { state: "building", word: `running on ${after}` } : r?.state === "passed" ? { state: "done", word: "passed" } : r?.state === "failed" ? { state: "waiting", word: `failed: ${after} back to its Builder` }
        : st(after) === "approved" || st(after) === "done" ? { state: "ready", word: "starts now" } : { state: "waiting", word: `waits for ${after}` };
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
    const cs = checks.filter((c) => c.steps[0] === s);
    const nodes = [lane(s), ...cs.map((c) => c.id), boxes[s]?.state === "in review" ? "reviewer" : undefined].filter((x): x is string => !!x);
    return { steps: [s], nodes, rows: [s, ...cs.map((c) => c.id.slice("check:".length))] };
  };
  const ofCheck = (nodeId: string) => { const c = checks.find((x) => x.id === nodeId)!, s = c.steps[0]; return { steps: [s], nodes: [nodeId, lane(s)].filter((x): x is string => !!x), rows: [nodeId.slice("check:".length), s] }; };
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
