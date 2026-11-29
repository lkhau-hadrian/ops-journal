// The kick-off's parts, read (gh#193 193-4, docs/ticket-workshop.md §2.2): the ticket and its
// sub-tasks from Jira, and the project manager's own records on it: its running doc's sections that
// name the ticket, where things stand, what's waiting (its doc, and Needs you), the decisions (#171),
// its open pull requests, and the lines of its last report that name it. Nothing typed by hand, nothing
// a model wrote, so `ops kickoff` from the PM and the Workshop's Kick off read the same context.
// Each source is a reader, so the selection rules are tested with fixtures. Server only.
import { execFileSync } from "node:child_process";
import { readReport, type Report } from "./chain.ts";
import { parseContract } from "./criteria.ts";
import { decisionLine, readDecisions } from "./decisions.ts";
import { openWaiting } from "./doc-kit.ts";
import { runningDoc } from "./docs.ts";
import type { DocMeta } from "./docs-types.ts";
import { browseUrl, jiraGet } from "./jira.ts";
import type { Kickoff } from "./kickoff.ts";
import { readPings, type Ping } from "./pings.ts";

export type KickoffReaders = {
  ticket: (key: string) => Kickoff["ticket"] | null;
  subtasks: (key: string) => Kickoff["subtasks"];
  doc: (dept: string, epic: string) => DocMeta | null;
  pings: () => Ping[];
  decisions: (key: string) => string[];
  prs: (keys: string[]) => Kickoff["pm"]["prs"];
  report: (epic: string) => Report | null;
};

/** Whether a line names the ticket or one of its sub-tasks (a whole key: ENT-1 isn't ENT-12). */
export const names = (text: string, keys: string[]) => keys.some((k) => new RegExp(`(^|[^A-Z0-9-])${k.replace(/[-]/g, "\\-")}(?![0-9])`, "i").test(text));

/** The PM's part (§2.2): each list its own rule; an empty one stays empty, and the brief says so. */
export function pmPart(key: string, subs: string[], where: { dept: string | null; epic: string | null }, r: KickoffReaders): Kickoff["pm"] {
  const keys = [key, ...subs];
  const doc = where.dept && where.epic ? r.doc(where.dept, where.epic.toLowerCase()) : null;
  const report = where.epic ? r.report(where.epic) : null;
  const sections = (doc?.sections ?? []).filter((s) => !s.deleted && (keys.includes((s.key ?? "").toUpperCase()) || names(`${s.title} ${s.line ?? ""}`, keys)));
  return {
    epic: where.epic,
    doc: [...sections].sort((a, b) => b.added.localeCompare(a.added)).map((s) => ({ title: s.title, chapter: s.chapter ?? "notes", line: s.line ?? "", at: s.added, by: s.by, url: `/docs/${doc!.dept}/${doc!.id}#s=${s.id}` })),
    standing: report ? { headline: report.headline, ...(doc?.standing?.outlook ? { outlook: doc.standing.outlook } : {}), at: report.at } : null,
    waiting: [
      ...(doc ? openWaiting(doc) : []).filter((w) => names(`${w.what} ${w.on}`, keys)).map((w) => ({ what: w.what, on: w.on, from: "doc" as const })),
      ...r.pings().filter((p) => !p.seen && p.key.toUpperCase() === key).map((p) => ({ what: p.title, on: "Lannon", from: "needs-you" as const })),
    ],
    decisions: r.decisions(key),
    prs: r.prs(keys),
    report: report ? [...report.moved, ...report.next, ...report.needsLannon, ...report.blocked.map((b) => `${b.what} (on ${b.on})`)].filter((l) => names(l, keys)) : [],
  };
}

/** Everything but who sent it, when and his words: the context assemble() hashes. */
export function readKickoffParts(key: string, where: { dept: string | null; epic: string | null }, r: KickoffReaders = READERS): Pick<Kickoff, "ticket" | "subtasks" | "pm"> {
  const ticket = r.ticket(key) ?? { key, title: key, status: "", due: null, url: browseUrl(key) ?? "", description: "" };
  const subtasks = r.subtasks(key);
  return { ticket, subtasks, pm: pmPart(key, subtasks.map((s) => s.key), where, r) };
}

type JiraSub = { key: string; fields: { summary: string; status: { name: string; statusCategory?: { key: string } } } };
const at = () => new Date().toISOString();

/** The real readers: Jira, the docs, Needs you, the decision log, GitHub (one search, nothing when gh can't answer), the PM's report. */
export const READERS: KickoffReaders = {
  ticket: (key) => {
    try {
      const j = jiraGet<{ fields: { summary: string; status: { name: string }; duedate?: string | null; description?: string | null } }>(`/issue/${key}`, { fields: "summary,status,duedate,description" });
      return { key, title: j.fields.summary, status: j.fields.status.name, due: j.fields.duedate ?? null, url: browseUrl(key) ?? "", description: (j.fields.description ?? "").slice(0, 2000) };
    } catch { return null; }
  },
  subtasks: (key) => {
    try {
      const j = jiraGet<{ fields: { subtasks?: JiraSub[] } }>(`/issue/${key}`, { fields: "subtasks" });
      return (j.fields.subtasks ?? []).map((x) => {
        const open = (x.fields.status.statusCategory?.key ?? "") !== "done" && !/^(done|closed|resolved)$/i.test(x.fields.status.name);
        let criteria: string[] = [];
        if (open) { try { criteria = parseContract(jiraGet<{ fields: { description?: string | null } }>(`/issue/${x.key}`, { fields: "description" }).fields.description, x.key, at()).criteria.map((c) => `${c.id}: ${c.text}`); } catch { /* no criteria read */ } }
        return { key: x.key, title: x.fields.summary, status: x.fields.status.name, open, criteria };
      });
    } catch { return []; }
  },
  doc: (dept, epic) => runningDoc(dept, epic),
  pings: () => readPings(),
  decisions: (key) => readDecisions(key).slice(-20).map(decisionLine),
  prs: (keys) => {
    try {
      const out = execFileSync("gh", ["search", "prs", "--author", "@me", "--state", "open", "--json", "repository,number,title,url,isDraft", "--limit", "20", "--", keys.join(" OR ")], { encoding: "utf8", timeout: 20_000, stdio: ["ignore", "pipe", "ignore"] });
      return (JSON.parse(out) as { repository: { nameWithOwner: string }; number: number; title: string; url: string; isDraft: boolean }[])
        .filter((p) => names(p.title, keys)).map((p) => ({ repo: p.repository.nameWithOwner, number: p.number, title: p.title, url: p.url, waits: p.isDraft ? "a draft" : "open" }))
        .sort((a, b) => a.url.localeCompare(b.url));
    } catch { return []; }
  },
  report: (epic) => readReport("pm", epic),
};
