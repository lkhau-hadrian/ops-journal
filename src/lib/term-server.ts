// term-server — the app's live terminal (gh#152). A WebSocket server in the app's own process,
// on 127.0.0.1 only, that shows one seat's tmux session in the browser: node-pty runs
// `tmux attach` for that session and the socket carries its bytes both ways. It never starts a
// shell and never runs anything it's sent: the only process is the attach, and what the browser
// sends is typed into it.
//
// A connection is let in only when all of these hold, checked before the upgrade is accepted:
//   - it comes from this machine (127.0.0.1 / ::1) and names this server by a loopback Host;
//   - its Origin is a page on this machine (localhost, 127.0.0.1), so no other site can open one;
//   - it carries this boot's token (as a WebSocket subprotocol, never in the URL);
//   - the seat it asks for resolves, by Mission Control's record (term-target.ts), to a mc-*
//     session whose own labels name that seat. The browser names a ticket and a segment, never
//     a session.
// One view at a time (one Mission Control open): a second tab is told the terminal is open
// elsewhere and can take it; the same tab reconnecting or switching seats just replaces itself.
// Closing a view, or the app stopping, ends the attach only: the tmux session runs on.
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { WebSocketServer, type WebSocket } from "ws";
import { attachArgv, cleanEnv, isMcName } from "./tmux.ts";
import type { Target } from "./term-target.ts";

/** The part of a pty the bridge uses: node-pty's, or a stand-in in tests. */
export type Pty = { onData: (f: (d: Buffer | string) => void) => void; onExit: (f: (e: { exitCode: number }) => void) => void; write: (d: string) => void; resize: (c: number, r: number) => void; kill: () => void; pause?: () => void; resume?: () => void };
export type Spawn = (argv: string[], o: { cols: number; rows: number; env: NodeJS.ProcessEnv; cwd: string }) => Pty;

export type TermServerOpts = {
  /** The seat's terminal, from Mission Control's records: called for every connection. */
  resolve: (ticket: string, segment: string) => Target;
  /** Whether a session is still there, to tell "detached" from "ended" when an attach exits. */
  alive: (name: string) => boolean;
  spawn?: Spawn;
  port?: number;
  token?: string;
  log?: (line: string) => void;
};
export type TermServer = { port: number; token: string; close: () => Promise<void>; views: () => { view: string; name: string }[] };

/** Close codes the pane reads. 4000 ended, 4001 another tab took it, 4002 open in another tab, 4003 it detached (reconnect). */
export const CLOSE = { ended: 4000, taken: 4001, busy: 4002, detached: 4003, shutdown: 4004 } as const;
export const PROTOCOL = "mc-term";

const LOOPBACK_HOST = /^(localhost|127\.0\.0\.1|\[::1\])$/;
const LOOPBACK_ADDR = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const TICKET = /^\d{1,6}$/, SEGMENT = /^s_[a-z0-9]{1,24}$/, VIEW = /^[a-z0-9]{8,40}$/;
const MAX_IN = 64 * 1024; // one message from the browser: a big paste, not a file
const HIGH_WATER = 4 << 20; // output queued for a slow browser before the attach is paused

const hostOf = (h: string | undefined) => { try { return new URL(`http://${h ?? ""}`).hostname; } catch { return ""; } };
const originOk = (o: string | undefined) => { try { const u = new URL(o ?? ""); return (u.protocol === "http:" || u.protocol === "https:") && LOOPBACK_HOST.test(u.hostname); } catch { return false; } };
const same = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** The token a connection offers: the subprotocol after mc-term. */
export function offeredToken(header: string | undefined): string | null {
  const p = (header ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  return p[0] === PROTOCOL && p.length === 2 ? p[1] : null;
}

/**
 * Why a connection is refused, or null to let it in. Pure: the checks the upgrade runs, in order,
 * so each is tested on its own.
 */
export function refusal(req: { remote: string | undefined; host: string | undefined; origin: string | undefined; protocol: string | undefined; url: string | undefined }, token: string, port: number):
  { status: number; why: string } | null {
  if (!LOOPBACK_ADDR.has(req.remote ?? "")) return { status: 403, why: "not from this machine" };
  const host = hostOf(req.host);
  if (!LOOPBACK_HOST.test(host) || !(req.host ?? "").endsWith(`:${port}`)) return { status: 403, why: "not addressed to this server" };
  if (!originOk(req.origin)) return { status: 403, why: "not from a Mission Control page" };
  const t = offeredToken(req.protocol);
  if (!t || !same(t, token)) return { status: 401, why: "no token, or not this boot's" };
  const q = new URL(req.url ?? "/", "http://x").searchParams;
  if (!TICKET.test(q.get("ticket") ?? "") || !SEGMENT.test(q.get("segment") ?? "")) return { status: 400, why: "which seat?" };
  if (!VIEW.test(q.get("view") ?? "")) return { status: 400, why: "which tab?" };
  return null;
}

/** node-pty's spawn-helper ships without its execute bit (npm 11 holds back its install script): put it back once. */
export function fixSpawnHelper(require = createRequire(path.join(process.cwd(), "package.json"))) {
  let dir: string;
  try { dir = path.dirname(require.resolve("node-pty/package.json")); } catch { return; }
  for (const f of [path.join(dir, "prebuilds", `${process.platform}-${process.arch}`, "spawn-helper"), path.join(dir, "build", "Release", "spawn-helper")]) {
    try { const st = fs.statSync(f); if (!(st.mode & 0o111)) fs.chmodSync(f, st.mode | 0o755); } catch { /* not this layout */ }
  }
}

/** node-pty, loaded when the first terminal opens. */
async function ptySpawn(): Promise<Spawn> {
  fixSpawnHelper();
  const pty = await import("node-pty");
  return (argv, o) => pty.spawn(argv[0], argv.slice(1), { name: "xterm-256color", cols: o.cols, rows: o.rows, cwd: o.cwd, env: o.env as Record<string, string>, encoding: null } as Parameters<typeof pty.spawn>[2]) as unknown as Pty;
}

export async function startTermServer(o: TermServerOpts): Promise<TermServer> {
  const token = o.token ?? crypto.randomBytes(32).toString("hex");
  const log = o.log ?? ((l) => console.log(`[term] ${l}`));
  let spawn = o.spawn ?? null;
  const http_ = http.createServer((_q, r) => { r.writeHead(426, { "Content-Type": "text/plain" }); r.end("Mission Control's terminal: WebSocket only\n"); });
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_IN, perMessageDeflate: false, handleProtocols: () => PROTOCOL });
  // The one attached view: its tab, its socket, its attach.
  let owner: { view: string; ws: WebSocket; name: string; pty: Pty | null } | null = null;
  const live = new Set<{ ws: WebSocket; pty: Pty | null }>();

  await new Promise<void>((ok, fail) => { http_.once("error", fail); http_.listen(o.port ?? 0, "127.0.0.1", () => ok()); });
  const port = (http_.address() as AddressInfo).port;

  http_.on("upgrade", (req, socket, head) => {
    const deny = (status: number, why: string) => {
      log(`refused (${status}): ${why}`);
      socket.end(`HTTP/1.1 ${status} ${http.STATUS_CODES[status]}\r\nConnection: close\r\nContent-Type: text/plain\r\n\r\n${why}\n`);
    };
    const no = refusal({ remote: req.socket.remoteAddress, host: req.headers.host, origin: req.headers.origin, protocol: req.headers["sec-websocket-protocol"], url: req.url }, token, port);
    if (no) return deny(no.status, no.why);
    const q = new URL(req.url ?? "/", "http://x").searchParams;
    const ticket = q.get("ticket")!, segment = q.get("segment")!, view = q.get("view")!, take = q.get("take") === "1";
    const t = o.resolve(ticket, segment);
    if (t.kind !== "tmux") return deny(t.kind === "none" ? 404 : 409, t.kind === "mismatch" ? `that isn't this seat's session: ${t.why}` : t.kind === "ended" ? "its terminal has ended" : t.kind === "wezterm" ? "it runs in a WezTerm window" : t.why);
    if (!isMcName(t.name) || t.ticketId !== ticket) return deny(409, "not a Mission Control session");
    const cols = Math.min(500, Math.max(20, Number(q.get("cols")) || 120)), rows = Math.min(200, Math.max(5, Number(q.get("rows")) || 40));
    wss.handleUpgrade(req, socket, head, (ws) => { void attach(ws, t, view, take, cols, rows); });
  });

  const control = (ws: WebSocket, m: Record<string, unknown>) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m)); };

  async function attach(ws: WebSocket, t: Extract<Target, { kind: "tmux" }>, view: string, take: boolean, cols: number, rows: number) {
    // One view: another tab's is told it's taken, unless this one only asked and didn't take.
    if (owner && owner.view !== view && owner.ws.readyState === owner.ws.OPEN) {
      if (!take) { control(ws, { t: "busy" }); ws.close(CLOSE.busy, "open in another tab"); return; }
      const was = owner; owner = null;
      control(was.ws, { t: "taken" }); was.ws.close(CLOSE.taken, "taken by another tab");
    } else if (owner) {
      const was = owner; owner = null;
      was.ws.close(1000, "replaced"); // this tab again: a reload, a reconnect, another seat
    }
    const me = { ws, pty: null as Pty | null };
    live.add(me);
    owner = { view, ws, name: t.name, pty: null };
    control(ws, { t: "hello", name: t.name, ticket: t.ticketId, segment: t.segmentId, cwd: t.cwd, title: t.title });
    let pty: Pty;
    try {
      spawn ??= await ptySpawn();
      pty = spawn(attachArgv(t.name), { cols, rows, cwd: process.env.HOME ?? "/", env: cleanEnv({ TERM: "xterm-256color" }) });
    } catch (e) {
      log(`attach to ${t.name} failed: ${(e as Error).message}`);
      control(ws, { t: "error", why: "couldn't start the terminal" }); ws.close(1011, "attach failed"); live.delete(me); if (owner?.ws === ws) owner = null; return;
    }
    if (ws.readyState !== ws.OPEN) { pty.kill(); live.delete(me); return; } // replaced while starting
    me.pty = pty; if (owner?.ws === ws) owner.pty = pty;
    log(`attached ${t.name} (view ${view.slice(0, 6)})`);
    let paused = false;
    pty.onData((d) => {
      if (ws.readyState !== ws.OPEN) return;
      ws.send(typeof d === "string" ? Buffer.from(d, "utf8") : d, { binary: true });
      if (!paused && ws.bufferedAmount > HIGH_WATER && pty.pause) { paused = true; pty.pause(); }
    });
    const drain = setInterval(() => { if (paused && ws.bufferedAmount < HIGH_WATER / 4) { paused = false; pty.resume?.(); } }, 100);
    let exited = false;
    pty.onExit(() => {
      exited = true; clearInterval(drain);
      // The attach ended by itself: the session ended, or tmux let this view go.
      const gone = !o.alive(t.name);
      log(`${t.name} ${gone ? "ended" : "detached"}`);
      if (ws.readyState === ws.OPEN) { control(ws, { t: gone ? "ended" : "detached" }); ws.close(gone ? CLOSE.ended : CLOSE.detached, gone ? "the session ended" : "detached"); }
    });
    ws.on("message", (raw, binary) => {
      if (binary) return;
      let m: { t?: string; d?: unknown; c?: unknown; r?: unknown };
      try { m = JSON.parse(String(raw)); } catch { return; }
      if (m.t === "in" && typeof m.d === "string") pty.write(m.d);
      else if (m.t === "size" && Number.isInteger(m.c) && Number.isInteger(m.r)) pty.resize(Math.min(500, Math.max(20, m.c as number)), Math.min(200, Math.max(5, m.r as number)));
    });
    // A view that stops answering (a sleeping laptop, a dead tab) is let go.
    let alive = true;
    ws.on("pong", () => { alive = true; });
    const ping = setInterval(() => { if (!alive) { ws.terminate(); return; } alive = false; ws.ping(); }, 20_000);
    ws.on("close", () => {
      clearInterval(ping); clearInterval(drain);
      live.delete(me);
      if (owner?.ws === ws) owner = null;
      if (!exited) pty.kill(); // the attach only: tmux keeps the session
    });
  }

  return {
    port, token,
    views: () => (owner ? [{ view: owner.view, name: owner.name }] : []),
    close: async () => {
      for (const v of live) { try { v.ws.close(CLOSE.shutdown, "Mission Control is restarting"); } catch { /* gone */ } v.pty?.kill(); }
      live.clear(); owner = null;
      await new Promise<void>((ok) => { wss.close(() => ok()); });
      await new Promise<void>((ok) => { http_.close(() => ok()); http_.closeAllConnections?.(); });
    },
  };
}
