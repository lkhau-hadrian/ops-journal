// A check starts the app and screenshots it (gh#290): `ops agent shoot` runs the app from the check's
// worktree on a free port, opens the page at 1512 and 1920, light and dark, and keeps what the
// browser console and the app's own log said went wrong. That becomes the criterion's evidence
// (check-evidence.ts): a page that errors can't be passed. Server only (child_process, Playwright).
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { panicCause, panicLogs, serverErrors, type Evidence } from "./check-evidence.ts";

export const SIZES = [
  { w: 1512, h: 945, scheme: "light" },
  { w: 1512, h: 945, scheme: "dark" },
  { w: 1920, h: 1080, scheme: "light" },
  { w: 1920, h: 1080, scheme: "dark" },
] as const;
export type Shot = { url: string; status: number | null; shots: string[]; console: string[]; log: string };

const freePort = () => new Promise<number>((ok, no) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const p = (s.address() as net.AddressInfo).port; s.close(() => ok(p)); }).on("error", no); });

/** How a worktree's app starts when the check doesn't say: a Next app at its root, from its own packages. */
export function defaultStart(cwd: string): string | null {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(cwd, "package.json"), "utf8")) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    return pkg.dependencies?.next || pkg.devDependencies?.next ? "next dev --port {port}" : null;
  } catch { return null; }
}

/**
 * Starts `start` ({port} is a free port, also in PORT) in `cwd`, waits for `route` to answer, screenshots it
 * at each size into `out`, and stops the app. The console holds the browser's errors, the page's own,
 * a 4xx or 5xx on the page or a 5xx on anything it loads, then what a panic says caused it, then the app's log errors.
 */
export async function shoot(o: { cwd: string; start: string; route: string; out: string; name: string; sizes?: readonly (typeof SIZES)[number][]; waitMs?: number }): Promise<Shot> {
  const port = await freePort(), cmd = o.start.replaceAll("{port}", String(port));
  const at = o.route.startsWith("http") ? new URL(o.route) : null; // a full URL is retargeted to this app's port
  const url = new URL(at ? at.pathname + at.search : o.route, `http://localhost:${port}`).toString();
  fs.mkdirSync(o.out, { recursive: true });
  const bin = path.join(o.cwd, "node_modules", ".bin");
  const app = spawn("sh", ["-c", cmd], { cwd: o.cwd, detached: true, env: { ...process.env, PORT: String(port), PATH: `${bin}${path.delimiter}${process.env.PATH ?? ""}`, NODE_ENV: "development", OPS_PREVIEW: "1" } }); // a preview: it reads ~/.ops but never acts
  let log = "", exited: number | null = null;
  app.stdout.on("data", (d) => (log += d)); app.stderr.on("data", (d) => (log += d));
  app.on("exit", (c) => (exited = c ?? -1));
  const stop = () => { try { process.kill(-app.pid!, "SIGTERM"); } catch {} };
  const errors: string[] = [], shots: string[] = [];
  let status: number | null = null;
  try {
    // Up when anything answers on the port (a 500 is an answer: it's the page the check has to see).
    const until = Date.now() + (o.waitMs ?? 120_000);
    for (;;) {
      if (exited !== null) { errors.push(`the app stopped before it answered (exit ${exited}): ${cmd}`); break; }
      if (Date.now() > until) { errors.push(`the app didn't answer on ${url} within ${Math.round((o.waitMs ?? 120_000) / 1000)}s: ${cmd}`); break; }
      if (await fetch(url, { signal: AbortSignal.timeout(60_000) }).then(() => true, () => false)) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    if (!errors.length) {
      const { chromium } = await import("playwright");
      const browser = await chromium.launch();
      try {
        for (const s of o.sizes ?? SIZES) {
          const ctx = await browser.newContext({ viewport: { width: s.w, height: s.h }, colorScheme: s.scheme });
          const page = await ctx.newPage();
          // "Failed to load resource" repeats a response's status, which is counted below, and a missing favicon isn't the page.
          page.on("console", (m) => { if (m.type() === "error" && !/^Failed to load resource/.test(m.text())) errors.push(`browser: ${m.text()}`); });
          page.on("pageerror", (e) => errors.push(`page: ${e.message}`));
          page.on("response", (r) => { if (r.status() >= 500 && r.url() !== url) errors.push(`${r.request().method()} ${new URL(r.url()).pathname} → ${r.status()}`); });
          const res = await page.goto(url, { waitUntil: "load", timeout: 90_000 }).catch((e: Error) => { errors.push(`page: ${e.message.split("\n")[0]}`); return null; });
          status ??= res?.status() ?? null;
          if (res && res.status() >= 400) errors.push(`GET ${new URL(url).pathname} → ${res.status()}`);
          await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
          await page.waitForTimeout(800); // hydration errors land just after load
          const file = path.join(o.out, `${o.name}-${s.w}-${s.scheme}.png`);
          await page.screenshot({ path: file });
          shots.push(file);
          await ctx.close();
        }
      } finally { await browser.close(); }
    }
  } finally {
    stop();
    await new Promise((r) => setTimeout(r, 300));
    try { process.kill(-app.pid!, "SIGKILL"); } catch {}
  }
  const seen = new Set<string>();
  const panics = panicLogs(log).flatMap((f) => { try { return panicCause(fs.readFileSync(f, "utf8")); } catch { return []; } });
  const all = [...errors, ...panics.map((l) => `server: ${l}`), ...serverErrors(log).map((l) => `server: ${l}`)].filter((x) => !seen.has(x) && !!seen.add(x));
  return { url, status, shots, console: all, log };
}

/** A shot as a criterion's evidence. */
export const shotEvidence = (criterion: number, command: string, s: Shot): Evidence => ({
  criterion,
  command,
  url: new URL(s.url).pathname,
  ...(s.shots[0] ? { screenshot: s.shots[0], shots: s.shots.slice(1) } : {}),
  output: `${s.status === null ? "no page" : `GET ${new URL(s.url).pathname} → ${s.status}`}; ${s.shots.length} screenshot${s.shots.length === 1 ? "" : "s"}; ${s.console.length ? `${s.console.length} error${s.console.length === 1 ? "" : "s"} in the console` : "the console is clean"}`,
  ...(s.console.length ? { console: s.console } : {}),
});
