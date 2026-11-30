// `ops blueprint` (gh#261, docs/blueprint-stays-current.md §2.1, §2.3):
//
//   check   what no longer matches the code at HEAD; refused, with each mismatch, when anything doesn't.
//           The parts' links are checked against importGraph at the blueprint's commit (gh#373): a link
//           no import backs is a mismatch; imports across parts no link draws are listed, with counts
//   show    what each version added: the last one, or every one since --since <n>
//   render  redoes the derived parts (lines, epics, hot files) and the two pages, no new version
//   fold    the next version from what merged since this one: each merged issue's plan and its epic's
//           roadmap give their blueprint change (§2.2), never twice; --assign <file>=<part> places what
//           they didn't, --change <file.json> adds one by hand. --by, --pr and --what override what the
//           merges say. Refused, with a suggested part for each file still in no part
//
// --repo is the checkout to read (default: the one you're in when it has a blueprint, else this
// one); --offline keeps the last version's epics instead of asking gh; --dry writes nothing.
import fs from "node:fs";
import path from "node:path";
import { checkBlueprint, derive, fold, foldedOf, hotFiles, since, type Blueprint, type Change, type Facts } from "./blueprint.ts";
import { BLUEPRINT_DIR, mergedSince, proposalsFor, readBlueprint, readFacts, readIssues, refreshEpics, writeBlueprint } from "./blueprint-read.ts";
import { importCheck, undrawnLine, unbackedLine } from "./blueprint-c4.ts";
import { renderBlueprint } from "./blueprint-render.ts";
import { importGraph } from "./imports.ts";

export class Refused extends Error {}
export type Opts = { repo?: string; by: string[]; what?: string; prs: number[]; assign: string[]; change: string[]; offline: boolean; dry: boolean; since?: string; at?: string };

export const repoOf = (given: string | undefined, home: string) =>
  given ?? (fs.existsSync(path.join(process.cwd(), BLUEPRINT_DIR, "blueprint.json")) ? process.cwd() : home);

type Issues = ReturnType<typeof readIssues>;
/** Epics from gh (unless offline), hot files and every derived field, ready to write. */
function finish(bp: Blueprint, facts: Facts, repo: string, offline: boolean, issues?: Issues): Blueprint {
  const withEpics = offline ? bp : { ...bp, ...refreshEpics(bp, issues ?? readIssues(repo), facts.files) };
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
    const g = importGraph(repo, bp.read_from.commit), ic = importCheck(bp, g.edges);
    const problems = [...checkBlueprint(bp, facts), ...ic.unbacked.map(unbackedLine)];
    const undrawn = `${ic.undrawn.length} pairs of parts import each other with no link drawn (${ic.undrawn.reduce((a, c) => a + c.imports, 0)} imports at ${g.sha.slice(0, 7)}), most first:\n${ic.undrawn.map(undrawnLine).join("\n")}`;
    if (problems.length) throw new Refused(`blueprint v${bp.version} (at ${bp.read_from.commit}) doesn't match ${facts.commit}:\n- ${problems.join("\n- ")}\n\n${undrawn}`);
    const backed = Object.values(ic.strength);
    return { ok: true, version: bp.version, commit: facts.commit, files: facts.files.length, imports_at: g.sha.slice(0, 7),
      links: { between_parts: backed.length, backed: backed.filter(Boolean).length, imports: backed.reduce((a, n) => a + n, 0) },
      in_code_not_drawn: ic.undrawn.map((c) => ({ from: c.from, to: c.to, imports: c.imports, first: c.via[0] })) };
  }
  if (sub === "render") {
    const next = finish(bp, facts, repo, o.offline);
    if (!o.dry) { const { html, md } = renderBlueprint(next); writeBlueprint(repo, next, md, html); }
    return { ok: true, version: next.version, rendered: !o.dry, problems: checkBlueprint(next, facts) };
  }
  if (sub === "fold") {
    // What merged since this version, and what those issues' plans and their epics' roadmaps proposed (§2.3).
    const merges = mergedSince(repo, bp.read_from.commit), issues = o.offline ? [] : readIssues(repo);
    const parentOf = (n: number) => issues.find((i) => i.number === n)?.parent?.number ?? null;
    const props = proposalsFor(merges.flatMap((m) => (m.issue ? [m.issue] : [])), parentOf, foldedOf(bp));
    const by = o.by.length ? o.by : [...new Set([...merges.flatMap((m) => (m.issue ? [`gh#${m.issue}`] : [])), ...props.map((p) => p.by)])];
    if (!by.length) throw new Refused(`nothing has merged since v${bp.version} (${bp.read_from.commit}): say whose change this is with --by gh#<N>`);
    const assign: Record<string, string> = {};
    for (const x of o.assign) { const i = x.lastIndexOf("="); if (i < 1) throw new Refused(`--assign ${x}: write it <file>=<part>`); assign[x.slice(0, i)] = x.slice(i + 1); }
    const changes = o.change.map((f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")) as Change; } catch (e) { throw new Refused(`--change ${f}: ${(e as Error).message}`); } });
    const r = fold(bp, { facts, at: o.at ?? new Date().toISOString().slice(0, 10), by: by.length === 1 ? by[0] : by, what: o.what?.trim() ?? "", prs: o.prs.length ? o.prs : merges.map((m) => m.pr), assign, changes: [...props.map((p) => p.change), ...changes], folded: props.map((p) => p.ref) });
    if (!r.ok) throw new Refused([
      ...r.problems,
      ...r.unplaced.map((u) => `${u.file} is in no part${u.suggest ? `: most likely ${u.suggest.part} (${u.suggest.why}); --assign ${u.file}=${u.suggest.part}` : ": nothing in the blueprint imports it or is imported by it; --assign it"}`),
    ].join("\n"));
    const next = finish(r.bp, facts, repo, o.offline, issues);
    const problems = checkBlueprint(next, facts);
    if (problems.length) throw new Refused(`v${next.version} still doesn't match the code:\n- ${problems.join("\n- ")}`);
    if (!o.dry) { const { html, md } = renderBlueprint(next); writeBlueprint(repo, next, md, html); }
    return { ok: true, version: next.version, commit: facts.commit, written: !o.dry, what: next.history.at(-1)!.what, prs: next.history.at(-1)!.prs ?? [], took: props.map((p) => p.ref), ...(r.skipped.length ? { skipped: r.skipped } : {}), ...(facts.dirty.length ? { dirty: facts.dirty } : {}), added: r.added, removed: r.removed };
  }
  throw new Refused("usage: ops blueprint check | show [--since <n>] | render | fold [--assign <file>=<part>…] [--change <file.json>] [--by gh#<N>…] [--pr <n>…] [--what \"<line>\"]");
}
