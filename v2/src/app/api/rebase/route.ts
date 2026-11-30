import { NextResponse } from "next/server";
import { answerRebase } from "@/lib/follow-git";
import { notLocal } from "@v2/lib/local-only";
export const dynamic = "force-dynamic";

// POST { key, subtask, to, action: "push" | "leave" } → Lannon's click on a "behind main" row (gh#415).
// push puts the clean rebase on its PR, only if it's still the one the row showed and neither the
// worktree nor GitHub's branch moved since; leave keeps the PR as it is until main moves again.
export async function POST(req: Request) {
  const no = notLocal(req);
  if (no) return NextResponse.json({ error: no }, { status: 403 });
  if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) return NextResponse.json({ error: "send application/json" }, { status: 415 });
  if (process.env.OPS_PREVIEW === "1") return NextResponse.json({ error: "Preview: actions are off" }, { status: 403 });
  const b = (await req.json().catch(() => null)) as { key?: string; subtask?: string; to?: string; action?: string } | null;
  if (typeof b?.key !== "string" || typeof b.subtask !== "string" || typeof b.to !== "string" || !/^[0-9a-f]{7,40}$/.test(b.to) || (b.action !== "push" && b.action !== "leave")) return NextResponse.json({ error: "bad request" }, { status: 400 });
  const r = answerRebase(b.key, b.subtask, b.to, b.action);
  return r.ok ? NextResponse.json(r) : NextResponse.json({ error: r.error }, { status: r.status });
}
