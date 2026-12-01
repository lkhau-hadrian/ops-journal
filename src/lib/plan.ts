// A big ticket's plan (gh#174, docs/plans-on-the-map.md): the steps the Planner proposes, each
// with what it changes, what it waits on and its criteria, and a design picture (parts, links,
// state machines). Lannon approves a revision before anything is built; then each step runs as
// its own one-item build loop (build-loop.ts) and the steps that don't wait on each other run
// side by side, up to a cap. Here are the rules only, pure and client-safe:
//
//   checkPlan   refuses a plan with a cycle, a depends_on that isn't a step, a step with no
//               criteria (Trailboss D-ACYCLIC, D-IDS), and the rest of the doc's §3.4
//   stepState   each step's box on the map, from its loop's item: one reader for every picture
//   nextSteps   which steps start now: everything they wait on done, critical path first, cap
//
// The step graph is drawn from depends_on and nothing else, so it can't disagree with the table
// (why Trailboss's P-DAG-SYNC has no counterpart here).
import type { Ask } from "./ask.ts";
import type { Evidence } from "./check-evidence.ts";
import type { Change } from "./blueprint.ts";
import type { Kickoff, KickoffBy } from "./kickoff.ts";
import { checkAgents, MASTER_CAP, readAgents, type Edit, type Orchestration } from "./plan-agents.ts";
export { agentsOf } from "./plan-agents.ts";
import { approved, type Item, type Loop } from "./build-loop.ts";
import { under } from "./criteria.ts";
import type { Quiet, Waiting } from "./quiet.ts";

export type StepId = string;
export const STEP_ID = /^S[1-9]\d*$/;
const JIRA_KEY = /^[A-Z][A-Z0-9]+-\d+$/;
/** BR-5: a step over this many lines is split before it starts. */
export const LOC_BUDGET = 600;
/** How many steps build at once, unless the plan's run says otherwise. */
export const DEFAULT_CAP = 3;
/** The bar (§2): a ticket with this many open sub-tasks or more starts with a Planner. */
export const BIG_AT = 3;

/** One of Mission Control's own GitHub issues as a plan's key (gh#191): gh#<n>. Never GH-<n> or MC-<n>, which are Jira-shaped and would be looked up in Jira. */
const ISSUE_REF = /^gh#([1-9]\d*)$/i;
export const isIssueKey = (key: string) => ISSUE_REF.test(key.trim());
/** A plan's key in its one form: gh#<n> for an issue (any case in), else the Jira key upper-cased. Its files are GH_<n>.json (plan-store.ts, crew.ts). */
export function planKeyOf(ref: string): string {
  const m = ISSUE_REF.exec(ref.trim());
  return m ? `gh#${m[1]}` : ref.trim().toUpperCase();
}
/** The issue number a plan key names, or null for a Jira key. */
export const issueOf = (key: string): number | null => { const m = ISSUE_REF.exec(key.trim()); return m ? Number(m[1]) : null; };
/** A big issue plans first (gh#220): its body has a "Build in pieces" heading, or it carries the `plan` label. */
export function bigIssue(body: string | null | undefined, labels: string[]): boolean {
  return labels.some((l) => l.trim().toLowerCase() === "plan") || /^\s{0,3}#{1,6}\s*build in pieces\b/im.test(body ?? "");
}

export type PlanStep = {
  id: StepId;
  title: string; // what it delivers, in words Lannon would use
  subtask: string | null; // its Jira sub-task, the first of `subtasks` when it has several; null until Approve creates it
  subtasks?: string[]; // a change set (gh#344): every sub-task its one PR carries, in order; absent = [subtask]
  why?: string; // why its sub-tasks belong in one PR: the part they change, the tests they share
  changes: string[]; // files or areas it changes
  depends_on: StepId[]; // the steps it waits on
  criteria: string[]; // each a command or check and the result expected
  do_not_touch?: string[];
  size: { est: "S" | "M" | "L"; loc?: number };
};

/** A step's sub-tasks: its change set's, else its one sub-task's, else none (an old plan reads the same). */
export const subsOf = (s: Pick<PlanStep, "subtask" | "subtasks">): string[] => (s.subtasks?.length ? s.subtasks : s.subtask ? [s.subtask] : []);

export const PART_KINDS = ["file", "module", "route", "ui", "store", "cli", "seat", "external"] as const;
export type Part = {
  id: string; label: string; kind: (typeof PART_KINDS)[number]; steps?: StepId[];
  builds_on?: string[]; // the epic's north-star parts it builds on (gh#327, northstar.ts checkNorth)
  propose?: StarAsk; // a north-star part it needs that isn't there: proposed to the PM, its steps wait on Lannon's word
};
/** A north-star part a plan's part asks for (gh#327): its id, box and links in the north star, and why the plan needs it. */
export type StarAsk = { id: string; label: string; kind: Part["kind"]; what: string; links: Link[]; why: string; container?: string }; // container: under C4 (gh#392), where it runs
export type Link = { from: string; to: string; label?: string }; // "reads", "writes", "calls", "draws"
export type Machine = { of: string; start: string; states: string[]; moves: { from: string; to: string; on: string }[] };
export type Design = { parts: Part[]; links: Link[]; machines: Machine[] };

export type Finding = { rule: string; level: "error" | "warn"; step?: StepId; text: string };

export type Plan = {
  key: string;
  revision: number;
  status: "drafting" | "proposed" | "changes" | "approved";
  written: string;
  summary: string;
  steps: PlanStep[];
  design: Design;
  questions: string[]; // ids of the #171 Asks raised for it (ask.ts); their answers are in the decision log
  approved: { at: string; revision: number; words: string; by?: "auto" } | null; // by "auto": his switch approved it (gh#345), words are autoWords
  changes: { at: string; revision: number; note: string; by?: "lannon-edit"; edits?: Edit[] }[]; // a Change, or his own edit (plan-agents.ts) saved as the next revision
  agents?: Orchestration; // who runs it (gh#193): Builders at once and the checks; absent = cap 3, no checks
  blueprint?: Change; // Mission Control's plans only: what it changes in the master blueprint (gh#261, blueprint.ts checkChange)
  kickoff?: Pick<Kickoff, "at" | "by" | "hash">; // the kick-off payload it was drawn from (~/.ops/plans/<KEY>.kickoff.json)
  warnings?: Finding[]; // what the check warned about on this revision: shown, never a refusal
  refused?: { at: string; findings: Finding[] };
  jira?: Record<string, { start: string; end: string; revision: number; at: string; how: "fields" | "line" }>; // the Target dates Approve wrote to each sub-task (gh#328), as the roadmap's `jira`
};

/** A plan before its first proposal: the Planner is reading and drawing. */
export const emptyPlan = (key: string, at: string): Plan => ({ key, revision: 0, status: "drafting", written: at, summary: "", steps: [], design: { parts: [], links: [], machines: [] }, questions: [], approved: null, changes: [] });

/** The Planner's seat: one per ticket, its read-only worktree, the window it's in and the conversation it resumes. */
export type PlannerSeat = { id: string; worktree: string; surface: string | null; session?: string; history: { at: string; what: string }[] };
export const plannerSeatId = (key: string) => `seat:${key}:planner`;

/** What the crew file keeps of a planned ticket (crew.ts `plan`): who put it on a plan, the Planner, its open question, and the clocks the beat keeps. */
export type PlanCrew = {
  since: string;
  because: string; // Lannon's words it started on
  planner?: PlannerSeat;
  ask?: Ask; // the Planner's open question (#171)
  quiet?: Quiet; // the Planner's stuck clock (quiet.ts)
  waiting?: Waiting; // what waits on Lannon: the plan's approval, or a must-ask question
  skipped?: { at: string; because: string }; // Lannon said this big ticket needs no plan: it goes on the loop
  steps?: Record<StepId, Loop>; // each started step's own one-item loop (plan-run.ts): branch agent/<key>-s<n>
  started?: Record<StepId, { at: string; revision: number; step: PlanStep }>; // what each step was when it started: a Change can't rewrite it (P-LAUNCHED)
  stuck?: Record<StepId, string>; // a step that couldn't start, or can't go on, and why
  /** When a due step was first held for want of the ticket's context file (ticket-context.ts, gh#291): said once, cleared once it's there. */
  noContext?: string;
  /** Why its first step waits at the floor (gh#397), as last told: one ticket at a time in its project. */
  floor?: string;
  /** A step's PR waits on another PR (pr-wait.ts, 1 Dec): until it merges, nobody opens this step's. */
  prWaits?: Record<StepId, import("./pr-wait.ts").PrWait>;
  /** Only these steps start (1 Dec, "B first"): a phase's steps on his word; running ones finish, the rest wait. */
  focus?: { steps: StepId[]; phases?: string[]; because: string; by: string; at: string };
  /** Parked on Lannon's word (gh#436): the scheduler and Auto start none of its steps until it's un-parked; running ones finish. */
  parked?: { at: string; because: string; by: string };
  /** Why its next steps wait, as last told: Lannon paused it until a jumped ticket merges (gh#422, jump.ts). */
  paused?: string;
  desk?: { on: StepId | null; since: string | null; line: { step: StepId; at: string; note?: string }[] }; // the one Reviewer: the step it's on, and the line (plan-desk.ts)
  /** What each stacked step is built on (plan-stack.ts): the commit its branch starts from, and each unmerged step under it at its approved head. */
  stacks?: Record<StepId, Stack>;
  /** Milliseconds each step waited in line for the one Reviewer, all rounds together (plan-desk.ts drain). */
  deskWaits?: Record<StepId, number>;
  /** Each check he added, run (gh#193 193-6, plan-check.ts): its seat, the head it judged, and its rounds. */
  checks?: Record<string, CheckCrew>;
  /** The kick-off it started from (gh#193 193-4): its hash, and the brief section every fresh Planner window carries (kickoff.ts kickoffSection). */
  kickoff?: { at: string; by: KickoffBy; hash: string; brief: string };
  /** An issue's steps (gh#221): one at a time, each once the step before it has merged; never in `steps`, which the Jira loops beat. */
  issue?: Record<StepId, IssueStep>;
  /** The Architecture section (gh#358, architecture-read.ts): made once the last change set merged, the PM it went to, the north star draft when a part changed shape, or why it failed. */
  architecture?: { at: string; revision: number; pm: string | null; draft?: string; failed?: string }; // failed: why it can't be made (no repo); the beat stops asking
  /** Kicked off from the build loop (gh#331): both beat while the Planner draws; on approve the loop's running item becomes its step (plan-run.ts adoptLoop).
   *  `tags`: each closed sub-task's kept work, where its change set starts. After adopting: `done`, the sub-tasks done on the loop; `left`, its items that weren't adopted, kept as the record. */
  fromLoop?: { at: string; branch: string; tags?: Record<string, string>; adopted?: string; done?: string[]; left?: Item[] };
  /** The north-star parts its plan asked for (gh#327): their steps wait until Lannon approves the version that has them. */
  north?: NorthHold;
};

/** A plan's asks of its epic's north star: each waits on the version proposed, or was refused with his words (the next revision redraws it). */
export type NorthHold = { epic: string; waits: { star: string; label: string; part: string; steps: StepId[]; version?: number; refused?: { at: string; words: string } }[] };
/** A held step's box word, on every picture. */
export const NORTH_WAITS = "waits on the north star";
/** The steps a north-star ask holds: nothing starts on a part the north star hasn't got. */
export const northHeld = (c: Pick<PlanCrew, "north"> | undefined): StepId[] => [...new Set((c?.north?.waits ?? []).flatMap((w) => w.steps))];

/** An issue's step at work (gh#221, plan-issue.ts): its own branch from origin/main in the issue's worktree, the Builder's window, its word that it's built, and its PR. */
export type IssueStep = { branch: string; worktree: string; at: string; base?: string; surface?: string | null; done?: { at: string; summary: string }; pr?: { number: number; url: string; merged?: string; closed?: boolean } };

/** A check's run: running on its step's approved head, or what it said of that head (pass holds for that head only); rerun starts it again. */
export type CheckCrew = {
  state: "running" | "passed" | "failed" | "rerun";
  head: string;
  at: string;
  seat: PlannerSeat;
  quiet?: Quiet;
  triage?: { at: string; pinged?: string };
  rounds: { verdict: "pass" | "fail"; at: string; head: string; notes: string; evidence?: Evidence[] }[]; // evidence per criterion (check-evidence.ts, gh#290)
};

/** A stacked step's base: `base` is the commit its own work sits on; `on` is each step under it, at the head the Reviewer approved. Empty `on` means main. */
export type Stack = { base: string; on: { step: StepId; head: string }[]; at: string; restacks?: { at: string; from: string; to: string; why: string; tag: string; same: boolean }[] };

/** What the check knows beyond the plan: the ticket's sub-tasks, the steps already started (as approved), and whether it's an issue's plan (no Jira sub-tasks).
 *  From the loop (gh#331, kickoff-loop.ts): `doneOnLoop`, sub-tasks done there (merged or Done in Jira), and `adopt`, the item running on it, with its PR and the PR's base. */
export type CheckCtx = { subtasks?: { key: string; open: boolean }[]; self?: string; started?: PlanStep[]; issue?: boolean; doneOnLoop?: string[]; adopt?: { key: string; pr?: number; base?: string }[]; /** A master plan (gh#460): its scope in words ("ENTAPPS-292's phases B, D"); `subtasks` are its tickets' sub-tasks, and its cap goes to MASTER_CAP. */ master?: string };

const err = (rule: string, text: string, step?: StepId): Finding => ({ rule, level: "error", text, ...(step ? { step } : {}) });
const warn = (rule: string, text: string, step?: StepId): Finding => ({ rule, level: "warn", text, ...(step ? { step } : {}) });
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const isText = (x: unknown): x is string => typeof x === "string";
const texts = (x: unknown) => Array.isArray(x) && x.every(isText);
const list = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

/** P-SHAPE: whether the JSON is a plan at all; the other rules only run on one that is. */
function shape(raw: unknown): Finding[] {
  if (!isObj(raw)) return [err("P-SHAPE", "the plan isn't a JSON object")];
  const out: Finding[] = [];
  if (!Array.isArray(raw.steps)) return [err("P-SHAPE", "the plan has no steps list")];
  raw.steps.forEach((s, n) => {
    const name = isObj(s) && isText(s.id) && s.id.trim() ? s.id : `step ${n + 1}`;
    if (!isObj(s)) return out.push(err("P-SHAPE", `${name} isn't an object`));
    if (!isText(s.id) || !s.id.trim()) out.push(err("P-SHAPE", `${name} has no id`));
    if (!isText(s.title) || !s.title.trim()) out.push(err("P-SHAPE", `${name} has no title`, name));
    for (const f of ["changes", "depends_on", "criteria"] as const) if (!texts(s[f])) out.push(err("P-SHAPE", `${name}'s ${f} isn't a list of text`, name));
    if (s.do_not_touch !== undefined && !texts(s.do_not_touch)) out.push(err("P-SHAPE", `${name}'s do_not_touch isn't a list of text`, name));
    if (s.subtask !== null && s.subtask !== undefined && !isText(s.subtask)) out.push(err("P-SHAPE", `${name}'s subtask isn't a Jira key or null`, name));
    if (s.subtasks !== undefined && !texts(s.subtasks)) out.push(err("P-SHAPE", `${name}'s subtasks isn't a list of Jira keys`, name));
    else if (isText(s.subtask) && Array.isArray(s.subtasks) && s.subtasks.length && s.subtasks[0].toUpperCase() !== s.subtask.toUpperCase()) out.push(err("P-SHAPE", `${name}'s subtask ${s.subtask} isn't the first of its subtasks: give subtasks alone`, name));
    if (s.why !== undefined && !isText(s.why)) out.push(err("P-SHAPE", `${name}'s why isn't text`, name));
    const z = s.size;
    if (!isObj(z) || !["S", "M", "L"].includes(z.est as string) || (z.loc !== undefined && (typeof z.loc !== "number" || z.loc < 0))) out.push(err("P-SHAPE", `${name}'s size isn't { est: "S" | "M" | "L", loc?: lines }`, name));
  });
  const d = raw.design;
  if (!isObj(d)) out.push(err("P-SHAPE", "the plan has no design (parts, links, machines)"));
  else {
    if (!Array.isArray(d.parts) || !d.parts.every((p) => isObj(p) && isText(p.id) && isText(p.label) && PART_KINDS.includes(p.kind as Part["kind"]) && (p.steps === undefined || texts(p.steps)))) out.push(err("P-SHAPE", `the design's parts aren't a list of { id, label, kind: ${PART_KINDS.join(" | ")}, steps? }`));
    if (!Array.isArray(d.links) || !d.links.every((l) => isObj(l) && isText(l.from) && isText(l.to) && (l.label === undefined || isText(l.label)))) out.push(err("P-SHAPE", "the design's links aren't a list of { from, to, label? }"));
    if (Array.isArray(d.parts)) for (const p of d.parts.filter(isObj)) {
      if (p.builds_on !== undefined && !texts(p.builds_on)) out.push(err("P-SHAPE", `the part ${p.id}'s builds_on isn't a list of north-star part ids`));
      const a = p.propose;
      if (a !== undefined && !(isObj(a) && isText(a.id) && /^[a-z][a-z0-9-]*$/.test(a.id) && isText(a.label) && PART_KINDS.includes(a.kind as Part["kind"]) && isText(a.what) && isText(a.why) && Array.isArray(a.links) && a.links.every((l) => isObj(l) && isText(l.from) && isText(l.to)) && (a.container === undefined || isText(a.container)))) out.push(err("P-SHAPE", `the part ${p.id}'s propose isn't { id: lower-case, label, kind, what, links: [{ from, to, label? }], why, container? }`));
    }
    if (d.machines !== undefined && (!Array.isArray(d.machines) || !d.machines.every((m) => isObj(m) && isText(m.of) && isText(m.start) && texts(m.states) && Array.isArray(m.moves) && m.moves.every((v) => isObj(v) && isText(v.from) && isText(v.to) && isText(v.on))))) out.push(err("P-SHAPE", "the design's machines aren't a list of { of, start, states, moves: { from, to, on } }"));
  }
  return out;
}

/** The first cycle in the steps' waits, as a path that ends where it starts (S2 → S4 → S2), or null. */
export function findCycle(steps: Pick<PlanStep, "id" | "depends_on">[]): StepId[] | null {
  const by = new Map(steps.map((s) => [s.id, s]));
  const state = new Map<StepId, "open" | "done">();
  const path: StepId[] = [];
  const visit = (id: StepId): StepId[] | null => {
    if (state.get(id) === "done") return null;
    if (state.get(id) === "open") return [...path.slice(path.indexOf(id)), id];
    state.set(id, "open"); path.push(id);
    for (const d of by.get(id)?.depends_on ?? []) if (by.has(d)) { const c = visit(d); if (c) return c; }
    path.pop(); state.set(id, "done");
    return null;
  };
  for (const s of steps) { const c = visit(s.id); if (c) return c.reverse(); } // reversed, so it reads in the order the work goes
  return null;
}

/** Whether `to` waits on `from`, directly or through other steps. */
export function waitsOn(steps: Pick<PlanStep, "id" | "depends_on">[], to: StepId, from: StepId): boolean {
  const by = new Map(steps.map((s) => [s.id, s.depends_on]));
  const seen = new Set<StepId>();
  const go = (id: StepId): boolean => (by.get(id) ?? []).some((d) => d === from || (!seen.has(d) && (seen.add(d), go(d))));
  return go(to);
}

const sameStep = (a: PlanStep, b: PlanStep) => JSON.stringify([a.title, subsOf(a), a.changes, a.depends_on, a.criteria, a.do_not_touch ?? []]) === JSON.stringify([b.title, subsOf(b), b.changes, b.depends_on, b.criteria, b.do_not_touch ?? []]);

/** Every finding on a proposed plan (docs/plans-on-the-map.md §3.4). Any error refuses it. */
export function checkPlan(raw: unknown, ctx: CheckCtx = {}): Finding[] {
  const bad = shape(raw);
  if (bad.length) return bad;
  const p = raw as Pick<Plan, "steps"> & { design: Partial<Design> };
  const steps = p.steps, out: Finding[] = [];
  const ids = new Set<StepId>();
  if (!steps.length) out.push(err("P-STEPS", "the plan has no steps"));
  for (const s of steps) {
    if (!STEP_ID.test(s.id)) out.push(err("P-IDS", `${s.id} isn't a step id: name steps S1, S2, …`, s.id));
    if (ids.has(s.id)) out.push(err("P-IDS", `two steps are called ${s.id}`, s.id));
    ids.add(s.id);
  }
  for (const s of steps) for (const d of s.depends_on) {
    if (d === s.id) out.push(err("D-ACYCLIC", `${s.id} waits on itself`, s.id));
    else if (!ids.has(d)) out.push(err("D-IDS", `${s.id} waits on ${d}, which isn't a step`, s.id));
  }
  const cycle = findCycle(steps.map((s) => ({ id: s.id, depends_on: s.depends_on.filter((d) => d !== s.id) })));
  if (cycle) out.push(err("D-ACYCLIC", `the steps go round in a circle: ${cycle.join(" → ")}`, cycle[0]));
  for (const s of steps) if (!s.criteria.some((c) => c.trim())) out.push(err("P-CRITERIA", `${s.id} has no acceptance criteria`, s.id));

  // Sub-tasks: each one the ticket's own, each in one step at most.
  const known = ctx.subtasks ? new Set(ctx.subtasks.map((x) => x.key.toUpperCase())) : null;
  const owner = new Map<string, StepId>();
  for (const s of steps) for (const sub of subsOf(s)) {
    // An issue's steps are its own, not Jira's: each one's subtask is null.
    if (ctx.issue) { out.push(err("P-SUBTASK", `${s.id} names ${sub}, but an issue's steps have no Jira sub-task: its subtask is null`, s.id)); continue; }
    const k = sub.toUpperCase();
    if (!JIRA_KEY.test(k)) out.push(err("P-SUBTASK", `${s.id}'s sub-task ${sub} isn't a Jira key`, s.id));
    // A ticket that is itself a sub-task (Jira can't nest them): each step carries the ticket's own key.
    else if (ctx.self && k === ctx.self.toUpperCase()) continue;
    else if (known && !known.has(k)) out.push(err("P-SUBTASK", `${s.id} names ${k}, which isn't one of ${ctx.master ? `the master plan's sub-tasks (${ctx.master})` : "this ticket's sub-tasks"}`, s.id));
    if (owner.get(k) === s.id) out.push(err("P-SUBTASK", `${s.id} lists ${k} twice`, s.id));
    else if (owner.has(k)) out.push(err("P-SUBTASK", `${owner.get(k)} and ${s.id} are both ${k}`, s.id));
    else owner.set(k, s.id);
  }

  // A master plan's step carries its tickets' sub-tasks: none would be made under the epic itself.
  if (ctx.master) for (const s of steps) if (!subsOf(s).length) out.push(err("P-SUBTASK", `${s.id} names no sub-task, but a master plan's steps carry its tickets' sub-tasks: name the ones it builds`, s.id));

  // From the loop (gh#331): a done sub-task gets no step; the running one is a change set of its own, first, waiting on nothing.
  const doneOnLoop = new Set((ctx.doneOnLoop ?? []).map((k) => k.toUpperCase()));
  for (const s of steps) for (const k of subsOf(s).map((x) => x.toUpperCase())) if (doneOnLoop.has(k)) out.push(err("P-ADOPT", `${k} is done on the loop: it's in no change set`, s.id));
  const adopting = new Set((ctx.adopt ?? []).map((a) => a.key.toUpperCase()));
  const adopted = (s: PlanStep) => subsOf(s).length === 1 && adopting.has(subsOf(s)[0].toUpperCase());
  for (const a of ctx.adopt ?? []) {
    const k = a.key.toUpperCase(), why = `${k} is running${a.pr ? ` on PR #${a.pr}` : " on the loop's branch"}: it must be a change set of its own, first`;
    const at = steps.findIndex((s) => subsOf(s).some((x) => x.toUpperCase() === k));
    const s = steps[at];
    if (!s) out.push(err("P-ADOPT", why));
    else if (subsOf(s).length > 1 || s.depends_on.length || steps.slice(0, at).some((x) => !adopted(x))) out.push(err("P-ADOPT", why, s.id));
    if (a.base && a.base !== "main") out.push(err("P-ADOPT", `${k}'s PR #${a.pr ?? "?"} is based on ${a.base}, not main: its step couldn't keep it`, s?.id));
  }

  // The design: every name it uses is drawn.
  const parts = p.design.parts ?? [], partIds = new Set<string>();
  for (const x of parts) {
    if (partIds.has(x.id)) out.push(err("P-DESIGN", `two parts are called ${x.id}`));
    partIds.add(x.id);
    for (const st of x.steps ?? []) if (!ids.has(st)) out.push(err("P-DESIGN", `the part ${x.id} names ${st}, which isn't a step`));
  }
  for (const l of p.design.links ?? []) for (const end of [l.from, l.to]) if (!partIds.has(end)) out.push(err("P-DESIGN", `the link ${l.from} → ${l.to} names ${end}, a part that isn't drawn`));
  for (const m of p.design.machines ?? []) {
    const states = new Set(m.states);
    if (!states.has(m.start)) out.push(err("P-DESIGN", `${m.of}'s machine starts at ${m.start}, which isn't one of its states`));
    for (const v of m.moves) for (const end of [v.from, v.to]) if (!states.has(end)) out.push(err("P-DESIGN", `${m.of}'s move ${v.from} → ${v.to} names ${end}, which isn't one of its states`));
  }

  // After approval: a step that has started can't be removed or rewritten (Trailboss's launched-edit rule).
  for (const was of ctx.started ?? []) {
    const now = steps.find((s) => s.id === was.id);
    if (!now) out.push(err("P-LAUNCHED", `${was.id} has started: a Change can't remove it`, was.id));
    else if (!sameStep(was, now)) out.push(err("P-LAUNCHED", `${was.id} has started: a Change can't rewrite it`, was.id));
  }

  // Warnings: shown and kept, never a refusal.
  if (!cycle) {
    for (let i = 0; i < steps.length; i++) for (let j = i + 1; j < steps.length; j++) {
      const a = steps[i], b = steps[j];
      if (waitsOn(steps, a.id, b.id) || waitsOn(steps, b.id, a.id)) continue;
      const shared = a.changes.filter((x) => b.changes.some((y) => under(x, y) || under(y, x)));
      if (shared.length) out.push(warn("P-OVERLAP", `${a.id} and ${b.id} both change ${list(shared)} but don't wait on each other: they'll conflict`, b.id));
    }
  }
  for (const s of steps) {
    // A change set (gh#344): several sub-tasks in one PR say why they belong together, and stay under the bar, or they split.
    const subs = subsOf(s), group = subs.length > 1 ? `${s.id} holds ${list(subs.map((x) => x.toUpperCase()))}` : null;
    if (group && !s.why?.trim()) out.push(warn("P-GROUP", `${group} with no why: say what part or tests they share, or give each its own step`, s.id));
    if (s.size.loc !== undefined && s.size.loc > LOC_BUDGET) out.push(group ? warn("P-GROUP", `${group} at ${s.size.loc} lines, over the ${LOC_BUDGET}-line bar: split the change set`, s.id) : warn("P-SIZE", `${s.id} is estimated at ${s.size.loc} lines, over the ${LOC_BUDGET}-line budget: split it`, s.id));
    else if (s.size.est === "L" && s.size.loc === undefined) out.push(group ? warn("P-GROUP", `${group}, estimated L with no line count: say how many, or split the change set`, s.id) : warn("P-SIZE", `${s.id} is estimated L with no line count: say how many, or split it`, s.id));
  }
  for (const x of ctx.subtasks ?? []) if (x.open && !owner.has(x.key.toUpperCase()) && !doneOnLoop.has(x.key.toUpperCase())) out.push(warn("P-SUBTASKS-LEFT", `${x.key} is in no step: it won't be built`));
  // Who runs it (gh#193): the O- rules, only when the Planner or Lannon gave an orchestration.
  if ((raw as { agents?: unknown }).agents !== undefined) out.push(...checkAgents((raw as { agents: unknown }).agents, steps, !!ctx.issue || isIssueKey((raw as { key?: string }).key ?? ""), ctx.master ? MASTER_CAP : undefined));
  return out;
}

/** The refusal Lannon and the Planner read: every error, one line each; null when the plan passes. */
export function refusal(findings: Finding[]): string | null {
  const errors = findings.filter((f) => f.level === "error");
  if (!errors.length) return null;
  return `the plan is refused (${errors.length} problem${errors.length === 1 ? "" : "s"}):\n${errors.map((f) => `- ${f.text}`).join("\n")}`;
}

/** The Planner's JSON as a plan, when it passes the check: lists it may leave out are filled in. */
export function readPlan(raw: unknown, ctx: CheckCtx = {}): { plan: Pick<Plan, "summary" | "steps" | "design" | "agents" | "blueprint"> | null; findings: Finding[] } {
  const findings = checkPlan(raw, ctx);
  if (refusal(findings)) return { plan: null, findings };
  const r = raw as { summary?: unknown; steps: PlanStep[]; design: Partial<Design>; agents?: Orchestration; blueprint?: Change };
  // A change set's first sub-task is its `subtask`, so every reader of one-sub-task plans still works; an old plan reads the same.
  const steps = r.steps.map(({ subtasks, why, ...s }) => {
    const subs = subsOf({ subtask: s.subtask, subtasks }).map((x) => x.toUpperCase());
    return { ...s, subtask: subs[0] ?? null, ...(subtasks?.length ? { subtasks: subs } : {}), ...(why?.trim() ? { why: why.trim() } : {}), do_not_touch: s.do_not_touch ?? [] };
  });
  return { plan: { summary: isText(r.summary) ? r.summary : "", steps, design: { parts: r.design.parts ?? [], links: r.design.links ?? [], machines: r.design.machines ?? [] }, agents: r.agents ? readAgents(r.agents) : undefined, blueprint: r.blueprint }, findings };
}

// ── running it: which steps start, and what each box shows ─────────────────────

/** The Reviewer as the boxes need it: the step it's on, and the steps waiting for it, oldest first. */
export type DeskView = { on: StepId | null; line: { step: StepId }[] };
/** A plan's run: a loop per step started so far, the Reviewer, and what's stuck that a loop can't say. */
export type PlanRun = {
  steps: Record<StepId, Loop>;
  desk?: DeskView;
  stuck?: Record<StepId, string>; // closed as blocked, or what it waits on won't merge cleanly
  checks?: Record<string, { state: string; head: string }>; // each check's run (plan-check.ts): what it said of which head
  north?: StepId[]; // steps on a north-star part Lannon hasn't approved yet (northHeld)
};

/**
 * What still holds a step back from what waits on it (gh#193 193-6): its blocking checks that haven't
 * passed on the head the Reviewer approved. A pass holds for that head only; a step merged, or closed
 * as already done, holds nothing back. A plan with no checks: nothing, as before.
 */
export function checksHolding(plan: Pick<Plan, "agents">, run: PlanRun, step: StepId, i: Item | undefined): string[] {
  const cs = (plan.agents?.checks ?? []).filter((c) => c.after === step && c.blocks);
  if (!cs.length || !i || i.state === "merged" || i.state === "closed") return [];
  const head = i.rounds.filter((r) => r.verdict === "approved").at(-1)?.head;
  return cs.filter((c) => { const r = run.checks?.[c.id]; return !(r?.state === "passed" && !!head && r.head === head); }).map((c) => c.id);
}

/** The step's one item: its sub-task, else the loop's only one. */
export const itemOf = (step: PlanStep, l: Loop | undefined): Item | undefined => l && (l.items.find((i) => !!step.subtask && i.key.toUpperCase() === step.subtask) ?? l.items[0]);

/** A PR closed on GitHub without merging: the work didn't land. */
const unlanded = (i: Item) => i.state === "closed" && !!i.pr && !i.pr.merged;

/** Done for the steps that wait on it (decided 25 Nov, Q1 (a)): approved by the Reviewer, its PR open or merged, or closed as already done. */
export function doneForDependents(i: Item | undefined): boolean {
  if (!i) return false;
  return approved(i) || i.state === "pr-open" || i.state === "merged" || (i.state === "closed" && !unlanded(i));
}

/** Holds a Builder slot (Q3 (a)): building, fixing, or in review and not yet approved. */
export const atWork = (i: Item | undefined) => !!i && (["building", "changes"].includes(i.state) || (i.state === "in review" && !approved(i)));

/** Why a step's loop can't go on, or null: told stuck by the quiet rule, at a dialog Lannon was pinged about, its PR closed unmerged, or the run says so. */
function stuckWhy(id: StepId, i: Item | undefined, run: PlanRun): string | null {
  if (run.stuck?.[id]) return run.stuck[id];
  if (!i) return null;
  if (unlanded(i)) return `its PR #${i.pr!.number} was closed without merging`;
  if (["merged", "closed", "pr-open"].includes(i.state) || approved(i)) return null;
  if (i.quiet?.stuck && i.quiet.stuck >= i.quiet.lastMove) return "nothing new for two hours, even after a nudge";
  const d = Object.values(i.dialog ?? {}).find((x) => x?.pinged);
  return d ? `stopped at a dialog: ${d.text.slice(0, 80)}` : null;
}

export type BoxState = "waiting" | "ready" | "building" | "in review" | "approved" | "done" | "stuck";
export type Box = { state: BoxState; word: string; pr?: number; line?: number; why?: string };

const nth = (n: number) => `${n}${n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th"}`;

/**
 * Every step's box: the one reading the map strip, the full plan, the chat card and the ticket page
 * all draw from. Before approval nothing is built, so a step is waiting (on its steps) or ready
 * (starts on approval); after, ready means it starts as soon as a Builder is free.
 */
export function stepState(plan: Pick<Plan, "steps"> & { status?: Plan["status"]; agents?: Plan["agents"] }, run: PlanRun = { steps: {} }, cap = DEFAULT_CAP, on: "approved" | "merged" = "approved"): Record<StepId, Box> {
  const items = new Map(plan.steps.map((s) => [s.id, itemOf(s, run.steps[s.id])]));
  const base = on === "merged" ? landed : doneForDependents;
  // Done for what waits on it: as before, and its blocking checks passed on its approved head (193-6).
  const doneOf = (d: StepId) => base(items.get(d)) && !checksHolding(plan, run, d, items.get(d)).length;
  const stuck = new Map(plan.steps.map((s) => [s.id, stuckWhy(s.id, items.get(s.id), run)]));
  const busy = plan.steps.filter((s) => atWork(items.get(s.id)) && !stuck.get(s.id)).length;
  const live = !plan.status || plan.status === "approved";
  const out: Record<StepId, Box> = {};
  for (const s of plan.steps) {
    const i = items.get(s.id);
    const why = stuck.get(s.id);
    if (why) { out[s.id] = { state: "stuck", word: "stuck", why, ...(i?.pr ? { pr: i.pr.number } : {}) }; continue; }
    if (!i && run.north?.includes(s.id)) { out[s.id] = { state: "waiting", word: NORTH_WAITS }; continue; }
    if (!i || i.state === "queued") {
      const open = s.depends_on.filter((d) => !doneOf(d) || !!stuck.get(d));
      const st = open.filter((d) => stuck.get(d));
      // Waiting only for a merge (approved, its PR not in yet): say so, so the box isn't read as stuck.
      const merge = on === "merged" && open.length && open.every((d) => doneForDependents(items.get(d)) && !stuck.get(d));
      // A step held only by a check is named by the check: "waits on S2, C1".
      const names = open.flatMap((d) => (base(items.get(d)) && !stuck.get(d) ? [...(merge ? [d] : []), ...checksHolding(plan, run, d, items.get(d))] : [d]));
      out[s.id] = open.length ? { state: "waiting", word: merge ? `waits for ${list(open)} to merge` : `waits on ${list([...new Set(names)])}${st.length ? ` (${list(st)} stuck)` : ""}` }
        : { state: "ready", word: !live ? "starts on approval" : busy < cap ? "ready · starting" : "ready · waits for a free Builder" };
      continue;
    }
    const pr = i.pr ? { pr: i.pr.number } : {};
    if (i.state === "merged") out[s.id] = { state: "done", word: `merged${i.pr ? ` #${i.pr.number}` : ""}`, ...pr };
    else if (i.state === "closed") out[s.id] = { state: "done", word: "closed: already done" };
    else if (i.state === "building") out[s.id] = { state: "building", word: "building" };
    else if (i.state === "changes") {
      const back = i.pr && !i.pr.merged && i.github?.length;
      out[s.id] = { state: "building", word: back ? `fixing · sent back on PR #${i.pr!.number}` : `fixing · round ${i.rounds.length + 1}`, ...pr };
    } else if (i.state === "in review" && !approved(i)) {
      const at = run.desk?.line.findIndex((x) => x.step === s.id) ?? -1;
      out[s.id] = run.desk?.on === s.id ? { state: "in review", word: "reviewing" }
        : at >= 0 ? { state: "in review", word: `in review · ${nth(at + 1)} in line`, line: at + 1 }
        : { state: "in review", word: "in review" };
    } else if (i.state === "pr-open") out[s.id] = { state: "approved", word: `PR #${i.pr?.number ?? "?"} open`, ...pr };
    else {
      // Approved, no PR yet: it opens against main once everything it's built on has merged (§4.4).
      const unmerged = s.depends_on.filter((d) => !landed(items.get(d)));
      out[s.id] = { state: "approved", word: unmerged.length ? `approved · PR opens after ${list(unmerged)} merge${unmerged.length === 1 ? "s" : ""}` : "approved · PR waits on Lannon's word" };
    }
  }
  return out;
}

/** The longest chain of steps still ahead of each step (it, then what waits on it), over steps not done: the critical path goes first. */
export function tailDepth(steps: Pick<PlanStep, "id" | "depends_on">[], done: (id: StepId) => boolean = () => false): Map<StepId, number> {
  const after = new Map<StepId, StepId[]>(steps.map((s) => [s.id, []]));
  for (const s of steps) for (const d of s.depends_on) after.get(d)?.push(s.id);
  const memo = new Map<StepId, number>();
  const go = (id: StepId, seen: Set<StepId>): number => {
    if (memo.has(id)) return memo.get(id)!;
    if (seen.has(id)) return 0; // the check refuses cycles; never loop on one
    seen.add(id);
    const n = (done(id) ? 0 : 1) + Math.max(0, ...after.get(id)!.map((k) => go(k, seen)));
    seen.delete(id);
    memo.set(id, n);
    return n;
  };
  for (const s of steps) go(s.id, new Set());
  return memo;
}

/**
 * Which steps start now. Only on an approved plan; a step starts once everything it waits on is
 * done for it (doneForDependents) and nothing of it is stuck, longest chain ahead first, then plan
 * order, while fewer than `cap` steps hold a Builder. `ready` is what waits for a slot.
 */
/** Whether a step's work is on main: merged, or closed as already done. Until stacking (piece 6), what a step waits on must be this. */
const landed = (i: Item | undefined) => !!i && (i.state === "merged" || (i.state === "closed" && !unlanded(i)));

/**
 * `on` is when a step counts as done for what waits on it: "approved" (the design, Q1 (a): the
 * Reviewer's approval, its dependents stacked on its branch) or "merged" (its work is on main, so a
 * dependent starts from main; the rule until stacking lands).
 */
export function nextSteps(plan: Pick<Plan, "steps" | "status"> & { agents?: Plan["agents"] }, run: PlanRun = { steps: {} }, cap = DEFAULT_CAP, on: "approved" | "merged" = "approved"): { start: StepId[]; ready: StepId[]; busy: number } {
  const items = new Map(plan.steps.map((s) => [s.id, itemOf(s, run.steps[s.id])]));
  const base = on === "merged" ? landed : doneForDependents;
  const doneOf = (d: StepId) => base(items.get(d)) && !checksHolding(plan, run, d, items.get(d)).length;
  const stuck = new Set(plan.steps.filter((s) => stuckWhy(s.id, items.get(s.id), run)).map((s) => s.id));
  const busy = plan.steps.filter((s) => atWork(items.get(s.id)) && !stuck.has(s.id)).length;
  if (plan.status !== "approved") return { start: [], ready: [], busy };
  const depth = tailDepth(plan.steps, doneOf);
  const order = new Map(plan.steps.map((s, n) => [s.id, n]));
  const ready = plan.steps
    .filter((s) => !run.steps[s.id] && !stuck.has(s.id) && !run.north?.includes(s.id) && s.depends_on.every((d) => doneOf(d) && !stuck.has(d)))
    .map((s) => s.id)
    .sort((a, b) => depth.get(b)! - depth.get(a)! || order.get(a)! - order.get(b)!);
  const n = Math.max(0, cap - busy);
  return { start: ready.slice(0, n), ready: ready.slice(n), busy };
}

// ── what the map carries: the plan in one small record per task lead ────────────

/** A planned ticket as the flow map draws it on the task lead's card, the Planner's leaf and its panel (no design: that's read when the plan is opened). */
export type PlanSummary = {
  key: string;
  revision: number;
  status: Plan["status"];
  written: string;
  summary: string;
  steps: (Pick<PlanStep, "id" | "title" | "subtask" | "subtasks" | "depends_on"> & { box: Box })[];
  warnings: number;
  refused: number; // errors on the Planner's last refused draft, 0 when none
  asking: boolean; // the Planner has a question open for Lannon
  approvedAt: string | null;
};

export function summarizePlan(p: Plan, run: PlanRun = { steps: {} }, asking = false, on: "approved" | "merged" = "approved"): PlanSummary {
  const boxes = stepState(p, run, p.agents?.cap ?? DEFAULT_CAP, on);
  return {
    key: p.key, revision: p.revision, status: p.status, written: p.written, summary: p.summary,
    steps: p.steps.map((s) => ({ id: s.id, title: s.title, subtask: s.subtask, ...(s.subtasks ? { subtasks: s.subtasks } : {}), depends_on: s.depends_on, box: boxes[s.id] })),
    warnings: p.warnings?.length ?? 0, refused: p.refused?.findings.length ?? 0, asking, approvedAt: p.approved?.at ?? null,
  };
}

/** The plan's state in a few words, for a card or a Needs-you line. */
export function planLine(p: Pick<PlanSummary, "revision" | "status" | "steps" | "asking"> & { key?: string }): string {
  const n = p.steps.length, ready = p.steps.filter((s) => !s.depends_on.length).length;
  const steps = `${n} step${n === 1 ? "" : "s"}`;
  // An issue's steps go one at a time, each once the step before it has merged (gh#221).
  if (p.key && isIssueKey(p.key) && p.status === "approved") {
    const by = (st: BoxState) => p.steps.filter((s) => s.box.state === st);
    const parts = [...by("building").map((s) => `${s.id} building`), by("approved").length && `${by("approved").map((s) => s.id).join(", ")} ready for your review`, `${by("done").length} of ${n} merged`, by("stuck").length && `${by("stuck").length} stuck`].filter(Boolean);
    return `plan r${p.revision} approved · ${parts.join(" · ")}`;
  }
  if (p.key && isIssueKey(p.key) && p.status === "proposed") return `plan r${p.revision} · ${steps}, one at a time · waits on you`;
  if (p.status === "approved") {
    const by = (st: BoxState) => p.steps.filter((s) => s.box.state === st).length;
    const parts = [by("building") && `${by("building")} building`, by("in review") && `${by("in review")} in review`, by("approved") + by("done") && `${by("approved") + by("done")} of ${n} approved`, by("stuck") && `${by("stuck")} stuck`].filter(Boolean);
    return `plan r${p.revision} approved · ${parts.length ? parts.join(" · ") : `${steps}, none started`}`;
  }
  if (p.status === "proposed") return `plan r${p.revision} · ${steps}, ${ready} at once · waits on you`;
  if (p.status === "changes") return `plan r${p.revision} · back with the Planner`;
  return p.asking ? "plan · the Planner asks you" : p.revision ? `plan · redrawing r${p.revision + 1}` : "plan · the Planner is drawing it";
}

/** Plan to verify (gh#193 §7, gh#207): a revision waits on his approval; after his own edit it's his r<n> to approve.
 *  Shown as the needs-you LED, never stored: it goes the moment the plan leaves proposed. */
export type Verify = { revision: number; since: string; words: string };
export function toVerify(p: Pick<Plan, "status" | "revision" | "written" | "changes"> | null): Verify | null {
  if (!p || p.status !== "proposed") return null;
  const mine = p.changes.at(-1)?.by === "lannon-edit" && p.changes.at(-1)!.revision === p.revision - 1;
  return { revision: p.revision, since: p.written, words: mine ? `Your r${p.revision} · approve to start` : "Plan to verify" };
}
