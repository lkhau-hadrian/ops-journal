import { NextResponse } from "next/server";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
export const dynamic = "force-dynamic";

// Read aloud (Lannon, 3 Dec): the doc reader's voice. GET → whether Kokoro is up, and its voices;
// POST { text, voice, prio } → one piece as a WAV ("now": being waited for; "ahead": made in advance). The voice runs in its own process
// (scripts/tts-server.mjs) on 127.0.0.1, started here on first use; 503 means the reader
// falls back to the browser's own speech.
const PORT = Number(process.env.MC_TTS_PORT || 3019);
const URL_ = `http://127.0.0.1:${PORT}`;

/** The repo's scripts/tts-server.mjs: the app runs from the repo root, or under v2 in `next dev`. */
function script(): string | null {
  for (let d = process.cwd(), i = 0; i < 5; i++, d = path.dirname(d)) {
    const f = path.join(d, "scripts", "tts-server.mjs");
    if (fs.existsSync(f)) return f;
  }
  return null;
}

let spawned = 0; // when it was last started from here: one start at a time, whoever asks
const health = async (): Promise<{ ok: boolean; loading?: boolean; failed?: string | null; voices?: unknown[] } | null> => {
  try { const r = await fetch(`${URL_}/health`, { signal: AbortSignal.timeout(2000) }); return r.ok ? await r.json() : null; } catch { return null; }
};

/** Starts it if it isn't running; with `wait`, until its model is loaded. False if it can't be (no script, or the model failed). */
async function ensure(wait: boolean): Promise<boolean> {
  let h = await health();
  if (!h && Date.now() - spawned > 10_000) {
    const f = script();
    if (!f) return false;
    const log = path.join(process.env.OPS_HOME || path.join(os.homedir(), ".ops"), "tts", "server.log");
    fs.mkdirSync(path.dirname(log), { recursive: true });
    const out = fs.openSync(log, "a");
    spawn(process.execPath, ["--no-warnings", f], { cwd: path.dirname(path.dirname(f)), detached: true, stdio: ["ignore", out, out], env: { ...process.env, MC_TTS_PORT: String(PORT) } }).unref();
    fs.closeSync(out);
    spawned = Date.now();
  }
  // The first start downloads the model (about 90 MB) and loads it: up to two minutes.
  for (let i = 0; wait && i < 240 && !h?.ok && !h?.failed; i++) { await new Promise((r) => setTimeout(r, 500)); h = await health(); }
  return !!h?.ok;
}

export async function GET() {
  const h = await health();
  if (!h) void ensure(false); // warm it up while he picks a voice
  return NextResponse.json({ ok: !!h?.ok, starting: !h?.ok && !h?.failed, failed: h?.failed ?? null, voices: h?.voices ?? [] });
}

export async function POST(req: Request) {
  const { text, voice, prio } = (await req.json().catch(() => ({}))) as { text?: string; voice?: string; prio?: "now" | "ahead" };
  if (!text?.trim()) return NextResponse.json({ error: "nothing to say" }, { status: 400 });
  if (!(await ensure(true))) return NextResponse.json({ error: "the local voice isn't available" }, { status: 503 });
  try {
    const r = await fetch(`${URL_}/speak`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, voice, prio }), signal: AbortSignal.any([req.signal, AbortSignal.timeout(180_000)]) }); // the page stopped asking: so does the voice
    if (!r.ok) return NextResponse.json({ error: (await r.json().catch(() => ({}))).error ?? `voice said ${r.status}` }, { status: 502 });
    return new Response(await r.arrayBuffer(), { headers: { "Content-Type": "audio/wav", "Cache-Control": "private, max-age=86400" } });
  } catch (e) {
    return NextResponse.json({ error: String((e as Error).message ?? e) }, { status: 502 });
  }
}
