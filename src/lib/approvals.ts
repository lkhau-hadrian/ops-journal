// Awaiting your approval (gh#404): everything that waits on Lannon's word, newest first, read from
// the files themselves, never from a board, so a sub-task's plan or an issue's is found too. A plan,
// a roadmap or a north star proposed (the floor's Plan to verify dots: toVerify's rule), a must-ask
// question open, and a PR ready for his merge on a repo whose merges are his (~/.ops/merge-is-his.json).
// Each row names the revision it shows; its Approve posts that one only. Server only.
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { approveHref, rowId } from "./approve-id.ts";
import type { Ask } from "./ask.ts";
import { readJson } from "./atomic.ts";
import { current } from "./build-loop.ts";
import { readCrew, type Crew } from "./crew.ts";
import { deptOfProject } from "./departments.ts";
import { northStarToVerify, type NorthStar } from "./northstar.ts";
import { epicOfPlan } from "./northstar-store.ts";
import { issueOf, toVerify, type Plan } from "./plan.ts";
import { planKeys, readKickoffFile, readPlanFile } from "./plan-store.ts";
import type { Pr } from "./prs.ts";
import { roadmapToVerify, type Roadmap } from "./roadmap.ts";
import { northStarFile, readRoadmapFile, roadmapKeys } from "./roadmap-store.ts";
import { OPS_HOME, listProjects, listTickets } from "./store.ts";

export type WaitKind = "plan" | "northstar" | "roadmap" | "ask" | "merge";
export type Waiting = {
  id: string; // plan-ENTAPPS-831-r1: the row's anchor on /approve, and what a Needs you line opens
  kind: WaitKind;
  key: string; // the plan's key (ENTAPPS-831, gh#404), the epic's, or the PR's ticket
  revision: number | null; // the plan's or roadmap's r, the north star's v; null on a question or a PR
  status: string; // "proposed" for the three proposals: ProposalActions draws nothing otherwise
  what: string; // "Plan r1", "North star v2", "Roadmap r3", "Must-ask", "Merge PR #12"
  title: string | null; // the ticket's or epic's plain title
  dept: string | null;
  epic: string | null;
  by: string; // who proposed or asked it
  since: string; // ISO
  line: string; // one line: the summary, the question, the PR's title
  open: string; // the full Workshop, roadmap or PR
  ask?: Ask; subtask?: string | null; planner?: boolean; agent?: string; // a question's answer, as AskOptions sends it
  pr?: { repo: string; number: number; url: string; why: string };
};

export { approveHref } from "./approve-id.ts";

/** The world beyond ~/.ops, passed in: the PR list and an issue's title (gh's caches); the tests leave both out. */
export type ApprovalsIo = { prs?: Pr[]; issueTitle?: (n: number) => string | null; known?: Known };

const oneLine = (s: string, n = 200) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

/** A ticket's or epic's page: its department's, or Mission Control's for an issue. */
const pageOf = (key: string, dept: string | null) => { const n = issueOf(key); return n !== null ? `/t/mc/${n}` : `/t/${dept ?? "legal"}/${key}`; };

/** ~/.ops's tickets and projects, read once per list (a few hundred files), not once per row. */
type Known = { tickets: () => ReturnType<typeof listTickets>; projects: () => ReturnType<typeof listProjects> };
const once = <T,>(f: () => T) => { let v: T | undefined; return () => (v ??= f()); };
const knownNow = (): Known => ({ tickets: once(listTickets), projects: once(listProjects) });

/** The V2 department a key opens in: an issue is Mission Control's, a ticket its project's, else its title's [Dept] tag. */
export function deptOfKey(key: string, title: string | null = null, k: Known = knownNow()): string | null {
  if (issueOf(key) !== null) return "mc";
  const t = k.tickets().find((x) => x.aliases.some((a) => a.toUpperCase() === key.toUpperCase()));
  const project = t?.project_id ? k.projects().find((p) => p.id === t.project_id)?.name : null;
  const tag = title?.match(/^\s*\[([^\]]+)\]/)?.[1];
  return deptOfProject(project)?.id ?? deptOfProject(tag)?.id ?? null;
}

/** A plan's ticket title: its kick-off's, else an issue's from gh. */
export const titleOfPlan = (key: string, io: ApprovalsIo = {}) => {
  const n = issueOf(key);
  return readKickoffFile(key)?.ticket.title ?? (n !== null ? io.issueTitle?.(n) ?? null : null);
};

function planRow(p: Plan, io: ApprovalsIo): Waiting | null {
  const v = toVerify(p);
  if (!v || p.revision < 1) return null;
  const title = titleOfPlan(p.key, io), dept = deptOfKey(p.key, title, io.known);
  return {
    id: rowId("plan", p.key, `r${p.revision}`), kind: "plan", key: p.key, revision: p.revision, status: p.status, what: `Plan r${p.revision}`,
    title, dept, epic: epicOfPlan(p.key), by: v.words.startsWith("Your") ? "You (your edit)" : "The Planner", since: v.since,
    line: oneLine(p.summary || `${p.steps.length} step${p.steps.length === 1 ? "" : "s"}`), open: approveHref(p.key),
  };
}

function roadmapRow(r: Roadmap): Waiting | null {
  const v = roadmapToVerify(r);
  if (!v || r.revision < 1) return null;
  return {
    id: rowId("roadmap", r.epic, `r${r.revision}`), kind: "roadmap", key: r.epic, revision: r.revision, status: r.status, what: `Roadmap r${r.revision}`,
    title: null, dept: issueOf(r.epic) !== null ? "mc" : r.dept || null, epic: r.epic, by: "The project manager", since: v.since,
    line: oneLine(r.summary || `${r.rows.length} ticket${r.rows.length === 1 ? "" : "s"} in order, ${r.wip} at once`), open: approveHref(r.epic),
  };
}

function northStarRow(ns: NorthStar): Waiting | null {
  const v = northStarToVerify(ns);
  if (!v) return null;
  const last = ns.history.at(-1);
  return {
    id: rowId("northstar", ns.epic, `v${ns.version}`), kind: "northstar", key: ns.epic, revision: ns.version, status: ns.status, what: `North star v${ns.version}`,
    title: null, dept: ns.dept || null, epic: ns.epic, by: last?.by ? `The project manager (${last.by})` : "The project manager", since: v.since,
    line: oneLine(last?.what || last?.words || `${ns.design.parts.length} part${ns.design.parts.length === 1 ? "" : "s"}`), open: approveHref(ns.epic),
  };
}

/** Every must-ask still open on a crew: the Planner's, the loop's item on the ring, a planned step's, a worker's. */
function askRows(c: Crew, io: ApprovalsIo): Waiting[] {
  const out: Waiting[] = [];
  const about = once(() => { const title = titleOfPlan(c.key, io), dept = deptOfKey(c.key, title, io.known); return { title, dept, epic: epicOfPlan(c.key), open: readPlanFile(c.key) ? approveHref(c.key) : pageOf(c.key, dept) }; });
  const row = (ask: Ask, who: string, extra: Pick<Waiting, "subtask" | "planner" | "agent">): Waiting => ({
    id: rowId("ask", c.key, ask.id), kind: "ask", key: c.key, revision: null, status: "open", what: "Must-ask", ...about(),
    by: ask.from || who, since: ask.asked, line: oneLine(ask.question, 280), ask, ...extra,
  });
  if (c.plan?.ask?.mustAsk && !c.plan.skipped) out.push(row(c.plan.ask, "the Planner", { subtask: null, planner: true }));
  const cur = c.loop ? current(c.loop) : undefined;
  if (cur?.ask?.mustAsk) out.push(row(cur.ask, "the Builder", { subtask: cur.key }));
  for (const l of Object.values(c.plan?.steps ?? {})) for (const i of l.items) if (i.ask?.mustAsk) out.push(row(i.ask, "the Builder", { subtask: i.key }));
  for (const w of c.workers) if (w.state === "needs-you" && w.ask?.mustAsk) out.push(row(w.ask, w.name, { subtask: w.subtask, agent: w.id }));
  return out;
}

/** The repos whose merges are Lannon's, said outright in ~/.ops/merge-is-his.json (["Hadrian-MTV/infra", …]); none when it's missing or unreadable. LITT's PMs merge their own. */
export function mergeIsHis(): Set<string> {
  try {
    const v = readJson<unknown>(path.join(OPS_HOME, "merge-is-his.json"));
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").map((x) => x.toLowerCase()) : []);
  } catch { return new Set(); }
}

/** Mission Control's own repo (this checkout's origin): its merges are Lannon's too (floor.ts). */
export const mcSlug = () => { try { return execFileSync("git", ["-C", path.join(import.meta.dirname, "../.."), "remote", "get-url", "origin"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim().replace(/^.*github\.com[:/]/, "").replace(/\.git$/, "").toLowerCase(); } catch { return ""; } };

/** The PM merges this repo (LITT): not in merge-is-his.json and not Mission Control's own. There, the heartbeat opens an approved item's PR itself (gh#425). */
export const pmMerges = (slug: string, his = mergeIsHis(), mc = mcSlug()) => !!slug && !his.has(slug.toLowerCase()) && slug.toLowerCase() !== mc;

/** A PR ready for his merge: it waits on him with checks green or approved, on a repo whose merges are his. */
function mergeRow(p: Pr, io: ApprovalsIo, his: Set<string>): Waiting | null {
  if (p.state !== "open" || p.waits.on !== "you" || !(p.ci === "success" || p.review === "approved" || p.labels.includes("approved"))) return null;
  if (!his.has(p.repo.toLowerCase())) return null;
  const dept = p.ticket ? deptOfKey(p.ticket, null, io.known) : null;
  return {
    id: rowId("merge", p.repo, p.number), kind: "merge", key: p.ticket ?? `${p.repo}#${p.number}`, revision: null, status: "open", what: `Merge PR #${p.number}`,
    title: p.title, dept, epic: p.ticket ? epicOfPlan(p.ticket) : null, by: p.repo, since: p.updated, line: p.waits.why, open: p.url,
    pr: { repo: p.repo, number: p.number, url: p.url, why: p.waits.why },
  };
}

/** Every epic with a north star file (<EPIC>.northstar.json). */
function northStarKeys(): string[] {
  try { return fs.readdirSync(path.dirname(northStarFile("X"))).filter((f) => /^[A-Z0-9_-]+\.northstar\.json$/.test(f)).map((f) => f.slice(0, -".northstar.json".length)); } catch { return []; }
}
const readStar = (k: string) => { try { return readJson<NorthStar>(northStarFile(k)); } catch { return null; } };
function crewKeys(): string[] {
  try { return fs.readdirSync(path.join(OPS_HOME, "crew")).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)); } catch { return []; }
}

/** Awaiting your approval: every row, newest first. */
export function readApprovals(io0: ApprovalsIo = {}): Waiting[] {
  const io = { ...io0, known: io0.known ?? knownNow() }, his = mergeIsHis();
  const rows: (Waiting | null)[] = [
    ...planKeys().map((k) => { const p = readPlanFile(k); return p && planRow(p, io); }),
    ...roadmapKeys().map((k) => { const r = readRoadmapFile(k); return r && roadmapRow(r); }),
    ...northStarKeys().map((k) => { const s = readStar(k); return s && northStarRow(s); }),
    ...crewKeys().flatMap((k) => askRows(readCrew(k), io)),
    ...(io.prs ?? []).map((p) => mergeRow(p, io, his)),
  ];
  const byId = new Map<string, Waiting>();
  for (const r of rows) if (r && !byId.has(r.id)) byId.set(r.id, r);
  return [...byId.values()].sort((a, b) => b.since.localeCompare(a.since));
}
