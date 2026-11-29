import { NextResponse } from "next/server";
import { addReport, buildReport } from "@/lib/report-on";
import { askClaudeAsync } from "@/lib/claude";
import { expandLive } from "@/lib/plan-live";
export const dynamic = "force-dynamic";

// "Report on…" (#126 d), the same as `ops report`:
//   POST { on, since? }   build the draft (Jira, gh, the docs, the model's lines) → its page, where it goes. No doc changes.
//   POST { add: <id>, ink? } Add: that draft into its docs: a department's or project's write-up (a new version), a person's under Meetings and notes
// Cancel is the client dropping the draft: nothing to undo.
export async function POST(req: Request) {
  if (process.env.OPS_PREVIEW === "1") return NextResponse.json({ error: "Preview: actions are off" }, { status: 403 });
  if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) return NextResponse.json({ error: "send application/json" }, { status: 415 });
  const b = (await req.json().catch(() => null)) as { on?: unknown; since?: unknown; add?: unknown; ink?: unknown } | null;
  if (!b) return NextResponse.json({ error: "send JSON" }, { status: 400 });
  try {
    if (typeof b.add === "string") return NextResponse.json({ ok: true, ...addReport(b.add, { ink: b.ink }) });
    if (typeof b.on !== "string" || !b.on.trim()) return NextResponse.json({ error: "report on what?" }, { status: 400 });
    const d = await buildReport(b.on.slice(0, 120), { since: typeof b.since === "string" && b.since ? b.since : undefined, ask: (p) => askClaudeAsync(p, 240000) });
    return NextResponse.json({ ok: true, id: d.id, title: d.title, since: d.since, html: expandLive(d.html), targets: d.targets, missing: d.missing, warnings: d.warnings, groups: d.groups, into: d.into ?? null });
  } catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 400 }); }
}
