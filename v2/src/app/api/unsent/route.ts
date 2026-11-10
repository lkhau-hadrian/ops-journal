import { execFileSync } from "node:child_process";
import { NextResponse } from "next/server";
import { SUBMIT, SUBMIT_ALT, paneScreen, promptLine, wezPanes } from "@/lib/surface";
import { dismissUnsent, readUnsent } from "@/lib/unsent";
import { logEvent, now } from "@/lib/store";
export const dynamic = "force-dynamic";

// POST { id, action: "send" | "dismiss" } → an unsent line's inbox buttons. send submits what's
// sitting in that window's input box, only if it's still exactly that text (never a keystroke
// into a box that now holds something else), then reads the box back. dismiss stops showing it.
export async function POST(req: Request) {
  if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) return NextResponse.json({ error: "send application/json" }, { status: 415 });
  if (process.env.OPS_PREVIEW === "1") return NextResponse.json({ error: "Preview: actions are off" }, { status: 403 });
  const b = (await req.json().catch(() => null)) as { id?: string; action?: string } | null;
  const u = readUnsent().find((x) => x.id === b?.id && !x.dismissed);
  if (!u) return NextResponse.json({ error: "it's no longer sitting there" }, { status: 404 });
  if (b?.action === "dismiss") { dismissUnsent(u.id); return NextResponse.json({ ok: true }); }
  if (b?.action !== "send") return NextResponse.json({ error: "send or dismiss" }, { status: 400 });
  const p = (wezPanes() ?? []).find((x) => x.surface === u.surface);
  if (!p) return NextResponse.json({ error: "its window is closed" }, { status: 409 });
  if (promptLine(paneScreen(u.surface, 30)) !== u.text) return NextResponse.json({ error: "its input box holds something else now; open the window and look" }, { status: 409 });
  let left: string | null = u.text;
  for (const key of [SUBMIT, SUBMIT_ALT]) {
    execFileSync("/Applications/WezTerm.app/Contents/MacOS/wezterm", ["cli", "--no-auto-start", "send-text", "--pane-id", String(p.pane), "--no-paste", key], { timeout: 4000, stdio: "ignore" });
    await new Promise((f) => setTimeout(f, 600));
    left = promptLine(paneScreen(u.surface, 30));
    if (left !== u.text) break;
  }
  logEvent({ ts: now(), type: "session.message", data: { unsent: u.id, surface: u.surface, sent: left !== u.text } });
  if (left === u.text) return NextResponse.json({ error: "still sitting there after Enter; the window may be busy with a dialog" }, { status: 409 });
  dismissUnsent(u.id);
  return NextResponse.json({ ok: true, sent: true });
}
