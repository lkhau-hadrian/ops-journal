import path from "node:path";
import { NextResponse } from "next/server";
import { browseUrl } from "@/lib/jira";
import { readPrs } from "@/lib/prs";
import { boards } from "@v2/lib/flow";
export const dynamic = "force-dynamic";

// GET → every PR the work has open, and the ones merged or closed this week, each with its
// ticket and who it waits on (lib/prs.ts), and where that ticket lives: its page in the app
// when a department's board has it, else Jira. The page re-reads this; gh refreshes behind it.
export async function GET() {
  const r = readPrs(path.join(process.cwd(), ".."));
  const board = await boards().catch(() => []);
  const dept = new Map(board.map((t) => [t.key, t.dept]));
  const prs = r.prs.map((p) => ({ ...p, href: !p.ticket ? null
    : p.ticket.startsWith("gh#") ? `https://github.com/${p.repo}/issues/${p.ticket.slice(3)}`
    : dept.has(p.ticket) ? `/t/${dept.get(p.ticket)}/${p.ticket}` : browseUrl(p.ticket) }));
  return NextResponse.json({ ...r, prs }, { headers: { "Cache-Control": "no-store" } });
}
