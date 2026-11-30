// The Architecture section's facts (gh#358), read when a plan's last change set merges: each step's
// PR and the commit it merged as (gh), each merge commit's files and lines against its first parent
// (git diff --numstat, --name-status), and the in-repo imports of the parts' files and the touched
// files at the commit before the first merge and at the last (git cat-file). The report is saved as
// ~/.ops/plans/<KEY>.architecture.json for the write-ups, posted to the epic's PM, and where a part
// changed shape the north star's next version is drafted as ~/.ops/drafts/<EPIC>/northstar.<KEY>.json.
// The north star itself is never written here: the PM proposes the draft and Lannon approves it.
// Server only (ops.ts, the heartbeat through `ops architecture`).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { readJson, writeJson } from "./atomic.ts";
import { architectureOf, archText, codeFile, ownerOfStar, starDraft, type ArchReport, type FileChange, type Imports, type MergedSet } from "./architecture.ts";
import { FOLDERS, type Blueprint } from "./blueprint.ts";
import { importsOf } from "./blueprint-read.ts";
import type { Loop } from "./build-loop.ts";
import { log } from "./crew.ts";
import { starOfBlueprint, type NorthStar } from "./northstar.ts";
import { isIssueKey, issueOf, type Plan } from "./plan.ts";
import type { Planned } from "./plan-cli.ts";
import { issueRun } from "./plan-issue.ts";
import { OPS_HOME } from "./store.ts";

export class Refused extends Error {}
/** A refusal no later beat can fix: the repo is gone from the machine, or the plan names none. With send, it's recorded once and the beat stops asking. */
export class Failed extends Refused {}
const refuse = (why: string): never => { throw new Refused(why); };

const safe = (key: string) => key.toUpperCase().replace(/[^A-Z0-9_-]/g, "_");
export const architectureFile = (key: string) => path.join(OPS_HOME, "plans", `${safe(key)}.architecture.json`);
/** The draft beside the PM's own (roadmap-store.ts northStarDraftFile), named for the ticket so it never overwrites the PM's. */
export const archDraftFile = (epic: string, key: string) => path.join(OPS_HOME, "drafts", safe(epic), `northstar.${safe(key)}.json`);

export function readArchitecture(key: string): ArchReport | null {
  try { return readJson<ArchReport>(architectureFile(key)); } catch { return null; }
}
/** Every saved report under one epic, newest first: the PM's write-up line per finished ticket. */
export function architecturesOf(epic: string): ArchReport[] {
  const dir = path.join(OPS_HOME, "plans");
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith(".architecture.json")).flatMap((f) => { try { return [readJson<ArchReport>(path.join(dir, f))]; } catch { return []; } })
    .filter((r) => r.epic?.toUpperCase() === epic.toUpperCase()).sort((a, b) => b.at.localeCompare(a.at));
}

// ---- which change sets merged ------------------------------------------------------------------

export type SetState = { step: string; title: string; state: "merged" | "done" | "open"; pr?: { number: number; url: string }; repo?: string };

/** Each step of the plan as its change set stands: merged with its PR, closed as already done, or still open. */
export function changeSetsOf(c: Planned, p: Plan): SetState[] {
  const steps: Record<string, Loop> = isIssueKey(c.key) ? issueRun(p, c.plan).steps : c.plan.steps ?? {};
  return p.steps.map((s) => {
    const l = steps[s.id], i = l?.items[0], repo = isIssueKey(c.key) ? c.plan.issue?.[s.id]?.worktree : l?.repo;
    const state = i?.state === "merged" && i.pr ? "merged" : i && (i.state === "merged" || (i.state === "closed" && !i.pr)) ? "done" : "open";
    return { step: s.id, title: s.title, state, ...(i?.pr && state === "merged" ? { pr: { number: i.pr.number, url: i.pr.url } } : {}), ...(repo ? { repo } : {}) };
  });
}

/** True once every change set has left: merged, or closed as already done, and at least one merged. */
export const allMerged = (c: Planned, p: Plan) => { const s = changeSetsOf(c, p); return p.status === "approved" && s.length > 0 && s.every((x) => x.state !== "open") && s.some((x) => x.state === "merged"); };
/** The beat asks for the report: every change set merged, and none made or recorded as failed yet (a gh or network refusal records nothing, so it's asked again). */
export const architectureDue = (c: Planned, p: Plan) => !c.plan.architecture && allMerged(c, p);

// ---- git -----------------------------------------------------------------------------------------

const git = (repo: string, args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8", maxBuffer: 256 << 20, stdio: ["ignore", "pipe", "ignore"] });

/** A merge commit's files against its first parent: added, removed or modified, with lines; a rename is the old path removed and the new one added. */
export function filesOf(repo: string, sha: string): FileChange[] {
  const num = git(repo, ["diff", "--numstat", "-M", "-z", `${sha}^1`, sha]).split("\0"), kind = git(repo, ["diff", "--name-status", "-M", "-z", `${sha}^1`, sha]).split("\0");
  const lines = new Map<string, { add: number; del: number }>();
  for (let i = 0; i < num.length; i++) {
    const m = /^(-|\d+)\t(-|\d+)\t(.*)$/.exec(num[i]);
    if (!m) continue;
    const at = { add: m[1] === "-" ? 0 : Number(m[1]), del: m[2] === "-" ? 0 : Number(m[2]) };
    if (m[3]) lines.set(m[3], at);
    else { lines.set(num[i + 2], at); i += 2; } // a rename: old\0new follow
  }
  const out: FileChange[] = [];
  for (let i = 0; i < kind.length; i++) {
    const k = kind[i];
    if (!k) continue;
    if (/^[RC]\d*$/.test(k)) {
      const from = kind[i + 1], to = kind[i + 2];
      i += 2;
      if (k[0] === "R") out.push({ path: from, change: "removed", add: 0, del: 0 });
      out.push({ path: to, change: "added", ...(lines.get(to) ?? { add: 0, del: 0 }), from });
      continue;
    }
    const p = kind[++i];
    out.push({ path: p, change: k[0] === "A" ? "added" : k[0] === "D" ? "removed" : "modified", ...(lines.get(p) ?? { add: 0, del: 0 }) });
  }
  return out;
}

/** Many files' contents at one commit, through one git cat-file --batch: a missing file is left out. */
export function contentsAt(repo: string, sha: string, files: string[]): Map<string, string> {
  const out = new Map<string, string>();
  if (!files.length) return out;
  // Bytes, not a string: cat-file's sizes count bytes.
  const buf = execFileSync("git", ["cat-file", "--batch"], { cwd: repo, input: files.map((f) => `${sha}:${f}`).join("\n") + "\n", maxBuffer: 512 << 20, stdio: ["pipe", "pipe", "ignore"] });
  let at = 0;
  for (const f of files) {
    const nl = buf.indexOf(10, at), m = /^\S+ (\S+) (\d+)$/.exec(buf.subarray(at, nl).toString("utf8"));
    at = nl + 1;
    if (!m) continue; // "<spec> missing"
    const size = Number(m[2]);
    if (m[1] === "blob") out.set(f, buf.subarray(at, at + size).toString("utf8"));
    at += size + 1;
  }
  return out;
}

/** A Go file's in-repo imports: a package path under one of the repo's go.mod modules, as every file of that package (each may sit in another part). */
export function goImportsOf(src: string, files: string[], modules: { dir: string; path: string }[]): string[] {
  const specs = [...src.matchAll(/^\s*import\s+(?:[\w.]+\s+)?"([^"]+)"/gm), ...[...src.matchAll(/^\s*import\s*\(([\s\S]*?)\)/gm)].flatMap((b) => [...b[1].matchAll(/"([^"]+)"/g)])].map((m) => m[1]);
  const out = new Set<string>();
  for (const s of specs) {
    const mod = modules.filter((m) => s === m.path || s.startsWith(`${m.path}/`)).sort((a, b) => b.path.length - a.path.length)[0];
    if (!mod) continue;
    const dir = path.posix.join(mod.dir, s.slice(mod.path.length + 1));
    for (const f of files) if (!f.endsWith("_test.go") && path.posix.dirname(f) === dir) out.add(f);
  }
  return [...out];
}

/** The imports of `which` files at a commit: TS and JS through blueprint-read.ts's importsOf, Go through its go.mod modules. */
export function importsAt(repo: string, sha: string, which: (all: string[]) => string[]): Imports {
  const all = git(repo, ["ls-tree", "-r", "--name-only", sha]).split("\n").filter(Boolean), set = new Set(all);
  const mods = all.filter((f) => path.posix.basename(f) === "go.mod");
  const modText = contentsAt(repo, sha, mods), modules = mods.flatMap((f) => { const m = /^module\s+(\S+)/m.exec(modText.get(f) ?? ""); return m ? [{ dir: path.posix.dirname(f) === "." ? "" : path.posix.dirname(f), path: m[1] }] : []; });
  const goFiles = all.filter((f) => f.endsWith(".go"));
  const read = which(all).filter((f) => /\.(tsx?|jsx?|mjs|go)$/.test(f));
  const src = contentsAt(repo, sha, read), out: Imports = {};
  for (const [f, s] of src) out[f] = f.endsWith(".go") ? goImportsOf(s, goFiles, modules) : importsOf(f, s, set);
  return out;
}

// ---- the world, and the one run ---------------------------------------------------------------------

export type GhMerge = { number: number; url: string; title: string; mergedAt: string; sha: string };
export type ArchIo = {
  now: () => string;
  plan: (key: string) => Plan | null;
  crew: (key: string) => Planned;
  saveCrew: (c: Planned) => void;
  /** The repo's GitHub slug (owner/name), and a merged PR's merge commit from gh. */
  slug: (repo: string) => string;
  merge: (slug: string, n: number) => GhMerge | null;
  /** The ticket's epic: a Jira ticket's from its kick-off, an issue's parent from gh. */
  epic: (key: string) => string | null;
  /** The approved north star (northstar-store.ts readNorthStar). A gh#N epic's is read from the blueprint at the head commit. */
  northStar: (epic: string) => NorthStar | null;
  save: (r: ArchReport) => void;
  draft: (epic: string, key: string, draft: Record<string, unknown>) => string;
  tellPm: (epic: string, text: string, key: string) => boolean;
  /** Mission Control's own checkout, for a gh#N plan whose worktree has gone. */
  home?: string;
};

export type ArchRun = { report: ArchReport; draft: { path: string; line: string } | null; pm: string | null; told: boolean; blueprint: boolean };

/** The blueprint at a commit as its north star, each part's tests with its files so a test file has its part. */
function blueprintStar(epic: string, repo: string, head: string): NorthStar | null {
  try {
    const bp = JSON.parse(git(repo, ["show", `${head}:docs/blueprint/blueprint.json`])) as Blueprint, star = starOfBlueprint(epic, bp);
    const tests = new Map(bp.parts.map((p) => [p.id, p.tests]));
    return { ...star, design: { ...star.design, parts: star.design.parts.map((p) => ({ ...p, files: [...p.files, ...(tests.get(p.id) ?? [])] })) } };
  } catch { return null; }
}

/**
 * `ops architecture <KEY> [--send]`: the report for a plan whose change sets have all merged. With
 * `send`, it's saved for the write-ups, the draft written where a part changed shape, and the epic's
 * PM told once (its inbox key names the plan revision). Refused while a change set is still open.
 */
export function runArchitecture(key: string, io: ArchIo, o: { send?: boolean; epic?: string } = {}): ArchRun {
  const p = io.plan(key) ?? refuse(`${key} has no plan`), c = io.crew(key);
  if (!c.plan) refuse(`${key} isn't on a plan`);
  const sets = changeSetsOf(c, p), open = sets.filter((s) => s.state === "open");
  if (p.status !== "approved") refuse(`${key}'s plan r${p.revision} is ${p.status}, not approved`);
  if (open.length) refuse(`${open.length} of ${sets.length} change sets of ${key}'s plan are still open (${open.map((s) => s.step).join(", ")}): the report is made once the last one merges`);
  const merged = sets.filter((s) => s.state === "merged");
  if (!merged.length) refuse(`none of ${key}'s change sets merged a PR (each closed as already done): there's no new code to read`);
  const named = merged.map((s) => s.repo).filter((r): r is string => !!r);
  const repo = named.find((r) => fs.existsSync(r)) ?? (isIssueKey(key) ? io.home : undefined) ?? failed(c, p, io, o, named.length ? `${key}'s repo isn't on this machine any more (${[...new Set(named)].join(", ")})` : `${key}'s plan names no repo for its merged change sets`);
  const slug = io.slug(repo) || refuse(`${repo} has no GitHub remote`);
  const got: MergedSet[] = merged.map((s) => {
    const m = io.merge(slug, s.pr!.number) ?? refuse(`gh didn't answer for ${slug}#${s.pr!.number}`);
    try { git(repo, ["cat-file", "-e", `${m.sha}^{commit}`]); } catch {
      try { git(repo, ["fetch", "--quiet", "origin"]); } catch { refuse(`git couldn't fetch ${slug} for #${m.number}'s merge commit (offline?): the next beat tries again`); }
    }
    return { step: s.step, title: s.title, number: m.number, url: m.url, sha: m.sha, merged: m.mergedAt, files: filesOf(repo, m.sha) };
  }).sort((a, b) => a.merged.localeCompare(b.merged));
  const head = got.at(-1)!.sha, base = git(repo, ["rev-parse", `${got[0].sha}^1`]).trim(), date = git(repo, ["show", "-s", "--format=%cs", head]).trim();
  const epic = o.epic ?? io.epic(key), blueprint = isIssueKey(key);
  const star = blueprint ? blueprintStar(epic ?? key, repo, head) : epic ? io.northStar(epic) : null;
  const owner = star ? ownerOfStar(star) : () => null, touched = new Set(got.flatMap((s) => s.files.map((f) => f.path)));
  const which = (all: string[]) => all.filter((f) => touched.has(f) || owner(f));
  const inScope = blueprint ? (f: string) => codeFile(f) && FOLDERS.some((d) => f.startsWith(`${d}/`)) : codeFile;
  const report = architectureOf(star ? { ...star, ...(blueprint ? { blueprint: true as const } : {}) } : null, {
    key, revision: p.revision, epic, repo: slug, base, head, date, sets: got, inScope,
    imports: { base: importsAt(repo, base, which), head: importsAt(repo, head, which) },
  }, io.now());
  const d = !blueprint && star ? starDraft(star, report) : null;
  if (!o.send) return { report, draft: d ? { path: epic ? archDraftFile(epic, key) : "", line: d.line } : null, pm: epic, told: false, blueprint };
  io.save(report);
  const draft = d && epic ? { path: io.draft(epic, key, d.draft), line: d.line } : null;
  const told = epic ? io.tellPm(epic, archText(report, { draft, blueprint }), `architecture:${key}:r${p.revision}`) : false;
  c.plan.architecture = { at: report.at, revision: p.revision, pm: epic, ...(draft ? { draft: draft.path } : {}) };
  log(c, `Every change set of ${key}'s plan merged: the Architecture section is in its completion report (${report.parts.length} part${report.parts.length === 1 ? "" : "s"} touched, ${report.links.length} new link${report.links.length === 1 ? "" : "s"})${epic ? `, and ${told ? "went" : "goes"} to ${epic}'s project manager` : ", with no epic to send it to"}${draft ? `, with a north star draft for it to propose` : ""}.`);
  io.saveCrew(c);
  return { report, draft, pm: epic, told, blueprint };
}

/** A refusal that stays one: with send, recorded on the crew once with why (the beat then stops asking), and thrown as Failed. */
function failed(c: Planned, p: Plan, io: ArchIo, o: { send?: boolean; epic?: string }, why: string): never {
  if (o.send) {
    let pm: string | null = o.epic ?? null;
    try { pm ??= io.epic(c.key); } catch { /* the failure is recorded either way */ }
    c.plan.architecture = { at: io.now(), revision: p.revision, pm, failed: why };
    log(c, `The Architecture section for ${c.key}'s plan couldn't be made: ${why}. Mission Control won't try again; ops architecture ${c.key} --send makes it once the repo is back.`);
    io.saveCrew(c);
  }
  throw new Failed(why);
}

/** The real world: ~/.ops, gh and git, the PM's inbox. */
export async function liveArchIo(home: string): Promise<ArchIo> {
  const [{ readPlanFile, readKickoffFile }, crew, { readNorthStar }, inbox, { repoSlug }] = await Promise.all([
    import("./plan-store.ts"), import("./crew.ts"), import("./northstar-store.ts"), import("./inbox.ts"), import("./loop-git.ts"),
  ]);
  return {
    now: () => new Date().toISOString(),
    plan: readPlanFile,
    crew: (k) => crew.readCrew(k) as Planned,
    saveCrew: (c) => crew.saveCrew(c, { fileWins: true }),
    slug: repoSlug,
    merge: (slug, n) => {
      try {
        const j = JSON.parse(execFileSync("gh", ["pr", "view", String(n), "--repo", slug, "--json", "number,url,title,mergedAt,mergeCommit"], { encoding: "utf8", timeout: 30_000 })) as { number: number; url: string; title: string; mergedAt: string | null; mergeCommit: { oid: string } | null };
        return j.mergedAt && j.mergeCommit ? { number: j.number, url: j.url, title: j.title, mergedAt: j.mergedAt, sha: j.mergeCommit.oid } : null;
      } catch { return null; }
    },
    epic: (k) => {
      if (!isIssueKey(k)) return readKickoffFile(k)?.pm.epic ?? null;
      try { const n = execFileSync("gh", ["issue", "view", String(issueOf(k)), "--json", "parent", "-q", ".parent.number"], { cwd: home, encoding: "utf8", timeout: 20_000 }).trim(); return n ? `gh#${n}` : null; } catch { return null; }
    },
    northStar: (e) => readNorthStar(e),
    save: (r) => { fs.mkdirSync(path.dirname(architectureFile(r.key)), { recursive: true }); writeJson(architectureFile(r.key), r); },
    draft: (epic, key, d) => { const f = archDraftFile(epic, key); fs.mkdirSync(path.dirname(f), { recursive: true }); writeJson(f, d); return f; },
    tellPm: (epic, text, key) => { const seat = inbox.seatOf({ role: "pm", scope: epic }); return !!seat && inbox.post(seat, { kind: "architecture", key, from: "Mission Control, the plan's last merge", text }).fresh; },
    home,
  };
}
