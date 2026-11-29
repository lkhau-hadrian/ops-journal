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
//   docs/log.jsonl                             who started, archived, renamed or added to which doc, and when (#137)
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
import { cleanInk, inkDiff, mergeInk, type Ink, type SinceBase } from "./doc-ink.ts";
import { briefOf } from "./doc-brief.ts";
import { PARTS, partsOf, renderWriteup, withPart, type PartData, type PartId, type Subject, type Writeup } from "./framework.ts";
import { fingerprint } from "./ink-anchor.ts";
import { SUMMARY_ID, WAITING_ID, chapterOf, collapseLive, clearedAs, isChapter, lineOfHtml, pagesOf, sameWords, summaryPage, waitingPage } from "./doc-kit.ts";
import { keyOf, post, seatOf } from "./inbox.ts";
import { CHAPTERS, OUTLOOKS, type BoardLine, type DrawnOn, type Brief, type Cleared, type ChapterId, type DocHeights, type DocMeta, type Outlook, type Waiting, type WaitingRow, type DocPlace, type DocRef, type DocRow, type DocsState, type DocSuggestion, type PartOwner, type SearchHit, type Section, type Suggestion } from "./docs-types.ts";
import { planKeyOf } from "./plan.ts";
import { readPlanFile } from "./plan-store.ts";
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

// ---- the log: who did what to which doc (#137) ------------------------------------------------

/** One thing done to a doc. `by` is whoever did it: a seat, "lannon", or "mission-control" for the app itself. */
export type LogLine = { at: string; by: string; did: "started" | "archived" | "renamed" | "look" | "added" | "edited" | "restored" | "deleted" | "brought back" | "stood" | "cleared" | "uncleared" | "suggested" | "dismissed"; doc: string; what?: string };
const logFile = () => path.join(docsRoot(), "log.jsonl");
/** Writes one line. A log that can't be written never stops the change it records. */
function logDid(line: Omit<LogLine, "at">) {
  try { fs.mkdirSync(docsRoot(), { recursive: true }); fs.appendFileSync(logFile(), JSON.stringify({ at: now(), ...line }) + "\n"); } catch { /* the change still stands */ }
}
/** The log, newest first: every line, or one department's. */
export function readLog(dept?: string, limit = 200): LogLine[] {
  let raw = "";
  try { raw = fs.readFileSync(logFile(), "utf8"); } catch { return []; }
  const rows = raw.split("\n").flatMap((l) => { try { return l.trim() ? [JSON.parse(l) as LogLine] : []; } catch { return []; } });
  return rows.filter((r) => !dept || r.doc.startsWith(`${dept}/`)).reverse().slice(0, limit);
}

// ---- a snapshot of the whole folder, kept for 14 days (#137) ---------------------------------

export const snapshotsRoot = () => process.env.OPS_DOCS_SNAPSHOTS ?? path.join(OPS_HOME, "backups", "docs");
/**
 * Copies the docs folder to snapshots/<day>, once a day (a second the same day replaces the
 * first), and keeps the newest `keep`. Only reads the docs. Returns where it went and what it dropped.
 */
export function snapshotDocs(keep = 14, day = localDay()): { path: string; files: number; dropped: string[] } {
  const root = docsRoot(), dir = path.join(snapshotsRoot(), day), tmp = `${dir}.part`;
  if (!fs.existsSync(root)) throw new Error(`no docs folder at ${root}`);
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(tmp), { recursive: true });
  fs.cpSync(root, tmp, { recursive: true, preserveTimestamps: true });
  // The copy is whole before it takes the day's name, so a snapshot is never half there.
  fs.rmSync(dir, { recursive: true, force: true });
  fs.renameSync(tmp, dir);
  const days = fs.readdirSync(snapshotsRoot()).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  const dropped = days.slice(0, Math.max(0, days.length - keep));
  for (const d of dropped) fs.rmSync(path.join(snapshotsRoot(), d), { recursive: true, force: true });
  let files = 0;
  const count = (p: string) => { for (const e of fs.readdirSync(p, { withFileTypes: true })) if (e.isDirectory()) count(path.join(p, e.name)); else files++; };
  count(dir);
  return { path: dir, files, dropped };
}
/** Whether today's snapshot is taken. */
export const snappedToday = (day = localDay()) => fs.existsSync(path.join(snapshotsRoot(), day));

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

/** A page as it is stored: every live picture emptied back to its placeholder, stamped with the plan's revision now (#192 note §5). */
const asStored = (html: string) => collapseLive(html, (r) => (r.kind === "plan" || r.kind === "design" ? readPlanFile(planKeyOf(r.key))?.revision : null));

/** Writes a version, live pictures emptied; returns what was stored. */
function writeVersion(dept: string, doc: string, sid: string, n: number, given: string, again = false): string {
  const dir = secDir(dept, doc, sid), html = asStored(given);
  const f = path.join(dir, `v${n}.html`);
  if (!again && fs.existsSync(f)) throw new Error(`version ${n} of ${sid} already saved`); // a person's or an agent's version is never overwritten
  writeFileAtomic(f, html);
  writeFileAtomic(path.join(dir, `v${n}.txt`), textOf(html));
  return html;
}

/** A section's text: its newest version, or the one asked for. A doc that hasn't saved its summary yet gets it from what it holds. */
export function sectionHtml(dept: string, doc: string, sid: string, n?: number): string | null {
  const m = readDoc(dept, doc), s = m && secOf(m, sid);
  if (m && sid === WAITING_ID) return m.standing ? waitingPage(m) : null; // shown from the doc, never stored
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
export function newDoc(dept: string, opts: { name?: string; title?: string; project?: string; order?: DocMeta["order"]; by?: string } = {}): { doc: DocMeta; archived: DocMeta | null } {
  must(dept, "department");
  const name = slugOf(opts.name ?? dept);
  const prev = runningDoc(dept, name);
  const archived = prev ? changeDoc(dept, prev.id, (m) => { m.status = "archived"; m.archived = now(); return m; }) : null;
  if (archived) logDid({ by: opts.by ?? "lannon", did: "archived", doc: `${dept}/${archived.id}`, what: "a new doc was started on its line" });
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
  logDid({ by: opts.by ?? "lannon", did: "started", doc: `${dept}/${id}`, what: doc.title });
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
  const cur = runningDoc(dept, name) ?? newDoc(dept, { name, by: input.by ?? "agent" }).doc;
  const r = changeDoc(dept, cur.id, (m) => {
    const by = input.by ?? "agent", at = now(), line = input.line?.trim() || lineOfHtml(input.html) || undefined;
    const same = input.living ? m.sections.find((s) => s.kind === "living" && !s.deleted && chapterOf(s) === chapter && s.title.toLowerCase() === title.toLowerCase()) : undefined;
    if (same) {
      const n = (same.versions.at(-1)?.n ?? 0) + 1;
      const kept = writeVersion(dept, m.id, same.id, n, input.html);
      same.versions.push({ n, at, by, bytes: Buffer.byteLength(kept) });
      same.line = line;
      return { doc: m, section: same, updated: true };
    }
    const taken = new Set(m.sections.map((s) => s.id));
    let sid = `${localDay()}-${slugOf(title).slice(0, 40)}`;
    while (taken.has(sid)) sid = `${sid.slice(0, 70)}-${rid()}`;
    const kept = writeVersion(dept, m.id, sid, 1, input.html);
    const section: Section = { id: sid, title, kind: input.living ? "living" : "log", chapter, project, added: at, by, key: input.key, line, versions: [{ n: 1, at, by, bytes: Buffer.byteLength(kept) }] };
    if (m.order === "newest-top") m.sections.unshift(section); else m.sections.push(section);
    return { doc: m, section, updated: false };
  });
  logDid({ by: input.by ?? "agent", did: r.updated ? "edited" : "added", doc: `${dept}/${r.doc.id}`, what: `${titleOf(r.section.chapter)}: ${r.section.title}` });
  return r;
}
const titleOf = (c?: ChapterId) => CHAPTERS.find((x) => x.id === c)?.title ?? "";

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
    const kept = writeVersion(dept, m.id, sid, 1, input.html);
    logDid({ by, did: "added", doc: `${dept}/${m.id}`, what: `${titleOf(chapter)}: ${title}` });
    const section: Section = { id: sid, title, kind: "log", chapter, added: at, by, key: input.key, line: input.line?.trim() || lineOfHtml(input.html) || undefined, versions: [{ n: 1, at, by, note: input.note, bytes: Buffer.byteLength(kept) }] };
    if (m.order === "newest-top") m.sections.unshift(section); else m.sections.push(section);
    return section;
  });
}

/** Lannon's edit of a section's text in the app: a new version; every earlier one stays. */
export function editSection(dept: string, doc: string, sid: string, html: string, by = "lannon", note?: string): Section {
  if (!html.trim()) throw new Error("an empty section: delete it instead");
  return changeDoc(dept, doc, (m) => {
    if (sid === SUMMARY_ID && !m.summary) syncSummary(m); // his first edit of a summary that was only shown so far
    return addVersion(m, sid, html, by, note);
  });
}

/** A new version of a section, under its doc's lock. A write-up: each part whose words changed is the writer's from now on (gh#227); the rest keep their owner. */
function addVersion(m: DocMeta, sid: string, html: string, by: string, note?: string, owner = (_id: PartId) => ownerOf(by)): Section {
  const s = secOf(m, sid) ?? (() => { throw new Error(`no section ${sid}`); })();
  const last = s.versions.at(-1), n = (last?.n ?? 0) + 1;
  const parts = s.subject && last ? ownersOf(sectionHtml(m.dept, m.id, sid, last.n), html, last.parts, owner, last.by) : undefined;
  const kept = writeVersion(m.dept, m.id, sid, n, html);
  s.versions.push({ n, at: now(), by, note, bytes: Buffer.byteLength(kept), ...(parts ? { parts } : {}) });
  logDid({ by, did: note?.startsWith("restored version") ? "restored" : "edited", doc: `${m.dept}/${m.id}`, what: `${s.title}${note ? ` (${note})` : ""}` });
  return s;
}

/**
 * One part of a write-up changed, as he asked (gh#230): a new version of the same section with
 * only that part different. Fields given replace the part's own, the rest stay; `null` removes the
 * part. By "<seat> on Lannon's word" the part is his (lannon-word), so agents' updates keep it.
 */
export function editPart(dept: string, doc: string, sid: string, id: PartId, given: PartData | null, by: string, note?: string): { section: Section; wrote: boolean } {
  return changeDoc(dept, doc, (m) => {
    const s = m.sections.find((x) => x.id === sid) ?? (() => { throw new Error(`no section ${sid} in ${dept}/${doc}: ops doc show ${dept} ${doc} lists them`); })();
    if (!s.subject) throw new Error(`${sid} isn't a write-up, so it has no parts: change it in the app instead`);
    if (s.deleted) throw new Error(`Lannon deleted ${sid}: bring it back in the doc before changing it`);
    const was = sectionHtml(dept, doc, sid) ?? "", html = withPart(was, id, given === null ? "" : { ...partsOf(was)[id], ...given });
    return html === was ? { section: s, wrote: false } : { section: addVersion(m, sid, html, by, note), wrote: true };
  });
}
// ---- write-ups (gh#227, docs/one-reporting-framework.md §4, §6): one living section per subject --

/** A subject in its one form: ticket:<KEY>, project:<EPIC>, dept:<id>; Jira keys upper-cased, gh#N and departments lower-cased. */
export function subjectOf(raw: string): string {
  const m = /^(ticket|project|dept):(\S+)$/i.exec(raw.trim().replace(/\s+/g, ""));
  if (!m) throw new Error(`a write-up's subject is ticket:<KEY>, project:<EPIC> or dept:<id>, not "${raw}"`);
  const kind = m[1].toLowerCase(), id = kind === "dept" || /^gh#\d+$/i.test(m[2]) ? m[2].toLowerCase() : m[2].toUpperCase();
  return `${kind}:${id}`;
}
const subjectParts = (subject: string): Subject => { const i = subject.indexOf(":"); return { kind: subject.slice(0, i) as Subject["kind"], id: subject.slice(i + 1) }; };
/** A write-up's section id, set by its subject: wu-ticket-entapps-310, wu-dept-legal, wu-ticket-gh-223. */
export const writeupId = (subject: string) => `wu-${slugOf(subject.replace(":", "-"))}`.slice(0, 80);

/** A part is his when he wrote it, in the app or on his word through a seat; no agent or facts refresh replaces it. */
export const isHis = (by?: string) => by === "lannon" || by === "lannon-word";
const ownerOf = (by: string) => (/ on Lannon's word$/.test(by) ? "lannon-word" : by);
/** A part's visible text, fingerprinted: markup the browser re-serializes, and a live picture drawn into it, don't count as a change. */
export const partText = (d?: PartData) => (d ? textOf(`<p>${d.status ?? ""}</p><p>${d.line ?? ""}</p>${(d.html ?? "").replace(/(<div\b[^>]*\bdata-mc-live=[^>]*>)[\s\S]*?(<\/div>)/g, "$1$2")}`) : "");
export const partHash = (d?: PartData) => fingerprint(partText(d));

/** Each part's owner after a write: a part whose visible text changed is `writer`'s, the rest keep theirs (or `fallback`, when none was kept). */
function ownersOf(before: string | null, after: string, prev: Record<string, PartOwner> | undefined, writer: (id: PartId) => string, fallback: string): Record<string, PartOwner> {
  const a = before === null ? {} : partsOf(before), b = partsOf(after), out: Record<string, PartOwner> = {};
  for (const { id } of PARTS) {
    const had = prev?.[id];
    if (!(id in a) && !(id in b)) { if (had) out[id] = had; continue; }
    const hash = partHash(b[id]);
    out[id] = before !== null && hash === partHash(a[id]) ? had ?? { hash, by: fallback } : { hash, by: writer(id) };
  }
  return out;
}

export type WriteupInput = {
  subject: string; title: string; by: string;
  /** Parts read from the facts (framework-facts.ts), each by "facts". */
  facts?: Writeup["parts"];
  /** Facts parts whose source answered: one of these with no facts now is removed. A part whose source didn't answer keeps what it had. */
  read?: PartId[];
  /** Words parts a seat wrote (stands, risks' lines), by `by`. Fields not given keep the part's current ones. */
  words?: Writeup["parts"];
  /** Where a new one goes: a running doc's id in the department (else its own running doc), and the project it's filed under. */
  doc?: string; project?: string; key?: string;
};
export type WriteupResult = { doc: DocMeta; section: Section; made: boolean; wrote: boolean; kept: PartId[]; /** his parts that got a new suggestion */ suggested: PartId[]; warning?: string };

/**
 * Writes a subject's write-up: the first time, a living section in chapter stand; after that a new
 * version of the same section, found by its subject (never its title), with only the parts given
 * changed in place (withPart), so nothing outside them moves. A part that is his keeps his words
 * and is listed in `kept`. Nothing changed: no version. He deleted it: refused.
 */
/** Where a subject's write-up is: the oldest live one in the department's running docs (more than one: a warning). One he deleted is refused. */
function writeupAt(dept: string, subject: string): { at?: { doc: string; s: Section }; warning?: string } {
  const found = listDocs(dept).filter((r) => r.status === "running").flatMap((r) => (readDoc(dept, r.id)?.sections ?? []).filter((x) => x.subject === subject).map((x) => ({ doc: r.id, s: x })));
  const live = found.filter((f) => !f.s.deleted).sort((x, y) => x.s.added.localeCompare(y.s.added));
  if (!live.length && found.length) throw new Error(`Lannon deleted the write-up for ${subject} (${dept}/${found[0].doc}): bring it back in the doc before writing to it`);
  return { at: live[0], ...(live.length > 1 ? { warning: `${live.length} write-ups for ${subject}: updating the oldest, ${dept}/${live[0].doc}#s=${live[0].s.id}` } : {}) };
}
/** A new write-up's page: the parts given, rendered whole. */
function firstWriteup(subject: string, title: string, input: WriteupInput): { html: string; parts: Writeup["parts"] } {
  const facts = input.facts ?? {}, words = input.words ?? {}, parts: Writeup["parts"] = {};
  for (const { id } of PARTS) { const d = { ...facts[id], ...words[id] }; if (id in facts || id in words) parts[id] = d; }
  return { html: renderWriteup({ subject: subjectParts(subject), title, parts }), parts };
}
/**
 * A write-up after one write: only the parts given changed in place (withPart). A part that is his
 * keeps his words (`kept`); different text is suggested beside it, one per part (gh#228), unless he
 * dismissed that text or it is suggested already. `suggestions`: the section's after this write.
 */
function nextWriteup(was: string, owners: Record<string, PartOwner> | undefined, input: WriteupInput, s: Pick<Section, "suggested" | "dismissed">, at: string, writer: (id: PartId) => string): { html: string; kept: PartId[]; suggested: PartId[]; suggestions: Section["suggested"] } {
  const facts = input.facts ?? {}, words = input.words ?? {}, cur = partsOf(was), kept: PartId[] = [], suggested: PartId[] = [];
  let html = was, sugs = s.suggested ?? [];
  for (const { id } of PARTS) {
    if (!(id in facts) && !(id in words) && !input.read?.includes(id)) continue;
    const d: PartData = id in facts || id in words ? { ...cur[id], ...facts[id], ...words[id] } : {};
    if (id in facts && !(id in words)) { delete d.status; delete d.line; delete d.html; Object.assign(d, facts[id], id === "risks" ? { html: cur.risks?.html } : {}); }
    if (isHis(owners?.[id]?.by)) {
      const hash = partHash(d), others = sugs.filter((x) => x.part !== id);
      if (hash === partHash(cur[id])) { sugs = others; continue; } // the same as his words: an old suggestion for it goes
      kept.push(id);
      if (s.dismissed?.[id] === hash || sugs.some((x) => x.part === id && x.hash === hash)) continue;
      sugs = [...others, { part: id, ...d, text: partText(d), hash, at, by: writer(id) }];
      suggested.push(id);
      continue;
    }
    html = withPart(html, id, d);
  }
  return { html, kept, suggested, suggestions: sugs.length ? sugs : undefined };
}
/** What a write would leave (Report on…'s preview, 192-8), and where: the doc and section, or the doc a new one would go in (null: none running). Nothing is written. */
/** `kept`: his parts, which keep his words; `suggested`: those of them this write would suggest new text beside (gh#228). */
export function writeupPreview(dept: string, input: WriteupInput): { html: string; doc: string | null; section: string | null; kept: PartId[]; suggested: PartId[]; changed: boolean; warning?: string } {
  const subject = subjectOf(input.subject), title = input.title.trim().replace(/\s+/g, " ") || subject, { at, warning } = writeupAt(dept, subject);
  if (!at) return { html: firstWriteup(subject, title, input).html, doc: input.doc && readDoc(dept, input.doc)?.status === "running" ? input.doc : runningDoc(dept)?.id ?? null, section: null, kept: [], suggested: [], changed: true, ...(warning ? { warning } : {}) };
  const last = at.s.versions.at(-1)!, was = sectionHtml(dept, at.doc, at.s.id, last.n) ?? "", words = input.words ?? {};
  const { html, kept, suggested } = nextWriteup(was, last.parts, input, at.s, now(), (id) => (id in words ? ownerOf(input.by) : "facts"));
  return { html, kept, suggested, doc: at.doc, section: at.s.id, changed: html !== was, ...(warning ? { warning } : {}) };
}

export function upsertWriteup(dept: string, input: WriteupInput): WriteupResult {
  const subject = subjectOf(input.subject), title = input.title.trim().replace(/\s+/g, " ") || subject, by = input.by;
  const { at: found, warning } = writeupAt(dept, subject);
  const docId = found?.doc ?? (input.doc && readDoc(dept, input.doc)?.status === "running" ? input.doc : (runningDoc(dept) ?? newDoc(dept, { by }).doc).id);
  const words = input.words ?? {}, writer = (id: PartId) => (id in words ? ownerOf(by) : "facts");
  const r = changeDoc(dept, docId, (m) => {
    const at = now(), s = found ? m.sections.find((x) => x.id === found.s.id) : undefined;
    if (!s) {
      const { html, parts } = firstWriteup(subject, title, input), taken = new Set(m.sections.map((x) => x.id));
      let sid = writeupId(subject);
      while (taken.has(sid)) sid = `${sid.slice(0, 70)}-${rid()}`;
      writeVersion(dept, m.id, sid, 1, html);
      const section: Section = { id: sid, title, kind: "living", chapter: "stand", project: input.project, added: at, by, key: input.key, line: parts.stands?.line || lineOfHtml(html) || undefined, subject,
        versions: [{ n: 1, at, by, bytes: Buffer.byteLength(html), parts: ownersOf(null, html, undefined, writer, by) }] };
      if (m.order === "newest-top") m.sections.unshift(section); else m.sections.push(section);
      return { section, made: true, wrote: true, kept: [] as PartId[], suggested: [] as PartId[] };
    }
    const last = s.versions.at(-1)!, was = sectionHtml(dept, m.id, s.id, last.n) ?? "", { html, kept, suggested, suggestions } = nextWriteup(was, last.parts, input, s, at, writer);
    if (suggestions) s.suggested = suggestions; else delete s.suggested;
    if (html === was) return { section: s, made: false, wrote: false, kept, suggested };
    const n = last.n + 1;
    writeVersion(dept, m.id, s.id, n, html);
    s.versions.push({ n, at, by, bytes: Buffer.byteLength(html), parts: ownersOf(was, html, last.parts, writer, last.by) });
    s.line = partsOf(html).stands?.line || s.line;
    return { section: s, made: false, wrote: true, kept, suggested };
  });
  const doc = readDoc(dept, docId)!;
  if (r.wrote) logDid({ by, did: r.made ? "added" : "edited", doc: `${dept}/${docId}`, what: `Where things stand: ${r.section.title}${r.kept.length ? ` (kept Lannon's ${r.kept.join(", ")})` : ""}` });
  if (r.suggested.length) logDid({ by, did: "suggested", doc: `${dept}/${docId}`, what: `${r.section.title}: ${r.suggested.join(", ")}` });
  return { doc, ...r, ...(warning ? { warning } : {}) };
}

/**
 * Lannon takes a suggested update (gh#228): its text goes into the part as a new version by him,
 * and the part goes back to whoever suggested it, so their later updates flow again (note §4.2, Q1).
 */
export function acceptSuggestion(dept: string, doc: string, sid: string, part: string, by = "lannon"): Section {
  return changeDoc(dept, doc, (m) => {
    const s = m.sections.find((x) => x.id === sid) ?? (() => { throw new Error(`no section ${sid}`); })();
    const sug = s.suggested?.find((x) => x.part === part) ?? (() => { throw new Error(`no suggested update for ${part} in ${sid}`); })();
    const { status, line, html: blocks } = sug, was = sectionHtml(dept, doc, sid) ?? "", html = withPart(was, part as PartId, { ...(status ? { status } : {}), ...(line ? { line } : {}), ...(blocks ? { html: blocks } : {}) });
    s.suggested = s.suggested!.filter((x) => x.part !== part);
    if (!s.suggested.length) delete s.suggested;
    if (s.dismissed?.[part]) delete s.dismissed[part];
    return html === was ? s : addVersion(m, sid, html, by, `accepted ${sug.by}'s update to ${part}`, () => sug.by);
  });
}

/** Lannon says no to a suggested update: it goes, and the same text isn't suggested again. His words stay as they are. */
export function dismissSuggestion(dept: string, doc: string, sid: string, part: string, by = "lannon"): Section {
  return changeDoc(dept, doc, (m) => {
    const s = m.sections.find((x) => x.id === sid) ?? (() => { throw new Error(`no section ${sid}`); })();
    const sug = s.suggested?.find((x) => x.part === part) ?? (() => { throw new Error(`no suggested update for ${part} in ${sid}`); })();
    s.suggested = s.suggested!.filter((x) => x.part !== part);
    if (!s.suggested.length) delete s.suggested;
    s.dismissed = { ...s.dismissed, [part]: sug.hash };
    logDid({ by, did: "dismissed", doc: `${dept}/${doc}`, what: `${s.title}: ${sug.by}'s update to ${part}` });
    return s;
  });
}

// ---- Thursday snapshots (gh#229, note §7): last week's write-up one click away -------------------

const PT = "America/Los_Angeles";
const ptParts = (t: number) => Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: PT, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hour12: false, weekday: "short" }).formatToParts(t).map((x) => [x.type, x.value]));
/** The instant a Pacific day's hour starts, daylight saving or not. */
const ptAt = (ymd: string, hour: number) => { const [y, m, d] = ymd.split("-").map(Number); let t = Date.UTC(y, m - 1, d, hour + 8); t += (hour - Number(ptParts(t).hour) % 24) * 3600_000; return t; };
const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** The last Thursday triage at or before `at`: Thursday 15:00 Pacific, and its tag. */
export function lastThursday(at = new Date()): { cutoff: number; tag: string } {
  const t = at.getTime(), p = ptParts(t), back = (WEEKDAY.indexOf(p.weekday) - 4 + 7) % 7;
  const day = (ymd: string, k: number) => new Date(Date.parse(`${ymd}T12:00:00Z`) - k * 86_400_000).toISOString().slice(0, 10);
  let thu = day(`${p.year}-${p.month}-${p.day}`, back);
  if (t < ptAt(thu, 15)) thu = day(thu, 7);
  const d = new Date(`${thu}T12:00:00Z`);
  return { cutoff: ptAt(thu, 15), tag: `as of Thu ${d.getUTCDate()} ${MONTH[d.getUTCMonth()]}` };
}

/**
 * Tags every living write-up with the last Thursday triage: the version that was newest at
 * Thursday 15:00 Pacific gets "as of Thu 26 Nov", so a late beat still tags what stood then.
 * Idempotent by tag; no version is written; a write-up made after the triage has nothing to tag.
 */
export function tagThursday(at = new Date()): { doc: string; section: string; n: number; tag: string }[] {
  const { cutoff, tag } = lastThursday(at), out: { doc: string; section: string; n: number; tag: string }[] = [];
  for (const r of listDocs().filter((d) => d.status === "running")) {
    const m = readDoc(r.dept, r.id);
    const due = (m?.sections ?? []).filter((s) => s.subject && !s.deleted && !s.versions.some((v) => v.tags?.includes(tag)) && s.versions.some((v) => Date.parse(v.at) <= cutoff));
    if (!due.length) continue;
    changeDoc(r.dept, r.id, (doc) => {
      for (const s of doc.sections.filter((x) => due.some((d) => d.id === x.id))) {
        if (s.versions.some((v) => v.tags?.includes(tag))) continue;
        const v = s.versions.filter((x) => Date.parse(x.at) <= cutoff).at(-1);
        if (!v) continue;
        v.tags = [...(v.tags ?? []), tag];
        out.push({ doc: `${r.dept}/${r.id}`, section: s.id, n: v.n, tag });
      }
    });
  }
  return out;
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
    logDid({ by: "lannon", did: undelete ? "brought back" : "deleted", doc: `${dept}/${doc}`, what: s.title });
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
    if (patch.look && patch.look !== m.look) logDid({ by: "lannon", did: "look", doc: `${dept}/${doc}`, what: `${m.look ?? "own"} → ${patch.look}` });
    if (patch.title?.trim() && patch.title.trim() !== m.title) logDid({ by: "lannon", did: "renamed", doc: `${dept}/${doc}`, what: `${m.title} → ${patch.title.trim()}` });
    if (patch.look) m.look = patch.look;
    if (patch.title?.trim()) m.title = patch.title.trim();
    if (patch.project !== undefined) m.project = patch.project.trim() || undefined;
    if (patch.order && patch.order !== m.order) { m.order = patch.order; m.sections.reverse(); }
    return m;
  });
}

/** A PDF saved from the doc (lib/doc-pdf.ts): where it went and how many sections it has. */
export function addPdf(dept: string, doc: string, file: string, sections: number) {
  changeDoc(dept, doc, (m) => { (m.pdfs ??= []).push({ at: now(), path: file, sections }); });
}

// ---- the summary: a running doc's cover, kept current ----------------------------------------

/**
 * Brings a running doc's summary up to date when its title, facts, board or list changed (or
 * `stand` is given). A written standing or a person's edit is a version, kept for good. Mission
 * Control's own refreshes are not: one refresh after another rewrites the same version, so the
 * history holds what people wrote and at most one refresh on top.
 */
const MACHINE = "mission-control";
function syncSummary(m: DocMeta, stand?: { html: string; by: string }) {
  const cur = m.summary;
  if (m.status !== "running") return;
  const n = cur?.versions.at(-1)?.n ?? 0;
  let prev: string | null = null;
  try { if (n) prev = fs.readFileSync(path.join(secDir(m.dept, m.id, SUMMARY_ID), `v${n}.html`), "utf8"); } catch {}
  const html = summaryPage(m, m.project || lineOf(m) !== m.dept ? deptLabel(m.dept) : m.title, prev, stand?.html, kidsOf(m));
  if (html === prev) return;
  const at = now(), by = stand?.by ?? MACHINE, last = cur?.versions.at(-1);
  // His own refresh on top of his own refresh: the same version, rewritten.
  const again = !!last && by === MACHINE && last.by === MACHINE && cur!.versions.length > 1;
  const v = again ? n : n + 1;
  writeVersion(m.dept, m.id, SUMMARY_ID, v, html, again);
  const entry = { n: v, at, by, bytes: Buffer.byteLength(html) };
  m.summary = { ...(cur ?? { id: SUMMARY_ID, title: "Where things stand", kind: "living" as const, chapter: "stand" as const, added: at, by }), versions: again ? [...cur!.versions.slice(0, -1), entry] : [...(cur?.versions ?? []), entry] };
}

/**
 * Where a line's running doc stands, in plain words (HTML blocks): the summary's own part, kept
 * across every new section, with who wrote it and when. `outlook` is its owner's one word on
 * how it's going; anything but "on track" needs its reason.
 */
export function setStand(dept: string, input: { html: string; doc?: string; by?: string; outlook?: Outlook; why?: string; at?: string; waiting?: Waiting[] }): DocMeta {
  const cur = runningDoc(dept, slugOf(input.doc ?? dept)) ?? (() => { throw new Error(`no running doc for ${dept}`); })();
  if (!input.html.replace(/<[^>]+>/g, "").trim()) throw new Error("say where things stand: it can't be empty");
  if (input.outlook && !OUTLOOKS.includes(input.outlook)) throw new Error(`the outlook is one of: ${OUTLOOKS.join(" | ")}`);
  const why = input.why?.trim().replace(/\s+/g, " ").slice(0, 160) || undefined;
  if (input.outlook && input.outlook !== "on track" && !why) throw new Error(`"${input.outlook}" needs its reason in a line: what it's waiting on, or what's in the way`);
  const by = input.by ?? "agent";
  const tidy = (t: string) => t.trim().replace(/\s+/g, " ").slice(0, 400);
  const waiting = (input.waiting ?? []).map((w) => ({ what: tidy(w.what), on: tidy(w.on) || "Lannon" })).filter((w) => w.what);
  logDid({ by, did: "stood", doc: `${dept}/${cur.id}`, what: `${input.outlook ?? "no outlook"}${why ? `: ${why}` : ""}` });
  return changeDoc(dept, cur.id, (m) => { m.standing = { at: input.at ?? now(), by, ...(input.outlook ? { outlook: input.outlook } : {}), ...(why ? { why } : {}), ...(waiting.length ? { waiting } : {}) }; syncSummary(m, { html: input.html, by }); return m; });
}

/** A status report, as a director or a project manager already writes one (lib/chain.ts Report): only what the doc needs of it. */
export type ReportLike = { level: string; scope: string; health: string; headline: string; at?: string; by?: string; next?: string[]; blocked?: { what: string; on: string }[]; needsLannon?: string[] };
const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
// Two waiting items are the same thing said twice when they name the same ticket or PR (#161,
// ENTAPPS-624, a bare 650), or share two longer words (hold folder, priority tracker).
const COMMON = new Set(["with", "from", "that", "this", "then", "into", "what", "when", "will", "have", "send", "test", "about", "after", "again", "before", "could", "first", "lannon", "lannons", "merge", "needs", "their", "there", "these", "today", "tomorrow", "until", "which", "while", "would", "staging", "production", "review", "ticket"]);
const refs = (t: string) => new Set([...t.matchAll(/(?:[A-Z][A-Z0-9]+-|#)?\b(\d{2,5})\b/g)].map((m) => m[1]));
const words = (t: string) => new Set(t.toLowerCase().replace(/'s\b/g, "").split(/[^a-z]+/).map((w) => w.replace(/s$/, "")).filter((w) => w.length >= 4 && !COMMON.has(w)));
const shared = <T,>(a: Set<T>, b: Set<T>) => [...a].filter((x) => b.has(x)).length;
const onLannon = (on: string) => /\blannon\b/i.test(on);
/** Whether two waiting items say the same thing. */
export const sameItem = (a: string, b: string) => shared(refs(a), refs(b)) > 0 || shared(words(a), words(b)) >= 2;
/**
 * Whether `item` is wholly said by `others`: every ticket or PR it names is named there, or (when
 * it names none) one of them shares two longer words with it. "#161 …; #158 …" isn't covered by
 * an item about #161 alone, so nothing it asks is lost.
 */
export const coveredBy = (item: string, others: string[]) => {
  const mine = refs(item);
  if (mine.size) return [...mine].every((r) => others.some((o) => refs(o).has(r)));
  return others.some((o) => shared(words(item), words(o)) >= 2);
};
/**
 * A director's or a project manager's report becomes its doc's "where things stand": the
 * headline in their words, then what's next, what's blocked and on whom, and what needs Lannon,
 * so the doc is current whenever they report and nobody writes it twice. Returns the doc, or
 * null when that scope has no running doc (a report never starts one). Only a report its agent
 * wrote counts: the heartbeat's own roll-up ("2 tickets reporting") isn't anyone's words. One
 * older than the standing already there is left out too.
 */
export function standFromReport(r: ReportLike, by: string): DocMeta | null {
  if ((r.level !== "director" && r.level !== "pm") || r.by === "rollup") return null;
  const epic = r.level === "pm" ? r.scope.toLowerCase() : "";
  const row = listDocs().find((d) => d.status === "running" && (epic ? d.project?.toLowerCase() === epic : d.dept === r.scope && lineOf(d) === d.dept && !d.project));
  if (!row) return null;
  const had = readDoc(row.dept, row.id)?.standing;
  if (had && r.at && had.at >= r.at) return null;
  const list = (label: string, items: string[]) => (items.length ? `<h3>${label}</h3><ul>${items.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : "");
  const blocked = r.blocked ?? [];
  // What needs Lannon and what's blocked are kept as data (the doc's "Open and next" and the view across docs show them); the prose is the headline and what's next.
  // Something blocked on Lannon that is one of his decisions already said once is that decision: kept once.
  const asks = r.needsLannon ?? [];
  const said: Waiting[] = [...asks.map((what) => ({ what, on: "Lannon" })), ...blocked.filter((b) => !(onLannon(b.on) && coveredBy(b.what, asks))).map((b) => ({ what: b.what, on: b.on }))];
  const waiting = said.filter((w, k) => !coveredBy(w.what, said.slice(0, k).filter((x) => onLannon(x.on) === onLannon(w.on)).map((x) => x.what)));
  const html = `<p>${esc(r.headline.trim())}</p>` + list("Next", (r.next ?? []).slice(0, 4));
  const outlook: Outlook = r.health === "blocked" ? "blocked" : r.health === "at-risk" ? "at risk" : "on track";
  // "At risk" and "blocked" carry their reason: the first thing blocked, else the report's own sentence.
  const why = outlook === "on track" ? undefined : blocked[0] ? `${blocked[0].what}: waiting on ${blocked[0].on}` : r.headline.trim();
  return setStand(row.dept, { doc: lineOf(row), html, outlook, why, by, at: r.at, waiting });
}

/**
 * Everything waiting, across every running doc (or one department's): what needs Lannon first,
 * then what is blocked on someone else, newest said first. Each row names its doc, who said it
 * and when. A project's item shows once, from the project's own doc.
 */
export function waitingAll(dept?: string): WaitingRow[] {
  const all = listDocs(dept).filter((r) => r.status === "running").flatMap((r) => {
    const m = readDoc(r.dept, r.id), st = m?.standing;
    return (st?.waiting ?? []).map((w) => ({ ...w, dept: m!.dept, doc: m!.id, title: m!.title, project: m!.project, by: st!.by, at: st!.at, lannon: onLannon(w.on), done: !!clearedAs(w, m!.cleared) }));
  });
  // A director's item that one of its projects already says is the project's, said more closely: it shows once, there.
  // What he marked done (#163) leaves after that, so the director's way of saying it doesn't come back in its place.
  const kept = all.filter((w) => w.project || !coveredBy(w.what, all.filter((p) => p.project && p.dept === w.dept && p.lannon === w.lannon).map((p) => p.what))).filter((w) => !w.done).map(({ done: _, ...w }) => w);
  return kept.sort((a, b) => Number(b.lannon) - Number(a.lannon) || b.at.localeCompare(a.at) || a.dept.localeCompare(b.dept));
}

/** The seat whose report a doc's standing is: a project's manager, else its department's director (inbox.ts seatOf's names). */
export const ownerSeat = (m: Pick<DocMeta, "dept" | "project">) => seatOf(m.project ? { role: "pm", scope: m.project.toUpperCase() } : { role: "director", scope: m.dept })!;
const pt = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: "America/Los_Angeles", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
/**
 * Lannon marks a waiting item done from the doc's Needs you (#163): it leaves the list at once and
 * stays off it while its owner's reports still say it (matched by its words), the seat that said
 * it hears in its inbox, so its next report can drop it, and the docs log keeps who cleared what.
 * Undo (`undo`) puts it back, and the seat hears that too. Reports are never rewritten.
 */
export function clearWaiting(dept: string, doc: string, input: { what: string; note?: string; by?: string; undo?: boolean }, at = now()): { cleared: Cleared | null; seat: string; told: boolean } {
  const what = input.what.trim().replace(/\s+/g, " "), note = input.note?.trim().replace(/\s+/g, " ").slice(0, 160) || undefined, by = input.by ?? "lannon";
  if (!what) throw new Error("which item?");
  const r = changeDoc(dept, doc, (m) => {
    const seat = ownerSeat(m), had = m.cleared ?? [];
    if (input.undo) {
      const gone = had.find((c) => sameWords(c.what, what));
      if (!gone) throw new Error(`"${what}" isn't marked done here`);
      m.cleared = had.filter((c) => c !== gone);
      if (!m.cleared.length) delete m.cleared;
      return { cleared: null, seat, item: gone };
    }
    const w = m.standing?.waiting?.find((x) => sameWords(x.what, what));
    if (!w) throw new Error(`"${what}" isn't on this doc's waiting list`);
    if (clearedAs(w, had)) throw new Error(`"${what}" is already marked done`);
    const c: Cleared = { what: w.what, on: w.on, at, by, ...(note ? { note } : {}), said: m.standing!.at, seat };
    m.cleared = [...had, c];
    return { cleared: c, seat, item: c };
  });
  const item = r.item.what, ref = `${dept}/${doc}`;
  const text = input.undo
    ? `From Lannon via the doc: not done after all: ${item}. It is back on his Needs you; keep it in your next report.`
    : `From Lannon via the doc: done: ${item}${note ? ` (${note})` : ""}. Marked done ${pt(at)} PT in ${ref}. Leave it out of your next report, or say what is still left of it.`;
  let told = false;
  try { told = post(r.seat, { kind: input.undo ? "lannon-undone" : "lannon-done", key: `${input.undo ? "undone" : "done"}:${ref}:${keyOf(item)}:${at}`, from: "Lannon, via the doc", text }, at).fresh; } catch { /* the item stays cleared; the log says it wasn't told */ }
  logDid({ by, did: input.undo ? "uncleared" : "cleared", doc: ref, what: `${item}${note ? ` (${note})` : ""}${told ? ` · told ${r.seat}` : ` · ${r.seat} not told`}` });
  return { cleared: r.cleared, seat: r.seat, told };
}

/** A running doc's standing, for whoever chases it: not written, or how many entries were added since it was. */
export type Owed = { doc: string; title: string; project?: string; owner: "director" | "project manager"; state: "not written" | "behind" | "current"; since: number; at?: string; by?: string; outlook?: Outlook; why?: string };
/** Every running doc and what its standing owes, the ones that owe something first. */
export function standings(dept?: string): Owed[] {
  const rank = { "not written": 0, behind: 1, current: 2 };
  return listDocs(dept).filter((r) => r.status === "running").flatMap((r) => {
    const m = readDoc(r.dept, r.id);
    if (!m) return [];
    const st = m.standing, live = [...m.sections, ...kidsOf(m).flatMap((k) => k.sections)].filter((s) => !s.deleted);
    const since = st ? live.filter((s) => s.added > st.at).length : live.length;
    return [{ doc: `${m.dept}/${m.id}`, title: m.title, project: m.project, owner: m.project ? "project manager" as const : "director" as const, state: !st ? "not written" as const : since ? "behind" as const : "current" as const, since, at: st?.at, by: st?.by, outlook: st?.outlook, why: st?.why }];
  }).sort((a, b) => rank[a.state] - rank[b.state] || b.since - a.since || a.doc.localeCompare(b.doc));
}

/** What Jira's board says about a doc's scope, kept on the doc and shown in its summary. Facts from the board only. */
export function setBoard(dept: string, doc: string, board: { projects?: BoardLine[]; tickets: BoardLine[]; done?: number }): DocMeta {
  return changeDoc(dept, doc, (m) => { m.board = { at: now(), ...board }; return m; });
}

/** A ticket as a department's board serves it (the app's /api/pm/<dept>/board): only what a doc keeps. */
export type BoardTicket = { key: string; title: string; status: string; statusCategory: string; owner?: string; epic?: string; isEpic?: boolean; planEnd?: string };
/** What the board says about a department (its projects, and its tickets with no project) or about one project: open tickets with status, owner and due date. */
export function boardFacts(rows: BoardTicket[], epic?: string): { projects?: BoardLine[]; tickets: BoardLine[]; done: number } {
  const open = (r: BoardTicket) => r.statusCategory !== "done";
  const line = (r: BoardTicket): BoardLine => ({ key: r.key, title: r.title, status: r.status, owner: r.owner || undefined, due: r.planEnd || undefined });
  const mine = rows.filter((r) => !r.isEpic && (epic ? r.epic === epic : !r.epic));
  const projects = rows.filter((r) => r.isEpic && open(r)).map((e) => ({ ...line(e), open: rows.filter((r) => !r.isEpic && r.epic === e.key && open(r)).length }));
  return { ...(epic ? {} : { projects }), tickets: mine.filter(open).map(line), done: mine.length - mine.filter(open).length };
}
/** The same facts, as one string: two boards that say the same thing compare equal, whatever order the board listed them in. */
const factsKey = (b: { projects?: BoardLine[]; tickets: BoardLine[]; done?: number }) => JSON.stringify([
  [...(b.projects ?? [])].map((p) => [p.key, p.title, p.status, p.owner ?? "", p.due ?? "", p.open ?? 0]).sort(),
  [...b.tickets].map((t) => [t.key, t.title, t.status, t.owner ?? "", t.due ?? ""]).sort(), b.done ?? 0]);
/**
 * Each running doc of a department (its own, and its projects') gets the board's facts, written
 * only when a fact changed. The board not answering (no rows) changes nothing. Returns the docs
 * that changed.
 */
export function refreshBoards(dept: string, rows: BoardTicket[]): string[] {
  if (!rows.length) return [];
  return listDocs(dept).filter((r) => r.status === "running" && (r.project || lineOf(r) === dept)).flatMap((r) => {
    const facts = boardFacts(rows, r.project), had = readDoc(dept, r.id)?.board;
    if (had && factsKey(had) === factsKey(facts)) return [];
    setBoard(dept, r.id, facts);
    return [`${dept}/${r.id}`];
  });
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
  try { const s = readJson<Partial<DocsState>>(stateFile()); return { recent: s.recent ?? [], pinned: s.pinned ?? [], places: s.places ?? {}, seen: s.seen ?? {}, readFrom: s.readFrom }; } catch { return { recent: [], pinned: [], places: {}, seen: {} }; }
}
const same = (a: DocRef, b: DocRef) => a.dept === b.dept && a.doc === b.doc;
/** Opening a doc again within this long of his last look there is the same visit: what was new stays marked. */
export const VISIT_GAP = 30 * 60_000;
/**
 * Recent, pinned, where he left off, and his visits (#150): every open or scroll is a look at the
 * doc; an open after a gap starts a new visit, so "new since you last looked" counts from the
 * look before it. `seen` marks everything read now.
 */
export function touchState(ref: DocRef, change: { opened?: boolean; pin?: boolean; place?: Omit<DocPlace, "at">; seen?: boolean }, at = now()): DocsState {
  must(ref.dept, "department"); must(ref.doc, "doc");
  return withLock(stateFile(), () => {
    const s = readState(), k = `${ref.dept}/${ref.doc}`, was = s.seen[k];
    if (change.opened) s.recent = [ref, ...s.recent.filter((r) => !same(r, ref))].slice(0, 8);
    if (change.pin === true && !s.pinned.some((r) => same(r, ref))) s.pinned.push(ref);
    if (change.pin === false) s.pinned = s.pinned.filter((r) => !same(r, ref));
    const left = s.places[k]?.at;
    if (change.place) s.places[k] = { ...change.place, at };
    if (change.seen) s.seen[k] = { at, prev: at };
    // His first visit since visits were kept: where he left off last is when he last looked.
    else if (change.opened) s.seen[k] = !was ? { at, prev: left } : Date.parse(at) - Date.parse(was.at) > VISIT_GAP ? { at, prev: was.at } : { ...was, at };
    else if (change.place && was) s.seen[k] = { ...was, at };
    writeJson(stateFile(), s);
    return s;
  });
}
/** When "new since you last looked" counts from: during a visit, the look before it; otherwise his last look. Absent: he has never looked. */
export function sinceOf(st: DocsState, ref: DocRef, at = now()): string | undefined {
  const k = `${ref.dept}/${ref.doc}`, seen = st.seen[k];
  if (!seen) return st.places[k]?.at;
  return Date.parse(at) - Date.parse(seen.at) <= VISIT_GAP ? seen.prev : seen.at;
}
/** A doc's brief (#150): what needs him, what's new since he last looked, what's at risk, and every ticket, from the doc and its projects' docs. */
export function docBrief(dept: string, doc: string, since?: string, today?: string): Brief | null {
  const m = readDoc(dept, doc);
  return m ? briefOf(m, kidsOf(m), since, coveredBy, today) : null;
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

// ---- ink ----------------------------------------------------------------------------------

/** When pages were first shown for reading (doc-kit forReading, #150): kept once, the first time it's asked. */
export function readFrom(): string {
  const had = readState().readFrom;
  if (had) return had;
  return withLock(stateFile(), () => { const s = readState(); s.readFrom ??= now(); writeJson(stateFile(), s); return s.readFrom; });
}
/**
 * Whether a section is shown as written rather than for reading: it carries ink drawn before
 * pages were shown for reading, on the layout as written. Ink drawn since was drawn on the page
 * for reading, so that page stays for reading; either way a page never changes under its ink.
 */
export function asWritten(dept: string, doc: string, sid: string): boolean {
  const mine = readInk(dept, doc).shapes.filter((i) => (i.kind === "arrow" ? i.from.s === sid || i.to.s === sid : i.s === sid));
  if (!mine.length) return false;
  const from = readFrom(), first = firstDrawn(dept, doc);
  return mine.some((i) => (first.get(i.id) ?? "") < from);
}
/** When each mark first appears in a doc's ink history; a mark with no record is older than the history. */
function firstDrawn(dept: string, doc: string): Map<string, string> {
  const first = new Map<string, string>();
  try {
    for (const l of fs.readFileSync(path.join(docDir(dept, doc), "ink.log.jsonl"), "utf8").split("\n")) {
      if (!l.trim()) continue;
      const e = JSON.parse(l) as { at?: string; added?: { id?: string }[] };
      for (const a of e.added ?? []) if (a.id && e.at && !first.has(a.id)) first.set(a.id, e.at);
    }
  } catch { /* no log: every mark is older than it */ }
  return first;
}

/**
 * Which page each mark from before blocks was drawn on, so the reader can lay that page out once,
 * out of sight, and hook the mark on its words there: the newest version added before the mark
 * first appears in the history (with no record, the page as it is), shown as written when it was
 * drawn before pages were shown for reading or its section is still kept as written. An arrow
 * gives one per end that isn't hooked.
 */
export type { DrawnOn };
export function drawnOn(dept: string, doc: string): DrawnOn[] {
  const m = readDoc(dept, doc);
  if (!m) return [];
  const pages = new Map(pagesOf(m, true).map((p) => [p.id, p])), first = firstDrawn(dept, doc), from = readFrom(), kept = new Map<string, boolean>();
  const written = (sid: string) => { if (!kept.has(sid)) kept.set(sid, asWritten(dept, doc, sid)); return kept.get(sid)!; };
  return readInk(dept, doc).shapes.flatMap((i) => (i.kind === "arrow" ? [i.from, i.to].filter((e) => !e.at).map((e) => e.s) : i.at ? [] : [i.s]).flatMap((sid): DrawnOn[] => {
    const page = pages.get(sid), t = first.get(i.id);
    if (!page) return [];
    const vs = page.versions, on = t ? vs.filter((v) => v.at <= t).at(-1) ?? vs[0] : vs.at(-1);
    return [{ id: i.id, s: sid, v: on?.n ?? 0, as: !t || t < from || written(sid) ? "written" : "read" }];
  }));
}

const inkFile = (dept: string, doc: string) => path.join(docDir(dept, doc), "ink.json");
export function readInk(dept: string, doc: string): { shapes: Ink[]; rev: number } {
  try { const r = readJson<{ shapes: unknown; rev?: number }>(inkFile(dept, doc)); return { shapes: cleanInk(r.shapes), rev: r.rev ?? 0 }; } catch { return { shapes: [], rev: 0 }; }
}
/**
 * What a doc's ink history says about a save from `base` (#204): the ids removed after it, and
 * each mark as it was then, so a copy a view loaded is told apart from one it changed (an undo
 * back to an older version is a change). With no base: every id ever removed, any version saved.
 */
function sinceBase(dept: string, doc: string, base: number | null): SinceBase {
  const removed = new Set<string>(), seen = new Map<string, Set<string>>();
  let lines: string[] = [];
  try { lines = fs.readFileSync(path.join(docDir(dept, doc), "ink.log.jsonl"), "utf8").split("\n"); } catch { /* no log yet */ }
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
 * Saves a view's ink, merged by mark into what the file holds (mergeInk), under the doc's ink
 * lock: the doc can be open in two places, and neither loses the other's marks. `base` is the
 * rev the view last had, `removed` the ids it erased since; with no base the save only adds.
 * Each save appends what changed to ink.log.jsonl, so the history keeps every stroke ever drawn.
 * Returns the merged set, for the view to take.
 */
export function saveInk(dept: string, doc: string, shapes: unknown, opts: { base?: unknown; removed?: unknown } = {}): { rev: number; shapes: Ink[] } {
  if (!readDoc(dept, doc)) throw new Error(`no doc ${dept}/${doc}`);
  const sent = cleanInk(shapes);
  const erased = Array.isArray(opts.removed) ? opts.removed.filter((x): x is string => typeof x === "string" && x.length <= 40).slice(0, 5000) : [];
  return withLock(inkFile(dept, doc), () => {
    const cur = readInk(dept, doc);
    // A base the file never had (it was reset, or the number is bad) is no base: the save only adds.
    const base = typeof opts.base === "number" && Number.isInteger(opts.base) && opts.base >= 0 && opts.base <= cur.rev ? opts.base : null;
    const next = mergeInk(cur.shapes, sent, base, sinceBase(dept, doc, base), erased);
    const d = inkDiff(cur.shapes, next), rev = cur.rev + 1;
    if (!d.added.length && !d.changed.length && !d.removed.length) return { rev: cur.rev, shapes: cur.shapes };
    // The first save that hooks marks from before blocks on their words (gh#213) keeps the file as it was, once.
    const pre = path.join(docDir(dept, doc), "ink.pre-190.json"), hooked = (i: Ink) => (i.kind === "arrow" ? !!(i.from.at || i.to.at) : !!i.at);
    const was = new Map(cur.shapes.map((i) => [i.id, hooked(i)]));
    if (!fs.existsSync(pre) && fs.existsSync(inkFile(dept, doc)) && next.some((i) => was.get(i.id) === false && hooked(i))) fs.copyFileSync(inkFile(dept, doc), pre);
    writeJson(inkFile(dept, doc), { rev, at: now(), shapes: next });
    fs.appendFileSync(path.join(docDir(dept, doc), "ink.log.jsonl"), JSON.stringify({ rev, at: now(), ...d }) + "\n");
    return { rev, shapes: next };
  });
}
