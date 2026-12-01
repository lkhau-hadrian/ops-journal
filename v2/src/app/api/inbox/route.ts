import { NextResponse } from "next/server";
import { boards } from "@v2/lib/flow";
import { readInbox } from "@v2/lib/inbox";
import { subtasksOf } from "@v2/lib/subtasks";
import { kept } from "@v2/lib/shared";
export const dynamic = "force-dynamic";

// GET → everything that needs Lannon, ranked, each with its actions.
export async function GET() {
  // The board and the sub-tasks as the floor keeps them: the last answer at once, refreshed behind it (they were live Jira reads on every poll, 18–28 s).
  const board = await kept("inbox:boards", 60_000, () => boards());
  const dept = new Map(board.map((t) => [t.key, t.dept]));
  const title = new Map(board.map((t) => [t.key, t.title]));
  const open = board.filter((t) => !t.done).map((t) => t.key);
  const subs = await kept(`inbox:subs:${open.length}`, 60_000, () => subtasksOf(open));
  const subTitle = new Map([...subs.values()].flat().map((x) => [x.key, x.title]));
  return NextResponse.json({ at: new Date().toISOString(), items: readInbox((k) => dept.get(k) ?? null, Date.now(), (k) => title.get(k) ?? null, (k) => subTitle.get(k) ?? null) }, { headers: { "Cache-Control": "no-store" } });
}
