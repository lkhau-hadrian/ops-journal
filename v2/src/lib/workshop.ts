// The Workshop's one read (gh#193 §6, docs/ticket-workshop.md): what /api/workshop/<KEY> returns
// for a planned ticket, in one answer: the plan and its boxes, what the check says of it now, the
// revisions it replaced, the Planner's open question, and each started step's loop in brief.
// Client-safe: types only.
import type { Ask } from "@/lib/ask";
import type { Box, Finding, Plan, StepId } from "@/lib/plan";

/** What the step inspector shows of a started step's loop (the Workspace tab's facts). */
export type StepFacts = { branch: string; worktree: string; state: string; started: string | null; pr: { number: number; url: string } | null; rounds: { verdict: string; at: string; notes: string }[] };
export type WorkshopData = {
  at: string;
  key: string;
  plan: Plan;
  states: Record<StepId, Box>;
  findings: Finding[];
  revisions: { revision: number; status: string; written: string }[];
  ask: Ask | null; // the Planner's open question
  steps: Record<StepId, StepFacts>;
};
