// The hot-file board (gh#259, 257-2): the few files every epic touches, and which ticket holds each
// now, so two plans never build on the same one at once. A started step that hasn't merged holds
// the hot files its `changes` name; that's read from the plans each time, never stored, so a hold
// can't go stale. What is stored, in ~/.ops/hot-files.json: the steps waiting on a held file (the
// Director is told why), and the Director's word to let one through anyway. Server only.
import fs from "node:fs";
import path from "node:path";
import { readJson, writeJson } from "./atomic.ts";
import { withLock } from "./lock.ts";
import { execFileSync } from "node:child_process";
import { OPS_HOME, getTicket, listProjects, now } from "./store.ts";
import { readCrew } from "./crew.ts";
import { planKeys, readPlanFile } from "./plan-store.ts";
import { isIssueKey, type Plan, type PlanCrew, type PlanStep, type StepId } from "./plan.ts";
import { readRebases, type RebaseHold } from "./rebase-board.ts";

/** The board's files when the blueprint can't be read: the three #259 named. */
export const HOT_FILES = ["v2/src/components/flow-map.tsx", "src/cli/ops.ts", "v2/src/components/docs-reader.tsx"] as const;
/** Where the board's list lives (gh#261): the blueprint's `board`, so changing it is a blueprint version. */
export const blueprintFile = () => process.env.OPS_BLUEPRINT ?? path.join(import.meta.dirname, "..", "..", "docs", "blueprint", "blueprint.json");
let cached: { key: string; files: readonly string[] } | null = null;
/** The files the board holds: the blueprint's `board`, read again when the file changes; else HOT_FILES. */
export function boardFiles(): readonly string[] {
  try {
    const f = blueprintFile(), key = `${f}@${fs.statSync(f).mtimeMs}`;
    if (cached?.key !== key) { const b = readJson<{ board?: unknown }>(f).board; cached = { key, files: Array.isArray(b) && b.length && b.every((f) => typeof f === "string") ? (b as string[]) : HOT_FILES }; }
    return cached.files;
  } catch { return HOT_FILES; }
}

export type Hold = { file: string; key: string; step: StepId; since: string };
export type Wait = { file: string; key: string; step: StepId; heldBy: { key: string; step: StepId }; since: string };
export type Grant = { file: string; key: string; step: StepId; because: string; by: string; at: string };
export type Board = { waits: Wait[]; grants: Grant[] };

export const boardFile = () => process.env.OPS_HOT_FILES ?? path.join(OPS_HOME, "hot-files.json");
export const readBoard = (): Board => { try { return { waits: [], grants: [], ...readJson<Partial<Board>>(boardFile()) }; } catch { return { waits: [], grants: [] }; } };
const change = <T>(fn: (b: Board) => T): T => withLock(boardFile(), () => { const b = readBoard(); const r = fn(b); fs.mkdirSync(path.dirname(boardFile()), { recursive: true }); writeJson(boardFile(), b); return r; });

/** The hot files a step's `changes` name ("files or areas it changes"): by the file's own name, whole (plan-ops.ts or ops.tsx aren't ops.ts). */
export const hotOf = (changes: string[]): string[] => boardFiles().filter((f) => { const re = new RegExp(`(^|[^\\w.-])${path.basename(f).replace(/\./g, "\\.")}($|[^\\w.-])`); return changes.some((c) => re.test(c)); });

/** A plan and its crew, as the board reads them. */
export type Planned = { key: string; plan: Pick<Plan, "steps">; crew: Pick<PlanCrew, "started" | "issue" | "steps"> | undefined };

/** Started and not yet merged (or closed): an issue's step by its PR, a Jira step by its loop. */
const live = (p: Planned, id: StepId) => {
  const r = p.crew?.issue?.[id];
  if (r) return r.pr?.merged === undefined && !r.pr?.closed;
  const items = p.crew?.steps?.[id]?.items ?? [];
  return !items.length || items.some((i) => i.state !== "merged" && i.state !== "closed");
};

/** Who holds each hot file now: every started, unmerged step whose changes name it. */
export function holdsOf(plans: Planned[]): Hold[] {
  const out: Hold[] = [];
  for (const p of plans) for (const [id, s] of Object.entries(p.crew?.started ?? {})) {
    if (!live(p, id)) continue;
    for (const file of hotOf(s.step.changes)) out.push({ file, key: p.key, step: id, since: s.at });
  }
  return out.sort((a, b) => a.since.localeCompare(b.since));
}

/** A rebase out with its Builder (rebase-board.ts, gh#415) holds the hot files that conflicted until it's pushed. `inRepo`: the board's repo is this one. */
export function rebaseHolds(held: RebaseHold[], inRepo: (repo: string) => boolean): Hold[] {
  const board = boardFiles();
  return held.filter((h) => inRepo(h.repo)).flatMap((h) => h.files.filter((f) => board.includes(f)).map((file) => ({ file, key: h.key, step: `${h.step ?? h.sub}'s rebase (PR #${h.pr})`, since: h.since })));
}

/** Why a step may not start now: a hot file it changes is held by another ticket, with no grant from the Director. Null: it may start. */
export function heldFor(key: string, s: Pick<PlanStep, "id" | "changes">, holds: Hold[], grants: Grant[]): { file: string; heldBy: Hold } | null {
  for (const file of hotOf(s.changes)) {
    const by = holds.find((h) => h.file === file && h.key !== key);
    if (by && !grants.some((g) => g.file === file && g.key === key && g.step === s.id)) return { file, heldBy: by };
  }
  return null;
}

/** The step's wait, as its box and the Director read it. */
export const waitLine = (file: string, by: Pick<Hold, "key" | "step">) => `waits on ${path.basename(file)}: ${by.key} ${by.step} holds it until its PR merges. The Director can let it through: ops hot grant ${path.basename(file)} <KEY> <step> --because "…"`;

/** Records a step waiting on a held file: new, true (the Director is told once); already waiting, false. */
export function noteWait(w: Omit<Wait, "since">, at = now()): boolean {
  return change((b) => {
    if (b.waits.some((x) => x.file === w.file && x.key === w.key && x.step === w.step)) return false;
    b.waits.push({ ...w, since: at });
    return true;
  });
}

/** Clears a step's waits once it has started (or its plan moved on). */
export function clearWaits(key: string, step?: StepId): number {
  return change((b) => { const n = b.waits.length; b.waits = b.waits.filter((x) => !(x.key === key && (step === undefined || x.step === step))); return n - b.waits.length; });
}

/** The Director's word: this step may start on this hot file though another ticket holds it. Its waits on that file go. */
export function grant(g: Omit<Grant, "at">, at = now()): Grant {
  const file = boardFiles().find((f) => f === g.file || path.basename(f) === g.file) ?? (() => { throw new Error(`${g.file} isn't a hot file: ${boardFiles().map((f) => path.basename(f)).join(", ")}`); })();
  if (!g.because.trim()) throw new Error("the Director's word: pass --because \"<why both may build on it at once>\"");
  return change((b) => {
    const x: Grant = { ...g, file, at };
    b.grants = [...b.grants.filter((y) => !(y.file === file && y.key === g.key && y.step === g.step)), x];
    b.waits = b.waits.filter((y) => !(y.file === file && y.key === g.key && y.step === g.step));
    return x;
  });
}

/**
 * The runners' check (plan-run.ts and plan-issue.ts `io.hot`): null when the step may start; else
 * why it waits, noted on the board and told to the Director once (`tell`), never as stuck.
 */
export function hotGate(key: string, plans: () => Planned[], tell: (w: Wait, why: string) => void, rebasing: () => Hold[] = () => []): (s: PlanStep) => { why: string; fresh: boolean } | null {
  return (s) => {
    const h = heldFor(key, s, [...holdsOf(plans()), ...rebasing()], readBoard().grants);
    if (!h) { if (readBoard().waits.some((w) => w.key === key && w.step === s.id)) clearWaits(key, s.id); return null; }
    const why = waitLine(h.file, h.heldBy), w = { file: h.file, key, step: s.id, heldBy: { key: h.heldBy.key, step: h.heldBy.step } };
    const fresh = noteWait(w);
    if (fresh) tell({ ...w, since: now() }, why);
    return { why, fresh };
  };
}

// ---- the plans it reads: Mission Control's own -----------------------------------------------

const top = (dir: string) => { try { return fs.realpathSync(execFileSync("git", ["-C", dir, "rev-parse", "--show-toplevel"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000 }).trim()); } catch { return null; } };
/** A plan in Mission Control's repo `home`: one of its issues, or a ticket whose project is this repo. */
export function inMc(key: string, home: string): boolean {
  if (isIssueKey(key)) return true;
  const t = getTicket(key), repo = t?.project_id ? listProjects().find((x) => x.id === t.project_id)?.repo : null;
  return !!repo && fs.existsSync(repo) && top(repo) !== null && top(repo) === top(home);
}
/** The rebases out with their Builders in Mission Control's repo `home`, as hot-file holds. */
export const mcRebaseHolds = (home: string): Hold[] => { const t = top(home); return t ? rebaseHolds(readRebases(), (r) => fs.existsSync(r) && top(r) === t) : []; };
/** Every plan in Mission Control's repo, with its crew. */
export const mcPlans = (home: string): Planned[] =>
  planKeys().map((k) => k.replace(/^GH_(\d+)$/, "gh#$1")).filter((k) => inMc(k, home)).flatMap((k) => { const p = readPlanFile(k); return p ? [{ key: k, plan: p, crew: readCrew(k).plan }] : []; });
