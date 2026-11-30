// A crew shaped like ENTAPPS-536's on 29 Nov (gh#331): on the build loop with one sub-task merged on
// GitHub but In Progress in Jira (701), one pr-open on PR #203 after 16 rounds (843), one closed
// without a merge with its commits under a tag (492), one queued (839), and eight never on the loop.
import { newLoop, type Item, type Loop, type Round } from "../build-loop.ts";
import type { Crew } from "../crew.ts";
import type { PlanStep } from "../plan.ts";

export const KEY = "ENTAPPS-536";
export const T0 = "2026-11-29T18:00:00.000Z";
export const TAG = "ops/ENTAPPS-536/ENTAPPS-492/20261125";
export const NEVER = ["ENTAPPS-844", "ENTAPPS-840", "ENTAPPS-841", "ENTAPPS-842", "ENTAPPS-537", "ENTAPPS-516", "ENTAPPS-570", "ENTAPPS-493"];

const rounds = (n: number): Round[] => Array.from({ length: n }, (_, i) => ({ n: i + 1, at: "2026-11-27T10:00:00.000Z", verdict: i % 2 ? "approved" : "changes", notes: `round ${i + 1}` }));
const item = (key: string, o: Partial<Item>): Item => ({ key, state: "queued", queued: "2026-11-20T10:00:00.000Z", updated: "2026-11-28T10:00:00.000Z", rounds: [], ...o });

/** ENTAPPS-536's crew: its loop on agent/entapps-536, both seats open, and the log line that names 492's tag. */
export function crew536(worktree = "/Users/x/repos/litt-entapps-536"): Crew & { loop: Loop } {
  const l = newLoop(KEY, { repo: "/Users/x/repos/litt", worktree, base: "460526a" });
  l.seats.builder.surface = "tmux:builder"; l.seats.builder.session = "aba1eba1";
  l.seats.reviewer.surface = "tmux:reviewer"; l.seats.reviewer.session = "dfd8e960";
  l.items = [
    item("ENTAPPS-843", { state: "pr-open", started: "2026-11-25T10:00:00.000Z", rounds: rounds(16), pr: { number: 203, url: "https://github.com/Hadrian-MTV/litt/pull/203" } }),
    item("ENTAPPS-839", { state: "queued" }),
    item("ENTAPPS-701", { state: "merged", rounds: rounds(3), pr: { number: 174, url: "https://github.com/Hadrian-MTV/litt/pull/174", merged: "2026-11-21T00:09:52Z" } }),
    item("ENTAPPS-492", { state: "closed", rounds: [] }),
  ];
  return { key: KEY, workers: [], log: [{ ts: "2026-11-25T20:00:00.000Z", text: `ENTAPPS-492's commits were kept under tag ${TAG}.`, subtask: "ENTAPPS-492" }], loop: l };
}

/** Its twelve sub-tasks as Jira has them: none Done, 701 still In Progress. */
export const SUBS = [
  { key: "ENTAPPS-701", title: "A deal takes a fourth file", status: "In Progress", open: true, criteria: [] },
  { key: "ENTAPPS-843", title: "Survives a restart", status: "In Progress", open: true, criteria: [] },
  { key: "ENTAPPS-492", title: "The official text, checked", status: "To Do", open: true, criteria: [] },
  { key: "ENTAPPS-839", title: "Stages 3 and 4 read plainly", status: "To Do", open: true, criteria: [] },
  ...NEVER.map((key) => ({ key, title: `Sub-task ${key.slice(8)}`, status: "To Do", open: true, criteria: [] })),
];

const step = (id: string, subtasks: string[], o: Partial<PlanStep> = {}): PlanStep =>
  ({ id, title: `Change set ${id}`, subtask: subtasks[0], ...(subtasks.length > 1 ? { subtasks, why: "one part, one test file" } : {}), changes: [`src/${id.toLowerCase()}.ts`], depends_on: [], criteria: [`npm test: ${id}`], do_not_touch: [], size: { est: "S", loc: 200 }, ...o });

/** The plan as §6.2 says it comes out: 843 alone and first, 492's change set from its tag, 701 in none, the other nine grouped. */
export const GOOD_STEPS = (): PlanStep[] => [
  step("S1", ["ENTAPPS-843"], { title: "Survives a restart" }),
  step("S2", ["ENTAPPS-492", "ENTAPPS-840"], { title: "The official text, checked and current" }),
  step("S3", ["ENTAPPS-839", "ENTAPPS-841"], { title: "Stages 3 and 4 read plainly", depends_on: ["S2"] }),
  step("S4", ["ENTAPPS-842", "ENTAPPS-537", "ENTAPPS-516"]),
  step("S5", ["ENTAPPS-844", "ENTAPPS-570", "ENTAPPS-493"], { depends_on: ["S4"] }),
];
export const draft = (steps: PlanStep[] = GOOD_STEPS()) => ({ summary: "536 from the loop", steps, design: { parts: [], links: [], machines: [] } });
