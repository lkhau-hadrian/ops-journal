import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { loopOf } from "@/lib/build-loop";
import { readCrew } from "@/lib/crew";
import { browseUrl } from "@/lib/jira";
import { readHistory, readPrs } from "@/lib/prs";
import { scoreOf } from "@/lib/scoreboard";
import { OPS_HOME } from "@/lib/store";
import { boards } from "@v2/lib/flow";
export const dynamic = "force-dynamic";

// GET → every PR the work has open, and the ones merged or closed this week, each with its
// ticket and who it waits on (lib/prs.ts), and where that ticket lives: its page in the app
// when a department's board has it, else Jira. The page re-reads this; gh refreshes behind it.
// Plus the scoreboard (lib/scoreboard.ts): one per ticket whose build loop has opened a PR,
// most recent first. A PR Mission Control merged on Lannon's approved label says so (auto).
export async function GET() {
  const r = readPrs(path.join(process.cwd(), ".."));
  const board = await boards().catch(() => []);
  const dept = new Map(board.map((t) => [t.key, t.dept]));
  const hrefOf = (key: string) => dept.has(key) ? `/t/${dept.get(key)}/${key}` : browseUrl(key);
  const prs = r.prs.map((p) => ({ ...p, href: !p.ticket ? null
    : p.ticket.startsWith("gh#") ? `https://github.com/${p.repo}/issues/${p.ticket.slice(3)}`
    : hrefOf(p.ticket) }));
  const dir = path.join(OPS_HOME, "crew");
  const loops = (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".json")) : []).map((f) => { const c = readCrew(f.replace(/\.json$/, "")); return { c, l: loopOf(c) }; });
  // Every merge Mission Control made on Lannon's approved label (#79), from the item's own record.
  const auto = new Map(loops.flatMap(({ l }) => l.items.flatMap((i) => (i.github ?? []).filter((g) => g.kind === "merged" && i.pr).map((g) => [i.pr!.url, { at: g.at, sha: g.sha ?? "", item: i.key }] as const))));
  for (const p of prs) { const a = auto.get(p.url); if (a) Object.assign(p, { auto: a }); }
  const scores = loops.flatMap(({ c, l }) => {
    if (!l.items.some((i) => i.pr)) return [];
    const last = l.items.reduce((a, i) => (i.updated > a ? i.updated : a), "");
    return [{ ...scoreOf(c.key, l, c.log, (url) => readHistory(url)), href: hrefOf(c.key), last }];
  }).sort((a, b) => b.last.localeCompare(a.last));
  return NextResponse.json({ ...r, prs, scores }, { headers: { "Cache-Control": "no-store" } });
}
