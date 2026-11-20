import { NextResponse } from "next/server";
import { standings, waitingAll } from "@/lib/docs";
import { deptName } from "@v2/lib/depts";
export const dynamic = "force-dynamic";

// GET → everything waiting across every running doc (#132): what each doc's owner said needs
// Lannon or is blocked on someone, as of their last report, and which docs haven't said.
export async function GET() {
  const items = waitingAll(), owed = standings().filter((s) => s.state !== "current");
  const names = Object.fromEntries([...new Set([...items.map((i) => i.dept), ...owed.map((o) => o.doc.split("/")[0])])].map((d) => [d, deptName(d)]));
  return NextResponse.json({ items, owed, names }, { headers: { "Cache-Control": "no-store" } });
}
