import { NextResponse } from "next/server";
import { readApprovals } from "@/lib/approvals";
import { MC_REPO, openIssues } from "@/lib/gh-issues";
import { readPrs } from "@/lib/prs";
export const dynamic = "force-dynamic";

// GET → Awaiting your approval (gh#404): every plan, roadmap and north star proposed, every must-ask open and
// every PR ready for his merge, newest first, and the count the nav shows. Read only; each row's Approve posts
// to its own route (/api/plan, /api/roadmap) with the revision it shows.
export async function GET() {
  const issues = openIssues().issues;
  const rows = readApprovals({ prs: readPrs(MC_REPO).prs, issueTitle: (n) => issues.find((i) => i.number === n)?.title ?? null });
  return NextResponse.json({ at: new Date().toISOString(), count: rows.length, rows }, { headers: { "Cache-Control": "no-store" } });
}
