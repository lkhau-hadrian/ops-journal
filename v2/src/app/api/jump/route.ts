import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { NextResponse } from "next/server";
import { PICKS, Refused, jumpById, pickJump, pickLabel, tellIo, type JumpPick } from "@/lib/jump";
import { notLocal } from "@v2/lib/local-only";
export const dynamic = "force-dynamic";

const OPS = path.join(process.cwd(), "..", "src", "cli", "ops.ts"); // this checkout's ops, never another's
// The app's own process isn't a seat: it runs as Lannon, from Needs you.
const env = () => ({ ...process.env, PATH: `${process.env.PATH}:/opt/homebrew/bin`, OPS_SEAT: "", OPS_WORKER: "", OPS_ROLE: "", OPS_CHAIN_SCOPE: "" });

/** The kick-off the jump was held from, as his Kick off runs it: it reads his pick and starts. Promisified, as the answer route does: Turbopack can't build a callback execFile on a path (gh#422). */
const run = promisify(execFile);
const kickoff = async (key: string, words: string): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; error: string }> => {
  try {
    const { stdout } = await run("node", ["--no-warnings", OPS, "kickoff", key, "--jump", "--by", "workshop", "--because", words], { env: env(), timeout: 120_000, maxBuffer: 16 << 20 });
    return { ok: true, body: JSON.parse(stdout) as Record<string, unknown> };
  } catch (e) {
    const x = e as { stderr?: string; message?: string };
    return { ok: false, error: String(x.stderr || x.message || "ops kickoff said nothing").trim().split("\n").pop()!.replace(/^ops: /, "").slice(-400) };
  }
};

// POST { id, pick: "side" | "pause" | "cancel" } → his button on a held jump's Needs you row (gh#422): the pick
// recorded with his click as his words; Cancel ends it, the other two run the kick-off it was held from.
export async function POST(req: Request) {
  const no = notLocal(req);
  if (no) return NextResponse.json({ error: no }, { status: 403 });
  if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) return NextResponse.json({ error: "send application/json" }, { status: 415 });
  if (process.env.OPS_PREVIEW === "1") return NextResponse.json({ error: "Preview: actions are off" }, { status: 403 });
  const b = (await req.json().catch(() => null)) as { id?: string; pick?: string } | null;
  if (!b?.id || !(PICKS as readonly string[]).includes(b.pick ?? "")) return NextResponse.json({ error: `send { id, pick: ${PICKS.join(" | ")} }` }, { status: 400 });
  try {
    const was = jumpById(b.id);
    if (!was) return NextResponse.json({ error: `no jump ${b.id}` }, { status: 404 });
    const j = pickJump(b.id, b.pick!, `Lannon pressed "${pickLabel(b.pick as JumpPick, was)}" on Needs you`, "Lannon, on Needs you", tellIo());
    if (j.state === "cancelled") return NextResponse.json({ ok: true, state: j.state, said: j.said });
    const r = await kickoff(j.key, j.pick!.words);
    if (!r.ok) return NextResponse.json({ error: `his pick is recorded, but the kick-off didn't start: ${r.error}` }, { status: 502 });
    const jump = r.body.jump as { said?: string; state?: string } | undefined;
    return NextResponse.json({ ok: true, state: jump?.state ?? "started", said: jump?.said ?? String(r.body.note ?? "") });
  } catch (e) {
    if (e instanceof Refused) return NextResponse.json({ error: e.message }, { status: 409 });
    throw e;
  }
}
