import Link from "next/link";
import { deptOfKey, titleOfPlan } from "@/lib/approvals";
import { openIssues } from "@/lib/gh-issues";
import { issueOf, planKeyOf } from "@/lib/plan";
import { readKickoffFile, readPlanFile } from "@/lib/plan-store";
import { readNorthStarFile } from "@/lib/northstar-store";
import { readRoadmapFile } from "@/lib/roadmap-store";
import { MC, deptById } from "@v2/lib/depts";
import { PmWorkshop } from "./roadmap-gantt";
import { Workshop } from "./workshop";

/** A key from a path: a Jira key, or an issue's gh#404 (sent as gh%23404). */
export function keyOfParam(raw: string): string {
  let k = raw;
  try { k = decodeURIComponent(raw); } catch { /* as sent */ }
  return planKeyOf(k);
}

/** Whether a key has a page with no board: a plan, or an epic's roadmap or north star. */
export const hasKeyPage = (key: string) => !!(readPlanFile(key) || readRoadmapFile(key) || readNorthStarFile(key));

// Any key the Workshop knows, with no board lookup (gh#404): its plan's Workshop full page (a sub-task's,
// an issue's), or an epic's roadmap and north star. The link Lannon is sent, and the ticket page's fallback.
export function KeyWorkshop({ keyRef }: { keyRef: string }) {
  const key = planKeyOf(keyRef), n = issueOf(key);
  const plan = readPlanFile(key);
  const issue = n !== null ? openIssues().issues.find((x) => x.number === n) : undefined;
  const title = titleOfPlan(key, { issueTitle: () => issue?.title ?? null }) ?? undefined;
  const dept = deptOfKey(key, title ?? null);
  const d = dept === MC.id ? MC : dept ? deptById(dept) : null;
  const color = d?.color ?? MC.color;
  const back = { href: "/approve", label: "Awaiting your approval" };
  if (plan) {
    const t = readKickoffFile(key)?.ticket;
    return (
      <div className="tc" style={{ "--dept": color } as React.CSSProperties}>
        <Workshop size="page" ticketKey={key} title={title} due={t?.due ?? null} color={color}
          head={{ back, facts: t?.url ? <a href={t.url} target="_blank" rel="noreferrer" className="wk-fact wk-link">Open in Jira ↗</a>
            : issue ? <a href={issue.url} target="_blank" rel="noreferrer" className="wk-fact wk-link">Open on GitHub ↗</a> : undefined }} />
      </div>
    );
  }
  return (
    <div className="tc" style={{ "--dept": color } as React.CSSProperties}>
      <header className="tc-head">
        <Link href={back.href} className="tc-back">← {back.label}</Link>
        <span className="tc-key">{n !== null ? `#${n}` : key}</span>
        <h1>{title ?? (n !== null ? `Issue #${n}` : key)}</h1>
      </header>
      <PmWorkshop size="page" epicKey={key} title={title} color={color} />
    </div>
  );
}
