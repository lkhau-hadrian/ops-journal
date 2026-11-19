// Running docs (#108): one living HTML doc per department (or project) that agents add to,
// instead of a new file per request. Each addition is a section: the page they'd have written,
// kept whole with its own styles. Everything is local, under ~/.ops/docs:
//
//   docs/<dept>/<doc>/doc.json                 the doc: title, status, order, its sections
//   docs/<dept>/<doc>/s/<section>/v<n>.html    every saved text of a section (never overwritten)
//   docs/<dept>/<doc>/s/<section>/v<n>.txt     the same, as plain text, for search
//   docs/<dept>/<doc>/s/where-things-stand/    its summary (lib/doc-kit.ts), kept current on every change
//   docs/<dept>/<doc>/heights.json             how tall each section's page is in the reader
//   docs/<dept>/<doc>/ink.json                 Lannon's ink on it (lib/doc-ink.ts)
//   docs/<dept>/<doc>/ink.log.jsonl            every ink save, as what changed
//   docs/state.json                            recent, pinned, where he left each doc
//   docs/suggestions.json                      agents' "start a new doc?" cards
//
// Every doc reads as the same five chapters (docs-types.ts CHAPTERS); a section is filed in
// exactly one, and nothing here can rename, reorder or remove a chapter.
// A doc has a name (its line: "legal", "nda-portal"); only one doc per name runs at a time.
// "New doc" archives the running one (still readable) and opens a fresh one. Server only.
import fs from "node:fs";
import path from "node:path";
import { readJson, writeFileAtomic, writeJson } from "./atomic.ts";
import { withLock } from "./lock.ts";
import { OPS_HOME, now } from "./store.ts";
import { DEPARTMENTS, prettyName } from "./departments.ts";
import { SUMMARY_ID, chapterOf, isChapter, lineOfHtml, pagesOf, summaryPage } from "./doc-kit.ts";
import { cleanInk, inkDiff, type Ink } from "./doc-ink.ts";
import { CHAPTERS, type BoardLine, type ChapterId, type DocHeights, type DocMeta, type DocPlace, type DocRef, type DocRow, type DocsState, type DocSuggestion, type SearchHit, type Section } from "./docs-types.ts";
export type * from "./docs-types.ts";

export const docsRoot = () => process.env.OPS_DOCS ?? path.join(OPS_HOME, "docs");
const ID = /^[a-z0-9][a-z0-9-]{0,79}$/;
export const slugOf = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "doc";
const stamp = (d = new Date()) => `${d.toLocaleDateString("en-CA").replace(/-/g, "")}-${d.toTimeString().slice(0, 5).replace(":", "")}`;
/** Today in Lannon's own time zone, for a section's id: "2026-11-18", not UTC's tomorrow. */
const localDay = () => new Date().toLocaleDateString("en-CA");
const rid = () => Math.random().toString(36).slice(2, 8);

const must = (id: string, what: string) => { if (!ID.test(id)) throw new Error(`bad ${what} "${id}"`); return id; };
export const docDir = (dept: string, doc: string) => path.join(docsRoot(), must(dept, "department"), must(doc, "doc"));
const metaFile = (dept: string, doc: string) => path.join(docDir(dept, doc), "doc.json");
const secDir = (dept: string, doc: string, sid: string) => path.join(docDir(dept, doc), "s", must(sid, "section"));
const secOf = (m: DocMeta, sid: string) => (m.summary?.id === sid ? m.summary : m.sections.find((s) => s.id === sid));
/** The chapter a new section is filed in: it has to be named, and it has to be one of the five. */
const filed = (v: unknown): ChapterId => (isChapter(v) ? v : (() => { throw new Error(`which chapter? Every section goes in one: ${CHAPTERS.map((c) => c.id).join(" | ")}`); })());
/** A department's name: the listed one, else what its own doc is called (a department found on the board), else made from its id. */
const deptLabel = (id: string) => DEPARTMENTS.find((d) => d.id === id)?.name ?? (id === "mc" ? "Mission Control" : readDoc(id, id)?.title ?? prettyName(id));

/** A department id from what a person or a folder calls it: "legal", "Legal", "EnterpriseApps". */
export function deptIdFor(name: string): string {
  const n = name.toLowerCase().replace(/[^a-z0-9]/g, "");
  const alias: Record<string, string> = { enterpriseapps: "entapps", peopleops: "people-ops" };
  const d = DEPARTMENTS.find((x) => x.id.replace(/-/g, "") === n || x.name.toLowerCase().replace(/[^a-z0-9]/g, "") === n || x.tags.some((t) => t.replace(/[^a-z0-9]/g, "") === n));
  return d?.id ?? alias[n] ?? slugOf(name);
}

export function readDoc(dept: string, doc: string): DocMeta | null {
  try { return readJson<DocMeta>(metaFile(dept, doc)); } catch { return null; }
}
function saveDoc(m: DocMeta) { writeJson(metaFile(m.dept, m.id), m); }
/** Read → change → save one doc under its lock, so the app and an agent's `ops doc` never undo each other. */
export function changeDoc<T>(dept: string, doc: string, fn: (m: DocMeta) => T): T {
  let project = false;
  const r = withLock(metaFile(dept, doc), () => {
    const m = readDoc(dept, doc);
    if (!m) throw new Error(`no doc ${dept}/${doc}`);
    const r = fn(m);
    for (const s of m.sections) s.chapter ??= chapterOf(s); // one filed before chapters is filed now, where it already read
    syncSummary(m);
    saveDoc(m);
    project = !!m.project && m.status === "running";
    return r;
  });
  if (project) syncParent(dept, doc);
  return r;
}
/** A project's doc changed: its department's own doc picks the change up in its summary, so nothing is written twice. */
function syncParent(dept: string, doc: string) {
  const p = runningDoc(dept);
  if (!p || p.id === doc || p.project) return;
  withLock(metaFile(dept, p.id), () => { const m = readDoc(dept, p.id); if (m) { syncSummary(m); saveDoc(m); } });
}
/** A department's own doc lists its projects' docs: the running ones under it. */
const kidsOf = (m: DocMeta) => (m.project || lineOf(m) !== m.dept ? [] : listDocs(m.dept).filter((r) => r.status === "running" && r.project && r.id !== m.id).flatMap((r) => readDoc(r.dept, r.id) ?? []));

const textOf = (html: string) => html.replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();
export const titleOfHtml = (html: string) => (/<title>([^<]*)<\/title>/i.exec(html) ?? /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html))?.[1].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim() ?? "";

function writeVersion(dept: string, doc: string, sid: string, n: number, html: string) {
  const dir = secDir(dept, doc, sid);
  const f = path.join(dir, `v${n}.html`);
  if (fs.existsSync(f)) throw new Error(`version ${n} of ${sid} already saved`); // versions are never overwritten
  writeFileAtomic(f, html);
  writeFileAtomic(path.join(dir, `v${n}.txt`), textOf(html));
}

/** A section's text: its newest version, or the one asked for. A doc that hasn't saved its summary yet gets it from what it holds. */
export function sectionHtml(dept: string, doc: string, sid: string, n?: number): string | null {
  const m = readDoc(dept, doc), s = m && secOf(m, sid);
  if (m && sid === SUMMARY_ID && !s && !n) return summaryPage(m, m.project ? deptLabel(m.dept) : m.title, null, undefined, kidsOf(m));
  const v = n ?? s?.versions.at(-1)?.n;
  if (!s || !v) return null;
  try { return fs.readFileSync(path.join(secDir(dept, doc, sid), `v${v}.html`), "utf8"); } catch { return null; }
}

// ---- docs ---------------------------------------------------------------------------------

export function listDocs(dept?: string): DocRow[] {
  const root = docsRoot();
  const depts = dept ? [dept] : safeDirs(root);
  return depts.flatMap((d) => safeDirs(path.join(root, d)).flatMap((id) => {
    const m = readDoc(d, id);
    if (!m) return [];
    const live = m.sections.filter((s) => !s.deleted);
    const updated = [m.created, ...live.map((s) => s.versions.at(-1)?.at ?? s.added)].sort().at(-1)!;
    return [{ id: m.id, dept: m.dept, project: m.project, title: m.title, status: m.status, created: m.created, archived: m.archived, source: m.source, look: m.look, count: live.length, updated }];
  })).sort((a, b) => a.dept.localeCompare(b.dept) || (a.status === b.status ? b.updated.localeCompare(a.updated) : a.status === "running" ? -1 : 1));
}
const safeDirs = (p: string) => { try { return fs.readdirSync(p, { withFileTypes: true }).filter((e) => e.isDirectory() && ID.test(e.name)).map((e) => e.name); } catch { return []; } };

/** A doc's line: its name without the date stamp a new doc gets ("legal-20261118-0930" → "legal"). */
export const lineOf = (m: Pick<DocMeta, "id">) => m.id.replace(/-\d{8}-\d{4}(-[a-z0-9]{6})?$/, "");

/** The running doc on a line (a department's own line is named after it), or null. */
export function runningDoc(dept: string, name = dept): DocMeta | null {
  const rows = listDocs(dept).filter((r) => r.status === "running" && lineOf(r) === name);
  return rows.length ? readDoc(dept, rows[0].id) : null;
}

/**
 * Starts a doc on a line. If one is running there it is archived first (still readable).
 * Only Lannon starts docs: from the Docs tab, or `ops doc new` in his own terminal.
 */
export function newDoc(dept: string, opts: { name?: string; title?: string; project?: string; order?: DocMeta["order"] } = {}): { doc: DocMeta; archived: DocMeta | null } {
  must(dept, "department");
  const name = slugOf(opts.name ?? dept);
  const prev = runningDoc(dept, name);
  const archived = prev ? changeDoc(dept, prev.id, (m) => { m.status = "archived"; m.archived = now(); return m; }) : null;
  const at = now();
  // The first doc on a line is just its name; later ones carry the day they started.
  const id = !fs.existsSync(path.join(docsRoot(), dept, name)) ? name : `${name}-${stamp()}${fs.existsSync(path.join(docsRoot(), dept, `${name}-${stamp()}`)) ? `-${rid()}` : ""}`;
  const doc: DocMeta = {
    id, dept, project: opts.project ?? prev?.project, title: opts.title ?? prev?.title ?? (opts.project ?? deptLabel(dept)),
    status: "running", order: opts.order ?? prev?.order ?? "newest-top", created: at, sections: [],
    look: prev?.look, // absent: its pages show as written
  };
  fs.mkdirSync(docDir(dept, id), { recursive: true });
  withLock(metaFile(dept, id), () => { syncSummary(doc); saveDoc(doc); }); // all five chapters from the start
  if (doc.project) syncParent(dept, id);
  return { doc, archived };
}

/**
 * Adds a section to a line's running doc (made on first use, so the first `ops doc append`
 * for a department needs no setup), in the chapter named: there is no adding without one. A
 * living section with the same title in that chapter is updated in place instead: a new
 * version, the old ones kept. A log section is never changed by an agent.
 */
export function appendSection(dept: string, input: { title: string; html: string; chapter: ChapterId; project?: string; doc?: string; by?: string; key?: string; living?: boolean; line?: string }): { doc: DocMeta; section: Section; updated: boolean } {
  const chapter = filed(input.chapter), project = input.project?.trim() || undefined;
  const title = input.title.trim().replace(/\s+/g, " ");
  if (!title) throw new Error("a section needs a title");
  if (!input.html.trim()) throw new Error("a section needs some HTML");
  const name = slugOf(input.doc ?? dept);
  const cur = runningDoc(dept, name) ?? newDoc(dept, { name }).doc;
  return changeDoc(dept, cur.id, (m) => {
    const by = input.by ?? "agent", at = now(), line = input.line?.trim() || lineOfHtml(input.html) || undefined;
    const same = input.living ? m.sections.find((s) => s.kind === "living" && !s.deleted && chapterOf(s) === chapter && s.title.toLowerCase() === title.toLowerCase()) : undefined;
    if (same) {
      const n = (same.versions.at(-1)?.n ?? 0) + 1;
      writeVersion(dept, m.id, same.id, n, input.html);
      same.versions.push({ n, at, by, bytes: Buffer.byteLength(input.html) });
      same.line = line;
      return { doc: m, section: same, updated: true };
    }
    const taken = new Set(m.sections.map((s) => s.id));
    let sid = `${localDay()}-${slugOf(title).slice(0, 40)}`;
    while (taken.has(sid)) sid = `${sid.slice(0, 70)}-${rid()}`;
    writeVersion(dept, m.id, sid, 1, input.html);
    const section: Section = { id: sid, title, kind: input.living ? "living" : "log", chapter, project, added: at, by, key: input.key, line, versions: [{ n: 1, at, by, bytes: Buffer.byteLength(input.html) }] };
    if (m.order === "newest-top") m.sections.unshift(section); else m.sections.push(section);
    return { doc: m, section, updated: false };
  });
}

/** Lannon's own addition to a doc he has open (from the chat, a note): a new section in that doc, running or not, in the chapter he picked. */
export function addSection(dept: string, doc: string, input: { title: string; html: string; chapter: ChapterId; by?: string; key?: string; note?: string; line?: string }): Section {
  const chapter = filed(input.chapter);
  const title = input.title.trim().replace(/\s+/g, " ");
  if (!title) throw new Error("a section needs a title");
  if (!input.html.trim()) throw new Error("a section needs some HTML");
  return changeDoc(dept, doc, (m) => {
    const by = input.by ?? "lannon", at = now(), taken = new Set(m.sections.map((s) => s.id));
    let sid = `${localDay()}-${slugOf(title).slice(0, 40)}`;
    while (taken.has(sid)) sid = `${sid.slice(0, 70)}-${rid()}`;
    writeVersion(dept, m.id, sid, 1, input.html);
    const section: Section = { id: sid, title, kind: "log", chapter, added: at, by, key: input.key, line: input.line?.trim() || lineOfHtml(input.html) || undefined, versions: [{ n: 1, at, by, note: input.note, bytes: Buffer.byteLength(input.html) }] };
    if (m.order === "newest-top") m.sections.unshift(section); else m.sections.push(section);
    return section;
  });
}

/** Lannon's edit of a section's text in the app: a new version; every earlier one stays. */
export function editSection(dept: string, doc: string, sid: string, html: string, by = "lannon", note?: string): Section {
  if (!html.trim()) throw new Error("an empty section: delete it instead");
  return changeDoc(dept, doc, (m) => {
    if (sid === SUMMARY_ID && !m.summary) syncSummary(m); // his first edit of a summary that was only shown so far
    const s = secOf(m, sid) ?? (() => { throw new Error(`no section ${sid}`); })();
    const n = (s.versions.at(-1)?.n ?? 0) + 1;
    writeVersion(dept, doc, sid, n, html);
    s.versions.push({ n, at: now(), by, note, bytes: Buffer.byteLength(html) });
    return s;
  });
}

/** Brings an earlier text back, as a new version on top (the history only ever grows). */
export function restoreVersion(dept: string, doc: string, sid: string, n: number, by = "lannon"): Section {
  const html = sectionHtml(dept, doc, sid, n);
  if (html == null) throw new Error(`no version ${n} of ${sid}`);
  return editSection(dept, doc, sid, html, by, `restored version ${n}`);
}

/** Hides a section from the doc. Its versions stay on disk, and `undelete` brings it back. A chapter, or chapter 1's summary, is not a section to delete. */
export function deleteSection(dept: string, doc: string, sid: string, undelete = false): Section {
  if (sid === SUMMARY_ID) throw new Error("the summary is chapter 1 of every doc: it can be edited, not deleted");
  return changeDoc(dept, doc, (m) => {
    const s = secOf(m, sid) ?? (() => { throw new Error(`no section ${sid}`); })();
    if (undelete) delete s.deleted; else s.deleted = now();
    return s;
  });
}

/** Puts the sections in the order given (ids not named keep their place at the end). A section stays in its chapter: only its place among that chapter's entries moves. */
export function reorderSections(dept: string, doc: string, ids: string[]): string[] {
  return changeDoc(dept, doc, (m) => {
    const by = new Map(m.sections.map((s) => [s.id, s]));
    const first = ids.flatMap((id) => (by.has(id) ? [by.get(id)!] : []));
    m.sections = [...first, ...m.sections.filter((s) => !ids.includes(s.id))];
    return m.sections.map((s) => s.id);
  });
}

export function setDoc(dept: string, doc: string, patch: Partial<Pick<DocMeta, "title" | "order" | "project" | "look">>): DocMeta {
  return changeDoc(dept, doc, (m) => {
    if (patch.look) m.look = patch.look;
    if (patch.title?.trim()) m.title = patch.title.trim();
    if (patch.project !== undefined) m.project = patch.project.trim() || undefined;
    if (patch.order && patch.order !== m.order) { m.order = patch.order; m.sections.reverse(); }
    return m;
  });
}

export function addPdf(dept: string, doc: string, file: string, sections: number) {
  changeDoc(dept, doc, (m) => { (m.pdfs ??= []).push({ at: now(), path: file, sections }); });
}

// ---- the summary: a running doc's cover, kept current ----------------------------------------

/** A new version of a running doc's summary whenever its title, facts, tickets or timeline changed (or `stand` is given). */
function syncSummary(m: DocMeta, stand?: { html: string; by: string }) {
  const cur = m.summary;
  if (m.status !== "running") return;
  const n = cur?.versions.at(-1)?.n ?? 0;
  let prev: string | null = null;
  try { if (n) prev = fs.readFileSync(path.join(secDir(m.dept, m.id, SUMMARY_ID), `v${n}.html`), "utf8"); } catch {}
  const html = summaryPage(m, m.project || lineOf(m) !== m.dept ? deptLabel(m.dept) : m.title, prev, stand?.html, kidsOf(m));
  if (html === prev) return;
  const at = now(), by = stand?.by ?? "mission-control";
  writeVersion(m.dept, m.id, SUMMARY_ID, n + 1, html);
  m.summary = { ...(cur ?? { id: SUMMARY_ID, title: "Where things stand", kind: "living" as const, chapter: "stand" as const, added: at, by }), versions: [...(cur?.versions ?? []), { n: n + 1, at, by, bytes: Buffer.byteLength(html) }] };
}

/** Where a line's running doc stands, in plain words (HTML blocks): the summary's own part, kept across every new section. */
export function setStand(dept: string, input: { html: string; doc?: string; by?: string }): DocMeta {
  const cur = runningDoc(dept, slugOf(input.doc ?? dept)) ?? (() => { throw new Error(`no running doc for ${dept}`); })();
  return changeDoc(dept, cur.id, (m) => { syncSummary(m, { html: input.html, by: input.by ?? "agent" }); return m; });
}

/** What Jira's board says about a doc's scope, kept on the doc and shown in its summary. Facts from the board only. */
export function setBoard(dept: string, doc: string, board: { projects?: BoardLine[]; tickets: BoardLine[]; done?: number }): DocMeta {
  return changeDoc(dept, doc, (m) => { m.board = { at: now(), ...board }; return m; });
}

/** A department on the board and its projects (Jira epics), for `startDocs`. */
export type Scope = { dept: string; name?: string; epics: { key: string; title: string }[] };
/**
 * A running doc for every department and every project given that has none: the department's
 * own (its director's), and one per project (its project manager's). Run again, it makes none.
 */
export function startDocs(scopes: Scope[], dry = false): { doc: string; title: string; project?: string }[] {
  const made: { doc: string; title: string; project?: string }[] = [];
  for (const sc of scopes) {
    const running = listDocs(sc.dept).filter((d) => d.status === "running");
    if (!running.some((d) => lineOf(d) === sc.dept && !d.project)) { made.push({ doc: `${sc.dept}/${sc.dept}`, title: sc.name ?? deptLabel(sc.dept) }); if (!dry) newDoc(sc.dept, { title: sc.name }); }
    for (const e of sc.epics) {
      if (running.some((d) => d.project?.toLowerCase() === e.key.toLowerCase())) continue;
      made.push({ doc: `${sc.dept}/${dry ? slugOf(e.key) : newDoc(sc.dept, { name: e.key, title: e.title, project: e.key }).doc.id}`, title: e.title, project: e.key });
    }
  }
  return made;
}

/**
 * Each Start card's waiting page goes into its doc under Meetings and notes (its project's doc
 * when the page names one that has a doc, else its department's own), and the card is cleared.
 * The page is kept, moved to _pending/added. A card whose doc doesn't exist yet is left.
 */
export function filePending(dry = false, planned: { doc: string; project?: string }[] = []): { card: string; doc: string | null }[] {
  const out: { card: string; doc: string | null }[] = [];
  for (const s of readSuggestions()) {
    const p = pendingFor(s);
    if (!p) continue;
    // In a dry run the docs that would be started count as there, so each note shows where it would go.
    const running = [...listDocs(s.dept).filter((d) => d.status === "running"), ...planned.filter((x) => x.doc.startsWith(`${s.dept}/`)).map((x) => ({ dept: s.dept, id: x.doc.split("/")[1], project: x.project }))];
    const to = (p.epic && running.find((d) => d.project?.toLowerCase() === p.epic!.toLowerCase())) || running.find((d) => lineOf(d) === s.dept && !d.project);
    out.push({ card: s.title, doc: to ? `${to.dept}/${to.id}` : null });
    if (dry || !to) continue;
    const html = fs.readFileSync(p.file, "utf8");
    appendSection(s.dept, { doc: lineOf(to), title: titleOfHtml(html) || s.title, html, chapter: "notes", key: p.epic, by: s.by });
    withLock(sugFile(), () => writeJson(sugFile(), readSuggestions().filter((x) => x.id !== s.id)));
    fs.mkdirSync(path.join(path.dirname(p.file), "added"), { recursive: true });
    fs.renameSync(p.file, path.join(path.dirname(p.file), "added", path.basename(p.file)));
  }
  return out;
}

// ---- suggestions: agents may only ask -----------------------------------------------------

const sugFile = () => path.join(docsRoot(), "suggestions.json");
export const readSuggestions = (): DocSuggestion[] => { try { return readJson<DocSuggestion[]>(sugFile()); } catch { return []; } };
export function suggestDoc(s: Omit<DocSuggestion, "id" | "at">): DocSuggestion {
  return withLock(sugFile(), () => {
    const all = readSuggestions().filter((x) => !(x.dept === s.dept && x.title.toLowerCase() === s.title.toLowerCase()));
    const row = { ...s, id: `ds_${rid()}`, at: now() };
    writeJson(sugFile(), [...all, row]);
    return row;
  });
}
/**
 * The page waiting for a card, in docs/_pending/<dept>[-<EPIC>].html: the department's only one,
 * else the one whose headings name the card's title. Null when none matches.
 */
export function pendingFor(s: Pick<DocSuggestion, "dept" | "title">): { file: string; epic?: string } | null {
  const dir = path.join(docsRoot(), "_pending");
  let names: string[] = [];
  try { names = fs.readdirSync(dir).filter((f) => f.endsWith(".html")); } catch { return null; }
  const mine = names.flatMap((f) => { const m = /^(.+?)(?:-([A-Z][A-Z0-9]+-\d+))?\.html$/.exec(f); return m && m[1] === s.dept ? [{ file: path.join(dir, f), epic: m[2] }] : []; });
  if (mine.length <= 1) return mine[0] ?? null;
  const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const want = norm(s.title);
  return mine.find((c) => [...fs.readFileSync(c.file, "utf8").matchAll(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi)].some((h) => norm(h[1].replace(/<[^>]+>/g, "")) === want)) ?? null;
}

/** Lannon's answer: start makes the doc (with the page waiting for it as its first section), no drops the card. */
export function answerSuggestion(id: string, start: boolean): DocMeta | null {
  const s = withLock(sugFile(), () => {
    const all = readSuggestions(), s = all.find((x) => x.id === id);
    if (!s) throw new Error(`no suggestion ${id}`);
    writeJson(sugFile(), all.filter((x) => x.id !== id));
    return s;
  });
  if (!start) return null;
  const name = slugOf(s.project ?? s.title);
  const p = pendingFor(s);
  const doc = newDoc(s.dept, { name, title: s.title, project: s.project ?? p?.epic }).doc;
  if (!p) return doc;
  const html = fs.readFileSync(p.file, "utf8");
  const title = titleOfHtml(html) || s.title;
  return appendSection(s.dept, { doc: name, title, html, chapter: chapterOf({ id: "", title, by: s.by }), key: p.epic, by: s.by }).doc;
}

// ---- where he was -------------------------------------------------------------------------

const stateFile = () => path.join(docsRoot(), "state.json");
export function readState(): DocsState {
  try { const s = readJson<Partial<DocsState>>(stateFile()); return { recent: s.recent ?? [], pinned: s.pinned ?? [], places: s.places ?? {} }; } catch { return { recent: [], pinned: [], places: {} }; }
}
const same = (a: DocRef, b: DocRef) => a.dept === b.dept && a.doc === b.doc;
export function touchState(ref: DocRef, change: { opened?: boolean; pin?: boolean; place?: Omit<DocPlace, "at"> }): DocsState {
  must(ref.dept, "department"); must(ref.doc, "doc");
  return withLock(stateFile(), () => {
    const s = readState();
    if (change.opened) s.recent = [ref, ...s.recent.filter((r) => !same(r, ref))].slice(0, 8);
    if (change.pin === true && !s.pinned.some((r) => same(r, ref))) s.pinned.push(ref);
    if (change.pin === false) s.pinned = s.pinned.filter((r) => !same(r, ref));
    if (change.place) s.places[`${ref.dept}/${ref.doc}`] = { ...change.place, at: now() };
    writeJson(stateFile(), s);
    return s;
  });
}

// ---- heights: the reader's last measure of each section, so nothing opens as a blank block ----

const heightsFile = (dept: string, doc: string) => path.join(docDir(dept, doc), "heights.json");
export const readHeights = (dept: string, doc: string): DocHeights => { try { return readJson<DocHeights>(heightsFile(dept, doc)); } catch { return {}; } };
export function saveHeights(dept: string, doc: string, patch: DocHeights): DocHeights {
  if (!readDoc(dept, doc)) throw new Error(`no doc ${dept}/${doc}`);
  return withLock(heightsFile(dept, doc), () => {
    const cur = readHeights(dept, doc);
    const next = Object.entries(patch).filter(([sid, v]) => ID.test(sid) && v?.h > 0 && v.h < 400_000 && (cur[sid]?.h !== Math.round(v.h) || cur[sid]?.n !== v.n));
    for (const [sid, v] of next) cur[sid] = { h: Math.round(v.h), n: Number(v.n) || 0 };
    if (next.length) writeJson(heightsFile(dept, doc), cur);
    return cur;
  });
}

// ---- search -------------------------------------------------------------------------------

/** Every doc's titles, section text and Lannon's notes, for a word or phrase. */
export function searchDocs(q: string, limit = 40): SearchHit[] {
  const t = q.trim().toLowerCase();
  if (t.length < 2) return [];
  const hits: SearchHit[] = [];
  const snip = (text: string, i: number) => (i > 40 ? "…" : "") + text.slice(Math.max(0, i - 40), i + t.length + 80).trim() + "…";
  for (const r of listDocs()) {
    const m = readDoc(r.dept, r.id);
    if (!m) continue;
    const base = { dept: m.dept, doc: m.id, docTitle: m.title };
    if (m.title.toLowerCase().includes(t)) hits.push({ ...base, where: "title", snippet: m.title });
    for (const s of pagesOf(m)) {
      if (s.title.toLowerCase().includes(t)) hits.push({ ...base, section: s.id, sectionTitle: s.title, where: "title", snippet: s.title });
      let text = "";
      try { text = fs.readFileSync(path.join(secDir(m.dept, m.id, s.id), `v${s.versions.at(-1)?.n}.txt`), "utf8"); } catch {}
      const i = text.toLowerCase().indexOf(t);
      if (i >= 0) hits.push({ ...base, section: s.id, sectionTitle: s.title, where: "text", snippet: snip(text, i) });
    }
    try {
      const ink = readJson<{ shapes: { kind: string; text?: string; s?: string; from?: { s: string } }[] }>(path.join(docDir(m.dept, m.id), "ink.json"));
      for (const n of ink.shapes ?? []) {
        const i = (n.text ?? "").toLowerCase().indexOf(t), sid = n.s ?? n.from?.s;
        if (i >= 0) hits.push({ ...base, section: sid, sectionTitle: sid ? secOf(m, sid)?.title : undefined, where: "note", snippet: snip(n.text!, i) });
      }
    } catch {}
    if (hits.length >= limit) break;
  }
  // His own notes first: they're what he's looking for when he searches.
  return hits.sort((a, b) => (a.where === "note" ? 0 : 1) - (b.where === "note" ? 0 : 1)).slice(0, limit);
}

// ---- the one-time import of ~/Documents/remarkable ----------------------------------------

/**
 * Brings the reMarkable folder's HTML in as archived docs, one per department topic, a section
 * per file in date order. A read-only copy: the originals are never moved or changed. Run once;
 * a topic already imported is skipped, so running it again is harmless.
 */
const month = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
/** "Sep 2026" or "Sep – Nov 2026": the months an imported topic's reports cover. */
const span = (a: string, b: string) => (month(a) === month(b) ? month(a) : a.slice(0, 4) === b.slice(0, 4) ? `${month(a).split(" ")[0]} – ${month(b)}` : `${month(a)} – ${month(b)}`);

export function importLibrary(root: string): { imported: { dept: string; doc: string; sections: number }[]; skipped: string[] } {
  const imported: { dept: string; doc: string; sections: number }[] = [], skipped: string[] = [];
  const dirs = (p: string) => { try { return fs.readdirSync(p, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith(".")).map((e) => e.name).sort(); } catch { return []; } };
  for (const folder of dirs(root)) {
    const dept = deptIdFor(folder);
    for (const topic of dirs(path.join(root, folder))) {
      const files = fs.readdirSync(path.join(root, folder, topic)).filter((f) => f.endsWith(".html")).sort();
      if (!files.length) continue;
      const id = `${slugOf(topic)}-archive`;
      if (fs.existsSync(path.join(docsRoot(), dept, id, "doc.json"))) { skipped.push(`${dept}/${id}`); continue; }
      const sections: Section[] = [];
      for (const f of files) {
        const html = fs.readFileSync(path.join(root, folder, topic, f), "utf8");
        const date = /^(\d{4}-\d{2}-\d{2})/.exec(f)?.[1] ?? "";
        const at = date ? `${date}T12:00:00.000Z` : now();
        let sid = slugOf(f.replace(/\.html$/, "")).slice(0, 70);
        if (sections.some((s) => s.id === sid)) sid = `${sid}-${rid()}`;
        writeVersion(dept, id, sid, 1, html);
        sections.push({ id: sid, title: titleOfHtml(html) || f, kind: "log", chapter: "changes", added: at, by: "import", versions: [{ n: 1, at, by: "import", note: `copied from ${folder}/${topic}/${f}`, bytes: Buffer.byteLength(html) }] });
      }
      sections.reverse(); // newest at the top
      const doc: DocMeta = {
        id, dept, project: topic, title: `Reports ${span(sections.at(-1)!.added, sections[0].added)}`,
        status: "archived", order: "newest-top", created: sections.at(-1)!.added, archived: now(), source: path.join(root, folder, topic), sections,
      };
      withLock(metaFile(dept, id), () => saveDoc(doc));
      imported.push({ dept, doc: id, sections: sections.length });
    }
  }
  return { imported, skipped };
}

// ---- ink ----------------------------------------------------------------------------------

const inkFile = (dept: string, doc: string) => path.join(docDir(dept, doc), "ink.json");
export function readInk(dept: string, doc: string): { shapes: Ink[]; rev: number } {
  try { const r = readJson<{ shapes: unknown; rev?: number }>(inkFile(dept, doc)); return { shapes: cleanInk(r.shapes), rev: r.rev ?? 0 }; } catch { return { shapes: [], rev: 0 }; }
}
/**
 * Saves a doc's ink whole, as the reader has it after a stroke. Under the doc's ink lock; each
 * save appends what changed to ink.log.jsonl, so the history keeps every stroke ever drawn.
 */
export function saveInk(dept: string, doc: string, shapes: unknown): { rev: number; count: number } {
  if (!readDoc(dept, doc)) throw new Error(`no doc ${dept}/${doc}`);
  const next = cleanInk(shapes);
  return withLock(inkFile(dept, doc), () => {
    const cur = readInk(dept, doc), d = inkDiff(cur.shapes, next), rev = cur.rev + 1;
    if (!d.added.length && !d.changed.length && !d.removed.length) return { rev: cur.rev, count: next.length };
    writeJson(inkFile(dept, doc), { rev, at: now(), shapes: next });
    fs.appendFileSync(path.join(docDir(dept, doc), "ink.log.jsonl"), JSON.stringify({ rev, at: now(), ...d }) + "\n");
    return { rev, count: next.length };
  });
}
