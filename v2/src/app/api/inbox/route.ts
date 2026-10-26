import { NextResponse } from "next/server";
import { boards } from "@v2/lib/flow";
import { readInbox } from "@v2/lib/inbox";
import { subtasksOf } from "@v2/lib/subtasks";
export const dynamic = "force-dynamic";

// GET → everything that needs Lannon, ranked, each with its actions.
export async function GET() {
  const board = await boards();
  const dept = new Map(board.map((t) => [t.key, t.dept]));
  const title = new Map(board.map((t) => [t.key, t.title]));
  const subs = await subtasksOf(board.filter((t) => !t.done).map((t) => t.key));
  const subTitle = new Map([...subs.values()].flat().map((x) => [x.key, x.title]));
  return NextResponse.json({ at: new Date().toISOString(), items: readInbox((k) => dept.get(k) ?? null, Date.now(), (k) => title.get(k) ?? null, (k) => subTitle.get(k) ?? null) }, { headers: { "Cache-Control": "no-store" } });
}
