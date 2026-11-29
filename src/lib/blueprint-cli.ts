// `ops blueprint` (gh#261, docs/blueprint-stays-current.md §2.1, §2.3):
//
//   check   what no longer matches the code at HEAD; refused, with each mismatch, when anything doesn't
//   show    what each version added: the last one, or every one since --since <n>
//   render  redoes the derived parts (lines, epics, hot files) and the two pages, no new version
//   fold    the next version: --change <file.json> (a plan's blueprint change, §2.2) and --assign
//           <file>=<part> for each new file, --by <gh#N…>, --what "<line>", --pr <n…>; refused, with a
//           suggested part for each file still in no part
//
// --repo is the checkout to read (default: the one you're in when it has a blueprint, else this
// one); --offline keeps the last version's epics instead of asking gh; --dry writes nothing.
import fs from "node:fs";
import path from "node:path";
import { checkBlueprint, derive, fold, hotFiles, since, type Blueprint, type Change, type Facts } from "./blueprint.ts";
import { BLUEPRINT_DIR, readBlueprint, readFacts, readIssues, refreshEpics, writeBlueprint } from "./blueprint-read.ts";
import { renderBlueprint } from "./blueprint-render.ts";

export class Refused extends Error {}
export type Opts = { repo?: string; by: string[]; what?: string; prs: number[]; assign: string[]; change: string[]; offline: boolean; dry: boolean; since?: string; at?: string };

export const repoOf = (given: string | undefined, home: string) =>
  given ?? (fs.existsSync(path.join(process.cwd(), BLUEPRINT_DIR, "blueprint.json")) ? process.cwd() : home);

/** Epics from gh (unless offline), hot files and every derived field, ready to write. */
function finish(bp: Blueprint, facts: Facts, repo: string, offline: boolean): Blueprint {
  const withEpics = offline ? bp : { ...bp, ...refreshEpics(bp, readIssues(repo), facts.files) };
  const d = derive(withEpics, facts);
  return { ...d, hot_files: hotFiles(d, facts) };
}

export function run(sub: string | undefined, o: Opts, home: string): unknown {
  const repo = repoOf(o.repo, home);
  const bp = readBlueprint(repo);
  if (sub === "show") {
    const from = o.since !== undefined ? Number(o.since) : bp.version - 1;
    if (!Number.isInteger(from) || from < 0) throw new Refused("--since takes a version number");
    return { version: bp.version, commit: bp.read_from.commit, versions: since(bp, from) };
  }
  const facts = readFacts(repo);
  if (sub === "check") {
    const problems = checkBlueprint(bp, facts);
    if (problems.length) throw new Refused(`blueprint v${bp.version} (at ${bp.read_from.commit}) doesn't match ${facts.commit}:\n- ${problems.join("\n- ")}`);
    return { ok: true, version: bp.version, commit: facts.commit, files: facts.files.length };
  }
  if (sub === "render") {
    const next = finish(bp, facts, repo, o.offline);
    if (!o.dry) { const { html, md } = renderBlueprint(next); writeBlueprint(repo, next, md, html); }
    return { ok: true, version: next.version, rendered: !o.dry, problems: checkBlueprint(next, facts) };
  }
  if (sub === "fold") {
    if (!o.what?.trim()) throw new Refused('say what this version adds: --what "<one line>"');
    if (!o.by.length) throw new Refused("say whose change it is: --by gh#<N> (or several)");
    const assign: Record<string, string> = {};
    for (const x of o.assign) { const i = x.lastIndexOf("="); if (i < 1) throw new Refused(`--assign ${x}: write it <file>=<part>`); assign[x.slice(0, i)] = x.slice(i + 1); }
    const changes = o.change.map((f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")) as Change; } catch (e) { throw new Refused(`--change ${f}: ${(e as Error).message}`); } });
    const r = fold(bp, { facts, at: o.at ?? new Date().toISOString().slice(0, 10), by: o.by.length === 1 ? o.by[0] : o.by, what: o.what.trim(), prs: o.prs, assign, changes });
    if (!r.ok) throw new Refused([
      ...r.problems,
      ...r.unplaced.map((u) => `${u.file} is in no part${u.suggest ? `: most likely ${u.suggest.part} (${u.suggest.why}); --assign ${u.file}=${u.suggest.part}` : ": nothing in the blueprint imports it or is imported by it; --assign it"}`),
    ].join("\n"));
    const next = finish(r.bp, facts, repo, o.offline);
    const problems = checkBlueprint(next, facts);
    if (problems.length) throw new Refused(`v${next.version} still doesn't match the code:\n- ${problems.join("\n- ")}`);
    if (!o.dry) { const { html, md } = renderBlueprint(next); writeBlueprint(repo, next, md, html); }
    return { ok: true, version: next.version, commit: facts.commit, written: !o.dry, ...(facts.dirty.length ? { dirty: facts.dirty } : {}), added: r.added, removed: r.removed };
  }
  throw new Refused("usage: ops blueprint check | show [--since <n>] | render | fold --by gh#<N> --what \"<line>\" [--assign <file>=<part>…] [--pr <n>…]");
}
