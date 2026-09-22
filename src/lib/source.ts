// Where a ticket came from: the GitHub issue or Jira task it was pulled from,
// or nothing. Client-safe (pure). The alias is the join key ingestion wrote
// (gh#734, PROJ-123); the URL is the one it stored in resources.
import type { Ticket } from "./types.ts";

export type SourceLink = { kind: "github" | "jira"; label: string; url: string };

export function sourceLink(t: Ticket): SourceLink | null {
  const gh = t.aliases.find((a) => /^gh#\d+$/i.test(a));
  const ghUrl = t.context.resources.find((r) => /github\.com\/[^/]+\/[^/]+\/issues\/\d+/.test(r));
  if (gh && ghUrl) {
    const m = ghUrl.match(/github\.com\/([^/]+)\/([^/]+)\/issues\/(\d+)/)!;
    return { kind: "github", label: `${m[2]}#${m[3]}`, url: ghUrl };
  }
  const jira = t.aliases.find((a) => /^[A-Z][A-Z0-9]+-\d+$/.test(a));
  const jiraUrl = jira && t.context.resources.find((r) => new RegExp(`^https?://[^/]+/browse/${jira}(?:[?#]|$)`).test(r));
  if (jira && jiraUrl) return { kind: "jira", label: jira, url: jiraUrl };
  return null;
}
