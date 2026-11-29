// The Director's Workshop's read (gh#260): every open epic on this repo and each of its sub-issues,
// open and closed, from one `gh issue list`; when each was first worked on, from its sessions in
// ~/.ops; each issue's plan dot and each epic's roadmap (`gh#N`), from ~/.ops; and #258's blueprint,
// docs/blueprint/blueprint.json in this checkout. Facts only. Server only.
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { MC_REPO } from "@/lib/gh-issues";
import { toVerify } from "@/lib/plan";
import { readPlanFile } from "@/lib/plan-store";
import { roadmapToVerify } from "@/lib/roadmap";
import { readKept, readRoadmapFile, readRoadmapRevision } from "@/lib/roadmap-store";
import { listTickets } from "@/lib/store";
import { kept } from "./shared";
import { blueprintDesign, ghKey, resolveDeps, type BlueprintFile, type DEpic, type DIssue, type DirectorData } from "./director-workshop";

const run = promisify(execFile);
type GhAll = { number: number; title: string; url: string; state: string; body?: string; parent?: { number: number } | null; createdAt: string; closedAt?: string | null; subIssuesSummary?: { completed?: number; total?: number } | null };

/** Every issue on the repo, open and closed (titles carry the piece codes a "Depends on" names). A minute fresh, refreshed behind the last answer. */
const allIssues = () => kept("director:issues", 60_000, async () => {
  const { stdout } = await run("gh", ["issue", "list", "--state", "all", "--limit", "1000", "--json", "number,title,url,state,body,parent,createdAt,closedAt,subIssuesSummary"], { cwd: MC_REPO, timeout: 60_000, maxBuffer: 32 << 20 });
  return JSON.parse(stdout) as GhAll[];
});

export const BLUEPRINT = path.join(MC_REPO, "docs", "blueprint", "blueprint.json");

export async function readDirector(at = Date.now()): Promise<DirectorData> {
  const iso = new Date(at).toISOString(), today = new Date(at).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
  let all: GhAll[];
  try { all = await allIssues(); }
  catch { return { at: iso, today, epics: [], issues: [], plans: {}, blueprint: null, blueprintNote: "", error: "gh couldn't list this repo's issues (offline, or run gh auth login)" }; }
  // An epic is an open issue with sub-issues (gh#248's rule).
  const kids = new Map<number, GhAll[]>();
  for (const i of all) if (i.parent) (kids.get(i.parent.number) ?? kids.set(i.parent.number, []).get(i.parent.number)!).push(i);
  const epicsGh = all.filter((i) => i.state === "OPEN" && ((i.subIssuesSummary?.total ?? 0) > 0 || kids.has(i.number))).sort((a, b) => a.number - b.number);
  const epicOf = new Map(epicsGh.flatMap((e) => (kids.get(e.number) ?? []).map((k) => [k.number, e.number] as const)));
  const deps = resolveDeps(all);
  // When each issue was first worked on: the earliest of its sessions (its ticket's alias is gh#N).
  const started = new Map<number, string>();
  for (const t of listTickets()) for (const a of t.aliases) {
    const n = Number(a.match(/^gh#(\d+)$/i)?.[1]);
    if (!n) continue;
    const first = t.segments.map((g) => g.started_at).sort()[0];
    if (first && (!started.has(n) || first < started.get(n)!)) started.set(n, first);
  }
  const subs = all.filter((i) => epicOf.has(i.number));
  // The issues an epic's sub-issue waits on, when they sit outside every open epic: listed in the detail, not drawn as lanes.
  const outside = new Set(subs.flatMap((i) => deps.get(i.number) ?? []).filter((n) => !epicOf.has(n)));
  const issues: DIssue[] = [...subs, ...all.filter((i) => outside.has(i.number))].map((i) => ({
    n: i.number, title: i.title, url: i.url, open: i.state === "OPEN", epic: epicOf.get(i.number) ?? null,
    created: i.createdAt, closed: i.closedAt ?? null, started: started.get(i.number) ?? null, after: deps.get(i.number) ?? [],
  }));
  const plans: DirectorData["plans"] = {};
  for (const i of subs) { const p = readPlanFile(ghKey(i.number)); if (p && p.revision > 0) plans[ghKey(i.number)] = toVerify(p); }
  const epics: DEpic[] = epicsGh.map((e) => {
    const roadmap = readRoadmapFile(ghKey(e.number));
    const ks = kids.get(e.number) ?? [];
    return { n: e.number, title: e.title, url: e.url, done: e.subIssuesSummary?.completed ?? ks.filter((k) => k.state !== "OPEN").length, total: Math.max(e.subIssuesSummary?.total ?? 0, ks.length),
      roadmap, base: roadmap?.approved ? readRoadmapRevision(ghKey(e.number), roadmap.approved.revision) : null, kept: readKept(ghKey(e.number)), verify: roadmapToVerify(roadmap) };
  });
  // #258's blueprint, as it is in this checkout: its design, each part touched by the sub-issues it names.
  let blueprint = null, blueprintNote = "No blueprint in this checkout: #258 writes docs/blueprint/blueprint.json.";
  if (fs.existsSync(BLUEPRINT)) {
    try {
      const raw = JSON.parse(fs.readFileSync(BLUEPRINT, "utf8")) as BlueprintFile;
      blueprint = blueprintDesign(raw);
      blueprintNote = blueprint ? `version ${raw.version ?? "?"} · read from the code at ${raw.read_from?.commit ?? "?"}, ${raw.read_from?.date ?? "?"}` : "docs/blueprint/blueprint.json has no design this view can draw";
    } catch { blueprintNote = "docs/blueprint/blueprint.json isn't JSON this view can read"; }
  }
  return { at: iso, today, epics, issues, plans, blueprint, blueprintNote };
}
