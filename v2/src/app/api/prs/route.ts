import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { loopOf } from "@/lib/build-loop";
import { readCrew } from "@/lib/crew";
import { browseUrl } from "@/lib/jira";
import { deptOfPr, GROUP_NAME } from "@/lib/pr-groups";
import { cachedHistory, peekPrs, readHistory, readPrs } from "@/lib/prs";
import { scoreOf } from "@/lib/scoreboard";
import { OPS_HOME } from "@/lib/store";
import { MC, deptName, deptColor } from "@v2/lib/depts";
import { liveDepts } from "@v2/lib/depts-live";
import { boards } from "@v2/lib/flow";
import { deptsOfTickets } from "@v2/lib/pr-depts";
export const dynamic = "force-dynamic";

// GET → every PR the work has open, and the ones merged in the last 30 days, each with its
// ticket and who it waits on (lib/prs.ts), and where that ticket lives: its page in the app
// when a department's board has it, else Jira. The page re-reads this; gh refreshes behind it.
// Plus the scoreboard (lib/scoreboard.ts): one per ticket whose build loop has opened a PR,
// most recent first. A PR Mission Control merged on Lannon's approved label says so (auto).
// Each PR carries its department (#77): its ticket's (pr-depts.ts), else "No department",
// or "No ticket" when it names none; `depts` is the page's heading order, with names and colours.
// ?cached=1 (gh#300): the last answer as it is, with each PR's history this process already has, starting no gh read. The heartbeat reads it.
export async function GET(req: Request) {
  if (new URL(req.url).searchParams.get("cached") === "1") {
    const c = peekPrs(), histories = Object.fromEntries(c.prs.flatMap((p) => { const h = cachedHistory(p.url); return h ? [[p.url, h]] : []; }));
    return NextResponse.json({ ...c, histories, cached: true }, { headers: { "Cache-Control": "no-store" } });
  }
  const r = readPrs(path.join(process.cwd(), ".."));
  const [board, live] = await Promise.all([boards().catch(() => []), liveDepts().catch(() => [])]);
  const dept = new Map(board.map((t) => [t.key, t.dept]));
  const hrefOf = (key: string) => dept.has(key) ? `/t/${dept.get(key)}/${key}` : browseUrl(key);
  const ofTicket = await deptsOfTickets(r.prs.map((p) => p.ticket).filter((k): k is string => !!k), dept).catch(() => new Map<string, string | null>());
  const order = [...live.map((d) => d.id), MC.id];
  const used = new Set(r.prs.map((p) => deptOfPr(p, ofTicket)));
  const depts = [...order, ...[...used].filter((d) => !order.includes(d))].filter((d) => used.has(d))
    .map((id) => ({ id, name: GROUP_NAME[id] ?? deptName(id), color: GROUP_NAME[id] ? null : deptColor(id) }));
  const prs = r.prs.map((p) => ({ ...p, dept: deptOfPr(p, ofTicket), href: !p.ticket ? null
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
  return NextResponse.json({ ...r, prs, depts, scores }, { headers: { "Cache-Control": "no-store" } });
}
