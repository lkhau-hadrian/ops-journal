import { spawn } from "node:child_process";
import path from "node:path";
import { NextResponse } from "next/server";
import { issueOf, planKeyOf } from "@/lib/plan";
import { kickoffCall } from "@v2/lib/workshop-doors";
export const dynamic = "force-dynamic";

const OPS = path.join(process.cwd(), "..", "src", "cli", "ops.ts"); // this checkout's ops, never another's
const LIMIT_MS = 120_000;
type Ctx = { params: Promise<{ key: string }> };
const KEY = /^[A-Z][A-Z0-9]+-\d+$/;
const ok = (key: string) => KEY.test(key) || issueOf(key) !== null;
// The app's own process isn't a seat: it runs as Lannon, from the Workshop.
const env = () => ({ ...process.env, PATH: `${process.env.PATH}:/opt/homebrew/bin`, OPS_SEAT: "", OPS_WORKER: "", OPS_ROLE: "", OPS_CHAIN_SCOPE: "" });
const keyOf = async (ctx: Ctx) => { let k = (await ctx.params).key; try { k = decodeURIComponent(k); } catch { /* as sent */ } return planKeyOf(k); };
type Done = { ok: true; body: unknown } | { ok: false; error: string };

/** ops as a child (gh#320): its --progress lines go to `line` as they come; past the limit it's stopped, and the error names the sources still out. */
function runOps(args: string[], line: (l: string) => void = () => {}): Promise<Done> {
  return new Promise((resolve) => {
    const child = spawn("node", ["--no-warnings", OPS, ...args], { env: env() });
    let out = "", err = "", buf = "", timedOut = false;
    const sources = new Map<string, string>(), answered = new Set<string>();
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => {
      buf += d;
      for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
        const l = buf.slice(0, i); buf = buf.slice(i + 1);
        let j: { sources?: Record<string, string>; progress?: { source: string; late?: true } } | null = null;
        try { j = JSON.parse(l); } catch { /* not a progress line */ }
        if (j?.sources || j?.progress) {
          for (const [id, label] of Object.entries(j.sources ?? {})) sources.set(id, label);
          if (j.progress && !j.progress.late) answered.add(j.progress.source);
          line(l);
        } else err += `${l}\n`;
      }
    });
    const stop = setTimeout(() => { timedOut = true; child.kill("SIGTERM"); }, LIMIT_MS);
    child.on("close", (code) => {
      clearTimeout(stop);
      err += buf;
      const waiting = [...sources].filter(([id]) => !answered.has(id)).map(([, label]) => label);
      if (timedOut) return resolve({ ok: false, error: `Nothing came back in ${LIMIT_MS / 1000} s${waiting.length ? `: still waiting on ${waiting.join(", ")}` : ""}` });
      if (code === 0) { try { return resolve({ ok: true, body: JSON.parse(out) }); } catch { /* fall through */ } }
      const said = err.trim().split("\n").filter(Boolean).pop()?.replace(/^ops: /, "").slice(-400);
      resolve({ ok: false, error: said || `ops ${args[0]} stopped (exit ${code}) without saying why` });
    });
  });
}
const ops = async (args: string[]) => { const r = await runOps(args); return r.ok ? NextResponse.json(r.body) : NextResponse.json({ error: r.error }, { status: 502 }); };
/** ?progress=1: one JSON line per source as it answers, then { done } or { error }. */
const streamed = (args: string[]) => {
  const enc = new TextEncoder();
  return new Response(new ReadableStream({
    async start(c) {
      const r = await runOps(args, (l) => c.enqueue(enc.encode(`${l}\n`)));
      c.enqueue(enc.encode(`${JSON.stringify(r.ok ? { done: r.body } : { error: r.error })}\n`));
      c.close();
    },
  }), { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" } });
};

// GET → the kick-off payload as Kick off would send it now (gh#193 193-4): ops kickoff --dry, the same
// reader the PM's ops kickoff uses, so what he sees is what the Planner gets. Opens nothing.
// An issue's (gh#311) is Plan first's: ops launch gh#N --plan --dry, the brief its Planner opens with.
// Each source is timed (gh#320): ?progress=1 streams them as they answer, and a slow one is named, never an empty error.
export async function GET(req: Request, ctx: Ctx) {
  const key = await keyOf(ctx);
  if (!ok(key)) return NextResponse.json({ error: "bad ticket" }, { status: 400 });
  const args = [...kickoffCall(key, { dry: true }), ...(issueOf(key) === null ? ["--progress"] : [])];
  return new URL(req.url).searchParams.get("progress") === "1" ? streamed(args) : ops(args);
}

// POST { words?, fromLoop? } → Kick off: one Planner with the payload, or his words to the one already drawing. An issue's is Plan first, without words.
// fromLoop (gh#331): a ticket on the build loop, onto a plan; the loop keeps running while it's drawn.
// A preview (OPS_PREVIEW) never acts.
export async function POST(req: Request, ctx: Ctx) {
  if (process.env.OPS_PREVIEW === "1") return NextResponse.json({ error: "Preview: actions are off" }, { status: 403 });
  if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) return NextResponse.json({ error: "send application/json" }, { status: 415 });
  const key = await keyOf(ctx);
  if (!ok(key)) return NextResponse.json({ error: "bad ticket" }, { status: 400 });
  const b = (await req.json().catch(() => null)) as { words?: string; fromLoop?: boolean } | null;
  return ops([...kickoffCall(key, { dry: false, words: b?.words?.trim().slice(0, 600), fromLoop: b?.fromLoop === true }), ...(issueOf(key) === null ? ["--progress"] : [])]);
}
