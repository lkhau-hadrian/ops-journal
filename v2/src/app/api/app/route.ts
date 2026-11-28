import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { aheadOf, appDir, cleanAppEnv, readUpdate } from "@/lib/app-release";
import { notLocal } from "@v2/lib/local-only";
export const dynamic = "force-dynamic";

const REPO = path.resolve(process.cwd(), "..");
const OPS = path.join(REPO, "src", "cli", "ops.ts");

// GET → which version is serving, whether main is ahead of it, and the last update's progress
// (gh#189). A dev server says mode "dev" and the header shows no chip.
export async function GET() {
  const release = process.env.MC_RELEASE ?? null, sha = process.env.MC_RELEASE_SHA ?? "";
  const main = release ? aheadOf(REPO, sha) : null;
  return NextResponse.json({ mode: release ? "release" : "dev", release, sha, head: main?.head ?? null, ahead: main?.ahead ?? 0, update: readUpdate() }, { headers: { "Cache-Control": "no-store" } });
}

// POST → the header's Update: `ops app update` in the background. It builds beside this
// version and swaps only if the build succeeds; GET follows its progress.
export async function POST(req: Request) {
  const no = notLocal(req);
  if (no) return NextResponse.json({ error: no }, { status: 403 });
  if (!process.env.MC_RELEASE) return NextResponse.json({ error: "this is a dev server: it reloads by itself" }, { status: 409 });
  const u = readUpdate();
  if (u && (u.state === "building" || u.state === "swapping")) return NextResponse.json({ ok: true, already: true, pid: u.pid, update: u });
  fs.mkdirSync(appDir(), { recursive: true });
  const logFd = fs.openSync(path.join(appDir(), "update.log"), "a");
  // Its own process group: it outlives this version, which stops a minute after the swap.
  const p = spawn(process.execPath, ["--no-warnings", OPS, "app", "update", "--from", "the header's Update"], { cwd: REPO, env: cleanAppEnv(process.env), detached: true, stdio: ["ignore", logFd, logFd] });
  p.unref();
  fs.closeSync(logFd);
  return NextResponse.json({ ok: true, pid: p.pid }, { status: 202 });
}
