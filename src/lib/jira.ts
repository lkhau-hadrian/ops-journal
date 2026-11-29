// Jira Data Center client. Reads, plus the one write a plan's Approve needs (jiraPost), synchronous (curl via execSync) so it
// fits the same call shape as `gh issue list` in ingest.ts. Auth is a Personal
// Access Token (Jira → profile → Personal Access Tokens) read from
// JIRA_TOKEN, or from $OPS_HOME/jira.token so the heartbeat finds it without
// a shell profile. The base URL comes from JIRA_URL or $OPS_HOME/jira.url.
import fs from "node:fs";
import path from "node:path";
import { execFile, execFileSync } from "node:child_process";
import { OPS_HOME } from "./store.ts";

export type JiraIssue = {
  key: string;
  fields: {
    summary: string;
    description: string | null;
    created: string;
    updated: string;
    labels: string[];
    duedate: string | null;
    issuetype?: { name?: string };
    priority?: { name?: string } | null;
    status?: { name?: string; statusCategory?: { key?: string } };
    reporter?: { displayName?: string; name?: string } | null;
    assignee?: { displayName?: string; name?: string } | null;
    project?: { key?: string; name?: string };
  };
};

function readSecret(env: string, file: string): string | null {
  const v = process.env[env]?.trim();
  if (v) return v;
  const fp = path.join(OPS_HOME, file);
  try { return fs.readFileSync(fp, "utf8").trim() || null; } catch { return null; }
}

export function jiraConfig(): { url: string; token: string } | null {
  const url = readSecret("JIRA_URL", "jira.url")?.replace(/\/+$/, "");
  const token = readSecret("JIRA_TOKEN", "jira.token");
  return url && token ? { url, token } : null;
}

// One GET against /rest/api/2 (or another REST root, e.g. /rest/agile/1.0).
// Throws a readable error on non-2xx so the caller can put it in
// PullResult.error instead of pretending nothing matched.
export function jiraGet<T>(pathname: string, query: Record<string, string | number> = {}, root = "/rest/api/2"): T {
  const cfg = jiraConfig();
  if (!cfg) throw new Error("Jira not configured: set JIRA_URL + JIRA_TOKEN, or write ~/.ops/jira.url and ~/.ops/jira.token");
  const qs = new URLSearchParams(Object.fromEntries(Object.entries(query).map(([k, v]) => [k, String(v)]))).toString();
  const url = `${cfg.url}${root}${pathname}${qs ? `?${qs}` : ""}`;
  // Token goes through a header file, never argv, so it does not show in `ps`.
  const hdr = path.join(OPS_HOME, `.curl-${process.pid}`);
  fs.writeFileSync(hdr, `header = "Authorization: Bearer ${cfg.token}"\nheader = "Accept: application/json"\n`, { mode: 0o600 });
  try {
    const raw = execFileSync("curl", ["-sS", "-m", "20", "-K", hdr, "-w", "\n%{http_code}", url], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    const nl = raw.lastIndexOf("\n");
    const body = raw.slice(0, nl), code = Number(raw.slice(nl + 1));
    if (code === 401 || code === 403) throw new Error(`Jira ${code}: token rejected for ${pathname} (expired PAT, or no browse permission on that project)`);
    if (code < 200 || code >= 300) throw new Error(`Jira ${code} on ${pathname}: ${body.slice(0, 200)}`);
    return JSON.parse(body) as T;
  } finally {
    try { fs.unlinkSync(hdr); } catch { /* already gone */ }
  }
}

/** jiraGet without blocking (gh#320), so a few reads run at once: its own header file per call, the same errors. */
export async function jiraGetAsync<T>(pathname: string, query: Record<string, string | number> = {}, root = "/rest/api/2"): Promise<T> {
  const cfg = jiraConfig();
  if (!cfg) throw new Error("Jira not configured: set JIRA_URL + JIRA_TOKEN, or write ~/.ops/jira.url and ~/.ops/jira.token");
  const qs = new URLSearchParams(Object.fromEntries(Object.entries(query).map(([k, v]) => [k, String(v)]))).toString();
  const hdr = path.join(OPS_HOME, `.curl-${process.pid}-${Math.random().toString(36).slice(2)}`);
  fs.writeFileSync(hdr, `header = "Authorization: Bearer ${cfg.token}"\nheader = "Accept: application/json"\n`, { mode: 0o600 });
  try {
    const raw = await new Promise<string>((ok, no) => execFile("curl", ["-sS", "-m", "20", "-K", hdr, "-w", "\n%{http_code}", `${cfg.url}${root}${pathname}${qs ? `?${qs}` : ""}`], { encoding: "utf8", maxBuffer: 32 << 20 }, (e, out) => (e ? no(e) : ok(out))));
    const nl = raw.lastIndexOf("\n");
    const body = raw.slice(0, nl), code = Number(raw.slice(nl + 1));
    if (code === 401 || code === 403) throw new Error(`Jira ${code}: token rejected for ${pathname} (expired PAT, or no browse permission on that project)`);
    if (code < 200 || code >= 300) throw new Error(`Jira ${code} on ${pathname}: ${body.slice(0, 200)}`);
    return JSON.parse(body) as T;
  } finally {
    try { fs.unlinkSync(hdr); } catch { /* already gone */ }
  }
}

/** One write, the same way jiraGet reads (token in a header file, never argv): a JSON POST, its JSON answer. Used for a plan's sub-tasks (gh#174). */
export function jiraPost<T>(pathname: string, body: unknown, root = "/rest/api/2"): T {
  const cfg = jiraConfig();
  if (!cfg) throw new Error("Jira not configured: set JIRA_URL + JIRA_TOKEN, or write ~/.ops/jira.url and ~/.ops/jira.token");
  const hdr = path.join(OPS_HOME, `.curl-${process.pid}`);
  const data = path.join(OPS_HOME, `.curl-${process.pid}.json`);
  fs.writeFileSync(hdr, `header = "Authorization: Bearer ${cfg.token}"\nheader = "Accept: application/json"\nheader = "Content-Type: application/json"\n`, { mode: 0o600 });
  fs.writeFileSync(data, JSON.stringify(body), { mode: 0o600 });
  try {
    const raw = execFileSync("curl", ["-sS", "-m", "30", "-K", hdr, "-X", "POST", "--data-binary", `@${data}`, "-w", "\n%{http_code}", `${cfg.url}${root}${pathname}`], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    const nl = raw.lastIndexOf("\n");
    const out = raw.slice(0, nl), code = Number(raw.slice(nl + 1));
    if (code < 200 || code >= 300) throw new Error(`Jira ${code} on POST ${pathname}: ${out.slice(0, 200)}`);
    return (out ? JSON.parse(out) : {}) as T;
  } finally {
    for (const f of [hdr, data]) { try { fs.unlinkSync(f); } catch { /* already gone */ } }
  }
}

export function jiraMyself(): { name: string; displayName: string } {
  return jiraGet("/myself");
}

// The board's saved filter, so `--board 160` scopes ingestion to exactly what
// the RapidBoard shows rather than the whole project.
export function jiraBoardJql(board: number): string | null {
  const cfg = jiraConfig();
  if (!cfg) return null;
  try {
    const b = jiraGet<{ filter?: { id?: string } }>(`/board/${board}/configuration`, {}, "/rest/agile/1.0");
    if (!b.filter?.id) return null;
    const f = jiraGet<{ jql?: string }>(`/filter/${b.filter.id}`);
    return f.jql ?? null;
  } catch { return null; }
}

const FIELDS = "summary,description,created,updated,labels,duedate,issuetype,priority,status,reporter,assignee,project";

export function jiraSearch(jql: string, max = 100): JiraIssue[] {
  const out: JiraIssue[] = [];
  for (let startAt = 0; startAt < max; startAt += 50) {
    const page = jiraGet<{ issues: JiraIssue[]; total: number }>("/search", { jql, fields: FIELDS, maxResults: Math.min(50, max - startAt), startAt });
    out.push(...page.issues);
    if (out.length >= page.total || page.issues.length === 0) break;
  }
  return out;
}

export function browseUrl(key: string): string | null {
  const cfg = jiraConfig();
  return cfg ? `${cfg.url}/browse/${key}` : null;
}
