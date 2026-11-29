// Write-ups keep themselves current (gh#300): on every heartbeat, each running doc's own subject
// (its department, or its project) and each ticket that already has a write-up get their facts
// parts rebuilt (framework-facts.ts) and written through upsertWriteup, so nothing new is no
// version. A doc with no write-up gets its one, once. A subject is refreshed on the first beat
// after one of its facts changed, and at most every 30 minutes otherwise. Every read is a cache:
// the app's PR list and Jira board as they already are (cacheReaders), and the plan files, crew,
// pings and decision log in ~/.ops; nothing here calls gh. Stands and risks' lines are the seats'
// words (docs.ts setStand): only a new write-up takes its first stands from the doc's standing. A
// part that would change only in its order is left as it is. Server only.
import path from "node:path";
import { readJson, writeJson } from "./atomic.ts";
import { withLock } from "./lock.ts";
import { docsRoot, lineOf, listDocs, partText, readDoc, sectionHtml, upsertWriteup, type BoardTicket } from "./docs.ts";
import { DEPARTMENTS } from "./departments.ts";
import { FACT_PARTS, factParts, factsFor, localFactReaders, type FactReaders, type Facts } from "./framework-facts.ts";
import { PARTS, partsOf, type PartData, type PartId, type Subject, type Writeup } from "./framework.ts";
import { fingerprint } from "./ink-anchor.ts";
import { ptDay } from "./digest.ts";
import type { History, Pr } from "./prs.ts";
import type { PrLine, Ticket } from "./report-on.ts";

/** One write-up the beat keeps: where it is (or goes), its subject, and whether it is there yet. */
export type Target = { dept: string; doc: string; subject: Subject; title: string; project?: string; has: boolean };
export type BeatLine = { dept: string; doc: string; subject: string; did: "made" | "refreshed" | "same" | "waiting" | "skipped"; why?: string; version?: number; parts?: PartId[] };

export const REFRESH_MS = 30 * 60_000;
const KEY = /^[A-Z][A-Z0-9]+-\d+$/;
const named = (s: Subject) => `${s.kind}:${s.id}`;
const asSubject = (raw: string): Subject => { const i = raw.indexOf(":"); return { kind: raw.slice(0, i) as Subject["kind"], id: raw.slice(i + 1) }; };

/** A running doc's own subject: a project doc's epic, a department's own line its department; any other line has none. */
function ownSubject(r: { dept: string; id: string; project?: string }): Subject | null {
  if (r.project) return KEY.test(r.project.toUpperCase()) ? { kind: "project", id: r.project.toUpperCase() } : null;
  return lineOf(r) === r.dept ? { kind: "dept", id: r.dept } : null;
}

/** Every write-up the beat keeps: each running department or project doc's own (made when it has none), and every ticket's already in a running doc. One he deleted is left alone. */
export function targetsOf(): Target[] {
  const rows = listDocs().filter((r) => r.status === "running"), out = new Map<string, Target>(), live = new Map<string, boolean>();
  for (const r of rows) {
    for (const s of readDoc(r.dept, r.id)?.sections ?? []) {
      if (!s.subject) continue;
      const k = `${r.dept}|${s.subject}`;
      live.set(k, (live.get(k) ?? false) || !s.deleted);
      if (!s.deleted && s.subject.startsWith("ticket:") && !out.has(k)) out.set(k, { dept: r.dept, doc: r.id, subject: asSubject(s.subject), title: s.title, project: s.project, has: true });
    }
  }
  for (const r of rows) {
    const own = ownSubject(r), k = own && `${r.dept}|${named(own)}`;
    if (!own || !k || out.has(k) || live.get(k) === false) continue;
    out.set(k, { dept: r.dept, doc: r.id, subject: own, title: own.kind === "dept" ? DEPARTMENTS.find((d) => d.id === r.dept)?.name ?? r.title : r.title, project: r.project?.toUpperCase(), has: !!live.get(k) });
  }
  return [...out.values()];
}

// ---- the caches as readers ------------------------------------------------------------------

/** The app's PR list as it stands (GET /api/prs?cached=1): its PRs, when gh last answered (0: never), and the histories it has. */
export type CachedPrs = { prs: Pr[]; at: number; histories?: Record<string, History> };
/** A board row as the app serves it (/api/pm/<dept>/board). */
export type BoardRow = BoardTicket & { created?: string; updated?: string; url?: string };

const ticketOf = (t: BoardRow): Ticket => ({ key: t.key, title: t.title, status: t.status, done: t.statusCategory === "done", owner: t.owner ?? "", epic: t.epic ?? "", isEpic: !!t.isEpic, due: t.planEnd ?? "", created: t.created ?? "", updated: t.updated ?? "", url: t.url });

/** Fact readers from what this beat already read: the boards, the app's PR list, and ~/.ops. A board or the PR list that didn't answer throws, so its parts keep what they had. */
export async function cacheReaders(depts: string[], rows: Map<string, BoardRow[]>, prs: CachedPrs | null): Promise<FactReaders> {
  return {
    ...(await localFactReaders()),
    depts: async () => depts,
    board: async (dept) => { const b = rows.get(dept); if (!b) throw new Error(`${dept}'s board didn't answer this beat`); return b.map(ticketOf); },
    prs: async (keys, since) => {
      if (!prs?.at) throw new Error("the app's PR list hasn't answered yet");
      const want = new Map(keys.map((k) => [k.toUpperCase(), k]));
      return prs.prs.flatMap((p): PrLine[] => {
        const key = p.ticket ? want.get(p.ticket.toUpperCase()) : undefined, at = p.merged ?? p.updated;
        return key && (p.state === "open" || ptDay(at) >= since) ? [{ key, repo: p.repo, number: p.number, title: p.title, url: p.url, state: p.state, at }] : [];
      });
    },
    history: (url) => prs?.histories?.[url] ?? null,
  };
}

// ---- the noise guard -------------------------------------------------------------------------

const ITEM = /(?=<li\b|<tr\b|<div class="panel)/;
/** A part as what it says, its items in any order: two that differ only in order (or in markup) are the same. Risks: its dates line only, the rest is words. */
export const canon = (id: PartId, d?: PartData) => !d ? "" : id === "risks" ? d.line ?? "" : JSON.stringify([d.status ?? "", d.line ?? "", (d.html ?? "").split(ITEM).map((x) => partText({ html: x })).filter(Boolean).sort()]);

const unesc = (s: string) => s.replace(/&quot;/g, '"').replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&amp;/g, "&");
const MERGED_LI = /<li data-ink="pr:([^"#]+)#(\d+)"><a href="([^"]+)">[^<]*<\/a> ([\s\S]*?) <span class="chip[^"]*">Done<\/span><\/li>/g;
/** A ticket's merged PRs its What changed already lists and the PR list no longer has (older than its month): a merge doesn't go back, so they stay. */
function keepMerged(f: Facts, id: string, was?: PartData) {
  if (f.missing.some((m) => m.part === "changes") || !was?.html) return;
  const have = new Set(f.changes?.prs.map((p) => p.url));
  const old = [...was.html.matchAll(MERGED_LI)].filter((m) => !have.has(unesc(m[3]))).map((m): PrLine => ({ key: id, repo: unesc(m[1]), number: Number(m[2]), title: unesc(m[4]), url: unesc(m[3]), state: "merged", at: "" }));
  if (old.length) f.changes = { prs: [...(f.changes?.prs ?? []), ...old], commits: f.changes?.commits ?? [] };
}

// ---- the beat ---------------------------------------------------------------------------------

type Seen = Record<string, { hash: string; at: string }>;
const seenFile = () => path.join(docsRoot(), "writeup-beat.json");
const readSeen = (): Seen => { try { return readJson<Seen>(seenFile()); } catch { return {}; } };

/**
 * One beat over every target: its facts read, a part whose source didn't answer left as it is,
 * and the write-up written only when its facts changed since the last refresh or 30 minutes have
 * passed. `answered`: whether a department's board answered this beat; a subject in one that
 * didn't waits for the next beat (its needs and dates would read as empty).
 */
export async function beatWriteups(r: FactReaders, opts: { answered: (dept: string) => boolean; at?: Date; targets?: Target[] }): Promise<BeatLine[]> {
  const at = opts.at ?? new Date(), today = ptDay(at), seen = readSeen(), next: Seen = {}, lines: BeatLine[] = [];
  for (const t of opts.targets ?? targetsOf()) {
    const subject = named(t.subject), k = `${t.dept}|${subject}`, line = { dept: t.dept, doc: t.doc, subject };
    if (seen[k]) next[k] = seen[k];
    try {
      if (!opts.answered(t.dept)) { lines.push({ ...line, did: "skipped", why: `${t.dept}'s board didn't answer` }); continue; }
      const f = await factsFor(t.subject, r, today);
      const off = f.missing.find((m) => /didn't answer this beat/.test(m.why));
      if (off || (t.subject.kind !== "dept" && !f.dept)) { lines.push({ ...line, did: "skipped", why: off?.why ?? `${t.subject.id} isn't on a board that answered` }); continue; }
      const was = t.has ? partsOf(writeupHtml(t) ?? "") : {};
      if (t.subject.kind === "ticket") keepMerged(f, t.subject.id, was.changes);
      const all = factParts(f), gone = new Set(f.missing.map((m) => m.part));
      if (t.has) delete all.stands; // a seat's words once the write-up is there (setStand)
      const read = FACT_PARTS.filter((id) => !gone.has(id));
      const hash = fingerprint(JSON.stringify([PARTS.filter((p) => p.id !== "stands").map((p) => canon(p.id, all[p.id])), read]));
      if (t.has && seen[k]?.hash === hash && at.getTime() - Date.parse(seen[k].at) < REFRESH_MS) { lines.push({ ...line, did: "waiting" }); continue; }
      // The noise guard: a part that says what it says now, in another order, isn't written.
      const facts: Writeup["parts"] = {};
      for (const { id } of PARTS) if (all[id] && canon(id, all[id]) !== canon(id, was[id])) facts[id] = all[id];
      const keep = read.filter((id) => id in facts || !(id in all));
      next[k] = { hash, at: at.toISOString() };
      if (t.has && !Object.keys(facts).length && !keep.some((id) => !(id in facts) && id in was)) { lines.push({ ...line, did: "same" }); continue; }
      const w = upsertWriteup(t.dept, { subject, title: t.subject.kind === "project" ? f.name ?? t.title : t.title, by: "facts", facts: t.has ? facts : all, read: keep, doc: t.doc,
        ...(t.project ? { project: t.project } : {}), ...(t.subject.kind !== "dept" ? { key: t.subject.id } : {}) });
      lines.push({ ...line, doc: w.doc.id, did: w.made ? "made" : w.wrote ? "refreshed" : "same", version: w.section.versions.at(-1)!.n, parts: Object.keys(w.made ? all : facts) as PartId[], ...(w.warning ? { why: w.warning } : {}) });
    } catch (e) { lines.push({ ...line, did: "skipped", why: (e as Error).message }); }
  }
  withLock(seenFile(), () => writeJson(seenFile(), next));
  return lines;
}

/** A target's write-up as it reads now. */
function writeupHtml(t: Target): string | null {
  for (const r of listDocs(t.dept).filter((x) => x.status === "running")) {
    const s = readDoc(t.dept, r.id)?.sections.find((x) => x.subject === named(t.subject) && !x.deleted);
    if (s) return sectionHtml(t.dept, r.id, s.id);
  }
  return null;
}
