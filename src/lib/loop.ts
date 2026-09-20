// Pure derivations, safe to import from client components (no node: imports).
import type { Flag, LoopStep, Ticket } from "./types.ts";

// Derived, never stored. The program-map pill.
export function loopStep(t: Ticket): LoopStep {
  if (t.status === "closed") return t.prs.some((p) => p.state === "merged") ? "merge" : "done";
  if (t.prs.some((p) => p.state === "open")) return "review";
  if (t.prs.some((p) => p.state === "merged")) return "merge";
  if (t.changelog.some((c) => c.kind === "commit")) return "commit";
  if (t.segments.some((s) => s.git_branch && !["main", "master", "HEAD"].includes(s.git_branch))) return t.segments.length ? "work" : "branch";
  if (t.segments.length > 0) return "work";
  return "ticket";
}
export function openFlags(t: Ticket): Flag[] {
  return t.flags.filter((f) => !f.resolved_by);
}
