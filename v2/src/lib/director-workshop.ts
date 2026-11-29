// The Director's Workshop (gh#260, 257-3): one level above the PM's Workshop (gh#243). Every
// Mission Control epic as a lane on one Gantt, the links between issues drawn across lanes, a
// Plan-to-verify light on each PM whose roadmap waits on Lannon, and the blueprint (#258) when it's
// written (gh#258). A lane is its epic's roadmap once its PM has one (`gh#N` in ~/.ops/roadmaps), else its
// sub-issues as GitHub and the sessions have them: done at their real dates, started ones to today,
// the rest listed. Pure and client-safe: director-read.ts fills it, director-workshop.tsx draws it.
import type { Design, Verify } from "../../../src/lib/plan.ts";
import type { Kept, Roadmap } from "../../../src/lib/roadmap.ts";
import { ganttRows, type GLine, type GRow, type GanttTicket, type RoadmapData } from "./roadmap-gantt.ts";

/** One issue as the Director reads it: an epic's sub-issue, or an issue one of them waits on. */
export type DIssue = {
  n: number; title: string; url: string; open: boolean;
  epic: number | null; // its parent, when that's an open epic
  created: string; closed: string | null; // ISO, from GitHub
  started: string | null; // ISO: its first session, from ~/.ops
  after: number[]; // what its body's "Depends on" line names, resolved to issues
};
/** An open epic: GitHub's counts, and its PM's roadmap when there is one. */
export type DEpic = { n: number; title: string; url: string; done: number; total: number; roadmap: Roadmap | null; base: Roadmap | null; kept: Kept; verify: Verify | null };
/** /api/director/mc: what the Director's Workshop draws, read only. */
export type DirectorData = {
  at: string; today: string;
  epics: DEpic[]; issues: DIssue[];
  plans: Record<string, Verify | null>; // the issues with a plan (gh#N), and its dot while it waits on him
  blueprint: Design | null; // #258's docs/blueprint/blueprint.json, each part's `steps` the epics touching it
  blueprintNote: string; // why there's no picture yet, or where it came from
  error?: string;
};

export const ghKey = (n: number) => `gh#${n}`;

/** The `[190-8]` or `[F6b]` an issue's title starts with: how its siblings name it. */
export const codeOf = (title: string): string | null => title.match(/^\[([^\]]+)\]/)?.[1]?.trim() ?? null;

/** What an issue body's "Depends on" line names: `#N`, and piece codes (190-8, F6b) as titles carry
 *  them. Parentheses are asides (a PR it merged in, a merge note), never dependencies. */
export function dependsOn(body: string): string[] {
  const m = (body ?? "").match(/depends on[:*\s]*([^\n]*)/i);
  if (!m) return [];
  const line = m[1].replace(/\([^)]*\)/g, " ");
  return [...new Set(line.match(/#\d+|\b\d{2,4}-\d+[a-z]?\b|\bF\d+[a-z]?\b/gi) ?? [])];
}

/** Each issue's dependencies as issue numbers: a `#N` as written, a code by the title that carries it. Unknown names drop. */
export function resolveDeps(issues: { number: number; title: string; body?: string }[]): Map<number, number[]> {
  const byCode = new Map<string, number>();
  for (const i of issues) { const c = codeOf(i.title); if (c && !byCode.has(c.toLowerCase())) byCode.set(c.toLowerCase(), i.number); }
  const nums = new Set(issues.map((i) => i.number));
  return new Map(issues.map((i) => [i.number, [...new Set(dependsOn(i.body ?? "").map((t) => (t.startsWith("#") ? Number(t.slice(1)) : byCode.get(t.toLowerCase()) ?? 0)).filter((n) => n && n !== i.number && nums.has(n)))]]));
}

const day = (iso: string | null) => (iso ? iso.slice(0, 10) : "");

/** One epic as a PM's Workshop would read it, so its lane is #243's Gantt rows: its roadmap's order once it has one. */
export function epicRoadmapData(d: DirectorData, e: DEpic): RoadmapData {
  const tickets: GanttTicket[] = d.issues.filter((i) => i.epic === e.n).map((i) => ({
    key: ghKey(i.n), title: i.title, url: i.url,
    statusCategory: !i.open ? "done" : i.started ? "inprogress" : "new",
    actualStart: day(i.started ?? (i.open ? null : i.created)), actualEnd: i.open ? "" : day(i.closed),
    planStart: "", planEnd: "", blockedBy: i.after.map(ghKey),
  }));
  return { at: d.at, today: d.today, epic: { key: ghKey(e.n), title: e.title, dept: "mc", url: e.url, planStart: "", planEnd: "" },
    roadmap: e.roadmap, base: e.base, tickets, kept: e.kept, plans: d.plans, verify: e.verify, findings: [] };
}

/** Every epic's lane on one Gantt: a head line per epic (its group is its key), then its rows. An open
 *  row waits on what its issue's "Depends on" names wherever that sits on the Gantt, so a link to
 *  another lane is drawn across; a done row keeps none. */
export function directorLines(d: DirectorData): GLine[] {
  const lines = d.epics.flatMap((e): GLine[] => [{ group: ghKey(e.n) }, ...ganttRows(epicRoadmapData(d, e)).filter((x): x is GRow => "key" in x)]);
  const on = new Set(lines.filter((x): x is GRow => "key" in x).map((x) => x.key));
  const after = new Map(d.issues.map((i) => [ghKey(i.n), i.after.map(ghKey)]));
  return lines.map((x) => ("key" in x && x.state !== "done" ? { ...x, after: [...new Set([...x.after, ...(after.get(x.key) ?? [])])].filter((k) => on.has(k)) } : x));
}

/** The epic each key's row sits in, for telling a cross-lane link from one inside a lane. */
export function laneOf(lines: GLine[]): Map<string, string> {
  const out = new Map<string, string>();
  let lane = "";
  for (const x of lines) { if ("key" in x) out.set(x.key, lane); else lane = x.group; }
  return out;
}

/** The issues at work now: an epic's sub-issue, open and already started. The blueprint parts they touch light. */
export const atWork = (d: DirectorData) => d.issues.filter((i) => i.open && i.started && i.epic !== null).map((i) => ghKey(i.n));

/** The PMs waiting on Lannon: each epic whose roadmap is proposed and not yet approved. */
export const waitingPms = (d: DirectorData) => d.epics.filter((e) => e.verify);

/** #258's docs/blueprint/blueprint.json, the bits this view reads: its version, where it was read from, and the parts' touches. */
export type BlueprintFile = { version?: number; read_from?: { commit?: string; date?: string }; design?: Design; parts?: { id: string; touched_by?: { epic: number; n: number }[] }[] };

/** The blueprint as #174's design picture: its own `design`, each part's `steps` the sub-issues
 *  touching it (its `touched_by`, as gh#N), so the ones at work light their parts. Null without one. */
export function blueprintDesign(raw: unknown): Design | null {
  const b = raw as BlueprintFile | null, d = b?.design;
  if (!d || !Array.isArray(d.parts)) return null;
  const touch = new Map((b!.parts ?? []).map((p) => [p.id, (p.touched_by ?? []).map((t) => ghKey(t.n))]));
  return { parts: d.parts.map((p) => ({ ...p, steps: [...new Set([...(p.steps ?? []), ...(touch.get(p.id) ?? [])])] })), links: Array.isArray(d.links) ? d.links : [], machines: Array.isArray(d.machines) ? d.machines : [] };
}
