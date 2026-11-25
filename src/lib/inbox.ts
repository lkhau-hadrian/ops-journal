// Inbox files for seats (Trailboss TE-25: "Never act on the wake message's text alone; the
// inbox file is the source of truth"). The heartbeat's long messages to a seat (loop and crew
// updates, review notes, nudges, report asks) are written to a file each, and the seat's
// window gets one short doorbell line. Typed whole, a long message could land half-typed and
// sit unsent in a busy box (90 of the last 200 receipts never confirmed, 29 Oct to 10 Nov);
// a file can't be lost that way, and what a seat was told is a file, not a transcript.
//
//   ~/.ops/inbox/<seat>/<timestamp>-<kind>.md   unread, front matter + the message
//   ~/.ops/inbox/<seat>/read/…                  read (moved there by `ops inbox`)
//
// Simpler than Trailboss's on purpose (issue #82, 10 Nov): no sequence numbers and no separate
// ack, the two that bred its bugs. `ops inbox` prints the unread ones and marks them read in
// one step; a key in each file's front matter (the fact it reports) makes the same fact one
// file however often it's posted; an unread file rings the doorbell again on a later beat.
// Post and read hold the seat's lock (lock.ts) only around the file moves. Server only.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic, writeJson } from "./atomic.ts";
import { withLock } from "./lock.ts";
import { OPS_HOME, listTickets, now } from "./store.ts";
import { SUBMIT, pressKeys, promptLine, screenOf } from "./surface.ts";
import { closeUndelivered, deliver, readUndelivered, went } from "./undelivered.ts";
import { expectLife } from "./life.ts";
import type { Segment } from "./types.ts";

export type InboxMsg = { name: string; kind: string; key: string; from: string; at: string; text: string };
/** What a heartbeat message is, so it can go to the inbox: its kind, the fact it reports, and its seat when the caller knows it (seatOf's name, or a loop seat's id). */
export type Msg = { kind: string; key: string; seat?: string | null; from?: string };
type Type = Parameters<typeof deliver>[0];

/** Read files older than this go: the inbox is a record of the work in flight, not an archive. */
const KEEP_READ_MS = 14 * 24 * 3600_000;
/** An unread inbox rings again after this long with nothing new (a beat or two). */
export const RING_AGAIN_MS = 20 * 60_000;
// The app's bundle has no dirname (#163 posts from it): `ops` on PATH there, which only a doorbell would name.
const OPS_BIN = import.meta.dirname ? path.join(import.meta.dirname, "../../bin/ops") : "ops";

const root = () => path.join(OPS_HOME, "inbox");
const safe = (s: string) => s.replace(/[^A-Za-z0-9._-]/g, "_");
export const seatDir = (seat: string) => path.join(root(), safe(seat));

/**
 * A seat's name, the same from either side: "ENTAPPS-221.builder" (a loop seat, seat:<KEY>:<role>),
 * "ENTAPPS-221.planner" (a big ticket's Planner, gh#174), "ENTAPPS-221.S2.builder" (one of its steps), "ENTAPPS-221.task-lead", "pm.ENTAPPS-292", "director.legal", "vp".
 */
export function seatOf(g: { seat?: string; role?: string; key?: string; scope?: string }): string | null {
  const m = g.seat?.match(/^seat:([^:]+):(builder|reviewer|planner)$/);
  if (m) return `${m[1].toUpperCase()}.${m[2]}`;
  const st = g.seat?.match(/^seat:([^:]+):(S[1-9]\d*):(builder|reviewer)$/); // a planned ticket's step seat (gh#174): ENTAPPS-221.S2.builder
  if (st) return `${st[1].toUpperCase()}.${st[2]}.${st[3]}`;
  if (g.role === "manager" && g.key) return `${g.key.toUpperCase()}.task-lead`;
  if (g.role === "vp") return "vp";
  if ((g.role === "pm" || g.role === "director") && g.scope) return `${g.role}.${g.scope}`;
  return null;
}
export const seatOfSegment = (g: Pick<Segment, "seat_id" | "role" | "jira_key" | "chain_scope">) =>
  seatOf({ seat: g.seat_id, role: g.role, key: g.jira_key, scope: g.chain_scope });
/** The seat a window's own `ops` runs as, from the launch env (OPS_SEAT, OPS_ROLE and its scope). */
export const seatFromEnv = (env: Partial<Record<string, string>> = process.env) =>
  seatOf({ seat: env.OPS_SEAT || undefined, role: env.OPS_ROLE || undefined, key: env.OPS_LAUNCH_JIRA || undefined, scope: env.OPS_CHAIN_SCOPE || undefined });

function parse(name: string, raw: string): InboxMsg {
  const m = raw.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  const head = Object.fromEntries((m?.[1] ?? "").split("\n").map((l) => [l.slice(0, l.indexOf(":")).trim(), l.slice(l.indexOf(":") + 1).trim()]));
  return { name, kind: head.kind ?? "", key: head.key ?? "", from: head.from ?? "", at: head.at ?? "", text: (m?.[2] ?? raw).trim() };
}
function list(dir: string): InboxMsg[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith(".md")).sort().flatMap((f) => { try { return [parse(f, fs.readFileSync(path.join(dir, f), "utf8"))]; } catch { return []; } });
}
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
/** A short stable key for a message whose fact is only its words (a question left for the task lead). */
export const keyOf = (text: string) => createHash("sha1").update(oneLine(text)).digest("hex").slice(0, 12);

/** The seat's unread messages, oldest first. */
export const unread = (seat: string) => list(seatDir(seat));

/**
 * Write one message to a seat's inbox. The same key as any message it holds, read or unread,
 * is that message: nothing new is written (fresh false), so a beat that posts again after a
 * failed save never tells a seat twice.
 */
export function post(seat: string, m: Msg & { text: string }, at = now()): { name: string; fresh: boolean } {
  const dir = seatDir(seat);
  fs.mkdirSync(dir, { recursive: true });
  return withLock(path.join(dir, ".inbox"), () => {
    const had = [...list(dir), ...list(path.join(dir, "read"))].find((x) => x.key === m.key);
    if (had) return { name: had.name, fresh: false };
    const stamp = at.replace(/[-:.]/g, "");
    let name = `${stamp}-${safe(m.kind)}.md`;
    for (let i = 2; fs.existsSync(path.join(dir, name)); i++) name = `${stamp}-${i}-${safe(m.kind)}.md`;
    writeFileAtomic(path.join(dir, name), `---\nkind: ${oneLine(m.kind)}\nkey: ${oneLine(m.key)}\nfrom: ${oneLine(m.from ?? "Mission Control's heartbeat, not Lannon")}\nat: ${at}\n---\n${m.text.trim()}\n`);
    return { name, fresh: true };
  });
}

/** `ops inbox`: the unread messages, and every one of them marked read in the same step. */
export function take(seat: string, at = Date.now()): InboxMsg[] {
  const dir = seatDir(seat), done = path.join(dir, "read");
  if (!fs.existsSync(dir)) return [];
  return withLock(path.join(dir, ".inbox"), () => {
    const got = list(dir);
    if (got.length) fs.mkdirSync(done, { recursive: true });
    for (const x of got) fs.renameSync(path.join(dir, x.name), path.join(done, x.name));
    for (const f of fs.existsSync(done) ? fs.readdirSync(done) : []) {
      try { if (at - fs.statSync(path.join(done, f)).mtimeMs > KEEP_READ_MS) fs.rmSync(path.join(done, f)); } catch {}
    }
    return got;
  });
}

/** How `ops inbox` prints them: a header line per message, then its words. */
export const render = (seat: string, msgs: InboxMsg[]) => msgs.length
  ? [`${msgs.length} new in ${seat}'s inbox (now marked read; the files are in ${path.join(seatDir(seat), "read")}):`, ...msgs.map((x, i) => `\n── ${i + 1}. ${x.kind} · ${x.at.slice(0, 16).replace("T", " ")} · from ${x.from}\n${x.text}`)].join("\n")
  : `Nothing new in ${seat}'s inbox.`;

/** The doorbell: one fixed short line, no message in it, so nothing can be acted on from the window's text alone. */
export const doorbellText = (n: number, ops = OPS_BIN) => `[Mission Control · not Lannon] ${n} new in your inbox. Run: ${ops} inbox`;
const DOORBELL = /^\[Mission Control · not Lannon\] \d+ new in your inbox\./;

/** The live seat in a window: its newest open segment's seat, or null for a window that isn't one (Lannon's own session). */
export function seatAt(surface: string): string | null {
  let best: Segment | null = null;
  for (const t of listTickets()) for (const g of t.segments) if (g.surface_id === surface && g.ended_at === null && (!best || g.started_at > best.started_at)) best = g;
  return best ? seatOfSegment(best) : null;
}

/** The window a seat sits in now, if it's open. */
export function windowOf(seat: string, open: Set<string>): string | null {
  let best: Segment | null = null;
  for (const t of listTickets()) for (const g of t.segments) if (g.ended_at === null && g.surface_id && open.has(g.surface_id) && seatOfSegment(g) === seat && (!best || g.started_at > best.started_at)) best = g;
  return best?.surface_id ?? null;
}

/** Reading a window's input box and pressing a key in it, injected so ring is testable. */
export type Box = { screen: (surface: string) => string | null; key: (surface: string, k: string) => void; wait: (ms: number) => void };
const wezBox: Box = {
  screen: (surface) => screenOf(surface),
  key: (surface, k) => { pressKeys(surface, k); }, // a key that didn't go reads back as unsent
  wait: (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms),
};
/** Exactly a doorbell of ours, whitespace aside (the box wraps a long ops path anywhere). */
const OURS = /^\[MissionControl·notLannon\]\d+newinyourinbox\.Run:(\S*\/)?opsinbox$/;

/**
 * gh#99: a doorbell whose Enter didn't take sits in the box, and typeAndSubmit types nothing
 * into a box that isn't empty, so every later doorbell to that seat was "not typed" (pane 317,
 * 12 Nov, three beats running). A box holding exactly our doorbell is ours to send: press
 * submit and read it back, empty (or queued) is sent. Anything else in it (Lannon's draft,
 * our line with his words after it) is never touched.
 */
function unstick(box: Box, surface: string): boolean {
  const line = promptLine(box.screen(surface));
  if (!line || !OURS.test(line.replace(/\s+/g, ""))) return false;
  box.key(surface, SUBMIT);
  box.wait(500);
  if (promptLine(box.screen(surface)) !== "") return false;
  for (const u of readUndelivered()) if (!u.sent && !u.dismissed && u.surface === surface && DOORBELL.test(u.text)) closeUndelivered(u.id, "sent");
  return true;
}

type Rang = { at: string; newest: string };
const rangFile = (seat: string) => path.join(seatDir(seat), ".rang.json");
const lastRang = (seat: string): Rang | null => { try { return JSON.parse(fs.readFileSync(rangFile(seat), "utf8")) as Rang; } catch { return null; } };

/**
 * Ring a seat's doorbell if it has unread messages: once when a new one arrives, and again while
 * they sit unread, every RING_AGAIN_MS (the retry Trailboss's doorbell lacked: a PR sat 7 hours).
 * Through deliver, so a doorbell that couldn't be typed keeps a receipt like any message. With
 * a box to read, a doorbell of ours left sitting in it is sent instead (unstick).
 */
export function ring(seat: string, surface: string, type: Type, who = { seat, via: "the heartbeat" }, at = now(), box?: Box): "rang" | "waiting" | "nothing" | "not typed" {
  const msgs = unread(seat);
  if (!msgs.length) return "nothing";
  const newest = msgs.at(-1)!.name, last = lastRang(seat);
  if (last && last.newest === newest && Date.parse(at) - Date.parse(last.at) < RING_AGAIN_MS) return "waiting";
  if (!ringNow(seat, surface, type, who, at, box)) return "not typed"; // the file stays: the next beat rings again
  expectLife(surface, at, seat); // the next beat checks it answered (life.ts, gh#114)
  return "rang";
}

/** The doorbell now, whenever it last rang (the woken-seat check's one ring more, revive.ts); false when it couldn't be typed. */
export function ringNow(seat: string, surface: string, type: Type, who = { seat, via: "the heartbeat" }, at = now(), box?: Box): boolean {
  const msgs = unread(seat);
  if (!msgs.length) return false;
  if (!went(deliver(type, surface, doorbellText(msgs.length), who)) && !(box && unstick(box, surface))) return false;
  writeJson(rangFile(seat), { at, newest: msgs.at(-1)!.name } satisfies Rang);
  return true;
}

/** A doorbell's receipt is settled once its seat has nothing unread: the seat read what it rang for. */
export function settleDoorbells(seatOfWindow: (surface: string) => string | null = seatAt): number {
  let n = 0;
  for (const u of readUndelivered()) {
    if (u.sent || u.dismissed || !DOORBELL.test(u.text)) continue;
    const seat = seatOfWindow(u.surface);
    if (!seat || !unread(seat).length) { closeUndelivered(u.id, "sent"); n++; }
  }
  return n;
}

/** The heartbeat's last step: every seat with unread messages and an open window hears its doorbell. */
export function ringAll(type: Type, open: Set<string>, box: Box = wezBox): { seat: string; result: ReturnType<typeof ring> }[] {
  settleDoorbells();
  if (!fs.existsSync(root())) return [];
  const out: { seat: string; result: ReturnType<typeof ring> }[] = [];
  for (const d of fs.readdirSync(root())) {
    if (!unread(d).length) continue;
    const win = windowOf(d, open);
    if (!win) continue;
    // A window that won't answer (WezTerm's send-text timed out, gh#95) is its own seat's
    // "not typed", with a receipt like any doorbell that couldn't be typed; the seats after it still ring.
    let why: unknown = null;
    // A window that threw isn't read either: it would only time out again.
    const result = ring(d, win, (s, t) => { try { return type(s, t); } catch (e) { why = e; return "undelivered"; } }, undefined, undefined, { ...box, screen: (s) => (why ? null : box.screen(s)) });
    if (why) console.error(`[inbox] ${d}: doorbell not typed: ${why instanceof Error ? why.message : String(why)}`);
    out.push({ seat: d, result });
  }
  return out;
}

/**
 * How the heartbeat (and the loop's review notes) tell a seat: with a Msg and a seat to put it
 * in, the words go to the inbox and true means the file is there. The doorbell follows on the
 * beat's last step (ringAll), or now: ring "try" rings and still says true (the file is there,
 * the next beat rings again); "must" says false when the doorbell couldn't be typed, for a
 * caller that counts failed tries (the nudge, quiet.ts). Without a Msg or a seat, typed with a
 * receipt, as before: what Lannon types to an agent stays typed.
 */
export function tellSeat(type: Type, surface: string, text: string, m: Msg | undefined, who: { seat: string; via: string }, opts: { ring?: "try" | "must" } = {}): boolean {
  const seat = m ? (m.seat ? seatOf({ seat: m.seat }) ?? m.seat : seatAt(surface)) : null;
  if (!m || !seat) return went(deliver(type, surface, text, who));
  post(seat, { ...m, text });
  if (!opts.ring) return true;
  const r = ring(seat, surface, type, who);
  return opts.ring === "try" || r !== "not typed";
}
