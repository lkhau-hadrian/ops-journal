// Minimal client for Jira Data Center's REST API v2, authenticated with a
// personal access token (Bearer). A TypeScript port of LITT's pm/backend/jira
// (Hadrian-MTV/litt @ 19d4b1c); same endpoints, same refusals. Server only.
import fs from "node:fs";
import path from "node:path";
import { OPS_HOME } from "../store.ts";

/** Jira rejected the token (wrong, revoked, or expired). */
export class Unauthorized extends Error {
  constructor() { super("jira rejected the token (revoked or expired?)"); }
}

export type User = { name: string; displayName: string; emailAddress?: string };

type StatusField = { name: string; statusCategory: { key: string } };

export type Attachment = { id: string; filename: string; size: number; mimeType: string; content: string; author: User; created: string };

export type Subtask = { key: string; fields: { summary: string; status: StatusField } };

/** Standard fields the tracker reads; custom fields (target start/end, rank) are read by id. */
export type Fields = {
  summary: string;
  issuetype: { name: string; subtask: boolean };
  status: StatusField;
  priority: { name: string } | null;
  assignee: User | null;
  reporter: User | null;
  components: { name: string }[];
  labels: string[];
  created: string;
  updated: string;
  resolutiondate: string | null;
  duedate: string | null;
  description: string | null;
  attachment: Attachment[];
  subtasks: Subtask[];
  parent: { key: string } | null;
  /** The thread as the search returns it (fields=comment): enough to count what a viewer hasn't read. */
  comment?: { total?: number; comments?: { id: string; created: string }[] } | null;
  [custom: string]: unknown;
};

export type History = { created: string; items: { field: string; fromString: string; toString: string }[] };

export type Issue = { key: string; fields: Fields; changelog?: { histories: History[] } };

/** Every field the tracker touches gets a safe default, so a sparse reply reads like Go's zero values. */
export function normalize(raw: { key: string; fields?: Partial<Fields>; changelog?: { histories?: History[] } }): Issue {
  const f = (raw.fields ?? {}) as Partial<Fields>;
  return {
    key: raw.key,
    changelog: raw.changelog ? { histories: raw.changelog.histories ?? [] } : undefined,
    fields: {
      ...f,
      summary: f.summary ?? "",
      issuetype: { name: f.issuetype?.name ?? "", subtask: !!f.issuetype?.subtask },
      status: { name: f.status?.name ?? "", statusCategory: { key: f.status?.statusCategory?.key ?? "" } },
      priority: f.priority ?? null,
      assignee: f.assignee ?? null,
      reporter: f.reporter ?? null,
      components: f.components ?? [],
      labels: f.labels ?? [],
      created: f.created ?? "",
      updated: f.updated ?? "",
      resolutiondate: f.resolutiondate ?? null,
      duedate: f.duedate ?? null,
      description: f.description ?? null,
      attachment: f.attachment ?? [],
      subtasks: f.subtasks ?? [],
      parent: f.parent ?? null,
    },
  };
}

/** A custom field's string value ("" when unset or not a string). */
export function customString(f: Fields, id: string): string {
  const v = f[id];
  return typeof v === "string" ? v : "";
}

/** Jira's timestamp (2026-10-06T01:02:18.000+0000) as epoch ms; NaN when empty or unparseable. */
export function jiraTime(s: string | null | undefined): number {
  if (!s) return NaN;
  return Date.parse(s.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
}

/** When the issue first left its initial status. */
export function firstStatusChange(is: Issue): number | null {
  let first = NaN;
  for (const h of is.changelog?.histories ?? []) {
    const t = jiraTime(h.created);
    for (const it of h.items ?? []) if (it.field === "status" && (Number.isNaN(first) || t < first)) first = t;
  }
  return Number.isNaN(first) ? null : first;
}

/** When the issue last changed status. */
export function lastStatusChange(is: Issue): number | null {
  let last = NaN;
  for (const h of is.changelog?.histories ?? []) {
    const t = jiraTime(h.created);
    for (const it of h.items ?? []) if (it.field === "status" && (Number.isNaN(last) || t > last)) last = t;
  }
  return Number.isNaN(last) ? null : last;
}

export type Comment = { id: string; author: User; body: string; renderedBody?: string; created: string; updated: string;
  /** Entity properties (expand=properties): small JSON values Jira keeps beside the comment. */
  properties?: { key: string; value: unknown }[] };
export type Transition = { id: string; to: { name: string; statusCategory: { key: string } } };
export type RequestTypeFor = { serviceDesk: string; requestType: string };

/** HTTP failure with Jira's status, so callers can tell a 404 from a transport error. */
export class JiraError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

// maxIssues caps one search so a bad JQL can't page through the whole instance.
const MAX_ISSUES = 500;

function secret(env: string, file: string): string {
  const v = process.env[env]?.trim();
  if (v) return v;
  try { return fs.readFileSync(path.join(OPS_HOME, file), "utf8").trim(); } catch { return ""; }
}

/**
 * The tracker's Jira: PM_JIRA_URL / PM_JIRA_TOKEN when set (tests point these
 * at a fake Jira), else the same PAT `ops pull` uses (~/.ops/jira.url, jira.token).
 */
export function trackerJira(): Client | null {
  const url = process.env.PM_JIRA_URL?.trim() || secret("JIRA_URL", "jira.url") || "https://jira.atlassian.hadrian.co";
  const token = process.env.PM_JIRA_TOKEN?.trim() || secret("JIRA_TOKEN", "jira.token");
  return token ? new Client(url, token) : null;
}

export class Client {
  baseURL: string;
  private token: string;
  constructor(baseURL: string, token: string) {
    this.baseURL = baseURL.replace(/\/+$/, "");
    this.token = token;
  }

  private async do<T>(method: string, pathname: string, body?: unknown, timeoutMs = 20_000): Promise<T> {
    const res = await fetch(this.baseURL + pathname, {
      method,
      headers: { Authorization: `Bearer ${this.token}`, Accept: "application/json", ...(body !== undefined ? { "Content-Type": "application/json" } : null) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    }).catch((e: Error) => { throw new Error(`jira request: ${e.message}`); });
    if (res.status === 401) throw new Unauthorized();
    if (res.status < 200 || res.status > 299) {
      const t = (await res.text().catch(() => "")).slice(0, 300).trim();
      throw new JiraError(res.status, `jira ${method} ${pathname.split("?")[0]}: HTTP ${res.status}: ${t}`);
    }
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  /** Every matching issue (up to MAX_ISSUES), changelog expanded so callers can find when work started. */
  async search(jql: string, fields: string[]): Promise<Issue[]> {
    const out: Issue[] = [];
    for (let start = 0; start < MAX_ISSUES;) {
      const q = new URLSearchParams({ jql, fields: fields.join(","), expand: "changelog", startAt: String(start), maxResults: "100" });
      const page = await this.do<{ total: number; issues: Issue[] }>("GET", `/rest/api/2/search?${q}`);
      const issues = (page.issues ?? []).map(normalize);
      out.push(...issues);
      start += issues.length;
      if (issues.length === 0 || start >= page.total) break;
    }
    return out;
  }

  browseURL(key: string): string {
    return `${this.baseURL}/browse/${encodeURIComponent(key)}`;
  }

  /** Ids of the fields this token may set on an issue (its edit screen). */
  async editableFields(key: string): Promise<Record<string, boolean>> {
    const meta = await this.do<{ fields?: Record<string, unknown> }>("GET", `/rest/api/2/issue/${encodeURIComponent(key)}/editmeta`);
    return Object.fromEntries(Object.keys(meta?.fields ?? {}).map((id) => [id, true]));
  }

  /** "first" blocks "then": then waits on first (Jira's Blocks link: first is its inward issue). */
  linkBlocks(first: string, then: string): Promise<void> {
    return this.do("POST", "/rest/api/2/issueLink", { type: { name: "Blocks" }, inwardIssue: { key: first }, outwardIssue: { key: then } });
  }

  updateFields(key: string, fields: Record<string, unknown>): Promise<void> {
    return this.do("PUT", `/rest/api/2/issue/${encodeURIComponent(key)}`, { fields });
  }

  /** Files a ticket through a portal form, the only way to set the request type a service-desk board filters on. */
  async createRequest(rt: RequestTypeFor, summary: string, description: string, onBehalfOf: string): Promise<string> {
    const body: Record<string, unknown> = { serviceDeskId: rt.serviceDesk, requestTypeId: rt.requestType, requestFieldValues: { summary, description } };
    if (onBehalfOf) body.raiseOnBehalfOf = onBehalfOf;
    const out = await this.do<{ issueKey?: string }>("POST", "/rest/servicedeskapi/request", body);
    if (!out?.issueKey) throw new Error("jira created the request but returned no key");
    return out.issueKey;
  }

  async get(key: string, fields: string[]): Promise<Issue> {
    const q = new URLSearchParams({ fields: fields.join(","), expand: "changelog" });
    return normalize(await this.do("GET", `/rest/api/2/issue/${encodeURIComponent(key)}?${q}`));
  }

  async comments(key: string): Promise<Comment[]> {
    const q = new URLSearchParams({ expand: "renderedBody,properties", orderBy: "created", maxResults: "200" });
    const page = await this.do<{ comments?: Comment[] }>("GET", `/rest/api/2/issue/${encodeURIComponent(key)}/comment?${q}`);
    return page?.comments ?? [];
  }

  addComment(key: string, body: string): Promise<Comment> {
    return this.do("POST", `/rest/api/2/issue/${encodeURIComponent(key)}/comment?expand=renderedBody`, { body });
  }

  /** Stores a JSON value on a comment under key; the comment's text and author are untouched. */
  setCommentProperty(commentId: string, key: string, value: unknown): Promise<void> {
    return this.do("PUT", `/rest/api/2/comment/${encodeURIComponent(commentId)}/properties/${encodeURIComponent(key)}`, value);
  }

  /** Removes a comment property; a missing one is not an error. */
  async deleteCommentProperty(commentId: string, key: string): Promise<void> {
    try { await this.do("DELETE", `/rest/api/2/comment/${encodeURIComponent(commentId)}/properties/${encodeURIComponent(key)}`); }
    catch (e) { if (!String(e).includes("404")) throw e; }
  }

  /** Active Jira users whose name or display name starts with q, for someone not on the team. */
  searchUsers(q: string, max = 10): Promise<User[]> {
    return this.do("GET", `/rest/api/2/user/search?${new URLSearchParams({ username: q, maxResults: String(max) })}`);
  }

  /** Moves key in Jira's global rank to sit right before or after anchor, through the Agile API. */
  rank(key: string, anchor: string, before: boolean): Promise<void> {
    return this.do("PUT", "/rest/agile/1.0/issue/rank", { issues: [key], [before ? "rankBeforeIssue" : "rankAfterIssue"]: anchor });
  }

  async transitions(key: string): Promise<Transition[]> {
    const out = await this.do<{ transitions?: Transition[] }>("GET", `/rest/api/2/issue/${encodeURIComponent(key)}/transitions`);
    return out?.transitions ?? [];
  }

  transition(key: string, id: string): Promise<void> {
    return this.do("POST", `/rest/api/2/issue/${encodeURIComponent(key)}/transitions`, { transition: { id } });
  }

  /**
   * People Jira will accept as assignee in a project. ENTAPPS's assignable-search
   * returns everyone with Browse access but the permission scheme then rejects
   * most of them, so this reads the named project roles instead, expanding groups
   * where the token may read them.
   */
  async assignableUsers(project: string, roles: string[]): Promise<User[]> {
    const byName = await this.do<Record<string, string>>("GET", `/rest/api/2/project/${encodeURIComponent(project)}/role`);
    const seen = new Set<string>();
    const out: User[] = [];
    for (const role of roles) {
      const roleURL = byName?.[role];
      if (!roleURL) continue;
      const r = await this.do<{ actors?: { type: string; name: string; displayName: string }[] }>("GET", roleURL.startsWith(this.baseURL) ? roleURL.slice(this.baseURL.length) : roleURL);
      for (const a of r?.actors ?? []) {
        if (a.type === "atlassian-user-role-actor") {
          if (!seen.has(a.name) && !a.name.startsWith("svc_")) { seen.add(a.name); out.push({ name: a.name, displayName: a.displayName }); }
        } else if (a.type === "atlassian-group-role-actor") {
          const q = new URLSearchParams({ groupname: a.name, maxResults: "200" });
          // Many groups are not readable; the named users still are.
          const g = await this.do<{ values?: User[] }>("GET", `/rest/api/2/group/member?${q}`).catch(() => null);
          for (const u of g?.values ?? []) if (!seen.has(u.name)) { seen.add(u.name); out.push(u); }
        }
      }
    }
    return out;
  }

  /** Files an issue with the given fields (project, issuetype, summary, ...) and returns its key. */
  async createIssue(fields: Record<string, unknown>): Promise<string> {
    const out = await this.do<{ key?: string }>("POST", "/rest/api/2/issue", { fields });
    if (!out?.key) throw new Error("jira created the issue but returned no key");
    return out.key;
  }

  async createSubtask(project: string, parent: string, typeID: string, summary: string, labels: string[], assignee: string): Promise<string> {
    const fields: Record<string, unknown> = { project: { key: project }, parent: { key: parent }, issuetype: { id: typeID }, summary };
    if (labels.length) fields.labels = labels;
    if (assignee) fields.assignee = { name: assignee };
    const out = await this.do<{ key: string }>("POST", "/rest/api/2/issue", { fields });
    return out.key;
  }

  async upload(key: string, filename: string, data: Blob): Promise<Attachment> {
    const form = new FormData();
    form.append("file", data, filename);
    const res = await fetch(`${this.baseURL}/rest/api/2/issue/${encodeURIComponent(key)}/attachments`, {
      method: "POST",
      headers: { Authorization: `Bearer ${this.token}`, Accept: "application/json", "X-Atlassian-Token": "no-check" },
      body: form,
      signal: AbortSignal.timeout(120_000),
    }).catch((e: Error) => { throw new Error(`jira upload: ${e.message}`); });
    if (res.status === 401) throw new Unauthorized();
    if (res.status < 200 || res.status > 299) throw new JiraError(res.status, `jira upload: HTTP ${res.status}: ${(await res.text().catch(() => "")).slice(0, 300).trim()}`);
    const out = (await res.json().catch(() => [])) as Attachment[];
    if (!out.length) throw new Error("jira accepted the file but returned no record");
    return out[0];
  }

  /** Streams an attachment's bytes, so the browser never needs a Jira session. */
  async download(contentURL: string): Promise<Response> {
    if (!contentURL.startsWith(this.baseURL + "/")) throw new Error("attachment is not on this Jira");
    const res = await fetch(contentURL, { headers: { Authorization: `Bearer ${this.token}` }, signal: AbortSignal.timeout(120_000) });
    if (res.status !== 200) { await res.body?.cancel(); throw new Error(`jira download: HTTP ${res.status}`); }
    return res;
  }

  /** deleteSubtasks=true: a parent with children is otherwise refused. */
  deleteIssue(key: string): Promise<void> {
    return this.do("DELETE", `/rest/api/2/issue/${encodeURIComponent(key)}?deleteSubtasks=true`);
  }

  myself(): Promise<User> {
    return this.do("GET", "/rest/api/2/myself");
  }
}
