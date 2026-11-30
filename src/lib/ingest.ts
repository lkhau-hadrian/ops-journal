// Ingestion: GitHub issues assigned to the user become tickets. Facts only:
// title, body, labels, url land in the ticket shape; the alias "gh#N" is the
// join key, so `ops start gh#734` and `ops start 004` are the same ticket.
// Jira issues follow the same shape with the issue key ("ENTAPPS-19") as alias.
import { sh } from "./harvest.ts";
import { browseUrl, jiraBoardJql, jiraConfig, jiraSearch } from "./jira.ts";
import { homeIo, homeOf } from "./key-home.ts";
import { createProject, createTicket, findProject, listProjects, listTickets, saveTicket } from "./store.ts";
import type { Project, Ticket } from "./types.ts";

type GhIssue = { number: number; title: string; body: string; url: string; state: string; labels: { name: string }[]; createdAt: string; updatedAt: string; author?: { login?: string }; milestone?: { title?: string } | null };

export type PullResult = { project: string; created: string[]; updated: string[]; skipped: number; error?: string };

function firstParagraph(body: string) {
  const text = (body ?? "").replace(/<details>[\s\S]*?<\/details>/g, "").replace(/^#+\s.*$/gm, "").trim();
  const para = text.split(/\n\s*\n/).map((s) => s.replace(/\s+/g, " ").trim()).find(Boolean) ?? "";
  return para.length > 280 ? para.slice(0, 277) + "..." : para;
}

function priorityOf(labels: string[]): Ticket["priority"] {
  const l = labels.map((x) => x.toLowerCase());
  if (l.some((x) => /^p0$|critical|urgent/.test(x))) return "P0";
  if (l.some((x) => /^p1$|high|bug/.test(x))) return "P1";
  if (l.some((x) => /^p2$|medium/.test(x))) return "P2";
  if (l.some((x) => /^p3$|low/.test(x))) return "P3";
  return null;
}

// Pull GitHub issues assigned to the current gh user for one project. Idempotent.
export function pullGithub(project: Project): PullResult {
  const res: PullResult = { project: project.name, created: [], updated: [], skipped: 0 };
  if (!project.repo) { res.error = "project has no repo path"; return res; }
  const raw = sh("gh issue list --assignee @me --state open --limit 100 --json number,title,body,url,state,labels,createdAt,updatedAt,author,milestone", project.repo);
  if (!raw) { res.error = "gh issue list returned nothing (not a GitHub repo, or gh not authed)"; return res; }
  let issues: GhIssue[] = [];
  try { issues = JSON.parse(raw); } catch { res.error = "could not parse gh output"; return res; }
  const all = listTickets();
  for (const i of issues) {
    const alias = `gh#${i.number}`;
    const labels = (i.labels ?? []).map((l) => l.name);
    const situation = [
      `GitHub issue #${i.number} in ${project.name}, opened by ${i.author?.login ?? "unknown"} on ${i.createdAt.slice(0, 10)}, assigned to me.`,
      labels.length ? `Labels: ${labels.join(", ")}.` : "",
      i.milestone?.title ? `Milestone: ${i.milestone.title}.` : "",
      firstParagraph(i.body),
    ].filter(Boolean).join(" ");
    const existing = all.find((t) => t.aliases.some((a) => a.toLowerCase() === alias.toLowerCase()) && t.project_id === project.id);
    if (existing) {
      // source === "self" means Lannon wrote this ticket and linked it by alias: keep his title, just attach the URL.
      let changed = false;
      if (existing.source === "github" && existing.title !== i.title) { existing.title = i.title; changed = true; }
      if (!existing.context.resources.includes(i.url)) { existing.context.resources.push(i.url); changed = true; }
      if (changed) { saveTicket(existing); res.updated.push(existing.id); } else res.skipped++;
      continue;
    }
    const t = createTicket({ title: i.title, situation, project: project.id, aliases: [alias], source: "github", priority: priorityOf(labels), resources: [i.url] });
    res.created.push(t.id);
  }
  return res;
}

// Jira wiki markup → plain text, enough for a one-paragraph situation line.
function jiraPlain(desc: string | null) {
  return (desc ?? "")
    .replace(/\{[a-z*]+(?::[^}]*)?\}/g, "")           // {code}, {*}, {color:red}
    .replace(/\[~[^\]]+\]/g, "")                      // [~user] mentions
    .replace(/\[([^|\]]+)\|[^\]]+\]/g, "$1")          // [text|url]
    .replace(/^\s*[*#-]+\s*/gm, "")                    // bullets
    .replace(/[*_+^~]{1,2}([^*_+^~\n]+)[*_+^~]{1,2}/g, "$1"); // *bold* _em_
}

function jiraPriority(name?: string | null): Ticket["priority"] {
  const n = (name ?? "").toLowerCase();
  if (/blocker|highest|critical/.test(n)) return "P0";
  if (/^high$|major/.test(n)) return "P1";
  if (/medium|normal/.test(n)) return "P2";
  if (/low|minor|trivial/.test(n)) return "P3";
  return null;
}

// Pull Jira issues assigned to the token's user for one project. Scope is the
// board's saved filter when project.jira.board is set, else the whole Jira
// project. Idempotent: the issue key is the alias.
export function pullJira(project: Project): PullResult {
  const res: PullResult = { project: project.name, created: [], updated: [], skipped: 0 };
  const j = project.jira;
  if (!j) { res.error = "project has no jira binding"; return res; }
  if (!jiraConfig()) { res.error = "Jira not configured (JIRA_URL + JIRA_TOKEN, or ~/.ops/jira.url + jira.token)"; return res; }
  let issues;
  try {
    const scope = j.jql ?? (j.board ? jiraBoardJql(j.board) : null) ?? `project = ${j.project}`;
    // Top-level issues only. A sub-task is a step on its parent's ticket (the Gantt and the
    // ticket map read sub-tasks straight from Jira), never a Mission Control ticket of its own:
    // pulling them made 53 duplicate tickets on 2026-10-20.
    issues = jiraSearch(`(${scope}) AND assignee = currentUser() AND statusCategory != Done AND issuetype not in subTaskIssueTypes() ORDER BY updated DESC`);
  } catch (e) { res.error = (e as Error).message; return res; }
  const all = listTickets();
  // Each issue's own project, by its department (key-home.ts), never the binding's: that put Legal's
  // ENTAPPS-746 under EntApps' repo (gh#408). Each issue's title and labels are already here.
  const io = homeIo({ known: Object.fromEntries(issues.map((i) => [i.key.toUpperCase(), { summary: i.fields.summary, labels: i.fields.labels ?? [], parent: null }])) });
  const homeProject = (key: string) => homeOf(key, io).project;
  for (const i of issues) {
    const alias = i.key;
    const url = browseUrl(i.key)!;
    const f = i.fields;
    const situation = [
      `Jira ${i.key} (${f.issuetype?.name ?? "issue"}${f.priority?.name ? `, ${f.priority.name}` : ""}) in ${f.project?.name ?? j.project}, reported by ${f.reporter?.displayName ?? "unknown"} on ${f.created.slice(0, 10)}, assigned to me.`,
      f.status?.name ? `Status: ${f.status.name}.` : "",
      f.duedate ? `Due ${f.duedate}.` : "",
      f.labels?.length ? `Labels: ${f.labels.join(", ")}.` : "",
      firstParagraph(jiraPlain(f.description)),
    ].filter(Boolean).join(" ");
    const existing = all.find((t) => t.aliases.some((a) => a.toLowerCase() === alias.toLowerCase()));
    if (existing) {
      let changed = false;
      if (existing.source === "jira" && existing.title !== f.summary) { existing.title = f.summary; changed = true; }
      if (!existing.context.resources.includes(url)) { existing.context.resources.push(url); changed = true; }
      if (!existing.project_id) { existing.project_id = createProject(homeProject(i.key)).id; changed = true; }
      if (changed) { saveTicket(existing); res.updated.push(existing.id); } else res.skipped++;
      continue;
    }
    const t = createTicket({ title: f.summary, situation, project: homeProject(i.key), aliases: [alias], source: "jira", priority: jiraPriority(f.priority?.name), resources: [url] });
    res.created.push(t.id);
  }
  return res;
}

export function pullAll(only?: string): PullResult[] {
  const projects = only ? [findProject(only)].filter((p): p is Project => !!p) : listProjects().filter((p) => !!p.repo || !!p.jira);
  const out: PullResult[] = [];
  for (const p of projects) {
    if (p.repo) out.push(pullGithub(p));
    if (p.jira) out.push({ ...pullJira(p), project: `${p.name} (jira)` });
  }
  return out;
}
