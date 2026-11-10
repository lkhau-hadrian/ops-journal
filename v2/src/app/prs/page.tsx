import { PrsBoard } from "@v2/components/prs-board";

// PRs in flight: every pull request the work has open, by who it waits on, and what merged this week.
export const dynamic = "force-dynamic";

export default function PrsPage() {
  return <PrsBoard />;
}
