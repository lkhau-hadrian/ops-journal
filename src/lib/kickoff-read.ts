// The kick-off's parts, read (gh#193 193-4, docs/ticket-workshop.md §2.2): the ticket and its
// sub-tasks from Jira, and the project manager's own records on it: its running doc's sections that
// name the ticket, where things stand, what's waiting (its doc, and Needs you), the decisions (#171),
// its open pull requests, and the lines of its last report that name it. Nothing typed by hand, nothing
// a model wrote, so `ops kickoff` from the PM and the Workshop's Kick off read the same context.
// Each source is a reader, so the selection rules are tested with fixtures. The sources run at once,
// each timed against its own budget (gh#320): one that runs over fails the read by name. Server only.
import { execFile } from "node:child_process";
import { readReport, type Report } from "./chain.ts";
import { parseContract } from "./criteria.ts";
import { decisionLine, readDecisions } from "./decisions.ts";
import { openWaiting } from "./doc-kit.ts";
import { runningDoc } from "./docs.ts";
import type { DocMeta } from "./docs-types.ts";
import { browseUrl, jiraGetAsync } from "./jira.ts";
import type { Kickoff } from "./kickoff.ts";
import { readPings, type Ping } from "./pings.ts";

type Maybe<T> = T | Promise<T>;
export type KickoffReaders = {
  ticket: (key: string) => Maybe<Kickoff["ticket"] | null>;
  subtasks: (key: string) => Maybe<Kickoff["subtasks"]>;
  doc: (dept: string, epic: string) => DocMeta | null;
  pings: () => Ping[];
  decisions: (key: string) => string[];
  prs: (keys: string[]) => Maybe<Kickoff["pm"]["prs"]>;
  report: (epic: string) => Report | null;
};
export type Where = { dept: string | null; epic: string | null };

/** The sources a kick-off waits on, as the Workshop names them, and how long each may take. */
export const SOURCES = { boards: "Mission Control's boards", ticket: "Jira: the ticket", subtasks: "Jira: its sub-tasks", prs: "gh: its pull requests", records: "the project manager's records" } as const;
export type Source = keyof typeof SOURCES;
export const BUDGET_MS: Record<Source, number> = { boards: 45_000, ticket: 30_000, subtasks: 30_000, prs: 25_000, records: 10_000 };
export type Timing = { source: Source; label: string; ms: number; late?: true };
export type ReadOpts = { onTime?: (t: Timing) => void; budgets?: Partial<Record<Source, number>>; /** OPS_KICKOFF_SLOW: the sources whose id or label has this never answer (a test of the timeout). */ slow?: string };

/** A source that ran past its budget: its name, and how long it was waited on. */
export class SlowSource extends Error {
  readonly source: Source;
  readonly ms: number;
  constructor(source: Source, ms: number) { super(`${SOURCES[source]} didn't answer in ${(ms / 1000).toFixed(1)} s`); this.source = source; this.ms = ms; }
}

const timer = (o: ReadOpts) => <T>(source: Source, f: () => Maybe<T>): Promise<T> => {
  const budget = o.budgets?.[source] ?? BUDGET_MS[source], start = performance.now(), label = SOURCES[source];
  const ms = () => Math.round(performance.now() - start);
  const slow = !!o.slow && [source, label].some((x) => x.toLowerCase().includes(o.slow!.toLowerCase()));
  return new Promise<T>((resolve, reject) => {
    let over = false;
    const late = setTimeout(() => { over = true; o.onTime?.({ source, label, ms: ms(), late: true }); reject(new SlowSource(source, ms())); }, budget);
    if (slow) return;
    Promise.resolve().then(f).then((v) => {
      if (over) return;
      clearTimeout(late);
      const t = ms();
      if (t > budget) { o.onTime?.({ source, label, ms: t, late: true }); reject(new SlowSource(source, t)); return; }
      o.onTime?.({ source, label, ms: t });
      resolve(v);
    }, (e) => { clearTimeout(late); if (!over) reject(e); });
  });
};

/** Whether a line names the ticket or one of its sub-tasks (a whole key: ENT-1 isn't ENT-12). */
export const names = (text: string, keys: string[]) => keys.some((k) => new RegExp(`(^|[^A-Z0-9-])${k.replace(/[-]/g, "\\-")}(?![0-9])`, "i").test(text));

/** The PM's part (§2.2): each list its own rule; an empty one stays empty, and the brief says so. */
export function pmPart(key: string, subs: string[], where: Where, r: KickoffReaders, prs: Kickoff["pm"]["prs"]): Kickoff["pm"] {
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
    prs,
    report: report ? [...report.moved, ...report.next, ...report.needsLannon, ...report.blocked.map((b) => `${b.what} (on ${b.on})`)].filter((l) => names(l, keys)) : [],
  };
}

/** Everything but who sent it, when and his words: the context assemble() hashes. The ticket, its
 *  sub-tasks and where it sits (`where`, when it's a read) at once, then its PRs and the PM's records. */
export async function readKickoffParts(key: string, where: Where | (() => Promise<Where>), r: KickoffReaders = READERS, o: ReadOpts = {}): Promise<Pick<Kickoff, "ticket" | "subtasks" | "pm">> {
  const time = timer(o);
  const [w, got, subtasks] = await Promise.all([typeof where === "function" ? time("boards", where) : where, time("ticket", () => r.ticket(key)), time("subtasks", () => r.subtasks(key))]);
  const ticket = got ?? { key, title: key, status: "", due: null, url: browseUrl(key) ?? "", description: "" };
  const subs = subtasks.map((s) => s.key);
  const prs = await time("prs", () => r.prs([key, ...subs]));
  return { ticket, subtasks, pm: await time("records", () => pmPart(key, subs, w, r, prs)) };
}

type JiraSub = { key: string; fields: { summary: string; status: { name: string; statusCategory?: { key: string } } } };
const at = () => new Date().toISOString();

/** The real readers: Jira, the docs, Needs you, the decision log, GitHub (one search, nothing when gh can't answer), the PM's report. */
export const READERS: KickoffReaders = {
  ticket: async (key) => {
    try {
      const j = await jiraGetAsync<{ fields: { summary: string; status: { name: string }; duedate?: string | null; description?: string | null } }>(`/issue/${key}`, { fields: "summary,status,duedate,description" });
      return { key, title: j.fields.summary, status: j.fields.status.name, due: j.fields.duedate ?? null, url: browseUrl(key) ?? "", description: (j.fields.description ?? "").slice(0, 2000) };
    } catch { return null; }
  },
  subtasks: async (key) => {
    try {
      const j = await jiraGetAsync<{ fields: { subtasks?: JiraSub[] } }>(`/issue/${key}`, { fields: "subtasks" });
      return await Promise.all((j.fields.subtasks ?? []).map(async (x) => {
        const open = (x.fields.status.statusCategory?.key ?? "") !== "done" && !/^(done|closed|resolved)$/i.test(x.fields.status.name);
        let criteria: string[] = [];
        if (open) { try { criteria = parseContract((await jiraGetAsync<{ fields: { description?: string | null } }>(`/issue/${x.key}`, { fields: "description" })).fields.description, x.key, at()).criteria.map((c) => `${c.id}: ${c.text}`); } catch { /* no criteria read */ } }
        return { key: x.key, title: x.fields.summary, status: x.fields.status.name, open, criteria };
      }));
    } catch { return []; }
  },
  doc: (dept, epic) => runningDoc(dept, epic),
  pings: () => readPings(),
  decisions: (key) => readDecisions(key).slice(-20).map(decisionLine),
  prs: async (keys) => {
    try {
      const out = await new Promise<string>((ok, no) => execFile("gh", ["search", "prs", "--author", "@me", "--state", "open", "--json", "repository,number,title,url,isDraft", "--limit", "20", "--", keys.join(" OR ")], { encoding: "utf8", timeout: 20_000 }, (e, s) => (e ? no(e) : ok(s))));
      return (JSON.parse(out) as { repository: { nameWithOwner: string }; number: number; title: string; url: string; isDraft: boolean }[])
        .filter((p) => names(p.title, keys)).map((p) => ({ repo: p.repository.nameWithOwner, number: p.number, title: p.title, url: p.url, waits: p.isDraft ? "a draft" : "open" }))
        .sort((a, b) => a.url.localeCompare(b.url));
    } catch { return []; }
  },
  report: (epic) => readReport("pm", epic),
};
