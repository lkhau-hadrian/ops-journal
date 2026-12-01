// The tracker's service: loads Legal's board from Jira, caches it briefly, and
// writes plans, moves, status, owners, sub-tasks, files and comments back. A
// TypeScript port of LITT's pm/backend/tracker service.go, plan.go, status.go,
// create.go, comments.go and children.go (Hadrian-MTV/litt @ 19d4b1c). Jira is
// the only store; nothing here is persisted. Server only.
import { Client, JiraError, Unauthorized, customString, trackerJira, type Attachment, type Comment as JiraComment, type Issue, type RequestTypeFor, type User } from "./jira.ts";
import { DEFAULT_FIELD_IDS, DEFAULT_PROJECT_RULES, LEGAL_THEMES, THEME_LABEL_PREFIX, categoryOf, cleanTitle, dayOf, displayName, fromIssue, isTheme, jiraPriority, milestoneDate, parseDay, themeCount, themeOf, withPlanLine, ymd, type FieldIDs, type ProjectRule, type ThemeSet } from "./task.ts";
import { sourceOf, type SourceId } from "./sources.ts";
import { DEPARTMENTS, deptIdOf, deptOf, foundDept, tagOf, type Department } from "../departments.ts";
import { viewerOf } from "./reads.ts";
import type { Board, Child, Comment, CreateRequest, CreateResult, Detail, FileRec, Milestone, Person, PlanResult, ProjectRequest, Task, Speaker, Reaction } from "./types.ts";

/**
 * Legal's slice of the Feature Req - Entapps board (rapidView 179): the
 * board's own filter (13434, label-only since 2026-10-14), narrowed to Legal
 * work by component, title prefix, or a theme label. Anything the board doesn't
 * show stays off the tracker, so the two always agree. Closed work stays
 * visible for 90 days; it keys on updated, not resolved, because the ENTAPPS
 * workflow reaches Done without a resolution.
 */
export const DEFAULT_JQL = `project = ENTAPPS AND labels = "feature-req-entapps" AND issuetype not in subTaskIssueTypes() ` +
  `AND (component in ("Internal Legal Ops", "Terms and Conditions") OR summary ~ "LITT" OR summary ~ "Legal" OR summary ~ "TERMS" ` +
  `OR labels = "pm:tracked" OR labels in (pm-theme-1, pm-theme-2, pm-theme-3, pm-theme-4, pm-theme-5, pm-theme-6, pm-theme-7, pm-theme-8)) ` +
  `AND (statusCategory != Done OR updated >= -90d) ORDER BY Rank ASC`;

/**
 * People Ops: the green cards on the Feature Req board, without Recruiting (HR
 * runs that) or Nexus work that mentions Rippling. One list until Jira Epics
 * give People Ops its own themes.
 */
export const PEOPLE_OPS_JQL = `project = ENTAPPS AND labels = "feature-req-entapps" AND issuetype not in subTaskIssueTypes() ` +
  `AND (summary ~ "People Ops" OR summary ~ "LMS") AND summary !~ "Nexus" AND summary !~ "Recruiting" ` +
  `AND (statusCategory != Done OR updated >= -90d) ORDER BY Rank ASC`;

/**
 * EntApps: Enterprise Apps' own platform work, not a department's request. Tickets
 * tagged [EntApps], or labelled for the directory or MCP tools (ENTAPPS-215 came in
 * labelled employee-directory/mcp, without the board label), and nothing a department
 * tab already shows.
 */
export const ENTAPPS_JQL = `project = ENTAPPS AND issuetype not in subTaskIssueTypes() ` +
  `AND (summary ~ "EntApps" OR labels in ("employee-directory", "mcp", "entapps-platform")) ` +
  `AND summary !~ "Legal" AND summary !~ "LITT" AND summary !~ "People Ops" AND summary !~ "Nexus" AND summary !~ "Recruiting" ` +
  `AND (statusCategory != Done OR updated >= -90d) ORDER BY Rank ASC`;

/**
 * Every department's tickets, in one search: the whole Feature Request board, and anything
 * tagged [EntApps] or labelled for its platform (ENTAPPS-215 came in without the board
 * label). Each department's page is a slice of it (deptIdOf: title tag, else a department
 * label), so a ticket with a tag no department knows still lands: as a department of its own.
 */
export const BOARD_JQL = `project = ENTAPPS AND issuetype not in subTaskIssueTypes() ` +
  `AND (labels = "feature-req-entapps" OR summary ~ "EntApps" OR labels in ("employee-directory", "mcp", "entapps-platform")) ` +
  `AND (statusCategory != Done OR updated >= -90d) ORDER BY Rank ASC`;

export const ENTAPPS_THEMES: ThemeSet = {
  themes: [{ id: "", name: "EntApps", summary: "Enterprise Apps' own platform: the directory, MCP tools and shared infrastructure." }],
  generalId: "", labelled: false,
};

export const PEOPLE_OPS_THEMES: ThemeSet = {
  themes: [{ id: "", name: "People Ops", summary: "LMS training compliance and People Ops automation, one list until Jira Epics land." }],
  generalId: "", labelled: false,
};

/** How stale a view can be after an edit made in Jira itself. */
const TTL_MS = 60_000;

/** Portal 18's "Enterprise Apps Feature Request" form, which puts a ticket on board 179. */
const DEFAULT_REQUEST_TYPE: RequestTypeFor = { serviceDesk: "18", requestType: "484" };
/** The label the board's filter requires. */
export const BOARD_LABEL = "feature-req-entapps";
/** Marks a sub-task as one of Legal's requirements rather than a build step. */
const REQUIREMENT_LABEL = "requirement";
/** ENTAPPS's Epic issue type: a project. */
const EPIC_TYPE_ID = "10000";
/** ENTAPPS's Sub-task issue type. */
const SUBTASK_TYPE_ID = "10003";

/** The ENTAPPS project roles whose members Jira lets us assign. */
const ASSIGNABLE_ROLES = ["Administrators", "Developers", "Project Manager", "Service Desk Team"];
/**
 * People in those roles who hold them for admin reasons (the App Council) and
 * shouldn't be handed work from the tracker. Keyed by Jira username.
 */
const NOT_ASSIGNABLE = new Set(["basil@hadrian.co", "joseph@hadrian.co", "kris.evans@hadrian.co", "monica@hadrian.co"]);

const NOT_ON_SCREEN = "Jira won't accept it: the field isn't on this ticket's edit screen";
const MAX_COMMENT = 30_000;

/** A sub-task as the lower deck reads it (gh#328): its real start and end, and the three dates Jira keeps on it. */
export type SubDates = { key: string; url: string; title: string; status: string; open: boolean; start: string | null; end: string | null; target: { start: string | null; end: string | null }; due: string | null };

/** A request the tracker refuses before calling Jira. kind picks the HTTP answer. */
export class Refused extends Error {
  kind: "plan" | "move" | "update" | "create" | "comment" | "child" | "transition";
  constructor(kind: Refused["kind"], message = "") { super(message); this.kind = kind; }
}

export function userError(err: unknown): string {
  return err instanceof Unauthorized ? "Jira token rejected — it may have expired" : "Jira unreachable — showing the last copy";
}

const iso = (ms: number) => new Date(ms).toISOString();
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(parseDay(s));

export class Service {
  jql = DEFAULT_JQL;
  /** The department this board is (by tag or label), or null: every ticket the JQL finds. */
  dept: string | null = null;
  themes: ThemeSet = LEGAL_THEMES;
  /** Prefixed to a new ticket's title (e.g. "[People Ops] - "), so the board colours it and the JQL finds it. */
  titleTag = "";
  /** Prefixed to a new project's summary, so the board's search (which matches "Legal") finds the epic. */
  epicTag = "[Legal] ";
  ids: FieldIDs = DEFAULT_FIELD_IDS;
  rules: ProjectRule[] = DEFAULT_PROJECT_RULES;
  requestType = DEFAULT_REQUEST_TYPE;
  /** How long to give Jira's post-create automation before re-applying the theme label. */
  settleMs = 2000;
  now: () => number = Date.now;

  private last: Board | null = null;
  private loading: Promise<Board> | null = null;
  private failedAt = 0; // when a refetch behind a served board last failed: its stale copy is served for a minute
  /** Keys Jira has confirmed deleted; filtered out until the search index stops returning them. */
  private gone = new Map<string, number>();

  jira: Client;
  constructor(jira: Client) { this.jira = jira; }

  fields(): string[] {
    return ["summary", "issuetype", "status", "priority", "assignee", "reporter", "components", "labels", "created", "updated",
      "resolutiondate", "duedate", "description", "subtasks", "issuelinks", "comment", this.ids.targetStart, this.ids.targetEnd, this.ids.rank, this.ids.epicLink];
  }

  private task(is: Issue, key = is.key): Task {
    return fromIssue(is, this.jira.browseURL(key), this.ids, this.rules, this.now(), this.themes);
  }

  invalidate() { this.last = null; boardSearch = null; }

  /** Whether a ticket is this department's: its title tag or department label says so. Legal
   *  also keeps its own markers (its components, its theme labels, pm:tracked) on a ticket
   *  that names no department, the way its board always has. */
  mine(is: Issue): boolean {
    const d = deptIdOf(is.fields.summary, is.fields.labels);
    if (d) return d === this.dept;
    if (this.dept !== "legal") return false;
    return is.fields.components.some((c) => ["Internal Legal Ops", "Terms and Conditions"].includes(c.name)) || is.fields.labels.some((l) => l === "pm:tracked" || l.startsWith(THEME_LABEL_PREFIX));
  }

  /**
   * The cached board, refetched once the TTL has passed. On a Jira failure it
   * serves the last good board marked stale, so the page still renders while
   * Jira is down. Concurrent callers share one fetch.
   */
  async board(): Promise<Board> {
    const now = this.now();
    if (this.last && !this.last.stale && now - Date.parse(this.last.fetchedAt) < TTL_MS) return this.last;
    if (this.last?.stale && now - this.failedAt < TTL_MS) return this.last;
    this.loading ??= this.load(now).then((b) => { if (b.stale) { this.last = b; this.failedAt = now; } return b; }).finally(() => { this.loading = null; });
    // Past its minute, the last good board is served at once and the refetch runs behind it (Lannon, 30 Nov: "i need this app to be blazing fast"); a failed refetch is the stale copy, with its reason, on the next call. A write still invalidates, so his own edit is never served stale.
    if (this.last && !this.last.stale) { this.loading.catch(() => {}); return this.last; }
    return this.loading;
  }

  private async load(now: number): Promise<Board> {
    let issues: Issue[];
    try {
      issues = this.dept ? await sharedSearch(this.jira, this.jql, this.fields()) : await this.jira.search(this.jql, this.fields());
    } catch (err) {
      if (!this.last) throw err;
      return { ...this.last, stale: true, error: userError(err) };
    }
    const tasks: Task[] = [];
    const projects = new Set<string>();
    for (const is of issues) {
      if (is.fields.issuetype.subtask) continue; // a row is a ticket; sub-tasks live in their parent's panel
      if (this.dept && !this.mine(is)) continue; // another department's ticket
      const until = this.gone.get(is.key);
      if (until !== undefined) {
        if (now < until) continue; // deleted; search hasn't caught up yet
        this.gone.delete(is.key);
      }
      const t = this.task(is);
      tasks.push(t);
      projects.add(t.project);
    }
    const rank = new Map(this.themes.themes.map((th, i) => [th.id, i]));
    // Stable sort: theme order, then Jira's rank (the order people set by dragging), then start date.
    tasks.sort((a, c) => (rank.get(a.theme)! - rank.get(c.theme)!) || (a.rank && c.rank && a.rank !== c.rank ? (a.rank < c.rank ? -1 : 1) : a.start < c.start ? -1 : a.start > c.start ? 1 : 0));
    // A board missing an off-board project would show its tickets under No project, and a
    // drop there would clear their real Epic Link. So it's the stale copy or nothing.
    // Milestones: every dated sub-task of a board ticket, one search; a failure leaves the rows bare.
    try {
      const ms = await this.milestonesOf(tasks);
      for (const t of tasks) t.milestones = ms.get(t.key) ?? [];
    } catch (err) { console.warn("[pm] milestones lookup failed", String(err)); }
    for (const t of tasks) delete t.subtaskKeys;
    let epics: Task[];
    try { epics = await this.epicsOf(tasks); } catch (err) {
      if (!this.last) throw err;
      return { ...this.last, stale: true, error: userError(err) };
    }
    const b: Board = {
      tasks, themes: [...this.themes.themes], epics, projects: [...projects].sort(), fetchedAt: iso(now), stale: false,
      canPlan: await this.planFields(tasks), canCreate: true, people: peopleOf(issues),
    };
    this.last = b;
    return b;
  }

  /** Every epic the board's tickets link to, plus the ones on the board, in rank order
   *  (unranked last). Failing to fetch the ones off the board throws, never a shorter list. */
  /** Every dated sub-task of the given tickets, by parent key, in date order. Only the board's own
   *  sub-tasks are asked for, so the token never reads anything off the board. */
  private async milestonesOf(tasks: Task[]): Promise<Map<string, Milestone[]>> {
    const out = new Map<string, Milestone[]>();
    const keys = tasks.flatMap((t) => t.subtaskKeys ?? []);
    if (!keys.length) return out;
    const cf = this.ids.targetEnd.replace(/^customfield_/, "");
    // Search stops after its page cap, so ask in batches of 200 keys that can't hit it.
    const issues: Issue[] = [];
    for (let i = 0; i < keys.length; i += 200) {
      issues.push(...(await this.jira.search(`key in (${keys.slice(i, i + 200).join(", ")}) AND (duedate is not EMPTY OR cf[${cf}] is not EMPTY)`,
        ["summary", "status", "assignee", "parent", "duedate", this.ids.targetEnd])));
    }
    for (const is of issues) {
      const parent = is.fields.parent?.key, date = milestoneDate(is.fields, this.ids);
      if (!parent || !date) continue;
      const list = out.get(parent) ?? [];
      list.push({ key: is.key, url: this.jira.browseURL(is.key), title: is.fields.summary, date, statusCategory: categoryOf(is.fields.status.statusCategory.key), owner: displayName(is.fields.assignee) });
      out.set(parent, list);
    }
    for (const list of out.values()) list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    return out;
  }

  private async epicsOf(tasks: Task[]): Promise<Task[]> {
    const have = tasks.filter((t) => t.isEpic);
    const missing = [...new Set(tasks.map((t) => t.epic).filter((k) => k && !have.some((e) => e.key === k)))];
    const extra = missing.length ? (await this.jira.search(`key in (${missing.join(", ")})`, this.fields())).map((is) => this.task(is)) : [];
    return [...have, ...extra].sort((a, c) => (!a.rank || !c.rank ? (a.rank ? -1 : c.rank ? 1 : 0) : a.rank < c.rank ? -1 : a.rank > c.rank ? 1 : 0));
  }

  /** Which planned dates the timeline may change. ENTAPPS tickets share one edit screen, so one open ticket answers for all. */
  private async planFields(tasks: Task[]): Promise<Board["canPlan"]> {
    const open = tasks.find((t) => t.statusCategory !== "done");
    if (!open) return { start: false, end: false };
    try {
      const f = await this.jira.editableFields(open.key);
      return { start: !!(f[this.ids.targetStart] || f.description), end: !!(f[this.ids.targetEnd] || f.duedate || f.description) };
    } catch {
      return { start: false, end: false };
    }
  }

  /** Whether key is a ticket the tracker shows, so the token is never pointed at anything else. */
  async onBoard(key: string): Promise<boolean> {
    return (await this.board()).tasks.some((t) => t.key === key);
  }

  /** A board ticket, or a sub-task whose parent is one. A key Jira doesn't know is simply not ours. */
  async onBoardOrChild(key: string): Promise<boolean> {
    if (await this.onBoard(key)) return true;
    const parent = await this.parentOf(key);
    return parent ? this.onBoard(parent) : false;
  }

  /** A sub-task's parent key (Jira's parent field); null for a ticket with none, or a key Jira doesn't know. */
  async parentOf(key: string): Promise<string | null> {
    let is: Issue;
    try { is = await this.jira.get(key, ["parent"]); } catch (e) { if (e instanceof JiraError && e.status === 404) return null; throw e; }
    return is.fields.parent?.key ?? null;
  }

  // ── plan ──────────────────────────────────────────────────────────────────

  /**
   * Writes a planned span to Jira: start → Target start, end → Target end and
   * Due date (kept equal so boards that show either agree). Without the target
   * fields both dates go on a Planned line in the description. A date Jira won't
   * accept is listed in skipped, not an error. `due: false` (a roadmap's Approve,
   * gh#195) leaves Due date alone: it's someone's ask, not our plan.
   */
  async setPlan(key: string, p: { start: string; end: string }, opt: { due?: boolean } = {}): Promise<PlanResult> {
    const due = opt.due !== false;
    if (!isDate(p.start) || !isDate(p.end) || p.end < p.start) throw new Refused("plan");
    const t = (await this.board()).tasks.find((x) => x.key === key);
    if (!t || t.statusCategory === "done") throw new Refused("plan");
    const editable = await this.jira.editableFields(key);
    const res: PlanResult = { saved: [], skipped: {} };
    const fields: Record<string, unknown> = {};
    if (editable[this.ids.targetStart]) fields[this.ids.targetStart] = p.start;
    if (editable[this.ids.targetEnd]) fields[this.ids.targetEnd] = p.end;
    if (due && editable.duedate) fields.duedate = p.end;
    if ((!editable[this.ids.targetStart] || !editable[this.ids.targetEnd]) && editable.description) {
      const is = await this.jira.get(key, ["description"]);
      fields.description = withPlanLine(is.fields.description ?? "", p.start, p.end);
      res.line = true;
    }
    if (editable[this.ids.targetStart] || editable.description) res.saved.push("start"); else res.skipped!.start = NOT_ON_SCREEN;
    if (editable[this.ids.targetEnd] || (due && editable.duedate) || editable.description) res.saved.push("end"); else res.skipped!.end = NOT_ON_SCREEN;
    if (Object.keys(fields).length) await this.jira.updateFields(key, fields);
    this.invalidate();
    if (!Object.keys(res.skipped!).length) delete res.skipped;
    return res;
  }

  /** A board ticket's sub-tasks in Jira's rank, each with its Target start, Target end and Due date as Jira has them (gh#328's lower deck). */
  async subtasks(key: string): Promise<{ task: Task; subs: SubDates[] }> {
    if (!(await this.onBoard(key))) throw new Refused("child");
    const is = await this.jira.get(key, [...this.fields(), "subtasks"]);
    const keys = is.fields.subtasks.map((s) => s.key);
    const kids = keys.length ? await this.jira.search(`key in (${keys.join(",")}) ORDER BY Rank ASC`, ["summary", "status", "created", "updated", "resolutiondate", "duedate", "issuetype", "labels", this.ids.targetStart, this.ids.targetEnd]) : [];
    const day = (s: string | null | undefined) => (s ? s.slice(0, 10) : null);
    return { task: this.task(is), subs: kids.map((k) => {
      const t = this.task({ ...k, fields: { ...k.fields, subtasks: k.fields.subtasks ?? [] } });
      return { key: k.key, url: this.jira.browseURL(k.key), title: k.fields.summary, status: k.fields.status.name, open: t.statusCategory !== "done", start: t.actualStart || null, end: t.actualEnd || null,
        target: { start: day(customString(k.fields, this.ids.targetStart)), end: day(customString(k.fields, this.ids.targetEnd)) }, due: day(k.fields.duedate) };
    }) };
  }

  /**
   * A plan's dates on one sub-task (gh#328, its Approve): Target start and Target end, or the Planned
   * line when its screen has no target fields. Never Due date: that's Legal's ask. Only a sub-task
   * whose parent is on the board, and not done.
   */
  async setSubtaskPlan(key: string, p: { start: string; end: string }): Promise<PlanResult> {
    if (!isDate(p.start) || !isDate(p.end) || p.end < p.start) throw new Refused("plan");
    if (!(await this.onBoardOrChild(key))) throw new Refused("plan");
    const is = await this.jira.get(key, ["status", "description"]);
    if (categoryOf(is.fields.status.statusCategory.key) === "done") throw new Refused("plan");
    const editable = await this.jira.editableFields(key);
    const res: PlanResult = { saved: [], skipped: {} };
    const fields: Record<string, unknown> = {};
    if (editable[this.ids.targetStart]) fields[this.ids.targetStart] = p.start;
    if (editable[this.ids.targetEnd]) fields[this.ids.targetEnd] = p.end;
    if ((!editable[this.ids.targetStart] || !editable[this.ids.targetEnd]) && editable.description) {
      fields.description = withPlanLine(is.fields.description ?? "", p.start, p.end);
      res.line = true;
    }
    if (editable[this.ids.targetStart] || editable.description) res.saved.push("start"); else res.skipped!.start = NOT_ON_SCREEN;
    if (editable[this.ids.targetEnd] || editable.description) res.saved.push("end"); else res.skipped!.end = NOT_ON_SCREEN;
    if (Object.keys(fields).length) await this.jira.updateFields(key, fields);
    if (!Object.keys(res.skipped!).length) delete res.skipped;
    return res;
  }

  /**
   * Moves a ticket to another theme by swapping its pm-theme-* label, then ranks
   * it next to the neighbour it was dropped beside. "" means General. Other
   * labels are kept, since Jira's labels field is replace-all.
   */
  async setTheme(key: string, req: { theme?: string; before?: string; after?: string }): Promise<Task | null> {
    const theme = req.theme || this.themes.generalId;
    if (!isTheme(theme, this.themes) || (req.before && req.after)) throw new Refused("move");
    let anchor = (req.before ?? "") + (req.after ?? "");
    if (anchor === key) anchor = "";
    for (const k of [key, anchor]) if (k && !(await this.onBoard(k))) throw new Refused("move");
    // A single list has no theme labels to swap: a drop only reranks.
    if (this.themes.labelled) {
      const is = await this.jira.get(key, ["labels"]);
      const labels = [...is.fields.labels.filter((l) => !l.startsWith(THEME_LABEL_PREFIX)), theme];
      if (themeOf(is.fields.labels).id !== theme || labels.length !== is.fields.labels.length) await this.jira.updateFields(key, { labels });
    }
    if (anchor) await this.jira.rank(key, anchor, !!req.before);
    this.invalidate();
    try { return this.task(await this.jira.get(key, this.fields())); } catch { return null; }
  }

  /**
   * Puts a ticket in a project by setting its Epic Link, then ranks it next to the
   * neighbour it was dropped beside. "" takes it out of every project. An epic can't go
   * inside another, and only an epic the board knows can be picked.
   */
  async setEpic(key: string, req: { epic?: string; before?: string; after?: string }): Promise<Task | null> {
    const epic = req.epic ?? "";
    const b = await this.board();
    const t = b.tasks.find((x) => x.key === key);
    if (!t || t.isEpic || (epic && !b.epics.some((e) => e.key === epic)) || (req.before && req.after)) throw new Refused("move");
    let anchor = (req.before ?? "") + (req.after ?? "");
    if (anchor === key) anchor = "";
    if (anchor && !(await this.onBoard(anchor))) throw new Refused("move");
    if (t.epic !== epic) await this.jira.updateFields(key, { [this.ids.epicLink]: epic || null });
    if (anchor) await this.jira.rank(key, anchor, !!req.before);
    this.invalidate();
    try { return this.task(await this.jira.get(key, this.fields())); } catch { return null; }
  }

  // ── status, owner, dates ──────────────────────────────────────────────────

  /**
   * Changes owner, status and planned dates, in that order, so a ticket that's
   * started also gets its owner before anyone sees it move. Status is a
   * category; the tracker picks whichever Jira transition gets there.
   */
  async update(key: string, req: { status?: string; owner?: string; start?: string; end?: string }): Promise<{ task: Task | null; plan: PlanResult | null }> {
    if (req.status !== undefined && !["todo", "inprogress", "done"].includes(req.status)) throw new Refused("update", "status must be todo, inprogress or done");
    if (req.start !== undefined && req.end === undefined) throw new Refused("update", "a start date needs an end date");
    // Board tickets and their sub-tasks: ticking a requirement is a status change too.
    if (!(await this.onBoardOrChild(key))) throw new Refused("update");

    if (req.owner !== undefined) {
      try { await this.jira.updateFields(key, { assignee: req.owner ? { name: req.owner } : null }); } catch (e) { throw new Error(`owner: ${(e as Error).message}`); }
    }

    // Dates go through setPlan, which refuses done tickets. Closing: save dates first.
    // (Re)opening: save them after the status change so the board already shows it open.
    let plan: PlanResult | null = null;
    const saveDates = async () => {
      if (!req.end) return;
      let start = req.end;
      if (req.start) start = req.start;
      else {
        try {
          const t = this.task(await this.jira.get(key, this.fields()), "");
          const today = ymd(dayOf(this.now()));
          if (t.planStart) start = t.planStart;
          else if (t.actualStart && t.actualStart <= req.end) start = t.actualStart;
          else if (today <= req.end) start = today;
        } catch { /* keep end as start */ }
      }
      try { plan = await this.setPlan(key, { start, end: req.end }); } catch (e) {
        if (e instanceof Refused) throw new Refused("plan", "dates: bad plan");
        throw new Error(`dates: ${(e as Error).message}`);
      }
    };
    const closing = req.status === "done";
    if (closing) await saveDates();

    if (req.status !== undefined) {
      const trs = await this.jira.transitions(key);
      const id = trs.find((t) => categoryOf(t.to.statusCategory.key) === req.status)?.id ?? "";
      if (!id) {
        // Already there is fine; anything else the workflow doesn't allow.
        const is = await this.jira.get(key, ["status"]).catch(() => null);
        if (!is || categoryOf(is.fields.status.statusCategory.key) !== req.status) throw new Refused("transition");
      } else {
        try { await this.jira.transition(key, id); } catch (e) { throw new Error(`status: ${(e as Error).message}`); }
      }
      this.invalidate(); // the date step below must see the new status
    }
    if (!closing) await saveDates();

    this.invalidate();
    try { return { task: this.task(await this.jira.get(key, this.fields())), plan }; } catch { return { task: null, plan }; }
  }

  /** Who can own a ticket in ENTAPPS, for the owner picker. */
  /**
   * Put two tickets of one project in order: "then" waits on "first" (a Jira Blocks link). Both
   * must be open tickets on this board in the same project (epic), and the link must not close
   * a circle. Linking an already-linked pair does nothing. Returns what the board says now.
   */
  async order(first: string, then: string): Promise<{ linked: boolean; first: Task; then: Task }> {
    const b = await this.board();
    const a = b.tasks.find((t) => t.key === first), c = b.tasks.find((t) => t.key === then);
    if (!a || !c) throw new Refused("update", `${!a ? first : then} isn't a ticket on this board`);
    if (first === then) throw new Refused("update", "a ticket can't wait on itself");
    if (!a.epic || a.epic !== c.epic) throw new Refused("update", `${first} and ${then} aren't in the same project`);
    if (a.statusCategory === "done" || c.statusCategory === "done") throw new Refused("update", "a done ticket isn't ordered");
    if ((c.blockedBy ?? []).includes(first)) return { linked: false, first: a, then: c };
    // A circle: first already waits (directly or not) on then.
    const waits = new Map(b.tasks.map((t) => [t.key, t.blockedBy ?? []]));
    const seen = new Set<string>(), stack = [first];
    while (stack.length) { const k = stack.pop()!; if (k === then) throw new Refused("update", `${first} already waits on ${then}; that link would go in a circle`); if (seen.has(k)) continue; seen.add(k); stack.push(...(waits.get(k) ?? [])); }
    await this.jira.linkBlocks(first, then);
    this.invalidate();
    return { linked: true, first: a, then: c };
  }

  async people(): Promise<Person[]> {
    const users = await this.jira.assignableUsers("ENTAPPS", ASSIGNABLE_ROLES);
    return users.filter((u) => u.name && !NOT_ASSIGNABLE.has(u.name)).map((u) => ({ name: u.name, display: u.displayName })).sort((a, b) => (a.display < b.display ? -1 : a.display > b.display ? 1 : 0));
  }

  // ── create ────────────────────────────────────────────────────────────────

  /**
   * Files the ticket through the portal (as the caller), then sets the board
   * label, theme, priority, owner and dates in one edit. Everything after the
   * create is best effort and reported in partial, never fatal.
   */
  async create(reporter: string, req: CreateRequest): Promise<CreateResult> {
    const title = (req.title ?? "").trim();
    if (!title || title.length > 250) throw new Refused("create", "title is required (250 characters max)");
    const theme = req.theme || this.themes.generalId;
    if (!isTheme(theme, this.themes)) throw new Refused("create", "unknown theme");
    if (req.priority && !jiraPriority(req.priority)) throw new Refused("create", "priority must be P1-P4");
    if (req.start && !isDate(req.start)) throw new Refused("create", "start must be YYYY-MM-DD");
    if (req.end && !isDate(req.end)) throw new Refused("create", "end must be YYYY-MM-DD");
    if (req.start && req.end && req.end < req.start) throw new Refused("create", "end is before start");
    if (req.start && !req.end) throw new Refused("create", "a start date needs an end date");
    if (req.epic && !(await this.board()).epics.some((e) => e.key === req.epic)) throw new Refused("create", "unknown project");

    const tagged = this.titleTag && !title.toLowerCase().startsWith(this.titleTag.trim().split(" ")[0].toLowerCase()) ? this.titleTag + title : title;
    const key = await this.jira.createRequest(this.requestType, tagged, (req.description ?? "").trim(), reporter);
    const res: CreateResult = { key, url: this.jira.browseURL(key) };
    const partial: string[] = [];
    const fields: Record<string, unknown> = { labels: this.themes.labelled ? [BOARD_LABEL, theme] : [BOARD_LABEL] };
    if (jiraPriority(req.priority)) fields.priority = { name: jiraPriority(req.priority) };
    if (req.owner) fields.assignee = { name: req.owner };
    if (req.epic) fields[this.ids.epicLink] = req.epic;
    partial.push(...(await this.datesInto(key, req.start, req.end, fields)));
    try { await this.jira.updateFields(key, fields); } catch {
      // Retry without the owner: an unknown username is the usual reason a whole edit is rejected.
      let failed = true;
      if ("assignee" in fields) {
        delete fields.assignee;
        partial.push("owner");
        failed = !(await this.jira.updateFields(key, fields).then(() => true, () => false));
      }
      if (failed) partial.push("label, theme, project, priority and dates");
    }
    // A Jira automation on new feature requests rewrites the labels a moment
    // after creation and drops the theme. Wait for it, then put the theme back.
    await new Promise((r) => setTimeout(r, this.settleMs));
    const after = this.themes.labelled ? await this.jira.get(key, ["labels"]).catch(() => null) : null;
    if (after && themeCount(after.fields.labels) === 0) {
      await this.jira.updateFields(key, { labels: [...withoutThemes(after.fields.labels), theme] }).catch(() => partial.push("theme"));
    }
    this.invalidate();
    const full = await this.jira.get(key, this.fields()).catch(() => null);
    if (full) res.task = fromIssue(full, res.url, this.ids, this.rules, this.now(), this.themes);
    if (partial.length) res.partial = partial;
    return res;
  }

  /** Adds a new issue's planned span to fields, as far as its edit screen allows; returns the dates it couldn't place. */
  private async datesInto(key: string, start: string, end: string, fields: Record<string, unknown>): Promise<string[]> {
    if (!end) return [];
    const partial: string[] = [];
    const editable = await this.jira.editableFields(key).catch(() => ({} as Record<string, boolean>));
    if (start && editable[this.ids.targetStart]) fields[this.ids.targetStart] = start;
    else if (start) partial.push("start date");
    if (editable[this.ids.targetEnd]) fields[this.ids.targetEnd] = end;
    if (editable.duedate) fields.duedate = end;
    if (!editable[this.ids.targetEnd] && !editable.duedate) partial.push("end date");
    return partial;
  }

  /**
   * Files a project: a Jira epic in ENTAPPS. Epic Name is the title; the summary is the
   * title tagged for the department's board search ("[Legal] " here); the board label puts
   * it on the Feature Req board. Its planned span, if given, is set like a new ticket's.
   * Everything after the create is best effort and reported in partial.
   */
  async createProject(req: ProjectRequest): Promise<CreateResult> {
    const title = (req.title ?? "").trim();
    if (!title || title.length > 240) throw new Refused("create", "title is required (240 characters max)");
    if (req.start && !isDate(req.start)) throw new Refused("create", "start must be YYYY-MM-DD");
    if (req.end && !isDate(req.end)) throw new Refused("create", "end must be YYYY-MM-DD");
    if (req.start && req.end && req.end < req.start) throw new Refused("create", "end is before start");
    if (req.start && !req.end) throw new Refused("create", "a start date needs an end date");
    const tag = this.epicTag.trim().split(" ")[0].toLowerCase();
    const summary = this.epicTag && !title.toLowerCase().startsWith(tag) ? this.epicTag + title : title;
    const fields: Record<string, unknown> = {
      project: { key: "ENTAPPS" }, issuetype: { id: EPIC_TYPE_ID }, summary, [this.ids.epicName]: cleanTitle(title), labels: [BOARD_LABEL],
    };
    if ((req.description ?? "").trim()) fields.description = req.description.trim();
    const key = await this.jira.createIssue(fields);
    const res: CreateResult = { key, url: this.jira.browseURL(key) };
    const dates: Record<string, unknown> = {};
    const partial = await this.datesInto(key, req.start, req.end, dates);
    if (Object.keys(dates).length) await this.jira.updateFields(key, dates).catch(() => partial.push("dates"));
    // The automation that rewrites a new ticket's labels may touch an epic too; without the
    // board label it would drop off the Gantt, so check once it has settled.
    await new Promise((r) => setTimeout(r, this.settleMs));
    const after = await this.jira.get(key, ["labels"]).catch(() => null);
    if (after && !after.fields.labels.includes(BOARD_LABEL)) {
      await this.jira.updateFields(key, { labels: [...after.fields.labels, BOARD_LABEL] }).catch(() => partial.push("board label"));
    }
    this.invalidate();
    const full = await this.jira.get(key, this.fields()).catch(() => null);
    if (full) res.task = this.task(full);
    if (partial.length) res.partial = partial;
    return res;
  }

  // ── comments ──────────────────────────────────────────────────────────────

  async comments(key: string): Promise<Comment[]> {
    if (!(await this.onBoard(key))) throw new Refused("comment");
    return (await this.jira.comments(key)).map(fromComment);
  }

  async addComment(key: string, body: string, as?: Speaker | null, by = ""): Promise<Comment> {
    body = (body ?? "").trim();
    if (!body || body.length > MAX_COMMENT) throw new Refused("comment", "write something (30,000 characters max)");
    if (!(await this.onBoard(key))) throw new Refused("comment");
    const raw = await this.jira.addComment(key, body);
    this.invalidate(); // the next board load counts the new comment
    if (as?.name?.trim()) {
      // The comment is posted; a failed speaker leaves it under the posting account, which the UI can fix.
      try { return await this.setSpeaker(key, raw.id, { ...as, setBy: by }); } catch { /* fall through */ }
    }
    return fromComment(raw);
  }

  /** Records who said a comment on a board ticket; an empty name clears it. Stored as a Jira
   *  comment property beside the comment, never in its text. */
  async setSpeaker(key: string, commentId: string, sp: Speaker): Promise<Comment> {
    const name = (sp.name ?? "").trim(), display = (sp.display ?? "").trim();
    if (name && (!display || display.length > 120 || name.length > 200)) throw new Refused("comment", "pick a person");
    if (!(await this.onBoard(key))) throw new Refused("comment");
    const found = (await this.jira.comments(key)).find((c) => c.id === commentId);
    if (!found) throw new Refused("comment"); // not a comment on this ticket
    if (!name) {
      await this.jira.deleteCommentProperty(commentId, SPEAKER_PROPERTY);
      found.properties = withProperty(found.properties, SPEAKER_PROPERTY, null);
    } else {
      const value: Speaker = { name, display, setBy: sp.setBy ?? "", setAt: new Date(this.now()).toISOString() };
      await this.jira.setCommentProperty(commentId, SPEAKER_PROPERTY, value);
      found.properties = withProperty(found.properties, SPEAKER_PROPERTY, value);
    }
    return fromComment(found);
  }

  /** Toggles who's emoji on a comment on a board ticket. Saved on the Jira comment, so everyone sees it. */
  async react(key: string, commentId: string, emoji: string, who: { name: string; display: string }): Promise<Comment> {
    if (emojiRank(emoji) >= EMOJI.length) throw new Refused("comment", "not one of the reactions on offer");
    const name = (who.name ?? "").trim();
    if (!viewerOf(name)) throw new Refused("comment", "no one to react as");
    if (!(await this.onBoard(key))) throw new Refused("comment");
    const found = (await this.jira.comments(key)).find((c) => c.id === commentId);
    if (!found) throw new Refused("comment"); // not a comment on this ticket
    // A label on hover only, so an oversized one is cut (120 characters, as for a speaker), not refused.
    const display = [...(who.display ?? "").trim()].slice(0, 120).join("").trim() || name;
    const next = toggleReaction(reactionsOf(found.properties), emoji, { name, display });
    if (next.length) await this.jira.setCommentProperty(commentId, REACTIONS_PROPERTY, next);
    else await this.jira.deleteCommentProperty(commentId, REACTIONS_PROPERTY);
    found.properties = withProperty(found.properties, REACTIONS_PROPERTY, next);
    return fromComment(found);
  }

  /** Anyone active in Jira by name, for a speaker who isn't on the team. Two letters at least. */
  async findPeople(q: string): Promise<Person[]> {
    q = (q ?? "").trim();
    if (q.length < 2) return [];
    const users = await this.jira.searchUsers(q, 10);
    return users.filter((u) => u.name && !u.name.startsWith("svc_") && !u.name.startsWith("ga_")).map((u) => ({ name: u.name, display: u.displayName }));
  }

  // ── sub-tasks and files ───────────────────────────────────────────────────

  /** A ticket's sub-tasks (requirements first) and files, sub-tasks fetched in one search. */
  async detail(key: string): Promise<Detail> {
    if (!(await this.onBoardOrChild(key))) throw new Refused("child");
    const is = await this.jira.get(key, [...this.fields(), "attachment", "subtasks", "parent"]);
    const d: Detail = { children: [], files: filesOf(is.fields.attachment), met: 0, total: 0 };
    if (is.fields.subtasks.length) {
      const keys = is.fields.subtasks.map((s) => s.key);
      const kids = await this.jira.search(`key in (${keys.join(",")}) ORDER BY Rank ASC`, ["summary", "status", "labels", "assignee", "attachment", "duedate", this.ids.rank, this.ids.targetEnd]);
      const ranked: (Child & { rank: string })[] = kids.map((k) => ({
        key: k.key, url: this.jira.browseURL(k.key), title: k.fields.summary, status: k.fields.status.name,
        statusCategory: categoryOf(k.fields.status.statusCategory.key), requirement: k.fields.labels.includes(REQUIREMENT_LABEL),
        owner: displayName(k.fields.assignee), files: k.fields.attachment.length, rank: customString(k.fields, this.ids.rank),
        date: milestoneDate(k.fields, this.ids),
      }));
      for (const c of ranked) if (c.requirement) { d.total++; if (c.statusCategory === "done") d.met++; }
      ranked.sort((a, b) => (a.requirement !== b.requirement ? (a.requirement ? -1 : 1) : a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0));
      d.children = ranked.map((c) => { const { rank, ...rest } = c; void rank; return rest; });
    }
    return d;
  }

  /**
   * Files a sub-task under a board ticket. No board label on purpose: board 179
   * is a Kanban with a label-only filter, so a labelled sub-task becomes its own
   * card (decided 15 Oct). Assigned to the parent's owner, else to the person
   * adding it, so Jira's project default never fills it in silently.
   */
  async addChild(parent: string, title: string, requirement: boolean, by: string): Promise<Child> {
    title = (title ?? "").trim();
    if (!title || title.length > 250) throw new Refused("child", "give it a name (250 characters max)");
    if (!(await this.onBoard(parent))) throw new Refused("child");
    const labels = requirement ? [REQUIREMENT_LABEL] : [];
    let assignee = by, owner = "";
    const p = await this.jira.get(parent, ["assignee"]).catch(() => null);
    if (p?.fields.assignee?.name) { assignee = p.fields.assignee.name; owner = p.fields.assignee.displayName; }
    let key: string;
    try {
      key = await this.jira.createSubtask("ENTAPPS", parent, SUBTASK_TYPE_ID, title, labels, assignee);
    } catch (e) {
      if (!assignee) throw e;
      // An unknown username is the usual reason; file it unassigned rather than fail.
      key = await this.jira.createSubtask("ENTAPPS", parent, SUBTASK_TYPE_ID, title, labels, "");
      owner = "";
    }
    this.invalidate();
    return { key, url: this.jira.browseURL(key), title, status: "To Do", statusCategory: "todo", requirement, owner, files: 0, date: "" };
  }

  async attachFile(key: string, filename: string, data: Blob): Promise<FileRec> {
    filename = (filename ?? "").trim();
    if (!filename || /[/\\]/.test(filename)) throw new Refused("child", "bad file name");
    if (!(await this.onBoardOrChild(key))) throw new Refused("child");
    return fileOf(await this.jira.upload(key, filename, data));
  }

  async openFile(key: string, id: string): Promise<{ res: Response; name: string }> {
    if (!(await this.onBoardOrChild(key))) throw new Refused("child");
    const is = await this.jira.get(key, ["attachment"]);
    const a = is.fields.attachment.find((x) => x.id === id);
    if (!a) throw new Refused("child");
    return { res: await this.jira.download(a.content), name: a.filename };
  }

  /** The sub-task's parent key if, and only if, that parent is on the board. */
  private async childOf(key: string): Promise<string> {
    let is: Issue;
    try { is = await this.jira.get(key, ["parent"]); } catch (e) { if (e instanceof JiraError && e.status === 404) throw new Refused("child"); throw e; }
    if (!is.fields.parent || !(await this.onBoard(is.fields.parent.key))) throw new Refused("child");
    return is.fields.parent.key;
  }

  /** Renames a sub-task, flips it between requirement and plain sub-task, or reassigns it; other labels are kept. */
  async editChild(key: string, e: { title?: string; requirement?: boolean; owner?: string; date?: string }): Promise<void> {
    // Check the input before touching Jira, so a bad date reads as Refused and never as a transport error.
    if (e.date !== undefined && e.date.trim() && Number.isNaN(parseDay(e.date.trim()))) throw new Refused("child", "date must be YYYY-MM-DD");
    await this.childOf(key);
    const fields: Record<string, unknown> = {};
    if (e.title !== undefined) {
      const t = e.title.trim();
      if (!t || t.length > 250) throw new Refused("child", "give it a name (250 characters max)");
      fields.summary = t;
    }
    if (e.requirement !== undefined) {
      const is = await this.jira.get(key, ["labels"]);
      fields.labels = [...is.fields.labels.filter((l) => l !== REQUIREMENT_LABEL), ...(e.requirement ? [REQUIREMENT_LABEL] : [])];
    }
    if (e.owner !== undefined) fields.assignee = e.owner ? { name: e.owner } : null;
    if (e.date !== undefined) {
      const d = e.date.trim();
      // Both, so Jira's own views and the Gantt agree on the milestone day; "" clears both.
      fields.duedate = d || null;
      fields[this.ids.targetEnd] = d || null;
    }
    if (!Object.keys(fields).length) return;
    await this.jira.updateFields(key, fields);
    this.invalidate();
  }

  /**
   * Deletes, then confirms against the issue itself (Jira updates it at once;
   * the search index can lag), then keeps the key off the board until the
   * search stops returning it, so the row never reappears after a delete.
   */
  private async deleteConfirmed(key: string): Promise<void> {
    await this.jira.deleteIssue(key);
    const still = await this.jira.get(key, ["summary"]).then(() => true, () => false);
    if (still) throw new Error("jira answered OK but the ticket still exists");
    this.invalidate();
    this.gone.set(key, this.now() + 2 * 60_000);
  }

  async deleteChild(key: string): Promise<void> {
    await this.childOf(key);
    await this.deleteConfirmed(key);
  }

  /** Removes a board ticket; Jira deletes its sub-tasks, files and comments with it. */
  async deleteTask(key: string): Promise<void> {
    if (!(await this.onBoard(key))) throw new Refused("child");
    await this.deleteConfirmed(key);
  }
}

function peopleOf(issues: Issue[]): Person[] {
  const seen = new Set<string>();
  const out: Person[] = [];
  const add = (u: User | null) => { if (u?.name && !seen.has(u.name)) { seen.add(u.name); out.push({ name: u.name, display: u.displayName }); } };
  for (const is of issues) { add(is.fields.assignee); add(is.fields.reporter); }
  return out.sort((a, b) => (a.display < b.display ? -1 : a.display > b.display ? 1 : 0));
}

function withoutThemes(labels: string[]): string[] {
  const out = labels.filter((l) => !l.startsWith(THEME_LABEL_PREFIX));
  return out.includes(BOARD_LABEL) ? out : [BOARD_LABEL, ...out];
}

const htmlEscape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
// Millisecond precision, as Jira keeps it: the UI sends a thread's newest time back as the
// viewer's read mark, and unread counts compare against the exact comment time.
const rfc3339 = (s: string) => { const t = Date.parse(s.replace(/([+-]\d{2})(\d{2})$/, "$1:$2")); return Number.isNaN(t) ? s : new Date(t).toISOString(); };

/** The comment property naming who actually said a comment (every one posts under the token's account). */
export const SPEAKER_PROPERTY = "litt.speaker";
/** The comment property holding emoji reactions, beside the speaker and never in the text. */
export const REACTIONS_PROPERTY = "litt.reactions";
/** The reactions on offer, in picker order (the same twelve LITT offers). */
export const EMOJI: { emoji: string; label: string }[] = [
  { emoji: "👍", label: "Like" }, { emoji: "👀", label: "Looking" }, { emoji: "✅", label: "Done" }, { emoji: "🎉", label: "Celebrate" },
  { emoji: "❤️", label: "Love" }, { emoji: "🙏", label: "Thanks" }, { emoji: "😂", label: "Funny" }, { emoji: "🤔", label: "Thinking" },
  { emoji: "👏", label: "Nice work" }, { emoji: "🔥", label: "Great" }, { emoji: "⚠️", label: "Heads up" }, { emoji: "❓", label: "Question" },
];
const emojiRank = (e: string) => { const i = EMOJI.findIndex((x) => x.emoji === e); return i < 0 ? EMOJI.length : i; };

/** The stored reactions, in picker order; unknown emoji and empty ones dropped. */
function reactionsOf(props: { key: string; value: unknown }[] | undefined): Reaction[] {
  const raw = props?.find((p) => p.key === REACTIONS_PROPERTY)?.value;
  if (!Array.isArray(raw)) return [];
  return (raw as Reaction[]).filter((r) => r && emojiRank(r.emoji) < EMOJI.length && Array.isArray(r.by) && r.by.length)
    .sort((a, b) => emojiRank(a.emoji) - emojiRank(b.emoji));
}

/** Adds who to an emoji's reactors, or takes them off if they had it. */
function toggleReaction(rs: Reaction[], emoji: string, who: { name: string; display: string }): Reaction[] {
  const key = viewerOf(who.name);
  const out = rs.map((r) => ({ ...r, by: [...r.by] }));
  const r = out.find((x) => x.emoji === emoji);
  if (!r) out.push({ emoji, by: [who] });
  else if (r.by.some((b) => viewerOf(b.name) === key)) r.by = r.by.filter((b) => viewerOf(b.name) !== key);
  else r.by.push(who);
  return out.filter((x) => x.by.length).sort((a, b) => emojiRank(a.emoji) - emojiRank(b.emoji));
}

/** One property replaced (or removed, with an empty value), the others kept. */
function withProperty(props: { key: string; value: unknown }[] | undefined, key: string, value: unknown) {
  const kept = (props ?? []).filter((p) => p.key !== key);
  const empty = value == null || (Array.isArray(value) && value.length === 0);
  return empty ? kept : [...kept, { key, value }];
}

function fromComment(c: JiraComment): Comment {
  const created = rfc3339(c.created), updated = rfc3339(c.updated);
  const out: Comment = {
    id: c.id, author: c.author?.displayName ?? "", email: c.author?.emailAddress ?? "",
    html: c.renderedBody || `<p>${htmlEscape(c.body ?? "")}</p>`, text: c.body ?? "",
    created, updated, edited: Date.parse(updated) > Date.parse(created) + 60_000,
    reactions: reactionsOf(c.properties),
  };
  const sp = c.properties?.find((p) => p.key === SPEAKER_PROPERTY)?.value as Speaker | undefined;
  if (sp?.display) {
    out.speaker = sp;
    if (sp.name !== c.author?.name) { out.postedBy = c.author?.displayName ?? ""; out.author = sp.display; out.email = sp.name; }
  }
  return out;
}

function fileOf(a: Attachment): FileRec {
  return { id: a.id, name: a.filename, size: a.size, mime: a.mimeType, by: a.author?.displayName ?? "", created: rfc3339(a.created), download: "" };
}

function filesOf(as: Attachment[]): FileRec[] {
  return as.map(fileOf).sort((a, b) => (a.created > b.created ? -1 : a.created < b.created ? 1 : 0));
}

// One service per source per server process, so each 60 s cache and deleted-key
// memory is shared across requests (and survives dev hot reloads). null = no Jira token.
// An edit to this file makes a new Service class; the old instances are dropped then.
const g = globalThis as unknown as { __pmServices?: Map<SourceId, Service | null>; __pmClass?: unknown };
export function service(id: SourceId = "legal"): Service | null {
  // Only a dev hot reload drops them. In the production build a page and a route handler each carry their own copy of
  // this class, so comparing classes there threw the cache away on every switch: each board load waited ~15 s on Jira (30 Nov).
  if (process.env.NODE_ENV !== "production" && g.__pmClass !== Service) { g.__pmServices = new Map(); g.__pmClass = Service; }
  g.__pmServices ??= new Map();
  if (!g.__pmServices.has(id)) {
    const c = trackerJira();
    let s: Service | null = null;
    if (c) {
      s = new Service(c);
      const d = deptOf(id), src = sourceOf(id);
      // Every department reads the whole board and keeps its own slice (by tag or label).
      s.jql = BOARD_JQL;
      s.dept = d.id;
      if (!d.themed) s.themes = { themes: [{ id: "", name: d.name, summary: d.summary }], generalId: "", labelled: false };
      s.titleTag = src.titleTag;
      if (src.titleTag) s.epicTag = src.titleTag;
    }
    g.__pmServices.set(id, s);
  }
  return g.__pmServices.get(id)!;
}

/**
 * One search of the whole board for every department's page: the departments load together
 * (the flow map reads them all at once), so they share the search in flight and its answer
 * for a few seconds, instead of one each. An edit drops it (invalidate), so a change shows.
 */
let boardSearch: { jira: Client; key: string; at: number; p: Promise<Issue[]> } | null = null;
const SHARE_MS = 5_000;
function sharedSearch(jira: Client, jql: string, fields: string[]): Promise<Issue[]> {
  const key = `${jql}|${fields.join(",")}`;
  if (boardSearch && boardSearch.jira === jira && boardSearch.key === key && Date.now() - boardSearch.at < SHARE_MS) return boardSearch.p;
  const p = jira.search(jql, fields);
  boardSearch = { jira, key, at: Date.now(), p };
  p.catch(() => { if (boardSearch?.p === p) boardSearch = null; });
  return p;
}

/**
 * Every department with tickets on the Feature Request board right now, plus the ones that
 * always show: the listed ones by name, and each found tag (one no department knows) as a
 * department of its own, named as the tag is written. Cached for a minute.
 */
export async function departmentsOnBoard(): Promise<Department[]> {
  const gg = globalThis as unknown as { __pmDepts?: { at: number; list: Department[] } };
  if (gg.__pmDepts && Date.now() - gg.__pmDepts.at < TTL_MS) return gg.__pmDepts.list;
  const c = trackerJira();
  const always = DEPARTMENTS.filter((d) => d.always);
  if (!c) return always;
  let issues: Issue[];
  try { issues = await c.search(BOARD_JQL, ["summary", "labels", "issuetype"]); } catch { return gg.__pmDepts?.list ?? always; }
  const found = new Map<string, Department>();
  for (const is of issues) {
    if (is.fields.issuetype.subtask) continue;
    const id = deptIdOf(is.fields.summary, is.fields.labels);
    if (!id || found.has(id)) continue;
    const listed = DEPARTMENTS.find((d) => d.id === id);
    found.set(id, listed ?? foundDept(id, is.fields.summary.match(/^\s*\[([^\]]+)\]/)?.[1] ?? id));
  }
  const list = [...DEPARTMENTS.filter((d) => d.always || found.has(d.id)), ...[...found.values()].filter((d) => !d.known).sort((a, b) => a.name.localeCompare(b.name))];
  gg.__pmDepts = { at: Date.now(), list };
  return list;
}
export { tagOf };
