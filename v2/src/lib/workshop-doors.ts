// The doors into a Workshop from Mission Control's own map (gh#311). Pure, client-safe.
import { issueOf } from "../../../src/lib/plan.ts";

/** An issue card's plan door: Open the plan once there is one, else Kick off… on gh#N. */
export function issueDoor(s: { issue?: { number: number }; plan?: { key: string } }): { label: "Open the plan" | "Kick off…"; key: string } | null {
  if (!s.issue) return null;
  return s.plan ? { label: "Open the plan", key: s.plan.key } : { label: "Kick off…", key: `gh#${s.issue.number}` };
}

/** A task lead's Workshop tab in the slot (gh#353): its plan, else its kick-off (gh#N for an issue, the Jira key for a task lead); null for any other seat. */
export function leadDoor(s: { kind: string; title: string; issue?: { number: number }; plan?: { key: string } }): string | null {
  return s.plan?.key ?? issueDoor(s)?.key ?? (s.kind === "manager" ? s.title : null);
}

/** A project's PM's Workshop door: a Jira project's epic, or gh#N for a Mission Control epic (gh#317); null for "Issues with no epic" and any other seat. */
export function roadmapDoor(s: { kind: string; project?: { epic: string | null }; epic?: { number: number } }): string | null {
  return s.kind !== "project" ? null : s.project?.epic ?? (s.epic ? `gh#${s.epic.number}` : null);
}

/** The ops call behind the Workshop's kick-off: a Jira key's ops kickoff, an issue's Plan first (ops launch gh#N --plan). */
export function kickoffCall(key: string, o: { dry: boolean; words?: string; fromLoop?: boolean }): string[] {
  if (issueOf(key) !== null) return ["launch", key, "--plan", ...(o.dry ? ["--dry"] : [])];
  const because = o.dry ? "Lannon is looking at the kick-off in the Workshop" : `Lannon pressed Kick off${o.fromLoop ? " onto a plan" : ""} in the Workshop${o.words ? `: "${o.words}"` : ""}`;
  return ["kickoff", key, "--by", "workshop", "--because", because, ...(o.fromLoop && !o.dry ? ["--from-loop"] : []), ...(o.dry ? ["--dry"] : [])];
}
