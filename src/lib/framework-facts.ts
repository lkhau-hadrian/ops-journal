// The facts behind each write-up part (gh#225, 192-2; docs/one-reporting-framework.md §2.3, §3):
// what the doc, the pings, the plan file, gh, the ticket's changelog, the decision log, Jira's board
// and the build loop say about one ticket, project or department, read the same way for every
// write-up. Readers are handed in (liveFactReaders for the real ones, as report-on.ts does). Nothing
// here calls a model: stands is only what its owner wrote, and risks' words come from the agent
// (192-4), so this module gives risks its dates line and nothing else. A source that can't answer
// leaves its part out, with the reason in `missing`; nothing is invented. Server only.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { chip, esc, openWaiting } from "./doc-kit.ts";
import { lateDays, parseDay } from "../components/pm/timeline.ts";
import { issueOf, isIssueKey, northHeld, planKeyOf, subsOf, summarizePlan, type Plan } from "./plan.ts";
import { STARTS_ON } from "./plan-run.ts";
import { planScore, planScoreLine } from "./plan-score.ts";
import { line as scoreLine, scoreOf, hrs, n, type Row } from "./scoreboard.ts";
import { loopOf } from "./build-loop.ts";
import { dayLabel, ptDay } from "./digest.ts";
import { deptDoc, lastTriage, projectDoc, type PrLine, type Readers, type Ticket } from "./report-on.ts";
import type { Crew } from "./crew.ts";
import type { Decision } from "./decisions.ts";
import type { DocMeta, Outlook, Waiting } from "./docs-types.ts";
import type { History } from "./prs.ts";
import type { Ping } from "./pings.ts";
import type { ChangeEvent } from "./types.ts";
import { archHtml, archLine, type ArchReport } from "./architecture.ts";

import type { PartId, Subject, Writeup } from "./framework.ts";
import type { WriteupInput } from "./docs.ts";
import { DEPARTMENTS, slug } from "./departments.ts";

export type FactSubject = Subject;

/** Who said where it stands, and when: the doc's standing, never written here. */
export type StandsFact = { outlook?: Outlook; why?: string; by: string; at: string };
/** One thing waiting on Lannon: from the doc's open waiting (less what he marked Done, #163), or an unseen ping. */
export type NeedFact = Waiting & { from: "doc" | "ping"; at?: string; key?: string };
export type PlanFact = { key: string; revision: number; status: Plan["status"]; summary: string; steps: number; done: number; building: number; stuck: number };
/** A ticket's plan design, and once its last change set merged, its Architecture report (gh#358); a project's: one line per finished ticket. */
type DesignFact = { key: string; revision: number; parts: number; links: number; arch?: ArchReport; lines?: { key: string; line: string }[] };
export type CommitFact = { sha: string; text: string; at: string; url?: string };
export type DatesFact = { key: string; status: string; done: boolean; due: string; late: number };
export type ScoreFact = { line: string; rows: Row[] };

export type Facts = {
  subject: FactSubject;
  /** The department it was read under, when known; its name and its epic as the board has them. */
  dept?: string;
  name?: string;
  epic?: string;
  stands?: StandsFact;
  needs?: NeedFact[];
  plan?: PlanFact;
  design?: DesignFact;
  changes?: { prs: PrLine[]; commits: CommitFact[] };
  decisions?: Decision[];
  dates?: DatesFact;
  score?: ScoreFact;
  /** A part left out because its source didn't answer, and why (logged by the caller). */
  missing: { part: string; why: string }[];
};

/** Where the facts come from. `depts`, `board` and `prs` are report-on.ts's Readers, reused as they are. */
export type FactReaders = Pick<Readers, "depts" | "board" | "prs"> & {
  doc: (dept: string, project?: string) => Pick<DocMeta, "standing" | "cleared"> | null;
  pings: () => Ping[];
  plan: (key: string) => Plan | null;
  crew: (key: string) => Pick<Crew, "log" | "loop" | "plan">;
  decisions: (key: string) => Decision[];
  changelog: (key: string) => ChangeEvent[];
  history: (url: string) => History | null;
  /** A ticket's Architecture report, and every one under an epic (architecture-read.ts); absent, the design part has none. */
  architecture?: (key: string) => ArchReport | null;
  architectures?: (epic: string) => ArchReport[];
};

/** The subject's key in its one form: a Jira key upper-cased, gh#N for an issue, a department lower-cased. */
export const subjectKey = (s: FactSubject): FactSubject => ({ kind: s.kind, id: s.kind === "dept" ? s.id.trim().toLowerCase() : planKeyOf(s.id) });

const names = (text: string, key: string) => new RegExp(`(^|[^A-Za-z0-9#])${key.replace(/[#]/g, "\\#")}(?![0-9])`, "i").test(text);
const newest = <T extends { ts: string }>(xs: T[], k: number) => [...xs].sort((a, b) => b.ts.localeCompare(a.ts)).slice(0, k);
const EVER = "2000-01-01";
const NEED_PINGS: Ping["kind"][] = ["question", "stuck"];

/** Where the subject sits on Jira's board: its department, its own row, and (for a project) its tickets. */
async function placeOf(s: FactSubject, r: FactReaders): Promise<{ dept?: string; row?: Ticket; kids: Ticket[]; error?: string }> {
  if (s.kind === "dept") { try { return { dept: s.id, kids: await r.board(s.id) }; } catch (e) { return { dept: s.id, kids: [], error: String((e as Error).message ?? e) }; } }
  if (isIssueKey(s.id)) return { dept: "mc", kids: [] }; // Mission Control's own issues aren't on Jira
  try {
    for (const dept of await r.depts()) {
      const board = await r.board(dept), row = board.find((t) => t.key === s.id);
      if (row) return { dept, row, kids: s.kind === "project" ? board.filter((t) => t.epic === s.id) : [] };
    }
    return { kids: [], error: `${s.id} isn't on any department's board` };
  } catch (e) { return { kids: [], error: String((e as Error).message ?? e) }; }
}

/** Every part's facts for one subject. `today` is a Pacific day (YYYY-MM-DD). */
export async function factsFor(subject: FactSubject, r: FactReaders, today = ptDay(new Date())): Promise<Facts> {
  const s = subjectKey(subject), f: Facts = { subject: s, missing: [] };
  const place = await placeOf(s, r);
  f.dept = place.dept;
  const keys = s.kind === "dept" ? place.kids.map((t) => t.key) : [s.id, ...place.kids.map((t) => t.key)];

  // stands: a project's or department's own standing. A ticket's is the task lead's words (note §2.3, G8).
  const epic = s.kind === "ticket" ? place.row?.epic || undefined : s.kind === "project" ? s.id : undefined;
  if (place.row?.title) f.name = place.row.title;
  if (epic) f.epic = epic;
  const doc = place.dept ? r.doc(place.dept, epic) : null;
  if (s.kind !== "ticket" && doc?.standing) { const { outlook, why, by, at } = doc.standing; f.stands = { ...(outlook ? { outlook } : {}), ...(why ? { why } : {}), by, at }; }

  // needs: the doc's open waiting on Lannon (a ticket: the items naming it), and its unseen questions
  // and stuck pings since the last triage. A "complete" or "manager" ping is news, not a need.
  const want = new Set(keys.map((k) => k.toUpperCase())), triage = lastTriage(today);
  const waits: NeedFact[] = (doc ? openWaiting(doc) : []).filter((w) => /\blannon\b/i.test(w.on) && (s.kind !== "ticket" || names(w.what, s.id))).map((w) => ({ ...w, from: "doc" as const }));
  const pings: NeedFact[] = r.pings().filter((p) => !p.seen && NEED_PINGS.includes(p.kind) && ptDay(p.ts) >= triage && (want.has(p.key.toUpperCase()) || (s.kind === "dept" && p.dept === s.id)))
    .map((p) => ({ what: p.title, on: "Lannon", from: "ping" as const, at: p.ts, key: p.key }));
  if (waits.length || pings.length) f.needs = [...waits, ...pings];

  // plan and design: a ticket's plan file. A project's plan part is its roadmap (195-2), not built yet (Q8).
  if (s.kind === "ticket") {
    const plan = r.plan(s.id);
    if (plan && plan.steps.length) {
      const c = r.crew(s.id), desk = c.plan?.desk;
      const run = { steps: c.plan?.steps ?? {}, stuck: c.plan?.stuck, north: northHeld(c.plan), ...(desk ? { desk: { on: desk.on, line: desk.line } } : {}) };
      const sum = summarizePlan(plan, run, !!c.plan?.ask, STARTS_ON), count = (...st: string[]) => sum.steps.filter((x) => st.includes(x.box.state)).length;
      f.plan = { key: s.id, revision: plan.revision, status: plan.status, summary: plan.summary, steps: sum.steps.length, done: count("approved", "done"), building: count("building", "in review"), stuck: count("stuck") };
      const arch = r.architecture?.(s.id) ?? undefined;
      if (plan.design.parts.length || arch) f.design = { key: s.id, revision: plan.revision, parts: plan.design.parts.length, links: plan.design.links.length, ...(arch ? { arch } : {}) };
    }
  }
  // A project's design (a Jira epic, or a gh#N epic): one line for each of its tickets whose last change set merged (gh#358).
  const done = s.kind === "project" || (s.kind === "ticket" && isIssueKey(s.id)) ? r.architectures?.(s.id) ?? [] : [];
  if (done.length) f.design = { ...(f.design ?? { key: s.id, revision: 0, parts: 0, links: 0 }), lines: done.map((a) => ({ key: a.key, line: archLine(a) })) };

  // changes: PRs for its keys and their plans' step sub-tasks, whose PRs name the sub-task (a ticket: all of them; a project or
  // department: since the last triage), and a ticket's commits.
  const since = s.kind === "ticket" ? EVER : lastTriage(today);
  const prKeys = [...new Set([...keys, ...keys.flatMap((k) => (r.plan(k)?.steps ?? []).flatMap((x) => subsOf(x).map((y) => y.toUpperCase())))])];
  try {
    const prs = (prKeys.length ? await r.prs(prKeys, since) : []).filter((p) => p.state !== "closed").sort((a, b) => b.at.localeCompare(a.at));
    const commits = s.kind === "ticket" ? r.changelog(s.id).filter((e) => e.kind === "commit").map((e) => ({ sha: (e.ref ?? "").slice(0, 7), text: e.text, at: e.ts, ...(e.url ? { url: e.url } : {}) })) : [];
    if (prs.length || commits.length) f.changes = { prs, commits };
  } catch (e) { f.missing.push({ part: "changes", why: `gh didn't answer: ${(e as Error).message ?? e}` }); }

  // decisions: a ticket's own; a project's and its tickets', newest 10. A department's sit with its projects.
  if (s.kind !== "dept") { const ds = newest(keys.flatMap((k) => r.decisions(k)), s.kind === "ticket" ? Infinity : 10); if (ds.length) f.decisions = ds; }

  // dates (the facts line of risks and dates): its board row's planned end, and how late.
  if (s.kind !== "dept" && !isIssueKey(s.id)) {
    if (place.row) { const t = place.row; f.dates = { key: t.key, status: t.status, done: t.done, due: t.due, late: lateDays({ statusCategory: t.done ? "done" : "", planEnd: t.due }, parseDay(today)) }; }
    else f.missing.push({ part: "risks", why: `Jira didn't answer: ${place.error ?? "no board row"}` });
  }

  // score: the plan's, once approved and running; else the build loop's for the ticket.
  if (s.kind === "ticket") {
    const c = r.crew(s.id), plan = f.plan ? r.plan(s.id) : null;
    if (plan?.status === "approved" && c.plan) { const ps = planScore(plan, c.plan, c.log, r.history); if (ps.started) f.score = { line: planScoreLine(ps), rows: ps.rows }; }
    else if (c.loop) { const sc = scoreOf(s.id, loopOf(c as Crew), c.log, r.history); if (sc.rows.length) f.score = { line: scoreLine(sc), rows: sc.rows }; }
  }
  return f;
}

// ---- the parts --------------------------------------------------------------------------------

/** The facts as write-up parts (framework.ts): a part with no facts is left out. stands only for a project or department; risks only its dates line. */
export function factParts(f: Facts): Writeup["parts"] {
  const p: Writeup["parts"] = {};
  if (f.stands) p.stands = { ...(f.stands.outlook ? { status: f.stands.outlook } : {}), ...(f.stands.why ? { line: f.stands.why } : {}) };
  if (f.needs?.length) p.needs = { html: needsHtml(f.needs) };
  if (f.plan) p.plan = { line: planLine(f.plan), html: `${livePlaceholder("plan", f.plan.key, f.plan.revision)}${f.plan.summary ? `<p>${esc(f.plan.summary)}</p>` : ""}` };
  if (f.design) p.design = { line: designLine(f.design), html: designHtml(f.design) };
  if (f.changes) { const { prs, commits } = f.changes, merged = prs.filter((x) => x.state === "merged").length; p.changes = { line: [prs.length && `${prs.length} PR${prs.length === 1 ? "" : "s"}, ${merged} merged`, commits.length && `${commits.length} commit${commits.length === 1 ? "" : "s"}`].filter(Boolean).join(" · "), html: changesHtml(f.changes) }; }
  if (f.decisions?.length) p.decisions = { html: decisionsHtml(f.decisions) };
  if (f.dates) p.risks = { line: datesLine(f.dates) };
  if (f.score) p.score = { line: f.score.line, html: scoreHtml(f.score) };
  return p;
}

// ---- what `ops writeup` writes -------------------------------------------------------------------

/** The parts Mission Control reads; stands and risks' lines are words, given by a seat. */
export const FACT_PARTS: PartId[] = ["needs", "plan", "design", "changes", "decisions", "score"];
export const WORD_PARTS: PartId[] = ["stands", "risks"];

/** Which subject a word names: gh#N is an issue (a ticket); a Jira key is a project when the board has it as an epic, else a ticket; anything else a department. */
async function subjectFor(word: string, r: FactReaders, kind?: Subject["kind"]): Promise<FactSubject> {
  const w = word.trim();
  if (isIssueKey(w)) return { kind: "ticket", id: planKeyOf(w) };
  if (!/^[A-Za-z][A-Za-z0-9]+-\d+$/.test(w)) return { kind: "dept", id: DEPARTMENTS.find((d) => d.id === slug(w) || slug(d.name) === slug(w))?.id ?? slug(w) };
  if (kind) return { kind, id: w.toUpperCase() };
  for (const dept of await r.depts()) { const row = (await r.board(dept)).find((t) => t.key === w.toUpperCase()); if (row) return { kind: row.isEpic ? "project" : "ticket", id: row.key }; }
  throw new Error(`${w.toUpperCase()} isn't on any department's board: say --ticket or --project`);
}

/**
 * Everything `upsertWriteup` needs for one word: its facts as parts, the seat's words, its title,
 * and its home (note §6.2): a ticket in its epic's project doc, a project in its own doc, either
 * one in its department's doc when there's none, a department in its own; gh#N in mc.
 */
export async function writeupOf(word: string, r0: FactReaders, opts: { by: string; words?: Writeup["parts"]; kind?: Subject["kind"]; today?: string; issueTitle?: (n: number) => Promise<string | null> }): Promise<WriteupInput & { dept: string; missing: Facts["missing"] }> {
  const boards = new Map<string, Promise<Ticket[]>>(), r: FactReaders = { ...r0, board: (d) => boards.get(d) ?? (boards.set(d, r0.board(d)), boards.get(d)!) };
  const s = await subjectFor(word, r, opts.kind), f = await factsFor(s, r, opts.today);
  if (!f.dept) throw new Error(`which department is ${s.id} in? ${f.missing.map((m) => m.why).join("; ") || "the board doesn't say"}`);
  const num = issueOf(s.id), home = s.kind === "ticket" ? f.epic : s.kind === "project" ? s.id : undefined;
  const title = s.kind === "dept" ? DEPARTMENTS.find((d) => d.id === s.id)?.name ?? s.id
    : num ? `${s.id} ${(await opts.issueTitle?.(num).catch(() => null)) ?? ""}`.trim() : s.kind === "project" ? f.name ?? s.id : `${s.id} ${f.name ?? ""}`.trim();
  const facts = factParts(f), gone = new Set(f.missing.map((m) => m.part));
  if (s.kind === "ticket") delete facts.stands; // a ticket's stands is its task lead's words (note G8)
  return {
    dept: f.dept, missing: f.missing, subject: `${s.kind}:${s.id}`, title, by: opts.by, facts, words: opts.words ?? {},
    read: FACT_PARTS.filter((id) => !gone.has(id)), ...(home ? { doc: projectDoc(f.dept, home)?.id, project: home } : {}), ...(s.kind !== "dept" ? { key: s.id } : {}),
  };
}

// ---- each part's blocks, as HTML (the part's heading and line are framework.ts's) -------------

/** A live picture's placeholder (note §5): empty here, drawn when the section is served. */
export const livePlaceholder = (what: "plan" | "design", key: string, rev: number) => `<div data-mc-live="${what}:${esc(key)}" data-rev="${rev}"></div>`;

export const needsHtml = (xs: NeedFact[]) => `<ul class="open">${xs.map((w) => `<li${w.key ? ` data-ink="ping:${esc(w.key)}"` : ""}><strong>${esc(w.what)}</strong>${chip(`Waits on ${w.on}`)}</li>`).join("")}</ul>`;

/** The design part's line: the plan's parts and links, its Architecture once done, a project's finished tickets. */
const designLine = (d: DesignFact) => [
  d.parts ? `${d.parts} parts, ${d.links} links` : "",
  d.arch ? `Architecture: ${archLine(d.arch)}` : "",
  d.lines?.length ? `${d.lines.length} ticket${d.lines.length === 1 ? "" : "s"} done, what each did to the architecture` : "",
].filter(Boolean).join(" · ");

/** The design part's blocks: the live picture, the Architecture section, one line per finished ticket. */
const designHtml = (d: DesignFact) => [
  d.parts ? livePlaceholder("design", d.key, d.revision) : "",
  d.arch ? archHtml(d.arch) : "",
  d.lines?.length ? `<ul>${d.lines.map((l) => `<li data-ink="arch:${esc(l.key)}"><strong>${esc(l.key)}</strong>: ${esc(l.line)}</li>`).join("")}</ul>` : "",
].join("");

export const planLine = (p: PlanFact) => `${p.done} of ${p.steps} steps done${p.building ? `, ${p.building} building` : ""}${p.stuck ? `, ${p.stuck} stuck` : ""} · revision ${p.revision}, ${p.status}`;

export const changesHtml = (c: NonNullable<Facts["changes"]>) => `<ul class="changes">${[
  ...c.prs.map((p) => `<li data-ink="pr:${esc(p.repo)}#${p.number}"><a href="${esc(p.url)}">${esc(p.repo.replace(/^.*\//, ""))} #${p.number}</a> ${esc(p.title)} ${chip(p.state === "merged" ? "Done" : "In review")}</li>`),
  ...c.commits.map((k) => `<li data-ink="commit:${esc(k.sha)}">${k.url ? `<a href="${esc(k.url)}"><code>${esc(k.sha)}</code></a>` : `<code>${esc(k.sha)}</code>`} ${esc(k.text)}</li>`),
].join("")}</ul>`;

export const decisionsHtml = (ds: Decision[]) => `<div class="dec">${ds.map((d) => `<div class="panel ask" data-ink="dec:${esc(d.ts)}"><h3>${esc(d.answer)}</h3><p class="q">${esc(d.question)} (${d.by === "default" ? "its default" : "Lannon"}, ${esc(dayLabel(ptDay(d.ts)))})</p><div class="def">${esc(d.key)}</div></div>`).join("")}</div>`;

export const datesLine = (d: DatesFact) => d.done ? `${d.key} is done` : !d.due ? `${d.key} has no planned end in Jira` : `Due ${dayLabel(d.due)}${d.late ? ` · ${d.late} day${d.late === 1 ? "" : "s"} late` : ""}`;

export const scoreHtml = (s: ScoreFact) => `<table class="cases"><thead><tr><th>Item</th><th>State</th><th>Rounds</th><th>CI</th><th>Lines</th><th>To merge</th></tr></thead><tbody>${s.rows.map((r) =>
  `<tr data-ink="row:${esc(r.key)}"><td>${r.pr ? `<a href="${esc(r.pr.url)}">${esc(r.key)}</a>` : esc(r.key)}</td><td>${esc(r.state)}</td><td>${r.sentBack}</td><td>${n(r.ci)}</td><td>${r.size ? `+${r.size.add} −${r.size.del}` : "–"}</td><td>${hrs(r.hours.merge)}</td></tr>`).join("")}</tbody></table>`;

// ---- the real readers ------------------------------------------------------------------------

const run = promisify(execFile);

/** Mission Control's own issues' PRs: its repo's PRs that name #N, open or merged. */
async function issuePrs(keys: string[], repo: string): Promise<PrLine[]> {
  const out: PrLine[] = [];
  for (const key of keys) {
    const num = issueOf(key);
    if (!num) continue;
    const raw = JSON.parse((await run("gh", ["pr", "list", "-R", repo, "--state", "all", "--search", `${num} in:title,body`, "--json", "number,title,body,url,state,mergedAt,updatedAt", "--limit", "50"], { timeout: 30_000 })).stdout) as { number: number; title: string; body: string; url: string; state: string; mergedAt: string | null; updatedAt: string }[];
    for (const p of raw) if (names(`${p.title} ${p.body}`, `#${num}`)) out.push({ key, repo, number: p.number, title: p.title, url: p.url, state: p.mergedAt ? "merged" : p.state === "OPEN" ? "open" : "closed", at: p.mergedAt ?? p.updatedAt });
  }
  return out;
}

/** The readers that only read ~/.ops: the doc, the pings, the plan files, the crew, the decision log and the ticket's changelog. */
export async function localFactReaders(): Promise<Omit<FactReaders, "depts" | "board" | "prs" | "history">> {
  const [{ readPings }, { readPlanFile }, { readCrew }, { readDecisions }, { getTicket }, { readArchitecture, architecturesOf }] = await Promise.all([
    import("./pings.ts"), import("./plan-store.ts"), import("./crew.ts"), import("./decisions.ts"), import("./store.ts"), import("./architecture-read.ts"),
  ]);
  return {
    doc: (dept, project) => (project ? projectDoc(dept, project) : null) ?? deptDoc(dept),
    pings: readPings,
    plan: readPlanFile,
    crew: readCrew,
    decisions: readDecisions,
    changelog: (key) => getTicket(key)?.changelog ?? [],
    architecture: readArchitecture,
    architectures: architecturesOf,
  };
}

export async function liveFactReaders(): Promise<FactReaders> {
  const [{ liveReaders }, { readHistory }, local] = await Promise.all([import("./report-on.ts"), import("./prs.ts"), localFactReaders()]);
  const jira = await liveReaders();
  const repo = (await run("git", ["remote", "get-url", "origin"], { timeout: 5000 }).catch(() => ({ stdout: "" }))).stdout.trim().replace(/^.*github\.com[:/]/, "").replace(/\.git$/, "");
  return {
    ...local,
    depts: jira.depts, board: jira.board,
    prs: async (keys, since) => [...await jira.prs(keys.filter((k) => !isIssueKey(k)), since), ...(repo ? await issuePrs(keys.filter(isIssueKey), repo) : [])],
    history: (url) => readHistory(url),
  };
}

