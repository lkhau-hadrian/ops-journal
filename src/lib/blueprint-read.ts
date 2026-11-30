// The blueprint's facts (gh#261, docs/blueprint-stays-current.md §2.1): what git says at a commit
// (the files under the three folders, their lines, every in-repo import, the month's commits),
// and what gh says (each open epic's sub-issues, the open issues under no epic). Server only.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { FOLDERS, foldedOf, knownOf, mergesOf, ownerOf, type Blueprint, type Change, type Epic, type Facts, type Known, type Sub } from "./blueprint.ts";
import { readPlanFile } from "./plan-store.ts";
import { readRoadmapFile } from "./roadmap-store.ts";

export const BLUEPRINT_DIR = "docs/blueprint";
const git = (repo: string, args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8", maxBuffer: 64 << 20 });

export function readBlueprint(repo: string): Blueprint {
  return JSON.parse(fs.readFileSync(path.join(repo, BLUEPRINT_DIR, "blueprint.json"), "utf8")) as Blueprint;
}

/** The code in the worktree: HEAD's files and any new ones not yet committed, read as they are on disk; whatever differs from HEAD is named in `dirty`. */
export function readFacts(repo: string): Facts & { dirty: string[] } {
  const commit = git(repo, ["rev-parse", "--short", "HEAD"]).trim();
  const date = git(repo, ["show", "-s", "--format=%cs", "HEAD"]).trim();
  const files = git(repo, ["ls-files", "--cached", "--others", "--exclude-standard", "--", ...FOLDERS]).split("\n").filter((f) => f && fs.existsSync(path.join(repo, f))).sort();
  const dirty = git(repo, ["status", "--porcelain", "--", ...FOLDERS]).split("\n").filter(Boolean).map((l) => l.slice(3));
  const read = (f: string) => { try { return fs.readFileSync(path.join(repo, f), "utf8"); } catch { return null; } };
  const loc: Record<string, number> = {};
  for (const f of files) { const s = read(f); if (s !== null) loc[f] = s.split("\n").length - (s.endsWith("\n") ? 1 : 0); }
  const code = git(repo, ["ls-files", "--cached", "--others", "--exclude-standard", "--", "src", "v2/src"]).split("\n").filter((f) => /\.tsx?$/.test(f) && fs.existsSync(path.join(repo, f)));
  const imports: Record<string, string[]> = {};
  const set = new Set(code);
  for (const f of code) { const s = read(f); if (s !== null) imports[f] = importsOf(f, s, set); }
  const month = new Date(Date.parse(`${date}T00:00:00Z`) - 30 * 86_400_000).toISOString().slice(0, 10);
  const recent: Record<string, number> = {};
  for (const l of git(repo, ["log", `--since=${month}`, "--name-only", "--pretty=format:", "HEAD", "--", ...FOLDERS]).split("\n")) if (l) recent[l] = (recent[l] ?? 0) + 1;
  const ops = read("src/cli/ops.ts") ?? "", at = ops.indexOf("const cmds: Record<string");
  const commands = at < 0 ? 0 : [...ops.slice(at).matchAll(/^ {2}"?([a-z][a-z-]*)"?(?:: |\()/gm)].length;
  return { commit, date, files, loc, imports, source: read, recent, commands, dirty };
}

/** A file's in-repo imports, resolved: ./x, ../x, @/x (src) and @v2/x (v2/src). */
export function importsOf(from: string, src: string, files: Set<string>): string[] {
  const out = new Set<string>();
  for (const m of src.matchAll(/(?:import|export)\s[^;]*?from\s+["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g)) {
    const spec = m[1] ?? m[2];
    const b = spec.startsWith("@v2/") ? `v2/src/${spec.slice(4)}` : spec.startsWith("@/") ? `src/${spec.slice(2)}` : spec.startsWith(".") ? path.posix.normalize(path.posix.join(path.posix.dirname(from), spec)) : null;
    if (!b) continue;
    const hit = [b, `${b}.ts`, `${b}.tsx`, b.replace(/\.js$/, ".ts"), `${b}/index.ts`].find((c) => files.has(c));
    if (hit) out.add(hit);
  }
  return [...out];
}

type GhIssue = { number: number; title: string; state: string; body: string; labels: { name: string }[]; parent: { number: number } | null };

/** Every issue on the repo, open and closed, with its parent: one gh call. */
export function readIssues(repo: string): GhIssue[] {
  return JSON.parse(execFileSync("gh", ["issue", "list", "--state", "all", "--limit", "500", "--json", "number,title,state,body,labels,parent"], { cwd: repo, encoding: "utf8", timeout: 60_000, maxBuffer: 16 << 20 })) as GhIssue[];
}

/** The files an issue's body names: paths under the three folders as written, and bare names (`plan-agents.ts`) that exactly one file on main has. */
export function namedPaths(body: string, files: string[] = []): string[] {
  const paths = body.match(/(?:src|v2\/src)\/[\w\-/[\].]+\.(?:tsx?|css)\b/g) ?? [];
  const bare = (body.match(/(?<![\w/.-])[\w-]+\.(?:tsx?|css)\b/g) ?? []).map((n) => files.filter((f) => f.endsWith(`/${n}`) && !f.includes("/__tests__/"))).filter((m) => m.length === 1).map((m) => m[0]);
  return [...new Set([...paths, ...bare])];
}

/**
 * Epics and loose issues as gh has them now. A sub-issue the last version mapped keeps its parts and
 * files (a person checked them); a new one is read from its body: the files it names on main give
 * its parts, the ones not on main are new, placed with the part of the file beside them.
 */
export function refreshEpics(bp: Blueprint, issues: GhIssue[], files: string[]): Pick<Blueprint, "epics" | "loose_issues"> {
  const owner = ownerOf(bp), have = new Set(files);
  const was = new Map(bp.epics.flatMap((e) => e.subs.map((s) => [s.n, s] as const)));
  const wasEpic = new Map(bp.epics.map((e) => [e.n, e]));
  const nearPart = (f: string) => {
    const dir = path.posix.dirname(f), stem = path.posix.basename(f).split(/[-.]/)[0];
    const sib = files.filter((x) => path.posix.dirname(x) === dir && owner.has(x));
    return owner.get(sib.find((x) => path.posix.basename(x).startsWith(stem)) ?? sib[0] ?? "") ?? "?";
  };
  const read = (i: GhIssue): Pick<Sub, "parts" | "files" | "new"> => {
    const named = namedPaths(i.body ?? "", files), on = named.filter((f) => have.has(f)), off = named.filter((f) => !have.has(f));
    const neu = off.map((f) => [f, nearPart(f)] as [string, string]);
    return { parts: [...new Set([...on.map((f) => owner.get(f)!).filter(Boolean), ...neu.map(([, p]) => p).filter((p) => p !== "?")])], files: on, ...(neu.length ? { new: neu } : {}) };
  };
  const open = issues.filter((i) => i.state === "OPEN");
  // An epic is labelled one, or holds sub-issues and sits under none (#324, #343, #361, #362 carry no label).
  const parents = new Set(issues.flatMap((i) => (i.parent ? [i.parent.number] : [])));
  const epicNs = new Set(open.filter((i) => i.labels.some((l) => l.name === "epic") || (parents.has(i.number) && !i.parent)).map((i) => i.number));
  const epics: Epic[] = [...epicNs].sort((a, b) => a - b).map((n) => {
    const e = issues.find((i) => i.number === n)!, old = wasEpic.get(n);
    const subs: Sub[] = issues.filter((i) => i.parent?.number === n).sort((a, b) => a.number - b.number).map((i) => {
      const prev = was.get(i.number), code = /^\[([^\]]+)\]/.exec(i.title)?.[1] ?? `#${i.number}`;
      const title = i.title.replace(/^\[[^\]]+\]\s*/, "");
      const keep = prev && (prev.parts.length || prev.files.length || prev.outside?.length) ? { parts: prev.parts, files: prev.files.filter((f) => have.has(f)), ...(prev.new ? { new: prev.new } : {}), ...(prev.planned ? { planned: prev.planned.filter((f) => !have.has(f)) } : {}), ...(prev.outside ? { outside: prev.outside } : {}), ...(prev.note ? { note: prev.note } : {}) } : read(i);
      return { n: i.number, code: prev?.code ?? code, title: prev?.title ?? title, state: i.state.toLowerCase(), ...keep };
    });
    const closed = subs.filter((s) => s.state === "closed");
    return { n, title: e.title, short: old?.short ?? e.title.split(/[:,]/)[0].slice(0, 40), what: old?.what ?? e.title, subs,
      on_main: closed.length ? `Closed: ${closed.map((s) => `${s.code} ${s.title}`).join("; ")}.` : "Nothing yet." };
  });
  const loose = open.filter((i) => !epicNs.has(i.number) && !(i.parent && epicNs.has(i.parent.number)) && !i.labels.some((l) => l.name === "epic"))
    .sort((a, b) => b.number - a.number).map((i) => { const r = read(i); return { n: i.number, title: i.title, parts: r.parts, files: r.files }; }).filter((l) => l.parts.length);
  return { epics, loose_issues: loose };
}

/** Writes the three files. */
export function writeBlueprint(repo: string, bp: Blueprint, md: string, html: string) {
  const dir = path.join(repo, BLUEPRINT_DIR);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "blueprint.json"), JSON.stringify(bp, null, 2) + "\n");
  fs.writeFileSync(path.join(dir, "blueprint.md"), md);
  fs.writeFileSync(path.join(dir, "blueprint.html"), html);
}

// ── what merged since a version, and what it proposed (§2.3) ────────────────────────────────────

/** The PRs merged into `ref` since `commit`, oldest first, each with the issue its branch names. */
export const mergedSince = (repo: string, commit: string, ref = "HEAD") =>
  mergesOf(git(repo, ["log", "--first-parent", "--merges", "--format=%H%x09%s", `${commit}..${ref}`]));

export type Proposal = { ref: string; by: string; change: Change };
/** The blueprint changes the merged issues proposed and no version has taken in yet: each issue's plan, and its epic's roadmap. */
export function proposalsFor(issues: number[], parentOf: (n: number) => number | null, folded: Set<string>): Proposal[] {
  const out: Proposal[] = [], seen = new Set<string>();
  const take = (ref: string, by: string, change: Change | undefined) => { if (change && !folded.has(ref) && !seen.has(ref)) { seen.add(ref); out.push({ ref, by, change }); } };
  for (const n of issues) {
    const p = readPlanFile(`gh#${n}`);
    if (p?.blueprint) take(`plan:gh#${n}:r${p.revision}`, `gh#${n}`, p.blueprint);
    const e = parentOf(n), r = e ? readRoadmapFile(`gh#${e}`) : null;
    if (e && r?.blueprint) take(`roadmap:gh#${e}:r${r.revision}`, `gh#${e}`, r.blueprint);
  }
  return out;
}

/** The Director's line on a beat (§2.3): main moved past the version main itself holds. Null when there's nothing to fold. */
export function blueprintNews(repo: string, ref = "origin/main"): { sha: string; line: string } | null {
  const bp = JSON.parse(git(repo, ["show", `${ref}:${BLUEPRINT_DIR}/blueprint.json`])) as Blueprint, sha = git(repo, ["rev-parse", "--short", ref]).trim();
  const merges = mergedSince(repo, bp.read_from.commit, ref);
  if (!merges.length) return null;
  const owner = ownerOf(bp), files = git(repo, ["ls-tree", "-r", "--name-only", ref, "--", ...FOLDERS]).split("\n").filter(Boolean);
  const unplaced = files.filter((f) => !owner.has(f)).length;
  const props = proposalsFor(merges.flatMap((m) => (m.issue ? [m.issue] : [])), () => null, foldedOf(bp));
  const parts = props.flatMap((p) => p.change.parts ?? []).length;
  const n = (k: number, w: string) => `${k} ${w}${k === 1 ? "" : "s"}`;
  return { sha, line: `Blueprint: ${n(merges.length, "PR")} merged since v${bp.version} (${merges.map((m) => `#${m.pr}`).join(", ")}): ${n(unplaced, "file")} to place${parts ? `, ${n(parts, "new part")} proposed` : ""}. Fold them in from a fresh worktree on main: ops blueprint fold, then ask Lannon before opening the PR.` };
}

/** The blueprint's parts and placed files in this checkout, for checking a proposed change; null when it can't be read. */
export function knownBlueprint(repo = path.resolve(import.meta.dirname, "../..")): Known | null {
  try { return knownOf(readBlueprint(repo)); } catch { return null; }
}
