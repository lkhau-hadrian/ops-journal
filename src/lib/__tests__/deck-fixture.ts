// The lower deck's worked example (gh#328, docs/task-lead-workshop.md §3.1): ENTAPPS-536 on Sun 29 Nov,
// its 11 open sub-tasks in five change sets, 701 done before the plan, the PM's row 17 → 27 Nov on
// ENTAPPS-702's approved roadmap. The tests read it, and so does the scratch OPS_HOME for the screenshots.
import type { Plan, PlanStep } from "../plan.ts";
import type { DeckSub } from "../plan-deck.ts";
import type { Roadmap } from "../roadmap.ts";

export const KEY = "ENTAPPS-536", EPIC = "ENTAPPS-702";
export const K = (n: number) => `ENTAPPS-${n}`;
const step = (id: string, title: string, subs: number[], depends_on: string[], why: string, est: "S" | "M" | "L" = "M"): PlanStep => ({
  id, title, subtask: K(subs[0]), ...(subs.length > 1 ? { subtasks: subs.map(K) } : {}), why, changes: [`backend/internal/${id.toLowerCase()}.go`], depends_on, criteria: [`go test ./... passes for ${id}`], size: { est },
});
export const STEPS: PlanStep[] = [
  step("S1", "Survives a restart", [843], [], "the store and its tests", "S"),
  step("S2", "Stages 3 and 4 read plainly", [839, 840, 841, 842, 844], [], "they change the stage screens and share their tests", "L"),
  step("S3", "The official text, checked and current", [537, 492, 516], ["S1"], "the clause store and its checks"),
  step("S4", "Box labels a file ITAR or CUI", [570], [], "Box's labels, one reader", "S"),
  step("S5", "Stage 5: compliance and pushback", [846], ["S2", "S3"], "stage 5's screen"),
];
export const plan = (status: Plan["status"] = "proposed", o: Partial<Plan> = {}): Plan => ({
  key: KEY, revision: 1, status, written: "2026-11-29T17:40:00.000Z", summary: "Five change sets, one PR each, for the FAR/DFARS tool's phase 1.", steps: STEPS,
  design: { parts: [], links: [], machines: [] }, questions: [], approved: status === "approved" ? { at: "2026-11-29T18:00:00.000Z", revision: 1, words: "approve r1" } : null, changes: [], ...o,
});
const sub = (n: number, title: string, o: Partial<DeckSub> = {}): DeckSub => ({ key: K(n), title, status: "To Do", open: true, url: `https://jira/browse/${K(n)}`, target: { start: null, end: null }, due: null, ...o });
export const SUBS: DeckSub[] = [
  sub(701, "A deal takes a fourth file", { status: "Done", open: false, start: "2026-11-20", end: "2026-11-21" }),
  sub(843, "The tool survives a restart", { status: "In Review" }),
  sub(839, "Contract applicability explains itself", { due: "2026-12-04" }), sub(840, "Stage 3 says what it found"), sub(841, "Stage 4 names each clause"),
  sub(842, "Stage 4 links the source"), sub(844, "Stages read in plain words"),
  sub(537, "The official text is checked"), sub(492, "The text stays current"), sub(516, "A clause shows its date"),
  sub(570, "Box labels a file ITAR or CUI"), sub(846, "Stage 5: compliance and pushback"),
];
export const ROADMAP: Roadmap = {
  epic: EPIC, dept: "legal", revision: 2, status: "approved", written: "2026-11-16T18:00:00Z", summary: "", wip: 2,
  window: { start: null, due: "2026-12-18", from: "jira" }, approved: { at: "2026-11-16T19:00:00Z", revision: 2, words: "yes" }, changes: [],
  rows: [{ key: KEY, after: [], start: "2026-11-17", end: "2026-11-27", why: "phase 1 first" }], dropped: [],
};
