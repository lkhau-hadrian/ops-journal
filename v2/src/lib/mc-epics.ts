// Mission Control's own issues shaped like a department's work (gh#248): the MC project manager,
// then epics, then tickets. An issue with sub-issues is an epic; its open sub-issues are leaves
// under it; an issue with neither stays a leaf under the PM. An epic is folded until Lannon opens
// it: folded, only its running sub-issues are drawn, and closed ones never are (they're counted).
// mcEpicBoard is the same epic as the PM's Workshop reads it (gh#317). Pure and client-safe.
import type { EpicBoard } from "../../../src/lib/roadmap-cli.ts";
import { ghKey, resolveDeps } from "./director-workshop.ts";

export type SubState = "working" | "waiting" | "stuck" | "idle" | "off";
/** One open sub-issue as its epic's card and panel show it. */
export type EpicSub = { number: number; title: string; url: string; state: SubState; live: boolean };
/** An epic seat's summary: GitHub's counts, its open sub-issues in order, and how many the fold hides. */
export type McEpic = { number: number; url: string; done: number; total: number; working: number; subs: EpicSub[]; hidden: number; open: boolean };

type Iss = { number: number; parent: number | null; subs: { total: number } };
const RANK: Record<SubState, number> = { working: 0, waiting: 1, stuck: 2, idle: 3, off: 3 };

/** Epics (by number) with their open sub-issues in order (working, waiting, stuck, then by
 *  number) and the ones drawn (all when open, else the live ones), then the standalone issues by
 *  number. A sub-issue whose parent is closed (not in the list) stands alone. */
export function mcTree<I extends Iss>(issues: I[], stateOf: (n: number) => { state: SubState; live: boolean }, open: Set<number>) {
  const nums = new Set(issues.map((i) => i.number));
  const kids = new Map<number, I[]>();
  for (const i of issues) if (i.parent !== null && nums.has(i.parent)) (kids.get(i.parent) ?? kids.set(i.parent, []).get(i.parent)!).push(i);
  const byNum = (a: I, b: I) => a.number - b.number;
  const isEpic = (i: I) => i.subs.total > 0 || kids.has(i.number);
  const epics = issues.filter((i) => isEpic(i) && !(i.parent !== null && nums.has(i.parent))).sort(byNum).map((issue) => {
    const subs = (kids.get(issue.number) ?? []).slice().sort((a, b) => RANK[stateOf(a.number).state] - RANK[stateOf(b.number).state] || a.number - b.number);
    return { issue, subs, shown: open.has(issue.number) ? subs : subs.filter((s) => stateOf(s.number).live) };
  });
  const placed = new Set(epics.flatMap((e) => [e.issue.number, ...e.subs.map((s) => s.number)]));
  return { epics, loose: issues.filter((i) => !placed.has(i.number)).sort(byNum) };
}

/** What an epic's card says about its work: "3 of 8 done · 2 working". */
export const progressLine = (e: Pick<McEpic, "done" | "total" | "working">) => `${e.done} of ${e.total} done${e.working ? ` · ${e.working} working` : ""}`;

/** One epic issue and its sub-issues as `gh api graphql` answers (gh-issues.ts readMcEpic). */
export type GhEpicRaw = { number: number; title: string; url: string; state: string; subIssues: { nodes: { number: number; title: string; url: string; state: string; body?: string | null; createdAt: string; closedAt?: string | null }[] } };

/** A Mission Control epic as the PM's Workshop's board, by the Director's Workshop's rules (epicRoadmapData):
 *  closed is done from opened to closed, a first session (`started`, ISO) is in progress since then,
 *  "Depends on" is what it waits on. No plan dates: GitHub has none, so none are made up. */
export function mcEpicBoard(raw: GhEpicRaw, started: ReadonlyMap<number, string> = new Map()): EpicBoard {
  const subs = raw.subIssues.nodes.slice().sort((a, b) => a.number - b.number), deps = resolveDeps(subs.map((i) => ({ ...i, body: i.body ?? "" })));
  const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : "");
  return {
    dept: "mc", deptName: "Mission Control", pool: [],
    epic: { key: ghKey(raw.number), title: raw.title, planStart: "", planEnd: "", url: raw.url },
    tickets: subs.map((i) => {
      const open = i.state === "OPEN", s = started.get(i.number) ?? null;
      return { key: ghKey(i.number), title: i.title, url: i.url, statusCategory: !open ? "done" : s ? "inprogress" : "new",
        actualStart: day(s ?? (open ? null : i.createdAt)), actualEnd: open ? "" : day(i.closedAt), planStart: "", planEnd: "",
        blockedBy: (deps.get(i.number) ?? []).map(ghKey), children: 0 };
    }),
  };
}
