import { NextResponse } from "next/server";
import { permit, type Answer } from "@/lib/permission";
import { answerD1 } from "@/lib/allow-list";
import { notLocal } from "@v2/lib/local-only";
export const dynamic = "force-dynamic";

// POST { id, answer: "once" | "always" | "no" } → a permission row's buttons (gh#417): that answer's
// keypress into that seat's window, only while it still shows the same prompt, read back after.
// POST { d1: <option index> } → Lannon's D1 answer: the allow-list for agents' own jobs, recorded.
export async function POST(req: Request) {
  const no = notLocal(req);
  if (no) return NextResponse.json({ error: no }, { status: 403 });
  if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) return NextResponse.json({ error: "send application/json" }, { status: 415 });
  if (process.env.OPS_PREVIEW === "1") return NextResponse.json({ error: "Preview: actions are off" }, { status: 403 });
  const b = (await req.json().catch(() => null)) as { id?: string; answer?: string; d1?: number } | null;
  if (typeof b?.d1 === "number") {
    const r = answerD1(b.d1);
    return r.ok ? NextResponse.json({ ok: true, entries: r.list.entries.length }) : NextResponse.json({ error: r.error }, { status: 409 });
  }
  if (!b?.id || !["once", "always", "no"].includes(b.answer ?? "")) return NextResponse.json({ error: "send { id, answer: once | always | no } or { d1 }" }, { status: 400 });
  const r = permit(b.id, b.answer as Answer);
  return r.ok ? NextResponse.json(r) : NextResponse.json({ error: r.error }, { status: r.status });
}
