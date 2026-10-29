import { NextResponse } from "next/server";
import { typeIntoWezPane, wezPanes } from "@/lib/surface";
import { closeUndelivered, readUndelivered, retried, settleUndelivered } from "@/lib/undelivered";
import { logEvent, now } from "@/lib/store";
export const dynamic = "force-dynamic";

// POST { id, action: "resend" | "dismiss" } → an undelivered message's inbox buttons.
// resend types it into its window again (the same receipt check): sent → off the inbox;
// still in the box → it stays, one more try counted. dismiss drops it. Local-only app.
export async function POST(req: Request) {
  if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) return NextResponse.json({ error: "send application/json" }, { status: 415 });
  if (process.env.OPS_PREVIEW === "1") return NextResponse.json({ error: "Preview: actions are off" }, { status: 403 });
  const b = (await req.json().catch(() => null)) as { id?: string; action?: string } | null;
  if (b?.action === "resend") settleUndelivered(); // one that arrived after all is never typed twice
  const u = readUndelivered().find((x) => x.id === b?.id && !x.sent && !x.dismissed);
  if (!u) return NextResponse.json({ error: "it's no longer waiting" }, { status: 404 });
  if (b?.action === "dismiss") { closeUndelivered(u.id, "dismissed"); return NextResponse.json({ ok: true }); }
  if (b?.action !== "resend") return NextResponse.json({ error: "resend or dismiss" }, { status: 400 });
  if (!(wezPanes() ?? []).some((p) => p.surface === u.surface)) return NextResponse.json({ error: `${u.seat}'s window is closed; open its chat and send it there` }, { status: 409 });
  const r = typeIntoWezPane(u.surface, u.text);
  logEvent({ ts: now(), type: "session.message", data: { resend: u.id, surface: u.surface, result: r } });
  if (r === "sent" || r === "queued") { closeUndelivered(u.id, "sent"); return NextResponse.json({ ok: true, sent: true, queued: r === "queued" }); }
  retried(u.id);
  return NextResponse.json({ error: r === "undelivered" ? "Still sitting in its input box. The window may be busy with a dialog; open it and look." : r === "closed" ? "its window is closed" : "WezTerm isn't running" }, { status: 409 });
}
