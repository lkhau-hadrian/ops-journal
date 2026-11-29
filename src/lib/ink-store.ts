// Ink, kept (gh#216, docs/ink-at-every-size.md §8.2): one store for every view's marks, a running
// doc's (docs/<dept>/<doc>/ink.json, its URL unchanged) and the other views' (~/.ops/ink/<view>.json:
// a plan, a Report on… draft, a delivery report, the PR board). Each save is merged by mark into the
// file (F1, #204: a view open in two places loses nothing), under the file's lock, with a rev, and
// what changed appended to the file's log beside it, so every stroke stays in the history.
import fs from "node:fs";
import path from "node:path";
import { readJson, writeJson } from "./atomic.ts";
import { withLock } from "./lock.ts";
import { OPS_HOME, now } from "./store.ts";
import { cleanInk, inkDiff, mergeInk, type Ink, type SinceBase } from "./doc-ink.ts";

export const inkRoot = () => process.env.OPS_INK ?? path.join(OPS_HOME, "ink");
/**
 * The views that keep ink here, and nothing else: a plan by its ticket (a Jira key, or gh-<n>), a
 * Report on… draft, a sub-task's delivery report, the PR board. Anything else is no view.
 */
const VIEWS = [/^plan\/[A-Za-z0-9][A-Za-z0-9_-]{0,40}$/, /^report-on\/[a-z0-9][a-z0-9-]{0,79}$/, /^report\/[A-Z][A-Z0-9]+-\d{1,6}\/[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/, /^prs$/];
/** A view's ink file, or null for a view that isn't one (and for anything that would leave the ink folder). */
export function inkViewFile(view: string, root = inkRoot()): string | null {
  if (typeof view !== "string" || !VIEWS.some((r) => r.test(view))) return null;
  const file = path.resolve(root, `${view}.json`);
  return file.startsWith(path.resolve(root) + path.sep) ? file : null;
}

const logOf = (file: string) => file.replace(/\.json$/, ".log.jsonl");
export function readInkFile(file: string): { shapes: Ink[]; rev: number } {
  try { const r = readJson<{ shapes: unknown; rev?: number }>(file); return { shapes: cleanInk(r.shapes), rev: r.rev ?? 0 }; } catch { return { shapes: [], rev: 0 }; }
}
/**
 * What an ink file's history says about a save from `base`: the ids removed after it, and each
 * mark as it was then, so a copy a view loaded is told apart from one it changed (an undo back to
 * an older version is a change). With no base: every id ever removed, any version saved.
 */
function sinceBase(file: string, base: number | null): SinceBase {
  const removed = new Set<string>(), seen = new Map<string, Set<string>>();
  let lines: string[] = [];
  try { lines = fs.readFileSync(logOf(file), "utf8").split("\n"); } catch { /* no log yet */ }
  for (const l of lines) {
    let e: { rev?: number; added?: unknown[]; changed?: unknown[]; removed?: unknown[] };
    try { e = l.trim() ? JSON.parse(l) : null; } catch { continue; }
    if (!e || typeof e.rev !== "number") continue;
    if (base === null || e.rev > base) for (const id of e.removed ?? []) if (typeof id === "string") removed.add(id);
    if (base !== null && e.rev > base) continue;
    for (const m of cleanInk([...(e.added ?? []), ...(e.changed ?? [])])) {
      const v = base === null ? seen.get(m.id) ?? new Set<string>() : new Set<string>(); // with a base, only the latest as of it
      v.add(JSON.stringify(m)); seen.set(m.id, v);
    }
  }
  return { removed, loaded: (m) => !!seen.get(m.id)?.has(JSON.stringify(m)) };
}
/**
 * Saves a view's ink, merged by mark into what the file holds (mergeInk): `base` is the rev the
 * view last had, `removed` the ids it erased since; with no base the save only adds. The first
 * save that hooks marks from before blocks on their words (gh#213) keeps the file as it was,
 * once, as <name>.pre-190.json. Returns the merged set, for the view to take.
 */
export function saveInkFile(file: string, shapes: unknown, opts: { base?: unknown; removed?: unknown } = {}): { rev: number; shapes: Ink[] } {
  const sent = cleanInk(shapes);
  const erased = Array.isArray(opts.removed) ? opts.removed.filter((x): x is string => typeof x === "string" && x.length <= 40).slice(0, 5000) : [];
  fs.mkdirSync(path.dirname(file), { recursive: true });
  return withLock(file, () => {
    const cur = readInkFile(file);
    // A base the file never had (it was reset, or the number is bad) is no base: the save only adds.
    const base = typeof opts.base === "number" && Number.isInteger(opts.base) && opts.base >= 0 && opts.base <= cur.rev ? opts.base : null;
    const next = mergeInk(cur.shapes, sent, base, sinceBase(file, base), erased);
    const d = inkDiff(cur.shapes, next), rev = cur.rev + 1;
    if (!d.added.length && !d.changed.length && !d.removed.length) return { rev: cur.rev, shapes: cur.shapes };
    const pre = file.replace(/\.json$/, ".pre-190.json"), hooked = (i: Ink) => (i.kind === "arrow" ? !!(i.from.at || i.to.at) : !!i.at);
    const was = new Map(cur.shapes.map((i) => [i.id, hooked(i)]));
    if (!fs.existsSync(pre) && fs.existsSync(file) && next.some((i) => was.get(i.id) === false && hooked(i))) fs.copyFileSync(file, pre);
    writeJson(file, { rev, at: now(), shapes: next });
    fs.appendFileSync(logOf(file), JSON.stringify({ rev, at: now(), ...d }) + "\n");
    return { rev, shapes: next };
  });
}
