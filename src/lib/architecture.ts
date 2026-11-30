// What a finished plan's code did to the architecture (gh#358): once its last change set merges, the
// task lead's completion report carries an Architecture section and the epic's PM gets it, built only
// from facts: the PRs' files (from git, at each merge commit) mapped to the north star's parts, the
// lines added and removed, the imports that now cross parts (read at the commit before the first PR
// and after the last), and the files in no part yet. Where a part changed shape the PM gets a draft
// of the north star's next version to propose (ops northstar propose); nothing here writes the north
// star, which changes only on Lannon's approve. Pure and client-safe: architecture-read.ts reads git.
//
//   architectureOf  the facts against the north star: parts touched, files, lines, links, unplaced
//   starDraft       the north star's next version as a draft, or null when no part changed shape
//   archLine        the report in one line, for the write-ups
//   archHtml        the report as the completion report's Architecture blocks
//   archText        the report as the PM's inbox message
import { suggestPart } from "./blueprint.ts";
import { esc } from "./doc-kit.ts";
import { diffNorthStar, partsLine, type NorthStar, type StarPart } from "./northstar.ts";

/** One file as a PR's merge commit changed it (git diff --numstat and --name-status against its first parent). */
export type FileChange = { path: string; change: "added" | "removed" | "modified"; add: number; del: number; from?: string };
/** One merged change set: its step, its PR and the commit it merged as. */
export type MergedSet = { step: string; title: string; number: number; url: string; sha: string; merged: string; files: FileChange[] };
/** Each importer's in-repo imports at a commit, resolved to files (blueprint-read.ts importsOf for TS, goImportsOf for Go). */
export type Imports = Record<string, string[]>;
export type ArchFacts = {
  key: string;
  revision: number;
  epic: string | null;
  repo: string;
  /** The commit before the first PR merged, and the last PR's merge commit, with its day. */
  base: string;
  head: string;
  date: string;
  sets: MergedSet[];
  imports: { base: Imports; head: Imports };
  /** The files a part may hold: code, not docs or lockfiles (the reader says which). */
  inScope?: (file: string) => boolean;
};

export type TouchedFile = FileChange & { prs: number[] };
export type TouchedPart = { id: string; label: string; files: TouchedFile[]; add: number; del: number; added: number; removed: number };
export type NewLink = { from: string; to: string; via: string[]; drawn: boolean };
export type Unplaced = TouchedFile & { suggest: { part: string; why: string } | null };
export type ArchReport = {
  key: string;
  revision: number;
  epic: string | null;
  repo: string;
  base: string;
  head: string;
  date: string;
  at: string;
  prs: { step: string; title: string; number: number; url: string; sha: string }[];
  parts: TouchedPart[];
  totals: { files: number; added: number; removed: number; add: number; del: number };
  links: NewLink[];
  /** Cross-part pairs a touched file no longer imports across. */
  gone: { from: string; to: string }[];
  unplaced: Unplaced[];
  /** Which north star it was read against: its version, or the master blueprint's. */
  star: { epic: string; version: number; blueprint?: true } | null;
};

const CODE = /\.(tsx?|jsx?|mjs|cjs|go|py|rb|java|kt|rs|css|scss|sql|graphql|proto)$/;
const NOT_PARTS = /(^|\/)(__tests__\/fixtures|node_modules|dist|build|vendor)\//;
/** The default: a code file, outside fixtures and build output. */
export const codeFile = (f: string) => CODE.test(f) && !NOT_PARTS.test(f);

/** Which part holds a file: an entry that is the file, or the folder it sits in (the longest wins). */
export function ownerOfStar(star: Pick<NorthStar, "design">): (file: string) => string | null {
  const entries = star.design.parts.flatMap((p) => p.files.map((f) => ({ f: f.replace(/\/+$/, ""), part: p.id }))).sort((a, b) => b.f.length - a.f.length);
  return (file) => entries.find((e) => file === e.f || file.startsWith(`${e.f}/`))?.part ?? null;
}

/** The PRs' files as one list: a file's lines summed, added if a PR added it, removed if the last PR to touch it removed it; added then removed is left out. */
function netFiles(sets: MergedSet[]): TouchedFile[] {
  const m = new Map<string, TouchedFile>(), gone = new Set<string>();
  for (const s of [...sets].sort((a, b) => a.merged.localeCompare(b.merged))) for (const f of s.files) {
    const was = m.get(f.path);
    if (!was) { m.set(f.path, { ...f, prs: [s.number] }); continue; }
    was.add += f.add; was.del += f.del; if (!was.prs.includes(s.number)) was.prs.push(s.number);
    if (f.change === "removed") { if (was.change === "added") gone.add(f.path); else was.change = "removed"; }
    else if (was.change === "removed") was.change = "modified"; // removed, then put back
  }
  return [...m.values()].filter((f) => !gone.has(f.path)).sort((a, b) => a.path.localeCompare(b.path));
}

const pairKey = (a: string, b: string) => `${a} → ${b}`;

/** Every cross-part pair the importers make, with the file imports that carry each. */
function pairs(imports: Imports, owner: (f: string) => string | null, only?: Set<string>): Map<string, { from: string; to: string; via: string[] }> {
  const out = new Map<string, { from: string; to: string; via: string[] }>();
  for (const [f, targets] of Object.entries(imports)) {
    if (only && !only.has(f)) continue;
    const a = owner(f);
    if (!a) continue;
    for (const t of targets) {
      const b = owner(t);
      if (!b || b === a) continue;
      const k = pairKey(a, b), x = out.get(k) ?? { from: a, to: b, via: [] };
      x.via.push(`${f} → ${t}`);
      out.set(k, x);
    }
  }
  return out;
}

/** The part of the files beside it, when exactly one part holds files in its folder. */
function besidePart(file: string, owner: (f: string) => string | null, known: string[]): string | null {
  const dir = file.slice(0, file.lastIndexOf("/") + 1);
  const ps = new Set(known.filter((f) => f !== file && f.startsWith(dir) && !f.slice(dir.length).includes("/")).map(owner).filter((p): p is string => !!p));
  return ps.size === 1 ? [...ps][0] : null;
}

/** The facts against the north star (or, with none, every file in no part). */
export function architectureOf(star: Pick<NorthStar, "epic" | "version" | "design"> & { blueprint?: true } | null, f: ArchFacts, at: string): ArchReport {
  const owner = star ? ownerOfStar(star) : () => null, inScope = f.inScope ?? codeFile;
  const files = netFiles(f.sets);
  const byPart = new Map<string, TouchedFile[]>(), unplaced: Unplaced[] = [];
  for (const x of files) {
    const p = owner(x.path);
    if (p) byPart.set(p, [...(byPart.get(p) ?? []), x]);
    else if (x.change !== "removed" && inScope(x.path)) unplaced.push({ ...x, suggest: null });
  }
  const parts: TouchedPart[] = (star?.design.parts ?? []).filter((p) => byPart.has(p.id)).map((p) => {
    const fs = byPart.get(p.id)!;
    return { id: p.id, label: p.label, files: fs, add: fs.reduce((n, x) => n + x.add, 0), del: fs.reduce((n, x) => n + x.del, 0), added: fs.filter((x) => x.change === "added").length, removed: fs.filter((x) => x.change === "removed").length };
  });
  // Links: a pair the touched files now import across, which nothing in the parts imported across before.
  // Gone: a pair a touched file imported across before, which nothing imports across now.
  const touched = new Set(files.map((x) => x.path)), was = pairs(f.imports.base, owner), is = pairs(f.imports.head, owner);
  const rank = (id: string) => star?.design.parts.findIndex((p) => p.id === id) ?? 0, drawn = new Set((star?.design.links ?? []).flatMap((l) => [pairKey(l.from, l.to), pairKey(l.to, l.from)]));
  const links: NewLink[] = [...pairs(f.imports.head, owner, touched).values()].filter((x) => !was.has(pairKey(x.from, x.to))).map((x) => ({ ...x, via: x.via.sort(), drawn: drawn.has(pairKey(x.from, x.to)) }))
    .sort((a, b) => rank(a.from) - rank(b.from) || rank(a.to) - rank(b.to));
  const gone = [...pairs(f.imports.base, owner, touched).values()].filter((x) => !is.has(pairKey(x.from, x.to))).map(({ from, to }) => ({ from, to }));
  // In no part: a suggestion from its imports and importers (blueprint.ts suggestPart), else the part beside it.
  if (star) {
    const ownerMap = new Map<string, string>(), known = [...new Set([...Object.keys(f.imports.head), ...Object.values(f.imports.head).flat(), ...files.map((x) => x.path)])];
    for (const k of known) { const p = owner(k); if (p) ownerMap.set(k, p); }
    for (const u of unplaced) {
      const s = suggestPart(u.path, f.imports.head, ownerMap), side = s ? null : besidePart(u.path, owner, known);
      u.suggest = s ? { part: s.part, why: `its imports: ${s.why}` } : side ? { part: side, why: "the files beside it" } : null;
    }
  }
  return {
    key: f.key, revision: f.revision, epic: f.epic, repo: f.repo, base: f.base, head: f.head, date: f.date, at,
    prs: [...f.sets].sort((a, b) => a.merged.localeCompare(b.merged)).map(({ step, title, number, url, sha }) => ({ step, title, number, url, sha })),
    parts, links, gone, unplaced,
    totals: { files: files.length, added: files.filter((x) => x.change === "added").length, removed: files.filter((x) => x.change === "removed").length, add: files.reduce((n, x) => n + x.add, 0), del: files.reduce((n, x) => n + x.del, 0) },
    star: star ? { epic: star.epic, version: star.version, ...(star.blueprint ? { blueprint: true as const } : {}) } : null,
  };
}

/**
 * The north star's next version, drawn from the report: a removed file leaves its part, a file in no
 * part joins the part suggested for it, a planned part that gained files loses its dashes, and a new
 * cross-part import not drawn yet becomes a link. Null when none of that changes a part or a link.
 * The PM looks at it and proposes it; only Lannon's approve makes it the north star.
 */
export function starDraft(star: NorthStar, r: ArchReport): { draft: Record<string, unknown>; line: string } | null {
  const removed = new Set(r.parts.flatMap((p) => p.files.filter((x) => x.change === "removed").map((x) => x.path)));
  const joins = new Map<string, string[]>();
  for (const u of r.unplaced) if (u.suggest && star.design.parts.some((p) => p.id === u.suggest!.part)) joins.set(u.suggest.part, [...(joins.get(u.suggest.part) ?? []), u.path]);
  const parts: StarPart[] = star.design.parts.map((p) => {
    const files = [...p.files.filter((f) => !removed.has(f)), ...(joins.get(p.id) ?? [])];
    const { planned, ...rest } = p;
    return { ...rest, files, ...(planned && !files.length ? { planned } : {}) };
  });
  const links = [...star.design.links, ...r.links.filter((l) => !l.drawn).map((l) => ({ from: l.from, to: l.to, label: `imports, new in ${r.key}` }))];
  const next = { design: { parts, links, machines: star.design.machines } };
  const diff = diffNorthStar(star, next);
  if (!diff.added.length && !diff.dropped.length && !diff.changed.length && !diff.links.added.length && !diff.links.dropped.length) return null;
  const line = partsLine(diff), left = r.unplaced.filter((u) => !u.suggest).length;
  const what = `From ${r.key}'s ${r.prs.length} merged change set${r.prs.length === 1 ? "" : "s"} (${r.prs.map((p) => `#${p.number}`).join(", ")}): ${line}${left ? `; ${left} file${left === 1 ? "" : "s"} still in no part` : ""}`;
  return {
    line,
    draft: { dept: star.dept, repo: star.repo, read_from: { commit: r.head.slice(0, 7), date: r.date }, what, design: next.design, outside: star.outside },
  };
}

const n = (k: number, w: string) => `${k} ${w}${k === 1 ? "" : "s"}`;
const lines = (add: number, del: number) => `+${add} −${del}`;

/** The report in one line: "3 parts touched (Determination, Records, Official text), +2 files −1, +310 −42 lines, 1 new link, 1 file in no part". */
export function archLine(r: ArchReport): string {
  return [
    r.parts.length ? `${n(r.parts.length, "part")} touched (${r.parts.map((p) => p.label).join(", ")})` : "no part touched",
    `+${r.totals.added} files −${r.totals.removed}`,
    `${lines(r.totals.add, r.totals.del)} lines`,
    r.links.length ? n(r.links.length, "new link") : "",
    r.unplaced.length ? `${n(r.unplaced.length, "file")} in no part` : "",
  ].filter(Boolean).join(", ");
}

const linkWords = (l: NewLink) => `${l.from} → ${l.to}${l.drawn ? "" : " (not on the north star)"}`;
const fileWord = (x: TouchedFile) => `${x.path} ${x.change === "modified" ? "" : `(${x.change}) `}${lines(x.add, x.del)}`;

/** The completion report's Architecture blocks, inside its design part. */
export function archHtml(r: ArchReport): string {
  const parts = r.parts.map((p) => `<tr data-ink="arch:${esc(p.id)}"><td>${esc(p.label)}</td><td>${p.files.length}</td><td>${p.added ? `+${p.added}` : ""}${p.removed ? ` −${p.removed}` : ""}</td><td>${lines(p.add, p.del)}</td><td>${p.files.map((x) => `<code>${esc(x.path)}</code>`).join(" ")}</td></tr>`).join("");
  return [
    `<h3>Architecture</h3>`,
    `<p>${esc(archLine(r))} · from git, ${esc(r.base.slice(0, 7))}..${esc(r.head.slice(0, 7))}, ${r.prs.map((p) => `<a href="${esc(p.url)}">#${p.number}</a>`).join(" ")}${r.star ? ` · against ${r.star.blueprint ? "the master blueprint" : "the north star"} v${r.star.version}` : " · no north star yet"}</p>`,
    r.parts.length ? `<table class="cases"><thead><tr><th>Part</th><th>Files</th><th>Added −removed</th><th>Lines</th><th>Which</th></tr></thead><tbody>${parts}</tbody></table>` : "",
    r.links.length ? `<p><strong>New links</strong></p><ul>${r.links.map((l) => `<li>${esc(linkWords(l))}: ${l.via.map((v) => `<code>${esc(v)}</code>`).join(", ")}</li>`).join("")}</ul>` : "",
    r.gone.length ? `<p><strong>Links gone</strong>: ${esc(r.gone.map((g) => `${g.from} → ${g.to}`).join(", "))}</p>` : "",
    r.unplaced.length ? `<p><strong>In no part yet</strong></p><ul>${r.unplaced.map((u) => `<li><code>${esc(u.path)}</code> ${esc(lines(u.add, u.del))}${u.suggest ? ` · suggest ${esc(u.suggest.part)} (${esc(u.suggest.why)})` : ""}</li>`).join("")}</ul>` : "",
  ].join("");
}

/** The PM's inbox message: the section in words, the write-up's line, and what to do with the draft. */
export function archText(r: ArchReport, o: { draft?: { path: string; line: string } | null; blueprint?: boolean }): string {
  const L = [
    `[From Mission Control · not Lannon] ${r.key}'s plan r${r.revision} is done: ${n(r.prs.length, "change set")} merged (${r.prs.map((p) => `#${p.number}`).join(", ")}). Architecture, from git at ${r.base.slice(0, 7)}..${r.head.slice(0, 7)}${r.star ? ` against ${r.star.blueprint ? "the master blueprint" : "the north star"} v${r.star.version}` : " (the epic has no north star yet)"}:`,
    `- Parts touched: ${r.parts.length ? r.parts.map((p) => `${p.label} (${n(p.files.length, "file")}, ${lines(p.add, p.del)}${p.added ? `, ${p.added} added` : ""}${p.removed ? `, ${p.removed} removed` : ""})`).join("; ") : "none"}`,
    `- Files: ${r.totals.files} (${r.totals.added} added, ${r.totals.removed} removed), ${lines(r.totals.add, r.totals.del)} lines${r.parts.some((p) => p.added || p.removed) ? `: ${r.parts.flatMap((p) => p.files.filter((x) => x.change !== "modified")).map(fileWord).join("; ")}` : ""}`,
    `- New links: ${r.links.length ? r.links.map((l) => `${linkWords(l)}, ${l.via.slice(0, 2).join(", ")}${l.via.length > 2 ? ", …" : ""}`).join("; ") : "none"}${r.gone.length ? ` · gone: ${r.gone.map((g) => `${g.from} → ${g.to}`).join(", ")}` : ""}`,
    `- In no part: ${r.unplaced.length ? r.unplaced.map((u) => `${u.path}${u.suggest ? ` (suggest ${u.suggest.part}, ${u.suggest.why})` : ""}`).join("; ") : "none"}`,
    `Your write-up's design part carries it as one line: "${r.key}: ${archLine(r)}".`,
    o.blueprint
      ? (r.links.some((l) => !l.drawn) || r.unplaced.length || r.parts.some((p) => p.removed) ? "Mission Control's north star is the master blueprint: fold it in from a fresh worktree on main (ops blueprint fold), then ask Lannon before opening its PR." : "No part changed shape: the blueprint needs no fold for it.")
      : o.draft
        ? `A part changed shape (${o.draft.line}): the north star's next version is drafted at ${o.draft.path}. Read it, change what's wrong, then ops northstar propose ${r.epic} --file ${o.draft.path} --from "${r.key} r${r.revision}". It waits on Lannon's approve; nothing changes in the north star until then.`
        : r.star ? "No part changed shape: nothing to propose." : `Draw ${r.epic ?? "the epic"}'s north star first (ops northstar show ${r.epic ?? "<EPIC>"}), with these files in it.`,
  ];
  return L.join("\n");
}
