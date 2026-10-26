// A ticket's life cycle, for the V2 ticket page: its story from Jira, its sub-tasks as
// a tree with their own status history, every terminal session aimed at each one, and
// the journal those sessions wrote. Everything is joined on the Jira key, so the page
// reads the same whichever Mission Control ticket the work happened under.
// Server only.
import { firstStatusChange, jiraTime, lastStatusChange, type Issue } from "@/lib/pm/jira";
import { service, type Service } from "@/lib/pm/service";
import { categoryOf, cleanTitle, dayOf, fromIssue, ymd } from "@/lib/pm/task";
import { sessionsByJiraKey, type Session } from "@/lib/pm/sessions";
import { listTickets } from "@/lib/store";
import { readSince } from "./since";
import type { SourceId } from "@/lib/pm/sources";
import type { Task } from "@/lib/pm/types";

export type Status = "todo" | "inprogress" | "done";

export type Step = {
  key: string; // the Jira sub-task key, or "" for work on the ticket itself
  title: string;
  status: Status;
  requirement: boolean;
  splitTo?: string; // moved to its own ticket (Jira's "split to" link): its work belongs there now
  owner: string;
  created: string; // ISO, when the sub-task was added to Jira ("" for the ticket itself)
  order: number; // 1-based position in Jira's rank: the order the steps are meant to be done in
  target: string | null; // YYYY-MM-DD, the sub-task's own due date in Jira, when someone set one
  started: string | null; // YYYY-MM-DD, from Jira's status history
  finished: string | null;
  sessions: Session[];
  activeMin: number;
};

export type Milestone = { at: string; kind: "created" | "started" | "step-done" | "session" | "done"; label: string };

export type Note = { ts: string; label: string; headline: string; body: string; ticketId: string };

export type Lifecycle = {
  created: string; // ISO, when the ticket was filed
  task: Task;
  story: string; // Jira description, plan line removed
  requester: string;
  steps: Step[];
  milestones: Milestone[];
  notes: Note[]; // journal entries written by this ticket's sessions, newest first
  activeMin: number;
  sessionCount: number;
  since: string | null;
};

const PLAN_LINE = /^[ \t]*Planned:.*$/m;

function stepOf(is: Issue, order: number): Omit<Step, "sessions" | "activeMin"> {
  const f = is.fields;
  const status = categoryOf(f.status.statusCategory.key);
  const first = firstStatusChange(is), last = lastStatusChange(is);
  return {
    key: is.key, title: f.summary, status, requirement: f.labels.includes("requirement"), owner: f.assignee?.displayName ?? "",
    ...(() => { const to = ((f as { issuelinks?: { type: { name: string }; outwardIssue?: { key: string } }[] }).issuelinks ?? []).find((l) => l.type.name === "Issue split" && l.outwardIssue)?.outwardIssue?.key; return to ? { splitTo: to } : {}; })(),
    created: Number.isNaN(jiraTime(f.created)) ? "" : new Date(jiraTime(f.created)).toISOString(), order,
    target: f.duedate || null,
    started: status !== "todo" && first ? ymd(dayOf(first)) : null,
    finished: status === "done" ? ymd(dayOf(last ?? jiraTime(f.updated))) : null,
  };
}

/** The ticket's sessions, after the fresh-start date unless `all`. */
function sessionsFor(key: string, all: boolean): { list: Session[]; since: string | null } {
  const since = readSince();
  const cut = !all && since ? since : null;
  const tickets = cut ? listTickets().map((t) => ({ ...t, segments: t.segments.filter((s) => s.started_at.slice(0, 10) >= cut) })) : listTickets();
  return { list: sessionsByJiraKey(tickets).get(key) ?? [], since };
}

export async function lifecycle(source: SourceId, key: string, opts: { all?: boolean } = {}): Promise<Lifecycle | null> {
  const svc: Service | null = service(source);
  if (!svc || !(await svc.onBoard(key))) return null;
  const is = await svc.jira.get(key, [...svc.fields(), "subtasks"]);
  const task = fromIssue(is, svc.jira.browseURL(key), svc.ids, svc.rules, svc.now(), svc.themes);
  const kids = is.fields.subtasks.length
    ? await svc.jira.search(`key in (${is.fields.subtasks.map((s) => s.key).join(",")}) ORDER BY Rank ASC`, ["summary", "status", "labels", "assignee", "created", "updated", "duedate", "issuelinks", svc.ids.rank])
    : [];

  const { list, since } = sessionsFor(key, !!opts.all);
  const steps: Step[] = kids.map((k, i) => ({ ...stepOf(k, i + 1), sessions: [], activeMin: 0 }));
  steps.sort((a, b) => (a.requirement === b.requirement ? 0 : a.requirement ? -1 : 1));
  const itself: Step = { key: "", title: "The ticket itself", status: task.statusCategory, requirement: false, owner: task.owner, created: "", order: 0, target: null, started: task.actualStart || null, finished: task.actualEnd || null, sessions: [], activeMin: 0 };
  for (const s of list) {
    const step = steps.find((x) => x.key === s.subtask) ?? itself;
    step.sessions.push(s);
    step.activeMin += s.activeMin;
  }
  if (itself.sessions.length) steps.push(itself);

  const milestones: Milestone[] = [{ at: ymd(dayOf(jiraTime(is.fields.created))), kind: "created", label: `Filed by ${task.requester || "someone"}` }];
  if (task.actualStart) milestones.push({ at: task.actualStart, kind: "started", label: "Work started" });
  for (const st of steps) if (st.key && st.finished) milestones.push({ at: st.finished, kind: "step-done", label: `${st.key} done` });
  for (const s of list) milestones.push({ at: s.start.slice(0, 10), kind: "session", label: s.label });
  if (task.actualEnd) milestones.push({ at: task.actualEnd, kind: "done", label: "Done" });
  milestones.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));

  // The journal entries each session wrote, found through its MC ticket and segment.
  const bySeg = new Map(list.map((s) => [s.segmentId, s.label]));
  const notes: Note[] = [];
  for (const t of listTickets()) for (const e of t.journal) {
    const label = e.segment_id ? bySeg.get(e.segment_id) : undefined;
    if (label) notes.push({ ts: e.ts, label, headline: e.headline, body: e.body, ticketId: t.id });
  }
  notes.sort((a, b) => (a.ts < b.ts ? 1 : -1));

  return {
    created: Number.isNaN(jiraTime(is.fields.created)) ? "" : new Date(jiraTime(is.fields.created)).toISOString(),
    task, story: (is.fields.description ?? "").replace(PLAN_LINE, "").trim(), requester: task.requester, steps, milestones, notes,
    activeMin: list.reduce((a, s) => a + s.activeMin, 0), sessionCount: list.length, since,
  };
}

export { cleanTitle };
