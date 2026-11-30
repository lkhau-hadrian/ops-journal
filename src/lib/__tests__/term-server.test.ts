// The app's attach server (gh#152), against a real tmux server of its own (tmux -L
// mc-test-<pid>) and a real node-pty attach: who is let in, which session they get, one view at
// a time, and that every way a view ends leaves the session running.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { WebSocket } from "ws";

process.env.OPS_TMUX_LABEL = `mc-test-term-${process.pid}`;
process.env.OPS_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-term-"));
const tmux = await import("../tmux.ts");
const { CLOSE, PROTOCOL, offeredToken, refusal, startTermServer } = await import("../term-server.ts");
const { resolveTarget } = await import("../term-target.ts");
const { createTicket, getTicket, saveTicket } = await import("../store.ts");
const { targetOf } = await import("../term-app.ts");
type Server = Awaited<ReturnType<typeof startTermServer>>;
type Segment = NonNullable<ReturnType<typeof getTicket>>["segments"][number];

const have = !!tmux.tmuxBin();
const wait = (ms: number) => new Promise((f) => setTimeout(f, ms));
async function until(f: () => boolean, ms = 4000) { const end = Date.now() + ms; while (Date.now() < end) { if (f()) return true; await wait(40); } return f(); }

// ── the records: two tickets, each with a seat in its own tmux session ──────────────────────
const seg = (id: string, surface: string | null, over: Partial<Segment> = {}): Segment => ({ id, started_at: "2026-11-23T10:00:00.000Z", ended_at: null, session_id: `conv-${id}`, term_id: null, surface_id: surface, session_ref: null, cwd: "/tmp", git_branch: null, git_start_sha: null, git_end_sha: null, commits: [], usage: null, stop_reason: null, ...over });
const A = createTicket({ title: "Legal director" }), B = createTicket({ title: "A builder" });
const nameA = tmux.sessionName(A.id, "s_aaa"), nameB = tmux.sessionName(B.id, "s_bbb");
// A seat that prints what it's typed, line by line, so a test can see keys arrive.
const seat = (label: string) => ["sh", "-c", `stty -icanon; printf "I am ${label}\\n"; while IFS= read -r l; do printf "${label} got:[%s]\\n" "$l"; done`];
let server: Server;

before(async () => {
  if (!have) return;
  tmux.killServerForTests();
  const a = getTicket(A.id)!; a.segments.push(seg("s_aaa", `tmux:${nameA}`)); saveTicket(a);
  const b = getTicket(B.id)!; b.segments.push(seg("s_bbb", `tmux:${nameB}`)); saveTicket(b);
  tmux.startSession({ name: nameA, cwd: "/tmp", ticket: A.id, segment: "s_aaa", title: "Legal director", command: seat("A") });
  tmux.startSession({ name: nameB, cwd: "/tmp", ticket: B.id, segment: "s_bbb", title: "A builder", command: seat("B") });
  server = await startTermServer({ resolve: targetOf, alive: tmux.hasSession, log: (l) => said.push(l) });
});
const said: string[] = []; // the server's log: each refusal says why
after(async () => { await server?.close(); if (have) tmux.killServerForTests(); });

// ── a client, as the pane is ─────────────────────────────────────────────────────────────────
type Client = { ws: WebSocket; out: () => string; msgs: Record<string, unknown>[]; closed: Promise<{ code: number; reason: string }>; opened: Promise<boolean>; send: (d: string) => void };
function connect(q: Record<string, string>, o: { token?: string | null; origin?: string | null; host?: string } = {}): Client {
  const url = `ws://127.0.0.1:${server.port}/?${new URLSearchParams({ view: "tabaaaaaaaa1", cols: "100", rows: "30", ...q })}`;
  const protocols = o.token === null ? undefined : [PROTOCOL, o.token ?? server.token];
  const ws = new WebSocket(url, protocols, { ...(o.origin === null ? {} : { origin: o.origin ?? "http://localhost:3011" }), headers: o.host ? { Host: o.host } : undefined });
  let out = "";
  const msgs: Record<string, unknown>[] = [];
  ws.on("message", (d, binary) => { if (binary) out += d.toString(); else msgs.push(JSON.parse(String(d))); });
  const opened = new Promise<boolean>((ok) => { ws.once("open", () => ok(true)); ws.once("unexpected-response", () => ok(false)); ws.once("error", () => ok(false)); });
  const closed = new Promise<{ code: number; reason: string }>((ok) => { ws.once("close", (code, r) => ok({ code, reason: String(r) })); ws.once("unexpected-response", (_q, res) => ok({ code: res.statusCode ?? 0, reason: "http" })); ws.once("error", () => ok({ code: -1, reason: "error" })); });
  return { ws, out: () => out, msgs, closed, opened, send: (d) => ws.send(JSON.stringify({ t: "in", d })) };
}
const plain = (s: string) => s.replace(/\x1b\[[0-9;?<>=]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(\x07|\x1b\\)|\x1b[()][0-9A-Za-z]|\x1b[=>78]/g, "");

// ── the checks before the door opens (pure) ────────────────────────────────────────────────
const ok = { remote: "127.0.0.1", host: "127.0.0.1:5000", origin: "http://localhost:3011", protocol: `${PROTOCOL}, tok`, url: "/?ticket=12&segment=s_ab&view=abcdefgh1" };
test("the door: loopback only, our Host, a local page's Origin, this boot's token, a seat, a tab", () => {
  assert.equal(refusal(ok, "tok", 5000), null);
  assert.match(refusal({ ...ok, remote: "192.168.1.20" }, "tok", 5000)!.why, /this machine/);
  assert.match(refusal({ ...ok, host: "evil.example:5000" }, "tok", 5000)!.why, /addressed/, "DNS rebinding: a foreign name pointed at 127.0.0.1");
  assert.match(refusal({ ...ok, host: "127.0.0.1:5001" }, "tok", 5000)!.why, /addressed/);
  assert.match(refusal({ ...ok, origin: "https://evil.example" }, "tok", 5000)!.why, /page/, "another site in his browser");
  assert.match(refusal({ ...ok, origin: undefined }, "tok", 5000)!.why, /page/);
  assert.match(refusal({ ...ok, origin: "null" }, "tok", 5000)!.why, /page/);
  assert.equal(refusal({ ...ok, protocol: undefined }, "tok", 5000)!.status, 401, "no token");
  assert.equal(refusal({ ...ok, protocol: `${PROTOCOL}, nope` }, "tok", 5000)!.status, 401, "a wrong token");
  assert.equal(refusal({ ...ok, protocol: "tok" }, "tok", 5000)!.status, 401, "a bare token isn't our protocol");
  assert.equal(refusal({ ...ok, url: "/?ticket=12&segment=s_ab&view=abcdefgh1&name=mc-12-s_ab" }, "tok", 5000), null, "a name in the URL is simply ignored");
  assert.equal(refusal({ ...ok, url: "/?ticket=12;rm&segment=s_ab&view=abcdefgh1" }, "tok", 5000)!.status, 400);
  assert.equal(refusal({ ...ok, url: "/?ticket=12&segment=../x&view=abcdefgh1" }, "tok", 5000)!.status, 400);
  assert.equal(offeredToken(`${PROTOCOL}, abc`), "abc");
  assert.equal(offeredToken(`${PROTOCOL}, abc, def`), null);
});

// ── which terminal (pure) ─────────────────────────────────────────────────────────────────
const tk = (segments: Segment[]) => ({ id: "12", segments } as unknown as NonNullable<ReturnType<typeof getTicket>>);
const info = (name: string, ticket: string, segment: string) => ({ name, ticket, segment, title: "", attached: 0, cwd: "/w", created: "", seat: "", command: "claude" });
test("the record decides: its session, only when that session names the seat back", () => {
  const io = (m: Record<string, ReturnType<typeof info> | null>) => ({ info: (n: string) => m[n] ?? null, wezOpen: () => false });
  const t = tk([seg("s_ab", "tmux:mc-12-s_ab")]);
  assert.deepEqual(resolveTarget(t, "s_ab", io({ "mc-12-s_ab": info("mc-12-s_ab", "12", "s_ab") })), { kind: "tmux", name: "mc-12-s_ab", ticketId: "12", segmentId: "s_ab", cwd: "/w", title: "" });
  const wrong = resolveTarget(t, "s_ab", io({ "mc-12-s_ab": info("mc-12-s_ab", "12", "s_zz") }));
  assert.equal(wrong.kind, "mismatch", "a session labelled for another seat is never attached");
  assert.equal(resolveTarget(t, "s_ab", io({ "mc-12-s_ab": info("mc-12-s_ab", "", "") })).kind, "mismatch", "unlabelled is not ours");
  assert.equal(resolveTarget(t, "s_ab", { info: () => undefined, wezOpen: () => false }).kind, "none", "tmux unreadable: nothing, not a guess");
  assert.equal(resolveTarget(t, "s_nope", io({})).kind, "none");
});
test("a seat just started, not bound yet (gh#164): found by the session named for it, only when its labels say so", () => {
  const io = (m: Record<string, ReturnType<typeof info> | null>) => ({ info: (n: string) => m[n] ?? null, wezOpen: () => false });
  const t = tk([seg("s_ab", "tmux:mc-12-s_ab")]);
  assert.deepEqual(resolveTarget(t, "s_new", io({ "mc-12-s_new": info("mc-12-s_new", "12", "s_new") })), { kind: "tmux", name: "mc-12-s_new", ticketId: "12", segmentId: "s_new", cwd: "/w", title: "" });
  assert.equal(resolveTarget(t, "s_new", io({ "mc-12-s_new": info("mc-12-s_new", "12", "s_other") })).kind, "none", "labelled for another segment");
  assert.equal(resolveTarget(t, "s_new", io({ "mc-12-s_new": info("mc-12-s_new", "13", "s_new") })).kind, "none", "labelled for another ticket");
  assert.equal(resolveTarget(t, "s_new", io({})).kind, "none", "no such session");
  assert.equal(resolveTarget(t, "s_new", { info: () => undefined, wezOpen: () => false }).kind, "none");
});
test("an ended session says when; an older WezTerm seat says so; a resumed conversation finds its live session", () => {
  const io = (m: Record<string, ReturnType<typeof info> | null>, wez = new Set<string>()) => ({ info: (n: string) => m[n] ?? null, wezOpen: (s: string) => wez.has(s) });
  const ended = resolveTarget(tk([seg("s_ab", "tmux:mc-12-s_ab", { ended_at: "2026-11-23T11:00:00.000Z" })]), "s_ab", io({}));
  assert.deepEqual(ended, { kind: "ended", ticketId: "12", segmentId: "s_ab", at: "2026-11-23T11:00:00.000Z", canResume: true });
  assert.deepEqual(resolveTarget(tk([seg("s_ab", "wezterm:41")]), "s_ab", io({}, new Set(["wezterm:41"]))), { kind: "wezterm", surface: "wezterm:41", ticketId: "12", segmentId: "s_ab" });
  // Resumed: the old segment's session ended, the conversation lives on in a new one.
  const t = tk([seg("s_old", "tmux:mc-12-s_old", { ended_at: "2026-11-23T11:00:00.000Z", session_id: "conv" }), seg("s_new", "tmux:mc-12-s_new", { started_at: "2026-11-23T12:00:00.000Z", session_id: "conv" })]);
  assert.equal((resolveTarget(t, "s_old", io({ "mc-12-s_new": info("mc-12-s_new", "12", "s_new") })) as { name: string }).name, "mc-12-s_new");
});

// ── the real thing ────────────────────────────────────────────────────────────────────────
test("listens on 127.0.0.1 only", { skip: !have }, async () => {
  const lan = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === "IPv4" && !i.internal)?.address;
  if (!lan) return;
  // Refused, or silently dropped by a firewall or VPN (no answer in 3 s): either way nothing answers.
  const r = await new Promise<string>((ok) => {
    const w = new WebSocket(`ws://${lan}:${server.port}/`);
    const t = setTimeout(() => { w.terminate(); ok("no answer"); }, 3000);
    w.once("error", (e) => { clearTimeout(t); ok((e as NodeJS.ErrnoException).code ?? "error"); });
    w.once("open", () => { clearTimeout(t); w.close(); ok("open"); });
  });
  assert.ok(r === "ECONNREFUSED" || r === "no answer" || r === "ETIMEDOUT", `nothing answers on the LAN address (got ${r})`);
});

test("without the token, with another's, or from another site: refused, and nothing attaches", { skip: !have }, async () => {
  for (const [why, o, because] of [["no token", { token: null }, /no token/], ["wrong token", { token: "0".repeat(64) }, /no token/], ["other site", { origin: "https://evil.example" }, /page/], ["no origin", { origin: null }, /page/], ["rebinding", { host: `evil.example:${server.port}` }, /addressed/]] as const) {
    said.length = 0;
    const c = connect({ ticket: A.id, segment: "s_aaa" }, o);
    assert.equal(await c.opened, false, why);
    assert.match(said.join("\n"), because, `${why}: refused for that reason, not another`);
  }
  assert.equal(tmux.sessionInfo(nameA)!.attached, 0, "no view was attached by any of them");
  const good = connect({ ticket: A.id, segment: "s_aaa" });
  assert.equal(await good.opened, true, "the same client, as the page sends it, does open");
  good.ws.close(); await good.closed;
});

test("a seat whose record names no mc-* session is refused; so is a session labelled for another seat", { skip: !have }, async () => {
  const t = getTicket(A.id)!;
  t.segments.push(seg("s_zsh", "wezterm:99999"), seg("s_liar", `tmux:${nameB}`));
  saveTicket(t);
  said.length = 0;
  assert.equal(await connect({ ticket: A.id, segment: "s_zsh" }).opened, false, "a WezTerm window is never attached to");
  assert.match(said.join("\n"), /refused \(409\)/);
  said.length = 0;
  assert.equal(await connect({ ticket: A.id, segment: "s_liar" }).opened, false, "B's session, recorded on A's seat: B's labels say no");
  assert.match(said.join("\n"), /isn't this seat's session/);
  said.length = 0;
  assert.equal(await connect({ ticket: A.id, segment: "s_nope" }).opened, false);
  assert.match(said.join("\n"), /refused \(404\)/);
  assert.equal(tmux.sessionInfo(nameB)!.attached, 0);
});

test("two seats one after the other each show their own session, and typing reaches only that one", { skip: !have }, async () => {
  const a = connect({ ticket: A.id, segment: "s_aaa" });
  assert.ok(await a.opened);
  assert.ok(await until(() => a.msgs.some((m) => m.t === "hello")));
  assert.equal(a.msgs.find((m) => m.t === "hello")!.name, nameA);
  assert.equal(tmux.sessionInfo(nameA)!.ticket, A.id, "the session it attached carries the seat clicked");
  assert.ok(await until(() => /I am A/.test(plain(a.out()))), "A's screen");
  a.send("hello from the app\r");
  assert.ok(await until(() => /A got:\[hello from the app\]/.test(tmux.capture(nameA) ?? "")), "the key reached A's session");
  a.ws.close();
  assert.equal((await a.closed).code, 1005);
  const b = connect({ ticket: B.id, segment: "s_bbb" });
  assert.ok(await b.opened);
  assert.ok(await until(() => /I am B/.test(plain(b.out()))), "B's screen");
  assert.doesNotMatch(plain(b.out()), /I am A|A got/, "nothing of A's");
  assert.equal(b.msgs.find((m) => m.t === "hello")!.name, nameB);
  assert.doesNotMatch(tmux.capture(nameB) ?? "", /hello from the app/, "A's typing never reached B");
  b.ws.close(); await b.closed;
});

test("closing the view, or a dropped connection, detaches: the session runs on, and re-attaches with its scrollback", { skip: !have }, async () => {
  const a = connect({ ticket: A.id, segment: "s_aaa" });
  assert.ok(await a.opened);
  await until(() => tmux.sessionInfo(nameA)!.attached === 1);
  a.send("before the drop\r");
  assert.ok(await until(() => /got:\[before the drop\]/.test(tmux.capture(nameA) ?? "")));
  a.ws.terminate(); // the socket dies, as when the network drops or the tab crashes
  assert.ok(await until(() => tmux.sessionInfo(nameA)?.attached === 0), "the attach let go");
  assert.ok(tmux.hasSession(nameA), "the session is still running");
  const again = connect({ ticket: A.id, segment: "s_aaa" });
  const t0 = Date.now();
  assert.ok(await again.opened);
  assert.ok(await until(() => /before the drop/.test(plain(again.out()))), "the screen comes back with what was on it");
  assert.ok(Date.now() - t0 < 5000, "within 5 seconds");
  assert.match(tmux.history(nameA) ?? "", /I am A[\s\S]*before the drop/, "every line still in its history");
  again.ws.close(); await again.closed;
  assert.ok(await until(() => tmux.sessionInfo(nameA)?.attached === 0));
  assert.ok(tmux.hasSession(nameA));
});

test("one view at a time: a second tab is told it's open elsewhere, and can take it", { skip: !have }, async () => {
  const one = connect({ ticket: A.id, segment: "s_aaa", view: "tabone000001" });
  assert.ok(await one.opened);
  await until(() => one.msgs.some((m) => m.t === "hello"));
  const two = connect({ ticket: B.id, segment: "s_bbb", view: "tabtwo000002" });
  assert.ok(await two.opened);
  assert.equal((await two.closed).code, CLOSE.busy, "the second tab gets 'open in another tab'");
  assert.equal(one.ws.readyState, WebSocket.OPEN, "the first keeps its view");
  const take = connect({ ticket: B.id, segment: "s_bbb", view: "tabtwo000002", take: "1" });
  assert.ok(await take.opened);
  assert.equal((await one.closed).code, CLOSE.taken, "the first tab is told it was taken");
  assert.ok(one.msgs.some((m) => m.t === "taken"));
  assert.ok(await until(() => /I am B/.test(plain(take.out()))));
  // The same tab switching seats replaces itself, no question asked.
  const sw = connect({ ticket: A.id, segment: "s_aaa", view: "tabtwo000002" });
  assert.ok(await sw.opened);
  assert.equal((await take.closed).code, 1000);
  assert.ok(await until(() => /I am A/.test(plain(sw.out()))));
  sw.ws.close(); await sw.closed;
  assert.ok(tmux.hasSession(nameA) && tmux.hasSession(nameB), "no session was ended by any of it");
});

test("the pane's size reaches the session (tmux sizes to the view last typed in)", { skip: !have }, async () => {
  const c = connect({ ticket: A.id, segment: "s_aaa", cols: "91", rows: "27" });
  assert.ok(await c.opened);
  const size = () => tmux.sessionInfo(nameA) && execSize(nameA);
  assert.ok(await until(() => size() === "91x27"), `got ${size()}`);
  c.ws.send(JSON.stringify({ t: "size", c: 133, r: 41 }));
  c.send(" "); // a key makes this view the latest
  assert.ok(await until(() => size() === "133x41"), `got ${size()}`);
  c.send("\x7f");
  c.ws.close(); await c.closed;
});

test("a session that ends while shown: the view is told it ended, not left blank", { skip: !have }, async () => {
  const t = getTicket(B.id)!; t.segments.push(seg("s_end", `tmux:${tmux.sessionName(B.id, "s_end")}`)); saveTicket(t);
  tmux.startSession({ name: tmux.sessionName(B.id, "s_end"), cwd: "/tmp", ticket: B.id, segment: "s_end", command: seat("E") });
  const c = connect({ ticket: B.id, segment: "s_end" });
  assert.ok(await c.opened);
  assert.ok(await until(() => /I am E/.test(plain(c.out()))));
  tmux.killSession(tmux.sessionName(B.id, "s_end"));
  assert.equal((await c.closed).code, CLOSE.ended);
  assert.ok(c.msgs.some((m) => m.t === "ended"));
});

test("the server stopping (an app restart) closes the views and leaves every session running", { skip: !have }, async () => {
  const c = connect({ ticket: A.id, segment: "s_aaa" });
  assert.ok(await c.opened);
  await until(() => tmux.sessionInfo(nameA)?.attached === 1);
  await server.close();
  assert.equal((await c.closed).code, CLOSE.shutdown);
  assert.ok(await until(() => tmux.sessionInfo(nameA)?.attached === 0));
  assert.ok(tmux.hasSession(nameA) && tmux.hasSession(nameB), "tmux runs outside the app: its sessions outlive it");
  server = await startTermServer({ resolve: targetOf, alive: tmux.hasSession, log: () => {} });
  const back = connect({ ticket: A.id, segment: "s_aaa" });
  assert.ok(await back.opened, "a new server (new token) attaches the same session again");
  assert.ok(await until(() => /I am A/.test(plain(back.out()))));
  back.ws.close(); await back.closed;
});

/** The session's window size, as tmux has it. */
const execSize = (name: string) => execFileSync(tmux.tmuxBin()!, [...tmux.baseArgs(), "display", "-p", "-t", `=${name}:`, "#{window_width}x#{window_height}"], { encoding: "utf8" }).trim();
