import { NextResponse } from "next/server";
import { hiddenBranches, setHiddenBranches } from "@/lib/branches";
export const dynamic = "force-dynamic";

// GET → the departments hidden under the VP.
export async function GET() {
  return NextResponse.json({ hidden: hiddenBranches() }, { headers: { "Cache-Control": "no-store" } });
}

// POST { hidden: ["qm", "nexus"] } → hide exactly these (an empty list shows every branch).
export async function POST(req: Request) {
  if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) return NextResponse.json({ error: "send application/json" }, { status: 415 });
  const b = (await req.json().catch(() => null)) as { hidden?: unknown } | null;
  if (!Array.isArray(b?.hidden) || !b.hidden.every((x) => typeof x === "string")) return NextResponse.json({ error: "send { hidden: [department ids] }" }, { status: 400 });
  return NextResponse.json({ ok: true, hidden: setHiddenBranches(b.hidden as string[]) });
}
