// "Report on…" a department, a project or a person (#126 d). Facts from Jira and gh, never the
// model: each project's status and due date, its open tickets, what moved since the last triage
// and its PRs. Notes from the running docs: where things stand, the latest Meetings and notes,
// and what still needs Lannon (less what he marked done, #163). The model writes 3 to 6 plain
// lines per project from those, checked as ops digest week's are: keys against the sources,
// weekdays against the calendar, rules.md's "never on the card" list rewritten or dropped. It is
// built as a draft to preview. A department's or a project's goes into its write-up (192-8,
// docs/one-reporting-framework.md §6): the lines in stands, the other parts from the facts
// (framework-facts.ts), a new version of the one living section. A person's, who is no subject,
// is still filed as a dated section under Meetings and notes (Q5). Server only.
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { readJson, writeFileAtomic, writeJson } from "./atomic.ts";
import { OPS_HOME, newId } from "./store.ts";
import { addSection, deptIdFor, lineOf, listDocs, readDoc, saveInk, sectionHtml, upsertWriteup, writeupPreview, type WriteupInput } from "./docs.ts";
import { cleanInk, newInkId } from "./doc-ink.ts";
import { SUMMARY_ID, chapterOf, chip, esc, kitPage, openWaiting } from "./doc-kit.ts";
import { DEPARTMENTS, deptOf } from "./departments.ts";
import { jiraConfig } from "./jira.ts";
import { extractJson } from "./claude.ts";
import { ROWS, broken, checkKeys, dayLabel, fixWeekdays, keepRules, neverLine, ptDay, readRules, ruleBlock, rulesFile, standOf, textOf, type Ask, type Rules, type Week } from "./digest.ts";
import type { DocMeta } from "./docs-types.ts";
import { PARTS, renderWriteup, type PartId, type Writeup } from "./framework.ts";
import type { FactReaders } from "./framework-facts.ts";

export const draftsRoot = () => process.env.OPS_REPORTS_ON ?? path.join(OPS_HOME, "reports-on");
const JIRA = "https://jira.atlassian.hadrian.co";
const BY = "ops report";

// ---- what it reads -------------------------------------------------------------------------

export type Subject = { kind: "dept" | "project" | "person"; id: string; name: string };
/** A ticket as the department's board has it. `due` is its planned end (Target end, else Due date). */
export type Ticket = { key: string; title: string; status: string; done: boolean; owner: string; epic: string; isEpic: boolean; due: string; created: string; updated: string; url?: string };
/** A change Jira's history has since the triage: a status, or a due date. */
export type Move = { key: string; at: string; field: "status" | "due"; from: string; to: string };
export type PrLine = { key: string; repo: string; number: number; title: string; url: string; state: "open" | "merged" | "closed"; at: string };
/** Where the facts come from: the live ones (liveReaders) or a test's. */
export type Readers = { depts: () => Promise<string[]>; board: (dept: string) => Promise<Ticket[]>; moves: (keys: string[], since: string) => Promise<Move[]>; prs: (keys: string[], since: string) => Promise<PrLine[]> };

/** The Thursday triage before today: what "since" is when none is given. */
export function lastTriage(today = ptDay(new Date())): string {
  const d = new Date(`${today}T12:00:00Z`), back = (d.getUTCDay() + 3) % 7 || 7;
  return new Date(d.getTime() - back * 86_400_000).toISOString().slice(0, 10);
}

const KEY = /^[A-Z][A-Z0-9]+-\d+$/i;
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/** The department, project (a Jira epic) or person a word names: a key is a project, a department's name or id is that department, else the owner on the board it matches. */
export async function subjectOf(word: string, r: Readers): Promise<{ subject: Subject; boards: Map<string, Ticket[]> }> {
  const w = word.trim();
  if (!w) throw new Error("report on what? a department, a project's Jira key or a person's name");
  const depts = await r.depts(), boards = new Map<string, Ticket[]>();
  const boardOf = async (d: string) => { if (!boards.has(d)) boards.set(d, await r.board(d)); return boards.get(d)!; };
  if (KEY.test(w)) {
    const key = w.toUpperCase();
    for (const d of depts) { const e = (await boardOf(d)).find((t) => t.key === key); if (e?.isEpic) return { subject: { kind: "project", id: key, name: e.title }, boards }; }
    throw new Error(`${key} isn't a project on any department's board`);
  }
  const id = deptIdFor(w);
  if (depts.includes(id)) return { subject: { kind: "dept", id, name: deptOf(id).name }, boards };
  await Promise.all(depts.map(boardOf));
  const owners = [...new Set([...boards.values()].flat().map((t) => t.owner.trim()).filter(Boolean))];
  const n = norm(w), exact = owners.filter((o) => norm(o) === n);
  const near = exact.length ? exact : owners.filter((o) => norm(o).split(" ").includes(n) || norm(o).startsWith(`${n} `));
  if (near.length === 1) return { subject: { kind: "person", id: near[0], name: near[0] }, boards };
  if (near.length > 1) throw new Error(`"${w}" could be ${near.join(" or ")}: say which`);
  throw new Error(`no department, project or ticket owner on the board is "${w}"`);
}

// ---- one project's facts and notes ---------------------------------------------------------

export type NoteLine = { doc: string; section: string; title: string; at: string; line: string; text: string };
/** One project of the report (or the tickets in no project): Jira's facts, the docs' notes, and the model's lines once written. */
export type Group = {
  id: string; key: string | null; dept: string; title: string; status: string; due: string; owner: string; url?: string;
  open: Ticket[]; moved: Move[]; opened: Ticket[]; prs: PrLine[];
  doc: string | null; stand: string; outlook?: string; notes: NoteLine[]; needs: string[]; lines: string[];
};
const titleOf = (t: Ticket[], key: string) => t.find((x) => x.key === key);
const running = (dept: string) => listDocs(dept).filter((d) => d.status === "running");
/** A department's own running doc. */
export const deptDoc = (dept: string): DocMeta | null => { const r = running(dept).find((d) => !d.project && (d.id === dept || lineOf(d) === dept)); return r ? readDoc(dept, r.id) : null; };
/** A project's own running doc, when it has one. */
export const projectDoc = (dept: string, key: string): DocMeta | null => { const r = running(dept).find((d) => d.project?.toLowerCase() === key.toLowerCase()); return r ? readDoc(dept, r.id) : null; };

/** The latest Meetings and notes entries a doc has (under `project` only, when given), newest first; earlier reports left out. */
function notesOf(m: DocMeta | null, project?: string | null, n = 3): NoteLine[] {
  if (!m) return [];
  return m.sections.filter((s) => !s.deleted && s.by !== BY && chapterOf(s) === "notes" && (project === undefined || (s.project ?? null) === project))
    .map((s) => ({ s, at: s.versions.at(-1)?.at ?? s.added }))
    .sort((a, b) => b.at.localeCompare(a.at)).slice(0, n)
    .map(({ s, at }) => ({ doc: `${m.dept}/${m.id}`, section: s.id, title: s.title, at, line: s.line ?? "", text: textOf(sectionHtml(m.dept, m.id, s.id) ?? "").slice(0, 1500) }));
}
/** Its owner's words on where things stand: the summary's paragraphs before the byline, never the "not written yet" placeholder. */
const standText = (m: DocMeta | null) => {
  if (!m?.standing) return "";
  const html = sectionHtml(m.dept, m.id, SUMMARY_ID) ?? "", own = /<section id="mc-stand"(?![^>]*unwritten)[^>]*>([\s\S]*?)(?:<p class="by"|<\/section>)/.exec(html)?.[1];
  const t = own ? textOf(own).replace(/^Where things stand\s*/, "").slice(0, 1500) : standOf(html);
  return /^Not written yet/i.test(t) ? "" : t;
};
const needsOf = (m: DocMeta | null) => (m ? openWaiting(m).filter((w) => /\blannon\b/i.test(w.on)).map((w) => w.what) : []);

/** A project's group: its epic and tickets from the board (`mine` narrows them to one person's), its notes from its doc, else its department's entries filed under it. */
function groupOf(dept: string, board: Ticket[], key: string | null, since: string, mine: (t: Ticket) => boolean = () => true): Group {
  const e = key ? titleOf(board, key) : undefined;
  const all = board.filter((t) => !t.isEpic && (key ? t.epic === key : !t.epic) && mine(t));
  const own = key ? projectDoc(dept, key) : null, home = deptDoc(dept);
  const doc = own ?? home;
  const notes = own ? notesOf(own) : notesOf(home, key);
  return {
    id: key ?? `none:${dept}`, key, dept, title: e?.title ?? `${deptOf(dept).name}: not in a project`, status: e?.status ?? "", due: e?.due ?? "", owner: e?.owner ?? "", url: e?.url,
    open: all.filter((t) => !t.done), moved: [], opened: all.filter((t) => !!t.created && ptDay(t.created) >= since), prs: [],
    doc: doc ? `${doc.dept}/${doc.id}` : null, stand: key ? standText(own) : standText(home), outlook: (key ? own : home)?.standing?.outlook,
    notes, needs: key ? needsOf(own) : needsOf(home), lines: [],
  };
}
/** A group says something when it has open tickets, moved, or its doc has notes. */
const alive = (g: Group) => g.open.length > 0 || g.moved.length > 0 || g.opened.length > 0 || g.notes.length > 0 || g.needs.length > 0 || (!!g.key && g.status !== "" && !/^(done|closed|resolved)/i.test(g.status));

/** The groups a subject's report has: a department's projects (and its tickets in none), one project, or the projects a person has tickets in. */
async function groupsOf(s: Subject, boards: Map<string, Ticket[]>, r: Readers, since: string): Promise<Group[]> {
  const boardOf = async (d: string) => { if (!boards.has(d)) boards.set(d, await r.board(d)); return boards.get(d)!; };
  let groups: Group[] = [];
  if (s.kind === "dept") {
    const b = await boardOf(s.id);
    groups = [...b.filter((t) => t.isEpic).map((e) => groupOf(s.id, b, e.key, since)), groupOf(s.id, b, null, since)];
  } else if (s.kind === "project") {
    for (const d of await r.depts()) { const b = await boardOf(d); if (b.some((t) => t.key === s.id && t.isEpic)) { groups = [groupOf(d, b, s.id, since)]; break; } }
  } else {
    const me = (t: Ticket) => norm(t.owner) === norm(s.id);
    for (const d of await r.depts()) {
      const b = await boardOf(d), keys = [...new Set(b.filter((t) => !t.isEpic && me(t)).map((t) => t.epic))];
      groups.push(...keys.map((k) => groupOf(d, b, k || null, since, me)), ...b.filter((t) => t.isEpic && me(t) && !keys.includes(t.key)).map((e) => groupOf(d, b, e.key, since, me)));
    }
  }
  // What moved and the PRs: one read each for every ticket the groups hold.
  const keysOf = (g: Group) => [...(g.key ? [g.key] : []), ...g.open.map((t) => t.key), ...((boards.get(g.dept) ?? []).filter((t) => t.done && !t.isEpic && (g.key ? t.epic === g.key : !t.epic) && !!t.updated && ptDay(t.updated) >= since && (s.kind !== "person" || norm(t.owner) === norm(s.id))).map((t) => t.key))];
  const keys = [...new Set(groups.flatMap(keysOf))];
  const [moves, prs] = keys.length ? await Promise.all([r.moves(keys, since), r.prs(keys, since)]) : [[], []];
  for (const g of groups) {
    const mine = new Set(keysOf(g));
    g.moved = moves.filter((m) => mine.has(m.key)).sort((a, b) => b.at.localeCompare(a.at));
    g.prs = prs.filter((p) => mine.has(p.key)).sort((a, b) => b.at.localeCompare(a.at));
  }
  return groups.filter((g) => (s.kind === "project" ? true : alive(g)));
}

// ---- the model's lines, checked ------------------------------------------------------------

const keysIn = (t: string) => t.match(/\b[A-Z][A-Z0-9]+-\d+\b/g) ?? [];
/** Every key a group's sources name: the only ones its lines may carry. */
export const groupKeys = (g: Group) => new Set([...(g.key ? [g.key] : []), ...g.open.map((t) => t.key), ...g.opened.map((t) => t.key), ...g.moved.map((m) => m.key), ...g.prs.map((p) => p.key), ...keysIn(g.stand), ...g.notes.flatMap((n) => keysIn(n.text)), ...g.needs.flatMap(keysIn)]);
/** rules.md lines for a department: every row's, and the card row that reads its docs. */
const rulesOf = (rules: Rules, dept: string) => [...rules.every, ...ROWS.filter((x) => x.depts?.includes(dept)).flatMap((x) => rules.rows[x.name] ?? []), ...neverLine(rules)];

export function reportPrompt(s: Subject, since: string, today: string, groups: Group[], rules: Rules): string {
  const day = (iso: string) => dayLabel(ptDay(iso));
  const block = (g: Group) => [
    `### id: ${g.id} · ${g.title}${g.key ? ` (${g.key})` : ""}`,
    `Jira: ${g.status || "no project"}${g.due ? ` · due ${dayLabel(g.due)}` : " · no due date"}${g.owner ? ` · ${g.owner}` : ""}`,
    `Open tickets: ${g.open.map((t) => `${t.key} ${t.status}${t.due ? ` due ${dayLabel(t.due)}` : ""}${t.owner ? ` (${t.owner})` : ""}: ${t.title}`).join("; ") || "none"}`,
    `Moved since ${dayLabel(since)}: ${g.moved.map((m) => `${day(m.at)} ${m.key} ${m.field === "due" ? "due date" : "status"} ${m.from || "none"} → ${m.to || "none"}`).join("; ") || "nothing"}`,
    `Opened since ${dayLabel(since)}: ${g.opened.map((t) => `${t.key} ${t.title}`).join("; ") || "none"}`,
    `PRs: ${g.prs.map((p) => `${p.key} ${p.state} ${day(p.at)}: ${p.title}`).join("; ") || "none"}`,
    `Where it stands${g.outlook ? ` (${g.outlook})` : ""}: ${g.stand || "not written"}`,
    `Needs Lannon: ${g.needs.join("; ") || "nothing"}`,
    `Latest notes:\n${g.notes.map((n) => `- ${day(n.at)} · ${n.title}: ${n.text}`).join("\n") || "- none"}`,
  ].join("\n");
  const rule = [...new Set(groups.flatMap((g) => rulesOf(rules, g.dept)))];
  return `You write "Report on ${s.name}" for Lannon Khau (Enterprise Apps) on ${dayLabel(today)}: for each project below, 3 to 6 plain lines he reads in seconds: what moved since the triage on ${dayLabel(since)}, where it stands, what's next or at risk, and what needs him.
Use only what is below. Jira gives the facts (status, dates, owners); the notes and where it stands say what matters. Add no fact that isn't below.
${ruleBlock(rule)}
Rules, all of them:
- 3 to 6 lines per project; fewer only when there is truly less to say. Each line one plain sentence, at most 25 words, no full stop at the end.
- Dates as "Mon 23 Nov". People by full name the first time.
- No PR numbers, no ticket counts, no engineering jargon.
- A Jira key (ENTAPPS-123) only where a ticket is the thing itself, in brackets at the end, and only a key listed under that project.
Reply with JSON only: {"projects": [{"id": "<the id as given>", "lines": ["…"]}]}

${groups.map(block).join("\n\n")}
`;
}

const clean = (s: unknown, w: Week, known: Set<string>) => (typeof s === "string" ? checkKeys(fixWeekdays(s.trim().replace(/^[-*•]\s+/, "").replace(/\[([A-Z][A-Z0-9]+-\d+)\]/g, "($1)").replace(/[.]+$/, ""), w), known) : "");
/** The model's reply as each group's lines: keys checked, weekdays fixed, forbidden phrases rewritten once or left off, at most six. */
export async function linesOf(groups: Group[], reply: Record<string, unknown>, w: Week, rules: Rules, ask: Ask, warnings: string[]): Promise<void> {
  const got = new Map((Array.isArray(reply.projects) ? reply.projects : []).map((p: { id?: unknown; lines?: unknown }) => [String(p?.id ?? ""), Array.isArray(p?.lines) ? p.lines : []]));
  for (const g of groups) {
    const known = groupKeys(g), raw = (got.get(g.id) ?? []).map((l) => clean(l, w, known)).filter(Boolean);
    const kept = rules.never.length ? (await keepRules(raw, rules, ask, w, known, warnings, g.title, `a "Report on…" in Lannon's running doc`)).filter((x): x is string => x !== null) : raw;
    g.lines = kept.slice(0, 6);
    if (!g.lines.length) warnings.push(`${g.title}: the model wrote no lines for it`);
  }
}

/** A forbidden phrase in a fact (a ticket's title, an owner, a note) comes out as "…": the facts stay, the words rules.md bans don't. */
export function masked(text: string, never: string[]): string {
  return never.reduce((t, n) => t.replace(new RegExp(`(^|[^\\p{L}])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[^\\p{L}])`, "giu"), "$1…"), text);
}
function maskGroup(g: Group, never: string[]): Group {
  const m = (t: string) => masked(t, never), tk = (t: Ticket): Ticket => ({ ...t, title: m(t.title), owner: m(t.owner) });
  return { ...g, title: m(g.title), owner: m(g.owner), open: g.open.map(tk), opened: g.opened.map(tk), prs: g.prs.map((p) => ({ ...p, title: m(p.title) })), stand: m(g.stand), needs: g.needs.map(m), notes: g.notes.map((n) => ({ ...n, title: m(n.title), line: m(n.line), text: m(n.text) })) };
}

// ---- the page ------------------------------------------------------------------------------

const late = (t: { due: string; done?: boolean; status?: string }, today: string) => !!t.due && t.due < today && !t.done && !/^(done|closed|resolved)/i.test(t.status ?? "");
const linkOf = (base: string) => (k: string, url?: string) => `<a href="${esc(url ?? `${base}/browse/${k}`)}">${esc(k)}</a>`;
const keyedOf = (base: string) => (t: string) => esc(t).replace(/\b([A-Z][A-Z0-9]+-\d+)\b/g, (k) => `<a href="${esc(base)}/browse/${k}">${k}</a>`);
/** A project's name and status, then its key, due date and owner. */
const projectHead = (g: Group, today: string, base: string, h: "h2" | "h3") => `<${h}>${esc(g.title)} ${g.key ? chip(g.status || "No status") : ""}</${h}><p class="lede">${[g.key ? linkOf(base)(g.key, g.url) : "", g.key ? (g.due ? `${late(g, today) ? "<b>late</b>, " : ""}due ${dayLabel(g.due)}` : "no due date") : `${g.open.length} open`, g.owner ? esc(g.owner) : ""].filter(Boolean).join(" · ")}</p>`;
const projectLines = (g: Group, base: string, none: string) => (g.lines.length ? `<div class="plain"><ul>${g.lines.map((l) => `<li>${keyedOf(base)(l)}</li>`).join("")}</ul></div>` : `<p class="none">${none}</p>`);
function groupHtml(g: Group, since: string, today: string, base: string): string {
  const link = linkOf(base), keyed = keyedOf(base);
  const day = (iso: string) => dayLabel(ptDay(iso));
  const head = projectHead(g, today, base, "h2");
  const lines = projectLines(g, base, "No lines from the model for this one; the facts are below.");
  const stand = g.stand || g.outlook ? `<h3>Where it stands</h3><p>${g.outlook ? `${chip(g.outlook === "on track" ? "Live" : g.outlook === "blocked" ? "Blocked" : "Waits")} ` : ""}${esc(g.stand || g.outlook!)}</p>` : "";
  const needs = g.needs.length ? `<h3>Needs you</h3><ul class="open">${g.needs.map((n) => `<li><strong>${keyed(n)}</strong><span class="chip c-warn">Waits on Lannon</span></li>`).join("")}</ul>` : "";
  const notes = `<h3>Latest notes</h3>${g.notes.length ? `<ol class="tl">${g.notes.map((n) => `<li${ptDay(n.at) >= since ? ' class="now"' : ""}><span class="d">${day(n.at)}</span><p>${esc(n.title)}${n.line && n.line !== n.title ? `<span class="k">${keyed(n.line)}</span>` : ""}</p></li>`).join("")}</ol>` : `<p class="none">No meeting or note entries in its doc yet.</p>`}`;
  const moved = [...g.moved.map((m) => ({ at: m.at, html: `${link(m.key)} ${m.field === "due" ? "due date" : ""} ${esc(m.from || "none")} → <b>${esc(m.to || "none")}</b>` })), ...g.opened.map((t) => ({ at: t.created, html: `${link(t.key, t.url)} opened: ${esc(t.title)}` }))].sort((a, b) => b.at.localeCompare(a.at));
  const movedHtml = `<h3>What moved since ${dayLabel(since)}</h3>${moved.length ? `<ol class="tl">${moved.map((m) => `<li><span class="d">${day(m.at)}</span><p>${m.html}</p></li>`).join("")}</ol>` : `<p class="none">Nothing in Jira moved.</p>`}`;
  const open = g.open.length ? `<h3>Open tickets</h3><div class="ledger"><table><thead><tr><th>Key</th><th>Ticket</th><th>Status</th><th>Due</th><th>Owner</th></tr></thead><tbody>${g.open.map((t) => `<tr><td class="key">${link(t.key, t.url)}</td><td>${esc(t.title)}</td><td>${chip(t.status)}</td><td class="due${late(t, today) ? " late" : ""}">${t.due ? dayLabel(t.due) : "none"}</td><td>${esc(t.owner || "unassigned")}</td></tr>`).join("")}</tbody></table></div>` : "";
  const prs = g.prs.length ? `<h3>Pull requests</h3><ol class="tl">${g.prs.map((p) => `<li><span class="d">${day(p.at)}</span><p><a href="${esc(p.url)}">${esc(p.repo.split("/")[1] ?? p.repo)} #${p.number}</a> ${chip(p.state === "merged" ? "Merged" : p.state === "open" ? "In review" : "Closed")}<span class="k">${esc(p.title)}</span></p></li>`).join("")}</ol>` : "";
  return `<section data-project="${esc(g.key ?? "")}">${head}${lines}${stand}${needs}${notes}${movedHtml}${open}${prs}</section>`;
}

export function reportPage(s: Subject, title: string, since: string, today: string, groups: Group[], base = JIRA): string {
  const what = s.kind === "dept" ? "department" : s.kind === "project" ? "project" : "person";
  return kitPage({
    title, eyebrow: `Meetings and notes · Report on a ${what}`,
    lede: `What moved in Jira and GitHub since the triage on ${dayLabel(since)}, and what the running docs say. The lines under each project are the model's, from those; keys and weekdays checked.`,
    facts: [["Since", dayLabel(since)], ["Projects", String(groups.filter((g) => g.key).length)], ["Open tickets", String(groups.reduce((n, g) => n + g.open.length, 0))], ["Written", dayLabel(today)]],
    body: groups.length ? groups.map((g) => groupHtml(g, since, today, base)).join("") : `<section><p class="none">Nothing on the board or in the docs for ${esc(s.name)}.</p></section>`,
    foot: ["Written by ops report", "Facts from Jira and GitHub; notes from the running docs; lines by the model"],
  });
}

// ---- the write-up (192-8) ------------------------------------------------------------------

const partTitle = (id: PartId) => PARTS.find((p) => p.id === id)?.title ?? id;
/** stands' blocks: each project's name, status and due date, and the model's checked lines under it. */
export const standsHtml = (groups: Group[], today: string, base = JIRA) =>
  groups.map((g) => `<div class="report-on"${g.key ? ` data-ink="proj:${esc(g.key)}"` : ""}>${projectHead(g, today, base, "h3")}${projectLines(g, base, "No lines from the model for this one.")}</div>`).join("");

/** A part's words with rules.md's banned phrases taken out, in its text only (a link stays whole). */
const maskPart = (d: Writeup["parts"][PartId], never: string[]) => d && { ...d, ...(d.line ? { line: masked(d.line, never) } : {}), ...(d.html ? { html: d.html.replace(/>([^<]+)</g, (_m, t: string) => `>${masked(t, never)}<`) } : {}) };
const maskParts = (ps: Writeup["parts"], never: string[]): Writeup["parts"] => (never.length ? Object.fromEntries(Object.entries(ps).map(([id, d]) => [id, maskPart(d, never)])) : ps);

/** The facts a report's own readers can give (a test hands in only these): the board, its PRs and the docs; no pings, plans, crews or decisions. */
const factsFrom = (r: Readers): FactReaders => ({
  depts: r.depts, board: r.board, prs: r.prs, doc: (dept, project) => (project ? projectDoc(dept, project) : null) ?? deptDoc(dept),
  pings: () => [], plan: () => null, crew: () => ({ log: [] }), decisions: () => [], changelog: () => [], history: () => null,
});

// ---- the draft, and Add --------------------------------------------------------------------

export type Target = { dept: string; doc: string; title: string };
export type Draft = {
  id: string; subject: Subject; since: string; today: string; at: string; title: string; line: string; html: string; targets: Target[]; missing: string[]; warnings: string[];
  groups: { id: string; key: string | null; title: string; status: string; due: string; lines: number; notes: number }[]; added?: { dept: string; doc: string; section: string }[];
  /** A department's or project's: the write it makes (its preview is `html`), and whether it starts the write-up or adds a version. A person's has none. */
  writeup?: WriteupInput & { dept: string }; into?: "new" | "version";
};

/** Where the report goes: a department's own doc; a project's own doc, else its department's; a person's, each department's doc they have work in. */
function targetsOf(s: Subject, groups: Group[]): { targets: Target[]; missing: string[] } {
  const depts = [...new Set(groups.map((g) => g.dept))], targets: Target[] = [], missing: string[] = [];
  const add = (m: DocMeta | null, dept: string) => (m ? targets.push({ dept: m.dept, doc: m.id, title: m.title }) : missing.push(deptOf(dept).name));
  if (s.kind === "project" && groups[0]) add(projectDoc(groups[0].dept, s.id) ?? deptDoc(groups[0].dept), groups[0].dept);
  else for (const d of s.kind === "dept" ? [s.id] : depts) add(deptDoc(d), d);
  return { targets, missing };
}

const draftFile = (id: string) => path.join(draftsRoot(), `${id.replace(/[^a-z0-9-]/gi, "")}.json`);
export const readDraft = (id: string): Draft => { try { return readJson<Draft>(draftFile(id)); } catch { throw new Error(`no report draft ${id}: build it again`); } };

/** Builds the report and saves it as a draft (its page beside it) to preview. No doc changes. `facts`: the write-up's readers (default: from `readers` when a test gives them, else the live ones). */
export async function buildReport(word: string, opts: { since?: string; today?: string; readers?: Readers; facts?: FactReaders; ask: Ask; rules?: Rules }): Promise<Draft> {
  const today = opts.today ?? ptDay(new Date()), since = opts.since ?? lastTriage(today);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(since) || Number.isNaN(Date.parse(since))) throw new Error(`--since is a day as YYYY-MM-DD, not "${since}"`);
  if (since > today) throw new Error(`--since ${since} is after today`);
  const rules = opts.rules ?? readRules(), r = opts.readers ?? (await liveReaders());
  const { subject, boards } = await subjectOf(word, r);
  const banned = broken(subject.name, rules.never);
  if (banned.length) throw new Error(`"${subject.name}" is on rules.md's never list (${rulesFile()}): no report names them. Nothing written.`);
  const warnings: string[] = [];
  const groups = (await groupsOf(subject, boards, r, since)).map((g) => maskGroup(g, rules.never));
  const w: Week = { fri: since, thu: today, key: today, label: "" };
  if (groups.length) {
    let reply: Record<string, unknown> | null = null;
    for (let k = 0; k < 2 && !reply; k++) { const t = await opts.ask(reportPrompt(subject, since, today, groups, rules)); reply = t ? extractJson(t) : null; }
    if (!reply) throw new Error("the model gave no lines: nothing written");
    await linesOf(groups, reply, w, rules, opts.ask, warnings);
  }
  const title = `Report on ${subject.name}, ${dayLabel(today)}`, base = jiraConfig()?.url ?? JIRA;
  const projects = groups.filter((g) => g.key);
  const line = `${projects.length} project${projects.length === 1 ? "" : "s"} since ${dayLabel(since)}: ${projects.map((g) => `${g.title} (${g.status || "no status"})`).join(" · ")}`.slice(0, 180);
  const against = (text: string) => { const left = broken(text, rules.never); if (left.length) throw new Error(`against the rules (${rulesFile()}): the page still has ${left.map((p) => `"${p}"`).join(", ")}. Nothing written.`); };
  let html: string, targets: Target[], missing: string[], writeup: Draft["writeup"], into: Draft["into"];
  if (subject.kind === "person") {
    html = reportPage(subject, title, since, today, groups, base);
    against(textOf(html));
    ({ targets, missing } = targetsOf(subject, groups));
  } else {
    // The subject's write-up: its facts as parts, and stands' blocks the lines (its owner's line stays, when there is one).
    const ff = await import("./framework-facts.ts");
    const fr = opts.facts ?? (opts.readers ? factsFrom(opts.readers) : await ff.liveFactReaders());
    const { missing: left, ...w } = await ff.writeupOf(subject.id, fr, { by: BY, kind: subject.kind === "project" ? "project" : undefined, today });
    const facts = maskParts(w.facts ?? {}, rules.never), stands = { html: standsHtml(groups, today, base), ...(facts.stands?.line ? {} : { line }) };
    writeup = { ...w, facts, words: { stands } };
    against(textOf(renderWriteup({ subject: { kind: subject.kind, id: subject.id }, title: w.title, parts: { ...facts, stands: { ...facts.stands, ...stands } } })));
    for (const m of left) warnings.push(`Left out of the write-up: ${m.part}, ${m.why}`);
    const pv = writeupPreview(w.dept, writeup);
    html = pv.html; into = pv.section ? "version" : "new";
    targets = pv.doc ? [{ dept: w.dept, doc: pv.doc, title: readDoc(w.dept, pv.doc)?.title ?? pv.doc }] : [];
    missing = pv.doc ? [] : [deptOf(w.dept).name];
    if (pv.warning) warnings.push(pv.warning);
    // His parts keep his words; the report's text for them is suggested beside them (gh#228), unless it is already, or he dismissed it.
    for (const id of pv.kept) warnings.push(pv.suggested.includes(id) ? `${partTitle(id)}: suggested beside your words. Update keeps yours; Accept or Dismiss it in the doc` : `${partTitle(id)}: your words stay, and this text is already suggested or you dismissed it`);
    if (!pv.changed) warnings.push("Nothing new since the write-up's last version: Update adds none");
  }
  for (const m of missing) warnings.push(`${m} has no running doc: start one from the Docs tab to add this there`);
  const draft: Draft = { id: newId("rep-"), subject, since, today, at: new Date().toISOString(), title, line, html, targets, missing, warnings,
    groups: groups.map((g) => ({ id: g.id, key: g.key, title: g.title, status: g.status, due: g.due, lines: g.lines.length, notes: g.notes.length })), ...(writeup ? { writeup, into } : {}) };
  fs.mkdirSync(draftsRoot(), { recursive: true });
  writeJson(draftFile(draft.id), draft);
  writeFileAtomic(draftFile(draft.id).replace(/\.json$/, ".html"), html);
  return draft;
}

/**
 * The marks he drew on the preview (gh#217), put on the section the report went into: each a new
 * mark hooked on the same block, so it sits on the same words; nothing already there changes.
 * Until the ink layer for any view lands (gh#216) they come with Add; then from report-on/<id>.
 */
function carryInk(raw: unknown, to: { dept: string; doc: string; section: string }): number {
  const marks = cleanInk(raw).map((m): typeof m => (m.kind === "arrow" ? { ...m, id: newInkId(), from: { ...m.from, s: to.section }, to: { ...m.to, s: to.section } } : { ...m, id: newInkId(), s: to.section }));
  if (marks.length) saveInk(to.dept, to.doc, marks); // no base: a save that only adds
  return marks.length;
}

/** Add: the draft he previewed, once. A department's or project's updates its write-up (a new version, his own parts kept); a person's is one Meetings-and-notes section in each of its docs. */
export function addReport(id: string, opts: { ink?: unknown } = {}): { added: { dept: string; doc: string; section: string }[]; missing: string[]; kept?: PartId[]; suggested?: PartId[]; wrote?: boolean; inked: number } {
  const d = readDraft(id);
  if (d.added) throw new Error(`${d.title} was already added (${d.added.map((a) => `${a.dept}/${a.doc}`).join(", ")})`);
  if (!d.targets.length) throw new Error(`no running doc to add ${d.title} to${d.missing.length ? ` (${d.missing.join(", ")} has none)` : ""}`);
  if (d.writeup) {
    const r = upsertWriteup(d.writeup.dept, d.writeup), added = [{ dept: d.writeup.dept, doc: r.doc.id, section: r.section.id }];
    writeJson(draftFile(id), { ...d, added });
    return { added, missing: [], kept: r.kept, suggested: r.suggested, wrote: r.wrote, inked: added.reduce((n, a) => n + carryInk(opts.ink, a), 0) };
  }
  const added = d.targets.map((t) => ({ dept: t.dept, doc: t.doc, section: addSection(t.dept, t.doc, { title: d.title, html: d.html, chapter: "notes", by: BY, line: d.line, note: "Report on…" }).id }));
  writeJson(draftFile(id), { ...d, added });
  return { added, missing: d.missing, inked: added.reduce((n, a) => n + carryInk(opts.ink, a), 0) };
}

// ---- the live readers ----------------------------------------------------------------------

const run = (cmd: string, args: string[]) => new Promise<string>((ok, no) => execFile(cmd, args, { timeout: 60_000, maxBuffer: 16 << 20 }, (e, out) => (e ? no(e) : ok(out))));
const chunks = <T,>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));

/** Jira through the tracker's own service (its board, cached a minute), and gh's search for PRs. */
export async function liveReaders(): Promise<Readers> {
  const { service, departmentsOnBoard } = await import("./pm/service.ts");
  const { trackerJira } = await import("./pm/jira.ts");
  return {
    depts: async () => (await departmentsOnBoard().catch(() => DEPARTMENTS.filter((d) => d.always))).map((d) => d.id),
    board: async (dept) => {
      const s = service(dept);
      if (!s) throw new Error("Jira not configured: write your PAT to ~/.ops/jira.token");
      const b = await s.board();
      return [...b.tasks, ...b.epics.filter((e) => !b.tasks.some((t) => t.key === e.key))].map((t) => ({ key: t.key, title: t.title, status: t.status, done: t.statusCategory === "done", owner: t.owner ?? "", epic: t.epic ?? "", isEpic: !!t.isEpic, due: t.planEnd ?? "", created: t.created ?? "", updated: t.updated ?? "", url: t.url }));
    },
    moves: async (keys, since) => {
      const jira = trackerJira();
      if (!jira) return [];
      const out: Move[] = [];
      for (const ks of chunks(keys, 80)) {
        for (const is of await jira.search(`key in (${ks.join(",")}) AND updated >= "${since}"`, ["status"])) {
          for (const h of is.changelog?.histories ?? []) {
            const at = new Date(h.created.replace(/([+-]\d{2})(\d{2})$/, "$1:$2")).toISOString();
            if (ptDay(at) < since) continue;
            for (const it of h.items ?? []) {
              const field = it.field === "status" ? "status" : /^(duedate|due date|target end)$/i.test(it.field) ? "due" : null;
              if (field) out.push({ key: is.key, at, field, from: (it.fromString ?? "").slice(0, 10), to: (it.toString ?? "").slice(0, field === "due" ? 10 : 60) });
            }
          }
        }
      }
      return out;
    },
    // GitHub allows five ORs a search: six keys at a time. A PR is the key its title names, else its body.
    prs: async (keys, since) => {
      const out = new Map<string, PrLine>();
      for (const ks of chunks(keys, 6)) {
        let items: { number: number; title: string; body?: string | null; html_url: string; state: string; repository_url: string; updated_at: string; closed_at: string | null; pull_request?: { merged_at: string | null } }[] = [];
        try { items = JSON.parse(await run("gh", ["api", "-X", "GET", "search/issues", "-f", `q=is:pr ${ks.map((k) => `"${k}"`).join(" OR ")}`, "-f", "per_page=100"])).items ?? []; } catch { continue; }
        for (const i of items) {
          const key = ks.find((k) => new RegExp(`\\b${k}\\b`).test(i.title)) ?? ks.find((k) => new RegExp(`\\b${k}\\b`).test(i.body ?? ""));
          const state = i.pull_request?.merged_at ? "merged" : i.state === "open" ? "open" : "closed";
          const at = i.pull_request?.merged_at ?? i.closed_at ?? i.updated_at;
          if (!key || (state !== "open" && ptDay(at) < since)) continue;
          out.set(i.html_url, { key, repo: i.repository_url.replace(/^.*\/repos\//, ""), number: i.number, title: i.title.replace(/^\s*\[[^\]]+\]\s*/, ""), url: i.html_url, state, at });
        }
      }
      return [...out.values()];
    },
  };
}
