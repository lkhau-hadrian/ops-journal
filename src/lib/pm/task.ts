// Jira issues → the tasks the tracker's Gantt and board show. A TypeScript
// port of LITT's pm/backend/tracker task.go, theme.go and planline.go
// (Hadrian-MTV/litt @ 19d4b1c). Pure: no fs, no network.
import { customString, firstStatusChange, jiraTime, lastStatusChange, type Fields, type Issue, type User } from "./jira.ts";
import type { Task, Theme } from "./types.ts";

// ── themes ──────────────────────────────────────────────────────────────────

/**
 * The six groups agreed with Legal on 2026-10-12, built from the Legal AI &
 * Automation Initial Project List, plus General (2026-10-13) for work that fits
 * none of them, plus Future Projects (Christen, 2026-10-15) for parked ideas.
 * Labels are stable; names may change. General stays the catch-all even
 * though it is no longer last.
 */
export const THEMES: Theme[] = [
  { id: "pm-theme-1", name: "NDA lifecycle", summary: "Every NDA from request to signature to filing to coverage check." },
  { id: "pm-theme-2", name: "Ironclad CLM", summary: "Ironclad as the contract record, wired into the systems Finance runs on." },
  { id: "pm-theme-3", name: "Federal contracts", summary: "FAR/DFARS obligations coming in, going out to suppliers, and after signing." },
  { id: "pm-theme-4", name: "Records, repository & diligence", summary: "Complete, well-named, findable files, ready for audits and deals." },
  { id: "pm-theme-5", name: "Deadlines & calendar", summary: "Nothing renews or expires unnoticed." },
  { id: "pm-theme-6", name: "Contract review & guidance", summary: "Help reading contracts and answering contracting questions." },
  { id: "pm-theme-7", name: "General", summary: "Legal work that doesn't belong to one of the themes above." },
  { id: "pm-theme-8", name: "Future Projects - Not in Process", summary: "Ideas Legal wants on the roadmap but hasn't started or scheduled." },
];

/** The catch-all theme. A ticket with no theme label belongs here, so there is never an "unthemed" bucket. */
export const GENERAL_ID = "pm-theme-7";
export const THEME_LABEL_PREFIX = "pm-theme-";

/** Which themes a source groups by. A single list (labelled: false) has one theme and ignores labels. */
export type ThemeSet = { themes: Theme[]; generalId: string; labelled: boolean };
export const LEGAL_THEMES: ThemeSet = { themes: THEMES, generalId: GENERAL_ID, labelled: true };

export function themeOf(labels: string[], set: ThemeSet = LEGAL_THEMES): Theme {
  if (!set.labelled) return set.themes[0];
  for (const l of labels) {
    if (!l.startsWith(THEME_LABEL_PREFIX)) continue;
    const th = set.themes.find((x) => x.id === l);
    if (th) return th;
  }
  return set.themes.find((x) => x.id === set.generalId)!;
}

export const themeCount = (labels: string[]) => labels.filter((l) => l.startsWith(THEME_LABEL_PREFIX)).length;
export const isTheme = (id: string, set: ThemeSet = LEGAL_THEMES) => set.themes.some((th) => th.id === id);

// ── the Planned: line ───────────────────────────────────────────────────────
// Until Target start / Target end are on the ENTAPPS edit screen, the planned
// span lives as one line at the top of the description, where anyone reading
// the ticket in Jira sees it too:  Planned: 2026-10-13 → 2026-10-24
// Read on every load (so edits made in Jira win) and rewritten in place on
// every drag, leaving the rest of the description untouched.

const PLAN_LINE_PREFIX = "Planned:";
const planLineRe = () => /^[ \t]*Planned:[ \t]*(\d{4}-\d{2}-\d{2})[ \t]*(?:→|->|–|-|to)[ \t]*(\d{4}-\d{2}-\d{2})[ \t]*$/m;

const validDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + "T00:00:00Z")) && new Date(s + "T00:00:00Z").toISOString().slice(0, 10) === s;

/** The planned start and end written in a description. */
export function planFromDescription(desc: string): [string, string] {
  const m = planLineRe().exec(desc);
  if (!m || !validDay(m[1]) || !validDay(m[2])) return ["", ""];
  return [m[1], m[2]];
}

/** desc with the Planned line set to start → end: replaced where one exists, else added first. Empty dates remove it. */
export function withPlanLine(desc: string, start: string, end: string): string {
  desc = desc.replaceAll("\r\n", "\n");
  const line = start && end ? `${PLAN_LINE_PREFIX} ${start} → ${end}` : "";
  const re = new RegExp(planLineRe().source, "gm");
  if (planLineRe().test(desc)) {
    const out = desc.replace(re, line);
    return line === "" ? out.replace(/^\n+/, "") : out;
  }
  if (line === "") return desc;
  if (desc.trim() === "") return line;
  return `${line}\n\n${desc}`;
}

// ── dates ───────────────────────────────────────────────────────────────────

const DAY = 86_400_000;
/** The calendar the team works in. A 5 PM Pacific change on the 13th is the 13th, not the 14th. */
const ZONE = "America/Los_Angeles";
const zoneFmt = new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit" });

/** The calendar day (in ZONE) of an instant, as UTC-midnight epoch ms. */
export function dayOf(ms: number): number {
  return Date.parse(zoneFmt.format(new Date(ms)) + "T00:00:00Z");
}
/** YYYY-MM-DD → UTC-midnight epoch ms; NaN when empty or invalid. */
export function parseDay(s: string | null | undefined): number {
  return s && validDay(s) ? Date.parse(s + "T00:00:00Z") : NaN;
}
export const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const addDays = (ms: number, n: number) => ms + n * DAY;
const ok = (ms: number) => !Number.isNaN(ms);

// ── projects and priorities ─────────────────────────────────────────────────

/** Maps a title keyword or bracket prefix to a project when Jira carries none. Tried in order. */
export type ProjectRule = { match: string; project: string };

/** Mirror the projects on Legal's tracker sheet. */
export const DEFAULT_PROJECT_RULES: ProjectRule[] = [
  { match: "ironclad", project: "Ironclad" },
  { match: "nda portal", project: "NDA Portal" },
  { match: "project tracker", project: "Tracker" },
  { match: "[terms]", project: "Terms" },
  { match: "[litt]", project: "LITT" },
  { match: "[legal]", project: "General" },
];

const COMPONENT_PROJECTS: Record<string, string> = { "Terms and Conditions": "Terms" };
const PROJECT_LABEL_PREFIX = "pm:";

/** Drops the "[LITT] - " style prefix the project now carries. */
export const cleanTitle = (s: string) => s.replace(/^\s*\[[^\]]+\]\s*(-\s*)?/, "").trim();

function projectOf(f: Fields, rules: ProjectRule[]): [string, "jira" | "derived"] {
  for (const l of f.labels) if (l.startsWith(PROJECT_LABEL_PREFIX)) return [l.slice(PROJECT_LABEL_PREFIX.length).replaceAll("-", " "), "jira"];
  for (const c of f.components) if (COMPONENT_PROJECTS[c.name]) return [COMPONENT_PROJECTS[c.name], "jira"];
  const lower = f.summary.toLowerCase();
  for (const r of rules) if (lower.includes(r.match)) return [r.project, "derived"];
  return ["Other", "derived"];
}

/** The ENTAPPS priority name the tracker writes for each P level. */
export const jiraPriority = (p: string) => (["P1", "P2", "P3", "P4"].includes(p) ? p : "");

/** Folds ENTAPPS's 19 priority values onto the sheet's P1–P4. */
export function normalizePriority(name: string): Task["priority"] {
  switch (name.trim().toLowerCase()) {
    case "p0": case "0": case "p1": case "highest": case "blocker": case "critical": return "P1";
    case "p2": case "high": case "major": return "P2";
    case "p3": case "medium": return "P3";
    case "p4": case "p5": case "low": case "lowest": case "minor": case "trivial": return "P4";
  }
  return "";
}

export function categoryOf(key: string): Task["statusCategory"] {
  return key === "done" ? "done" : key === "indeterminate" ? "inprogress" : "todo";
}

export const displayName = (u: User | null | undefined) => u?.displayName ?? "";

/** Hadrian Jira's instance-specific custom fields. */
export type FieldIDs = { targetStart: string; targetEnd: string; rank: string; epicLink: string; epicName: string };
/** A milestone's day from a sub-task's fields: Target end, else Due; "" when neither. */
export function milestoneDate(f: Fields, ids: FieldIDs): string {
  const te = parseDay(customString(f, ids.targetEnd));
  if (ok(te)) return ymd(te);
  const due = parseDay(f.duedate);
  return ok(due) ? ymd(due) : "";
}

export const DEFAULT_FIELD_IDS: FieldIDs = { targetStart: "customfield_10109", targetEnd: "customfield_10110", rank: "customfield_10101", epicLink: "customfield_10102", epicName: "customfield_10104" };

// Date sources, shown in the UI so a reader knows which dates are real.
export const SRC = {
  targetStart: "target start", started: "work started", created: "created", today: "today (unscheduled)",
  targetEnd: "target end", due: "due date", resolved: "resolved", finished: "moved to done", placeholder: "placeholder",
} as const;

/** The length of a bar for a ticket with no end date. */
const PLACEHOLDER_DAYS = 7;

/** Builds a Task. now anchors bars for tickets with no dates. */
/** The tickets an issue waits on: its Jira "Blocks" links read inward ("is blocked by"). */
export function blockedByOf(f: Record<string, unknown>): string[] {
  const links = (Array.isArray(f.issuelinks) ? f.issuelinks : []) as { type?: { name?: string }; inwardIssue?: { key?: string } }[];
  return links.filter((l) => l.type?.name === "Blocks" && l.inwardIssue?.key).map((l) => l.inwardIssue!.key!);
}

export function fromIssue(is: Issue, browseURL: string, ids: FieldIDs, rules: ProjectRule[], now: number, set: ThemeSet = LEGAL_THEMES): Task {
  const f = is.fields;
  const today = dayOf(now);
  const created = jiraTime(f.created), updated = jiraTime(f.updated);
  const [project, projectSource] = projectOf(f, rules);
  const t: Task = {
    key: is.key, url: browseURL, title: cleanTitle(f.summary), theme: themeOf(f.labels, set).id,
    epic: customString(f, ids.epicLink), isEpic: f.issuetype.name === "Epic", project, projectSource,
    status: f.status.name, statusCategory: categoryOf(f.status.statusCategory.key),
    priority: f.priority ? normalizePriority(f.priority.name) : "", jiraPriority: f.priority?.name ?? "",
    owner: displayName(f.assignee), requester: displayName(f.reporter),
    start: "", startSource: "", end: "", endSource: "", scheduled: false,
    actualStart: "", actualEnd: "", planStart: "", planEnd: "", missing: null,
    rank: customString(f, ids.rank),
    children: f.subtasks.length, childrenDone: f.subtasks.filter((s) => s.fields?.status?.statusCategory?.key === "done").length,
    comments: Math.max(f.comment?.total ?? 0, f.comment?.comments?.length ?? 0), unread: 0,
    milestones: [], subtaskKeys: f.subtasks.map((s) => s.key),
    commentTimes: (f.comment?.comments ?? []).map((c) => jiraTime(c.created)).filter(ok).map((t) => new Date(t).toISOString()),
    blockedBy: blockedByOf(f),
    created: ok(created) ? new Date(created).toISOString() : "", updated: ok(updated) ? new Date(updated).toISOString() : "",
  };
  const desc = f.description ?? "";
  const [lineStart, lineEnd] = planFromDescription(desc);
  const targetStart = parseDay(customString(f, ids.targetStart));
  const targetEnd = parseDay(customString(f, ids.targetEnd));
  const due = parseDay(f.duedate);
  const firstChange = firstStatusChange(is), lastChange = lastStatusChange(is);

  let start = today, startSrc: string = SRC.today;
  if (ok(targetStart)) [start, startSrc] = [targetStart, SRC.targetStart];
  else if (ok(parseDay(lineStart))) [start, startSrc] = [parseDay(lineStart), SRC.targetStart];
  else if (t.statusCategory !== "todo") {
    if (firstChange !== null) [start, startSrc] = [dayOf(firstChange), SRC.started];
    else [start, startSrc] = [dayOf(created), SRC.created];
  }

  let end: number, endSrc: string;
  const resolved = jiraTime(f.resolutiondate);
  if (ok(targetEnd)) [end, endSrc] = [targetEnd, SRC.targetEnd];
  else if (ok(due)) [end, endSrc] = [due, SRC.due];
  else if (t.statusCategory === "done" && ok(resolved)) [end, endSrc] = [dayOf(resolved), SRC.resolved];
  else if (t.statusCategory === "done") [end, endSrc] = [dayOf(lastChange ?? updated), SRC.finished];
  else [end, endSrc] = [addDays(Math.max(start, today), PLACEHOLDER_DAYS), SRC.placeholder];
  if (end < start) start = end;

  if (t.statusCategory !== "todo") t.actualStart = ymd(dayOf(firstChange ?? created));
  if (t.statusCategory === "done") {
    t.actualEnd = ymd(dayOf(lastChange ?? updated));
    if (t.actualEnd < t.actualStart) t.actualStart = t.actualEnd;
  }
  if (ok(targetStart)) t.planStart = ymd(targetStart);
  else if (lineStart) t.planStart = lineStart;
  if (ok(targetEnd)) t.planEnd = ymd(targetEnd);
  else if (ok(due)) t.planEnd = ymd(due);
  else if (lineEnd) t.planEnd = lineEnd;
  if (t.planStart && t.planEnd && t.planStart > t.planEnd) t.planStart = t.planEnd;

  t.start = ymd(start); t.startSource = startSrc;
  t.end = ymd(end); t.endSource = endSrc;
  if (endSrc === SRC.placeholder && t.planEnd) { t.end = t.planEnd; t.endSource = endSrc = SRC.targetEnd; }
  t.scheduled = endSrc === SRC.targetEnd || endSrc === SRC.due || t.statusCategory === "done";

  const missing: string[] = [];
  if (t.statusCategory !== "done") {
    if (set.labelled && themeCount(f.labels) > 1) missing.push("one theme only");
    if (!t.owner) missing.push("owner");
    if (!t.scheduled) missing.push("end date");
    if (!t.priority) missing.push("priority");
  }
  t.missing = missing.length ? missing : null; // Go's nil slice: JSON null, which the page reads as "nothing missing"

  return t;
}
