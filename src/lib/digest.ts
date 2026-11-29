// The weekly "ENTAPPS Weekly Cadence Update" Teams card (#126 d), written by Mission Control
// from the running docs instead of by hand (~/.ops/digests/teams/src/content.py + build2.py, the
// 20 Nov post; this keeps that card exactly). Each row reads its docs as they stood at the end of
// the week: the meeting's and Lannon's notes first, then where things stand, then Jira's board
// for dates and keys. The model writes the words; keys it names are checked against those
// sources and weekday names against the calendar. It never posts. Server only.
import fs from "node:fs";
import path from "node:path";
import { writeJson, writeFileAtomic } from "./atomic.ts";
import { OPS_HOME } from "./store.ts";
import { appendSection, listDocs, readDoc, sectionHtml, type BoardLine, type DocMeta, type Section, type Standing } from "./docs.ts";
import { SUMMARY_ID, chapterOf, chip, esc, kitPage } from "./doc-kit.ts";
import { jiraConfig, jiraSearch } from "./jira.ts";
import { extractJson } from "./claude.ts";
import { weekLine } from "./blueprint.ts";
import { readBlueprint } from "./blueprint-read.ts";

export const digestsRoot = () => process.env.OPS_DIGESTS ?? path.join(OPS_HOME, "digests", "teams");
const TZ = "America/Los_Angeles";
const JIRA = "https://jira.atlassian.hadrian.co";

// ---- the week ------------------------------------------------------------------------------

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const utc = (ymd: string) => new Date(`${ymd}T12:00:00Z`);
const ymdOf = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (ymd: string, n: number) => ymdOf(new Date(utc(ymd).getTime() + n * 86400000));
/** The day an instant falls on in Lannon's time zone. */
export const ptDay = (iso: string | Date) => new Date(iso).toLocaleDateString("en-CA", { timeZone: TZ });

export type Week = { fri: string; thu: string; label: string; key: string };
/** The week a Thursday closes: Fri to Thu. Without one, the latest Thursday on or before today. */
export function weekOf(thu?: string, today = ptDay(new Date())): Week {
  const end = thu ?? addDays(today, -((utc(today).getUTCDay() + 3) % 7));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(end) || Number.isNaN(utc(end).getTime())) throw new Error(`--week is a Thursday as YYYY-MM-DD, not "${end}"`);
  if (utc(end).getUTCDay() !== 4) throw new Error(`${end} is a ${DOW[utc(end).getUTCDay()]}: --week is the Thursday the week ends on`);
  const fri = addDays(end, -6), a = utc(fri), b = utc(end);
  const left = a.getUTCFullYear() !== b.getUTCFullYear() ? `Fri ${a.getUTCDate()} ${MON[a.getUTCMonth()]} ${a.getUTCFullYear()}` : a.getUTCMonth() !== b.getUTCMonth() ? `Fri ${a.getUTCDate()} ${MON[a.getUTCMonth()]}` : `Fri ${a.getUTCDate()}`;
  return { fri, thu: end, key: end, label: `${left} – Thu ${b.getUTCDate()} ${MON[b.getUTCMonth()]} ${b.getUTCFullYear()}` };
}
const inWeek = (w: Week, iso: string) => { const d = ptDay(iso); return d >= w.fri && d <= w.thu; };
const byEnd = (w: Week, iso: string) => ptDay(iso) <= w.thu;
/** "Thu 19 Nov" for a day. */
export const dayLabel = (ymd: string) => { const d = utc(ymd); return `${DOW[d.getUTCDay()]} ${d.getUTCDate()} ${MON[d.getUTCMonth()]}`; };

/** Every "Mon 23 Nov" in a line gets the weekday the calendar gives it, in the year nearest the week. */
export function fixWeekdays(text: string, w: Week): string {
  return text.replace(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\s+(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/g, (all, _d, day, mon) => {
    const y = utc(w.thu).getUTCFullYear(), m = MON.indexOf(mon);
    const near = [y - 1, y, y + 1].map((yy) => new Date(Date.UTC(yy, m, Number(day), 12))).filter((d) => d.getUTCDate() === Number(day))
      .sort((p, q) => Math.abs(p.getTime() - utc(w.thu).getTime()) - Math.abs(q.getTime() - utc(w.thu).getTime()))[0];
    return near ? `${DOW[near.getUTCDay()]} ${day} ${mon}` : all;
  });
}

/** A line with only the Jira keys its sources name: any other key the model wrote comes out. */
export function checkKeys(text: string, known: Set<string>): string {
  return text.replace(/\b[A-Z][A-Z0-9]+-\d+\b/g, (k) => (known.has(k) ? k : ""))
    .replace(/\(\s*(?:,\s*)*\)/g, "").replace(/\(\s*,\s*/g, "(").replace(/,\s*(?=[,)])/g, "").replace(/\s+([,.;:)])/g, "$1").replace(/\s{2,}/g, " ").trim();
}
const keysIn = (s: string) => s.match(/\b[A-Z][A-Z0-9]+-\d+\b/g) ?? [];

// ---- the card's rows -----------------------------------------------------------------------

/** The card's rows, in its order: the docs each one reads (a department's running docs, or one doc) and who owns it. */
export type RowSpec = { name: string; owners: string; depts?: string[]; docs?: string[]; decidedLabel?: string };
export const ROWS: RowSpec[] = [
  { name: "Legal", owners: "Lannon Khau", depts: ["legal"] },
  { name: "Procurement & Supply Chain (RFPO)", owners: "Christoph Bathon", depts: ["procurement-supply-chain"] },
  { name: "People Ops", owners: "Lannon Khau", depts: ["people-ops"] },
  { name: "Finance: AP Gatekeeper", owners: "Lannon Khau", depts: ["finance"] },
  { name: "Nexus", owners: "Greg Harezlak · Joseph Baier", depts: ["nexus"] },
  { name: "Recruiting", owners: "Evan Wall", depts: ["recruiting"] },
  { name: "Data Service", owners: "Greg Harezlak", depts: ["data"], docs: ["entapps/entapps-411"] },
  { name: "Employee Directory", owners: "Greg Harezlak", depts: ["employee-directory"] },
  { name: "GovSlack", owners: "Joseph Baier · Lannon Khau", depts: ["govslack"] },
  { name: "Hex", owners: "Greg Harezlak", depts: ["hex"] },
];

/** What a row says: the content.py tuple, as data. `flight` "when" is a date ("Mon 23 Nov") or "Now". */
export type Row = { name: string; status: string; tone: Tone; owners: string; done: string[]; flight: { when: string; text: string }[]; decided: string[]; decidedLabel?: string; quiet?: boolean };
export type Incident = { day: string; what: string; how: string; closed: boolean };
export type Content = { week: Week; rows: Row[]; incidents: Incident[] };
export type Tone = "Good" | "Warning" | "Accent" | "Default";
export const NO_CHANGE = "No change this week";

// ---- what a row's docs said by the end of the week -----------------------------------------

export type Note = { doc: string; title: string; at: string; by: string; chapter: string; text: string };
export type Source = { docs: string[]; notes: Note[]; others: { doc: string; chapter: string; title: string; at: string; line?: string }[]; stands: { doc: string; text: string; standing?: Standing }[]; board: BoardLine[]; changed: boolean };

export const textOf = (html: string) => html.replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();
/** The version of a section that was current at the end of the week, if it existed by then. */
const asOf = (s: Section, w: Week) => (byEnd(w, s.added) ? s.versions.filter((v) => byEnd(w, v.at)).at(-1) : undefined);
const touched = (s: Section, w: Week) => s.versions.some((v) => inWeek(w, v.at));
/** The words of "Where things stand" on a doc's summary page, when its owner has written them. */
export const standOf = (summary: string) => { const s = /<section id="mc-stand"(?![^>]*unwritten)[^>]*>([\s\S]*?)<\/section>/.exec(summary)?.[1]; return s ? textOf(s).replace(/^Where things stand\s*/, "").slice(0, 2500) : ""; };

function docsOf(r: RowSpec): DocMeta[] {
  const refs = [...(r.depts ?? []).flatMap((d) => listDocs(d).filter((x) => x.status === "running").map((x) => `${x.dept}/${x.id}`)), ...(r.docs ?? [])];
  return [...new Set(refs)].flatMap((ref) => readDoc(ref.split("/")[0], ref.split("/")[1]) ?? []);
}

/** A row's docs at the end of the week: what was added or changed in it, where things stood, and Jira's board. */
export function gather(r: RowSpec, w: Week): Source {
  const src: Source = { docs: [], notes: [], others: [], stands: [], board: [], changed: false };
  for (const m of docsOf(r)) {
    const ref = `${m.dept}/${m.id}`;
    src.docs.push(ref);
    for (const s of m.sections) {
      if (s.deleted && byEnd(w, s.deleted)) continue;
      const v = asOf(s, w), chapter = chapterOf(s);
      if (!v || !touched(s, w)) continue;
      src.changed = true;
      if (chapter === "notes" || chapter === "decisions") src.notes.push({ doc: ref, title: s.title, at: v.at, by: v.by, chapter, text: textOf(sectionHtml(m.dept, m.id, s.id, v.n) ?? "").slice(0, 6000) });
      else src.others.push({ doc: ref, chapter, title: s.title, at: v.at, line: s.line });
    }
    const sv = m.summary && m.summary.versions.filter((v) => byEnd(w, v.at)).at(-1);
    const stand = sv ? standOf(sectionHtml(m.dept, m.id, SUMMARY_ID, sv.n) ?? "") : "";
    const standing = m.standing && byEnd(w, m.standing.at) ? m.standing : undefined;
    if (standing && inWeek(w, standing.at)) src.changed = true;
    if (stand || standing) src.stands.push({ doc: ref, text: stand, standing });
    src.board.push(...(m.board?.projects ?? []), ...(m.board?.tickets ?? []));
  }
  src.notes.sort((a, b) => (a.chapter === b.chapter ? b.at.localeCompare(a.at) : a.chapter === "notes" ? -1 : 1));
  return src;
}
/** Every Jira key a row's sources name: the only ones its row may carry. */
export const knownKeys = (src: Source) => new Set([...src.board.map((b) => b.key), ...src.notes.flatMap((n) => keysIn(n.text)), ...src.stands.flatMap((s) => keysIn(s.text))]);

// ---- the rules he keeps -------------------------------------------------------------------

/** rules.md: lines the model always follows, by row; phrases under "Never on the card" are also checked after it writes. */
export type Rules = { never: string[]; every: string[]; rows: Record<string, string[]>; incidents: string[] };
export const rulesFile = () => path.join(digestsRoot(), "rules.md");
export function parseRules(md: string): Rules {
  const r: Rules = { never: [], every: [], rows: {}, incidents: [] };
  let head = "";
  for (const line of md.split("\n")) {
    const h = /^##\s+(.+?)\s*$/.exec(line);
    if (h) { head = h[1]; continue; }
    const item = /^\s*[-*]\s+(.+?)\s*$/.exec(line)?.[1];
    if (!item || !head) continue;
    const k = head.toLowerCase();
    if (k === "never on the card") r.never.push(item.replace(/^["“]|["”]$/g, ""));
    else if (k === "every row") r.every.push(item);
    else if (k === "incidents") r.incidents.push(item);
    else (r.rows[head] ??= []).push(item);
  }
  return r;
}
export function readRules(file = rulesFile()): Rules {
  if (!fs.existsSync(file)) throw new Error(`no rules file at ${file}: the card is always built by its rules. Nothing written.`);
  return parseRules(fs.readFileSync(file, "utf8"));
}
export const neverLine = (rules: Rules) => (rules.never.length ? [`Never write any of: ${rules.never.map((n) => `"${n}"`).join(", ")}`] : []);
const rulesFor = (rules: Rules, name: string) => [...rules.every, ...(rules.rows[name] ?? []), ...neverLine(rules)];
export const ruleBlock = (lines: string[]) => (lines.length ? `\n## Lannon's rules for this row: they come before anything below\n${lines.map((l) => `- ${l}`).join("\n")}\n` : "");
/** The phrases from "Never on the card" a line still has, as whole words. */
export const broken = (text: string, never: string[]) => never.filter((n) => new RegExp(`(^|[^\\p{L}])${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}])`, "iu").test(text));

// ---- the model's words, checked ------------------------------------------------------------

const RULES = `Rules, all of them:
- The biggest work of the week, from the meeting and Lannon's notes, not a list of small Jira tickets. 1 to 3 DONE, 1 to 3 IN FLIGHT, 0 to 3 DECIDED.
- Each item is one plain sentence a leader understands, at most 18 words, no full stop at the end. All items together stay under 420 characters: the whole card must fit in one Teams message.
- No ticket counts, no "who decided" labels, no PR numbers, no engineering jargon. People by full name the first time.
- A Jira key (ENTAPPS-123) only where a ticket is the thing itself, in brackets at the end, and only a key that appears below.
- An IN FLIGHT item's "when" is its date as "Mon 23 Nov" when the sources give one, else "Now".
- "status" is 1 to 3 words a leader scans, such as Live, Shipped, On track, Building, Rolling out, Ready to release, New project, Paced by adoption, or a dated gate like "Demo Mon 23 Nov".
- "tone": "Good" for live, shipped or on track; "Warning" for waiting on someone or at a gate; "Accent" for being built.
- "decidedLabel": "DECIDED", or "DECIDED (TENTATIVELY)" when the decisions are not final yet.
Reply with JSON only: {"status": "…", "tone": "…", "done": ["…"], "flight": [{"when": "…", "text": "…"}], "decided": ["…"], "decidedLabel": "…"}`;

export function rowPrompt(r: RowSpec, w: Week, src: Source, rules: Rules = { never: [], every: [], rows: {}, incidents: [] }): string {
  const notes = src.notes.map((n) => `### ${n.title} (${n.doc}, ${dayLabel(ptDay(n.at))}, by ${n.by})\n${n.text}`).join("\n\n") || "(none this week)";
  const stands = src.stands.map((s) => `### ${s.doc}${s.standing ? ` (${s.standing.outlook ?? "no outlook"}${s.standing.why ? `: ${s.standing.why}` : ""})` : ""}\n${s.text}${s.standing?.waiting?.length ? `\nWaiting: ${s.standing.waiting.map((x) => `${x.what} (on ${x.on})`).join("; ")}` : ""}`).join("\n\n") || "(not written)";
  const others = src.others.map((o) => `- ${dayLabel(ptDay(o.at))}: ${o.title}${o.line ? `: ${o.line}` : ""}`).join("\n") || "(none)";
  const board = src.board.map((b) => `- ${b.key} · ${b.status}${b.due ? ` · due ${dayLabel(b.due.slice(0, 10))}` : ""}${b.owner ? ` · ${b.owner}` : ""} · ${b.title}`).join("\n") || "(none)";
  return `You write one row of the "ENTAPPS Weekly Cadence Update", a Teams card for Enterprise Apps' leadership, for the week ${w.label}. The row is "${r.name}" (owner ${r.owners}).
Use only what is below. Lannon's rules come first; then the meeting's and Lannon's notes decide what matters; where things stand fills in; Jira gives dates and ticket keys only.
${ruleBlock(rulesFor(rules, r.name))}
${RULES}

## Notes from this week, newest first
${notes}

## Where things stand (as of ${dayLabel(w.thu)})
${stands}

## Other entries this week
${others}

## Jira (dates and keys only)
${board}
`;
}

const TONES: Tone[] = ["Good", "Warning", "Accent"];
const clean = (s: unknown, w: Week, known: Set<string>) => (typeof s === "string" ? checkKeys(fixWeekdays(s.trim().replace(/\[([A-Z][A-Z0-9]+-\d+)\]/g, "($1)").replace(/[.]+$/, ""), w), known) : "");
/** The model's reply as a row: keys checked against the sources, weekdays against the calendar, nothing empty kept. */
export function rowOf(r: RowSpec, w: Week, reply: Record<string, unknown>, known: Set<string>): Row {
  const list = (v: unknown) => (Array.isArray(v) ? v : []).map((x) => clean(x, w, known)).filter(Boolean).slice(0, 4);
  const flight = (Array.isArray(reply.flight) ? reply.flight : []).flatMap((f: { when?: unknown; text?: unknown }) => {
    const text = clean(f?.text, w, known), when = clean(f?.when, w, known) || "Now";
    return text ? [{ when: /^now$/i.test(when) ? "Now" : when, text }] : [];
  }).slice(0, 4);
  const row: Row = { name: r.name, owners: r.owners, status: clean(reply.status, w, known) || "Update", tone: TONES.includes(reply.tone as Tone) ? (reply.tone as Tone) : "Accent", done: list(reply.done), flight, decided: list(reply.decided) };
  const label = r.decidedLabel ?? (typeof reply.decidedLabel === "string" && /TENTATIVE/i.test(reply.decidedLabel) ? "DECIDED (TENTATIVELY)" : undefined);
  if (label) row.decidedLabel = label;
  return row.done.length || row.flight.length || row.decided.length ? row : quietRow(r);
}
/** A row whose docs had nothing new in the week. */
export const quietRow = (r: RowSpec): Row => ({ name: r.name, owners: r.owners, status: NO_CHANGE, tone: "Default", done: [], flight: [], decided: [], quiet: true });

// ---- incidents -----------------------------------------------------------------------------

const HURT = /\b(crash\w*|outage|incident|hung|hang|down for|went down|broke|error rate|crashloop\w*)\b/i;
/** What Jira and the week's notes say went wrong: tickets opened that week about an outage, and the notes' lines about one. */
export function incidentLeads(w: Week, sources: Source[], search: typeof jiraSearch = jiraSearch): { jira: { key: string; day: string; status: string; summary: string }[]; notes: string[]; warning?: string } {
  const notes = [...new Set(sources.flatMap((s) => s.notes.flatMap((n) => n.text.split(/(?<=[.!?])\s+|\s+-\s+/).filter((x) => HURT.test(x)).map((x) => `${dayLabel(ptDay(n.at))} (${n.doc}): ${x.trim().slice(0, 300)}`))))].slice(0, 30);
  try {
    const jql = `project = ENTAPPS AND created >= "${w.fri}" AND created < "${addDays(w.thu, 1)}" AND (summary ~ "investigate" OR summary ~ "incident" OR summary ~ "outage" OR summary ~ "hang" OR summary ~ "crash" OR labels = incident) ORDER BY created DESC`;
    return { notes, jira: search(jql, 30).map((i) => ({ key: i.key, day: dayLabel(ptDay(i.fields.created.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"))), status: i.fields.status?.name ?? "", summary: i.fields.summary })) };
  } catch (e) { return { notes, jira: [], warning: `incidents: Jira not read (${(e as Error).message.slice(0, 120)}); from the notes only` }; }
}

export function incidentPrompt(w: Week, leads: ReturnType<typeof incidentLeads>, rules: Rules = { never: [], every: [], rows: {}, incidents: [] }): string {
  return `You write the "Incidents this week" row of the "ENTAPPS Weekly Cadence Update" Teams card for ${w.label}: what broke in production or for users this week, and what was done.
Use only what is below. Leave out investigations that found nothing wrong for users, and anything outside ${w.label}. Newest first, at most 5.
Each: "day" as "Thu 19 Nov"; "what" one plain sentence, at most 16 words, with its Jira key in brackets at the end when it has one; "how" a few words on the outcome, such as "Fixed: jobs moved off the web servers" or "Investigated and closed"; "closed" true when it is over.
Reply with JSON only: {"incidents": [{"day": "…", "what": "…", "how": "…", "closed": true}]}
${ruleBlock([...rules.incidents, ...rules.every, ...neverLine(rules)])}
## Jira tickets opened this week
${leads.jira.map((j) => `- ${j.key} · opened ${j.day} · ${j.status} · ${j.summary}`).join("\n") || "(none)"}

## Lines from this week's notes
${leads.notes.map((n) => `- ${n}`).join("\n") || "(none)"}
`;
}

export function incidentsOf(w: Week, reply: Record<string, unknown> | null, known: Set<string>): Incident[] {
  const days = new Set(Array.from({ length: 7 }, (_, i) => dayLabel(addDays(w.fri, i))));
  return (Array.isArray(reply?.incidents) ? reply.incidents : []).flatMap((x: Partial<Record<keyof Incident, unknown>>) => {
    const day = clean(x?.day, w, known), what = clean(x?.what, w, known), how = clean(x?.how, w, known);
    return day && days.has(day) && what ? [{ day, what, how: how || "Open", closed: x?.closed !== false }] : [];
  }).slice(0, 5);
}

// ---- the card, exactly as build2.py made it ------------------------------------------------

type El = Record<string, unknown>;
const label = (text: string): El => ({ type: "TextBlock", text, size: "Small", weight: "Bolder", isSubtle: true, spacing: "Medium" });
function linker(base: string) {
  return (s: string) => s.replace(/(ENTAPPS-\d+)/g, (k) => `[${k}](${base}/browse/${k})`);
}
const soon: El = { type: "ActionSet", spacing: "Medium", actions: [{ type: "Action.ShowCard", title: "Full report", card: { type: "AdaptiveCard", body: [
  { type: "Container", style: "accent", items: [{ type: "TextBlock", text: "Coming soon to a GovSlack near you!", weight: "Bolder", size: "Medium", wrap: true, horizontalAlignment: "Center" }] }] } }] };
function row(i: number, title: string, status: string, tone: Tone, detail: El[]): El {
  const r = `r${i}`, d = `d${i}`, x = `x${i}`;
  const head = { type: "ColumnSet",
    selectAction: { type: "Action.ToggleVisibility", targetElements: [r, d, x] },
    columns: [
      { type: "Column", width: "20px", items: [
        { type: "TextBlock", id: r, text: "▸", size: "Medium", isSubtle: true },
        { type: "TextBlock", id: d, text: "▾", size: "Medium", isSubtle: true, isVisible: false, spacing: "None" }] },
      { type: "Column", width: "stretch", items: [{ type: "TextBlock", text: title, weight: "Bolder", wrap: true }] },
      { type: "Column", width: "auto", verticalContentAlignment: "Center", items: [{ type: "TextBlock", text: status, size: "Small", weight: "Bolder", ...(tone === "Default" ? { isSubtle: true } : { color: tone }) }] }] };
  return { type: "Container", style: "emphasis", spacing: "Small", items: [head, { type: "Container", id: x, isVisible: false, spacing: "Small", items: detail }] };
}

/** The Adaptive Card: one row per project, closed, then the week's incidents. */
export function buildCard(c: Content, jiraBase = JIRA): El {
  const linked = linker(jiraBase);
  const bullets = (title: string, items: string[]): El[] => (items.length ? [label(title), { type: "TextBlock", text: items.map((i) => `- ${linked(i)}`).join("\n"), wrap: true, spacing: "Small" }] : []);
  const body: El[] = [
    { type: "TextBlock", text: "ENTAPPS Weekly Cadence Update", size: "Large", weight: "Bolder", wrap: true },
    { type: "TextBlock", text: c.week.label, isSubtle: true, wrap: true, spacing: "None" },
    { type: "TextBlock", text: "Open a project for what's done, what's in flight and what was decided.", isSubtle: true, size: "Small", wrap: true, spacing: "Small" },
  ];
  c.rows.forEach((p, i) => {
    const who: El = { type: "TextBlock", text: p.owners, size: "Small", isSubtle: true, wrap: true };
    const detail = p.quiet ? [who, { type: "TextBlock", text: `${NO_CHANGE}.`, wrap: true, spacing: "Small" }, soon]
      : [who, ...bullets("DONE", p.done), ...bullets("IN FLIGHT", p.flight.map((f) => (f.when === "Now" ? f.text : `**${f.when}:** ${f.text}`))), ...bullets(p.decidedLabel ?? "DECIDED", p.decided), soon];
    body.push(row(i, p.name, p.status, p.tone, detail));
  });
  const inc: El[] = c.incidents.map((x) => ({ type: "ColumnSet", spacing: "Small", columns: [
    { type: "Column", width: "104px", items: [{ type: "TextBlock", text: x.day, weight: "Bolder" }] },
    { type: "Column", width: "stretch", items: [{ type: "TextBlock", text: linked(x.what), wrap: true },
      { type: "TextBlock", text: x.how, isSubtle: true, spacing: "None", wrap: true }] }] }));
  const open = c.incidents.filter((x) => !x.closed).length;
  const status = !c.incidents.length ? "None" : open ? `${c.incidents.length} · ${open} open` : `${c.incidents.length} · all closed`;
  body.push(row(c.rows.length, "Incidents this week", status, !c.incidents.length || !open ? "Good" : "Warning", inc.length ? inc : [{ type: "TextBlock", text: "No incidents this week.", isSubtle: true, wrap: true }]));
  body.push({ type: "TextBlock", text: "Gathered at the weekly EntApps intake triage. Owners: reply here if anything in your section is off.", isSubtle: true, size: "Small", wrap: true, spacing: "Large" });
  return { type: "AdaptiveCard", version: "1.4", msteams: { width: "Full" }, body };
}

// Teams caps a message posted as a person at 28,672 bytes, with the card's JSON escaped inside it.
// Calibrated 20 Nov 2026: Teams reported 29,845 for a card that measures 29,737 this way. The
// measure is build2.py's: Python's json.dumps, which writes every non-ASCII character as \uXXXX.
export const TEAMS_LIMIT = 28672, TEAMS_ROOM = 300;
const ascii = (s: string) => s.replace(/[\u0080-\uffff]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`);
export const teamsSize = (card: unknown) => JSON.stringify(ascii(JSON.stringify(card))).length + 108;

/** The preview page: the card in a Teams-like pane, Teams' own renderer, light and dark. */
export function previewHtml(card: unknown, w: Week): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Teams Digest Preview</title>
<script src="https://cdn.jsdelivr.net/npm/markdown-it@14.1.0/dist/markdown-it.min.js"></script>
<script src="https://unpkg.com/adaptivecards@3.0.4/dist/adaptivecards.min.js"></script>
<style>
:root{--bg:#f5f5f5;--pane:#ffffff;--row:#f5f5f5;--row-hover:#ebebeb;--ink:#242424;--muted:#616161;--line:#e0e0e0;--brand:#5b5fc7;--brand-ink:#ffffff}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#1f1f1f;--pane:#292929;--row:#333333;--row-hover:#3d3d3d;--ink:#ffffff;--muted:#adadad;--line:#3d3d3d;--brand:#7f85f5;--brand-ink:#1f1f1f}}
:root[data-theme="dark"]{--bg:#1f1f1f;--pane:#292929;--row:#333333;--row-hover:#3d3d3d;--ink:#ffffff;--muted:#adadad;--line:#3d3d3d;--brand:#7f85f5;--brand-ink:#1f1f1f}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.45 "Segoe UI",system-ui,-apple-system,sans-serif}
.top{padding:12px 16px;border-bottom:1px solid var(--line);background:var(--pane);font-weight:600}.top small{display:block;font-weight:400;color:var(--muted)}
.feed{max-width:760px;margin:0 auto;padding:20px 16px 48px}.msg{display:grid;grid-template-columns:32px minmax(0,1fr);gap:10px}
.av{width:32px;height:32px;border-radius:50%;background:var(--brand);color:var(--brand-ink);display:grid;place-items:center;font-weight:600;font-size:12px}
.who{font-size:12px;color:var(--muted);margin-bottom:4px}.who b{color:var(--ink);font-weight:600;margin-right:6px}
.bubble{background:var(--pane);border:1px solid var(--line);border-radius:6px;padding:16px;overflow:hidden}
.note{margin:18px 0 0 42px;color:var(--muted);font-size:12px}
.ac-container.ac-selectable,.ac-columnSet.ac-selectable{cursor:pointer;border-radius:4px}
.ac-columnSet.ac-selectable:hover{background:var(--row-hover)}
.ac-columnSet.ac-selectable:focus-visible{outline:2px solid var(--brand);outline-offset:2px}
.ac-pushButton{font:600 14px "Segoe UI",system-ui,sans-serif!important;padding:6px 16px!important;min-height:32px;border-radius:4px!important;cursor:pointer;border:0!important;background:var(--brand)!important;color:var(--brand-ink)!important}
.ac-pushButton:hover{filter:brightness(1.08)}.ac-pushButton:focus-visible{outline:2px solid var(--brand);outline-offset:2px}
.ac-textBlock ul{margin:2px 0;padding-left:20px}.ac-textBlock p{margin:0}.ac-textBlock a{color:var(--brand)}
</style></head><body>
<div class="top">EntApps<small>Posts · preview only, nothing is sent</small></div>
<div class="feed"><div class="msg"><div class="av">LK</div><div><div class="who"><b>Lannon Khau</b>${dayLabel(w.thu)}</div><div class="bubble" id="card"></div></div></div>
<p class="note">How the message renders in Teams. Click a project to open it; click again to close.</p></div>
<script>
const dark = matchMedia("(prefers-color-scheme: dark)").matches, css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const fg = (d, s) => ({ default: d, subtle: s });
const colors = (ink, sub) => ({ default: fg(ink, sub), accent: fg(dark ? "#9ea2ff" : "#4f52b2", sub), good: fg(dark ? "#92c353" : "#237b4b", sub), warning: fg(dark ? "#f8d22a" : "#8a6100", sub) });
const md = window.markdownit();
AdaptiveCards.AdaptiveCard.onProcessMarkdown = (t, r) => { r.outputHtml = md.render(t); r.didProcess = true; };
const c = new AdaptiveCards.AdaptiveCard();
c.hostConfig = new AdaptiveCards.HostConfig({
  fontFamily: "Segoe UI, system-ui, sans-serif", supportsInteractivity: true,
  spacing: { small: 6, default: 8, medium: 14, large: 20, extraLarge: 28, padding: 12 },
  separator: { lineThickness: 1, lineColor: css("--line") },
  fontSizes: { small: 12, default: 14, medium: 16, large: 20, extraLarge: 24 },
  containerStyles: { default: { backgroundColor: css("--pane"), foregroundColors: colors(css("--ink"), css("--muted")) },
                     emphasis: { backgroundColor: css("--row"), foregroundColors: colors(css("--ink"), css("--muted")) },
                     accent: { backgroundColor: dark ? "#2b2c55" : "#e8e9fb", foregroundColors: colors(dark ? "#ffffff" : "#33357a", css("--muted")) } },
  actions: { showCard: { actionMode: "inline", inlineTopMargin: 10 }, maxActions: 5, buttonSpacing: 8, actionsOrientation: "horizontal", actionAlignment: "left" }
});
c.parse(${JSON.stringify(card).replace(/</g, "\\u003c")});
document.getElementById("card").appendChild(c.render());
</script></body></html>
`;
}

/** The draft as a page in Mission Control's doc, to read and annotate before it goes out. */
/** What changed in Mission Control's architecture in the week (gh#261, Q2): the blueprint's versions dated in it; null when none was, or no blueprint. */
export type Architecture = ReturnType<typeof weekLine>;
export function architectureOf(w: Week, repo = path.resolve(import.meta.dirname, "..", "..")): Architecture {
  try { return weekLine(readBlueprint(repo), w.fri, w.thu); } catch { return null; }
}

export function draftPage(c: Content, size: number, jiraBase = JIRA, arch: Architecture = null): string {
  const link = (s: string) => esc(s).replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>").replace(/(ENTAPPS-\d+)/g, (k) => `<a href="${jiraBase}/browse/${k}">${k}</a>`);
  const list = (title: string, items: string[]) => (items.length ? `<h3>${esc(title)}</h3><div class="plain"><ul>${items.map((i) => `<li>${link(i)}</li>`).join("")}</ul></div>` : "");
  const rows = c.rows.map((p) => `<section><h2>${esc(p.name)} ${chip(p.status)}</h2><p class="lede">${esc(p.owners)}</p>${p.quiet ? `<p class="none">${NO_CHANGE}.</p>`
    : list("Done", p.done) + list("In flight", p.flight.map((f) => (f.when === "Now" ? f.text : `**${f.when}:** ${f.text}`))) + list(p.decidedLabel ?? "Decided", p.decided)}</section>`).join("");
  const inc = `<section><h2>Incidents this week</h2>${c.incidents.length ? `<ol class="tl">${c.incidents.map((x) => `<li><span class="d">${esc(x.day)}</span><p>${link(x.what)}<span class="k">${esc(x.how)}</span></p></li>`).join("")}</ol>` : `<p class="none">No incidents this week.</p>`}</section>`;
  return kitPage({
    title: `Weekly cadence update: ${c.week.label}`, eyebrow: "Mission Control · Meetings and notes · draft",
    lede: "The ENTAPPS Weekly Cadence Update as ops digest week wrote it from the running docs and Jira. Not posted: it goes to Teams only on Lannon's go.",
    facts: [["Week", c.week.label], ["Rows", `${c.rows.length} projects and incidents`], ["Teams size", `${size.toLocaleString("en-US")} of ${TEAMS_LIMIT.toLocaleString("en-US")} bytes`]],
    body: rows + inc + (arch ? `<section><h2>What changed in the architecture</h2><p class="lede">${esc(arch.head)} Mission Control's blueprint, on this page only: it isn't on the Teams card.</p><div class="plain"><ul>${arch.versions.map((v) => `<li><b>v${v.version}</b> (${esc(v.at)}): ${esc(v.what)}</li>`).join("")}</ul></div></section>` : ""), foot: ["Written by ops digest week", "Facts from the running docs and Jira; words by the model, keys and dates checked"],
  });
}

// ---- the week, end to end ------------------------------------------------------------------

export type Ask = (prompt: string) => Promise<string | null>;

const rowChars = (r: Row) => [...r.done, ...r.decided, ...r.flight.map((f) => `${f.when} ${f.text}`)].join("").length;
/** Asks the model to shorten a row to about `target` characters, keeping its biggest work; the same checks apply. */
export async function shorten(r: Row, target: number, w: Week, ask: Ask, known: Set<string>, rules: Rules): Promise<Row> {
  const reply = await ask(`Shorten this row of the "ENTAPPS Weekly Cadence Update" Teams card to about ${target} characters of items in all (it has ${rowChars(r)}). Keep the biggest work and every date; drop the smallest items first, then tighten wording. Do not add anything new.
${ruleBlock(rulesFor(rules, r.name))}
${RULES}

${JSON.stringify({ status: r.status, tone: r.tone, done: r.done, flight: r.flight, decided: r.decided, decidedLabel: r.decidedLabel ?? "DECIDED" })}`);
  const j = reply ? extractJson(reply) : null;
  const next = j ? rowOf({ name: r.name, owners: r.owners, decidedLabel: r.decidedLabel }, w, j, known) : r;
  return next.quiet || rowChars(next) >= rowChars(r) ? r : next;
}
/** Every line on the card that still has a "Never on the card" phrase: where it is and which phrases. */
export function breaches(c: Content, never: string[]): { where: string; text: string; phrases: string[] }[] {
  const lines = c.rows.flatMap((r) => [
    { where: `${r.name} status`, text: r.status }, ...r.done.map((t) => ({ where: `${r.name} done`, text: t })),
    ...r.flight.map((f) => ({ where: `${r.name} in flight`, text: f.text })), ...r.decided.map((t) => ({ where: `${r.name} decided`, text: t }))]);
  lines.push(...c.incidents.flatMap((x) => [{ where: "Incidents", text: x.what }, { where: "Incidents", text: x.how }]));
  return lines.flatMap((l) => { const phrases = broken(l.text, never); return phrases.length ? [{ ...l, phrases }] : []; });
}

/** Lines with a "Never on the card" phrase go back to the model once to be said without it; one that still has it comes back null, to be left off. */
export async function keepRules(lines: string[], rules: Rules, ask: Ask, w: Week, known: Set<string>, warnings: string[], where: string, of = 'the "ENTAPPS Weekly Cadence Update" Teams card'): Promise<(string | null)[]> {
  const bad = lines.map((t, i) => ({ i, t, p: broken(t, rules.never) })).filter((x) => x.p.length);
  if (!bad.length) return lines;
  const reply = await ask(`Rewrite each line of ${of} so it no longer contains any of: ${rules.never.map((n) => `"${n}"`).join(", ")}. Keep its meaning and length. ${rules.every.join(" ")}
Reply with JSON only: {"lines": ["…"]}, in the same order.

${bad.map((b) => `- ${b.t}`).join("\n")}`);
  const fixed = (reply ? extractJson(reply) : null)?.lines, out: (string | null)[] = [...lines];
  bad.forEach((b, k) => {
    const t = Array.isArray(fixed) ? clean(fixed[k], w, known) : "";
    if (t && !broken(t, rules.never).length) out[b.i] = t;
    else { out[b.i] = null; warnings.push(`${where}: left off a line with ${b.p.map((p) => `"${p}"`).join(", ")}`); }
  });
  return out;
}
const kept = <T,>(xs: (T | null)[]) => xs.filter((x): x is T => x !== null);
async function rowByRules(r: Row, rules: Rules, ask: Ask, w: Week, known: Set<string>, warnings: string[]): Promise<Row> {
  if (r.quiet || !rules.never.length) return r;
  const lines = [...r.done, ...r.flight.map((f) => f.text), ...r.decided];
  if (!lines.some((t) => broken(t, rules.never).length)) return r;
  const fixed = await keepRules(lines, rules, ask, w, known, warnings, r.name);
  const nd = r.done.length, nf = r.flight.length;
  return { ...r,
    done: kept(fixed.slice(0, nd)),
    flight: kept(r.flight.map((f, i) => (fixed[nd + i] === null ? null : { when: f.when, text: fixed[nd + i]! }))),
    decided: kept(fixed.slice(nd + nf)) };
}

export type WeekResult = { week: Week; size: number; limit: number; room: number; rows: { name: string; status: string; quiet: boolean }[]; incidents: number; files: Record<string, string>; doc?: string; architecture: string | null; warnings: string[] };

export async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i]); } }));
  return out;
}

/** The content for a week: each row from its docs (the model writes the words), and the incidents. */
export async function writeContent(w: Week, ask: Ask, rules: Rules, opts: { rows?: RowSpec[]; search?: typeof jiraSearch } = {}): Promise<{ content: Content; warnings: string[]; known: Set<string>[] }> {
  const specs = opts.rows ?? ROWS, warnings: string[] = [];
  const sources = specs.map((r) => gather(r, w));
  const once = async (prompt: string) => { for (let k = 0; k < 2; k++) { const r = await ask(prompt); const j = r ? extractJson(r) : null; if (j) return j; } return null; };
  const rows = await pool(specs, 4, async (r) => {
    const src = sources[specs.indexOf(r)];
    if (!src.changed) return quietRow(r);
    const reply = await once(rowPrompt(r, w, src, rules));
    if (!reply) throw new Error(`the model gave no row for ${r.name}: nothing written`);
    return rowByRules(rowOf(r, w, reply, knownKeys(src)), rules, ask, w, knownKeys(src), warnings);
  });
  const leads = incidentLeads(w, sources, opts.search);
  if (leads.warning) warnings.push(leads.warning);
  const known = new Set([...leads.jira.map((j) => j.key), ...leads.notes.flatMap(keysIn)]);
  const incidents = (leads.jira.length || leads.notes.length ? incidentsOf(w, await once(incidentPrompt(w, leads, rules)), known) : [])
    .filter((x) => { const p = broken(`${x.what} ${x.how}`, rules.never); if (p.length) warnings.push(`Incidents: left off "${x.what}" (${p.join(", ")})`); return !p.length; });
  for (const r of rows) if (r.quiet) warnings.push(`${r.name}: nothing new in its docs this week`);
  return { content: { week: w, rows, incidents }, warnings, known: sources.map(knownKeys) };
}

/**
 * Writes the week's card, its post payload, a preview and the content it came from, and adds the
 * draft to Mission Control's doc. Refuses a card over Teams' size (the content is still written,
 * to trim and build again with --content) and an existing week's card without `force`.
 */
export async function digestWeek(opts: { week?: string; ask?: Ask; content?: Content; force?: boolean; doc?: boolean; out?: string; rows?: RowSpec[]; search?: typeof jiraSearch; rules?: Rules; architecture?: Architecture }): Promise<WeekResult> {
  const out = opts.out ?? digestsRoot();
  const w = opts.content?.week ?? weekOf(opts.week);
  const files = { card: path.join(out, `card-${w.key}.json`), post: path.join(out, `post-${w.key}.json`), preview: path.join(out, `preview-${w.key}.html`), content: path.join(out, `content-${w.key}.json`) };
  if (!opts.force && fs.existsSync(files.card)) throw new Error(`${files.card} is already there (perhaps the card that was posted): pass --force to replace it. Nothing written.`);
  let content = opts.content, warnings: string[] = [];
  const rules = opts.rules ?? readRules();
  const base = jiraConfig()?.url ?? JIRA, max = TEAMS_LIMIT - TEAMS_ROOM;
  if (!content) {
    if (!opts.ask) throw new Error("no model to write the rows, and no --content to build from");
    const r = await writeContent(w, opts.ask, rules, { rows: opts.rows, search: opts.search });
    ({ content, warnings } = r);
    // Over Teams' size: the longest rows go back to the model to be shortened, up to three times.
    for (let pass = 0; pass < 3 && teamsSize(buildCard(content, base)) > max - 200; pass++) {
      const over = teamsSize(buildCard(content, base)) - (max - 400);
      const long = content.rows.map((x, i) => ({ i, n: rowChars(x) })).filter((x) => !content!.rows[x.i].quiet).sort((p, q) => q.n - p.n).slice(0, 5);
      const cut = Math.ceil(over / long.length / 1.15); // a character of text costs more than one byte once linked and escaped
      const next = await pool(long, 4, (x) => shorten(content!.rows[x.i], Math.max(160, x.n - cut), w, opts.ask!, r.known[x.i], rules).then((y) => rowByRules(y, rules, opts.ask!, w, r.known[x.i], warnings)));
      long.forEach((x, k) => { content!.rows[x.i] = next[k]; });
      warnings.push(`over Teams' size: shortened ${long.map((x) => content!.rows[x.i].name).join(", ")} (pass ${pass + 1})`);
    }
  }
  fs.mkdirSync(out, { recursive: true });
  writeJson(files.content, content);
  const bad = breaches(content, rules.never);
  if (bad.length) throw new Error(`against the rules (${rulesFile()}): ${bad.map((b) => `${b.where}: "${b.text}" has ${b.phrases.map((p) => `"${p}"`).join(", ")}`).join("; ")}. Only the content was written (${files.content}).`);
  const card = buildCard(content, base), size = teamsSize(card);
  if (size > max) throw new Error(`card too big to post as a person: about ${size} bytes, limit ${TEAMS_LIMIT}. Only the content was written (${files.content}): shorten it and build again with --content.`);
  writeJson(files.card, card);
  writeJson(files.post, { type: "message", attachments: [{ contentType: "application/vnd.microsoft.card.adaptive", content: card }] });
  writeFileAtomic(files.preview, previewHtml(card, w));
  let doc: string | undefined;
  const arch = opts.architecture !== undefined ? opts.architecture : architectureOf(w);
  if (opts.doc !== false) {
    const r = appendSection("mc", { title: `Weekly cadence update: ${w.label}`, html: draftPage(content, size, base, arch), chapter: "notes", living: true, by: "ops digest week", line: `Draft of the ENTAPPS Weekly Cadence Update for ${w.label}, not posted` });
    doc = `${r.doc.dept}/${r.doc.id}#s=${r.section.id} (v${r.section.versions.at(-1)!.n})`;
  }
  return { week: w, size, limit: TEAMS_LIMIT, room: TEAMS_LIMIT - size, rows: content.rows.map((r) => ({ name: r.name, status: r.status, quiet: !!r.quiet })), incidents: content.incidents.length, files, doc, architecture: arch?.head ?? null, warnings };
}
