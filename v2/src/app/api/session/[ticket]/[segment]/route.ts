import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { artifactDir, getTicket, logEvent, newId, now, readSummaries, runningTickets, saveTicket } from "@/lib/store";
import { expireVanished } from "@/lib/segment";
import { SUBMIT, focusWezPane, interruptWezPane, isWezSurface, paneScreen, promptOn, typeIntoWezPane } from "@/lib/surface";
import { deliver } from "@/lib/undelivered";
import { execFileSync } from "node:child_process";
import { findTranscript, tailTurns, turnCount, type Turn } from "@/lib/harvest";
import { attachImages } from "@/lib/attachments";
import { exchangesBefore, lastExchanges, turnsFrom } from "@v2/lib/chat-slice";
import { shared } from "@v2/lib/shared";
export const dynamic = "force-dynamic";

// GET /api/session/<MC ticket>/<segment> → one terminal session as a conversation:
// every turn (yours and Claude's), its one-line summary where the summarizer wrote one,
// the tools it used, and the journal entries the heartbeat wrote for it. The same
// transcript V1's desk reads, so both apps show the same conversation.
// A long chat comes in pages (gh#84): ?last=50 → the last 50 exchanges (one of your messages
// and every reply until the next); ?before=<turn id>&last=50 → the 50 before that turn;
// ?after=<turn id> → that turn (it may have grown) and everything newer. `more` says whether
// anything older is left; `reset` says the turn asked about is gone (a prompt sent twice
// folds into its later copy), so this is the last page again. `count` = every turn.
export async function GET(req: Request, { params }: { params: Promise<{ ticket: string; segment: string }> }) {
  const { ticket, segment } = await params;
  // A closed window ends its session now, not at the next heartbeat: the panel must never
  // offer to type into, or bring forward, a window that's gone. One check every two seconds
  // for every open chat, not one each (it asks Ghostty and WezTerm for their windows; gh#89).
  await shared("expire-vanished", 2000, () => expireVanished(runningTickets()));
  const t = getTicket(ticket);
  const s = t?.segments.find((x) => x.id === segment);
  if (!t || !s) return NextResponse.json({ error: "no such session" }, { status: 404 });
  // A window opened from the app binds the moment Claude starts, before Claude has written
  // its transcript, so the path can be missing at first. Find it by the session id now.
  if (!s.session_ref && s.session_id) { const ref = findTranscript(s.session_id); if (ref) { s.session_ref = ref; saveTicket(t); } }
  // Every segment on this conversation (a resumed one continues the same transcript).
  const same = s.session_id ? t.segments.filter((x) => x.session_id === s.session_id) : [s];
  const from = same.map((x) => x.started_at).sort()[0];
  const until = same.some((x) => x.ended_at === null) ? null : same.map((x) => x.ended_at!).sort().at(-1)!;
  const prevEnd = t.segments.filter((x) => x.ended_at && x.ended_at <= from && !same.includes(x)).map((x) => x.ended_at!).sort().at(-1) ?? null;
  const sums = s.session_id ? readSummaries(s.session_id) : {};
  // Screenshots in a prompt (pasted in the terminal or dropped in the app) are saved to the
  // ticket's folder once and shown in the chat by file name (attachments.ts).
  // Only the end of the transcript is read, as far back as the page asked for (gh#93): the
  // Legal director's is 110 MB. A page from the end has the same turns a full read gives.
  const q = new URL(req.url).searchParams;
  const n = Math.max(1, Number(q.get("last")) || 50);
  const before = q.get("before"), after = q.get("after");
  const shows = (x: Turn) => !!(x.text.trim() || x.attachments?.length); // the turns the chat shows
  const users = (x: Turn[]) => x.filter((t) => shows(t) && t.role === "user").length;
  // Enough read when the page is there and an exchange before it shows there's more.
  const enough = (x: Turn[]) => {
    const all = x.filter(shows);
    if (after) return all.some((t) => t.id === after);
    if (before) { const i = all.findIndex((t) => t.id === before); return i >= 0 && users(all.slice(0, i)) > n; }
    return !q.has("last") ? false : users(all) > n;
  };
  const file = s.session_ref && fs.existsSync(s.session_ref) ? s.session_ref : null;
  const read = file ? tailTurns(file, from, until, prevEnd, enough).turns : [];
  const turns = attachImages(t, read).filter((x) => x.text.trim() || x.images?.length).map((x) => ({
    id: x.id, ts: x.ts, role: x.role, text: x.text, summary: sums[x.id]?.text ?? null, tools: (x.tools ?? []).map((k) => k.name), images: x.images ?? [],
  }));
  const count = file ? await turnCount(file, from, until, prevEnd, shows) : 0;
  const page = after ? turnsFrom(turns, after) : before ? exchangesBefore(turns, before, n) : q.has("last") ? lastExchanges(turns, n) : { turns, more: false };
  const slice = page === null ? { ...lastExchanges(turns, n), reset: true } : Array.isArray(page) ? { turns: page } : page;
  const journal = t.journal.filter((e) => same.some((x) => x.id === e.segment_id)).slice(-3).map((e) => ({ ts: e.ts, headline: e.headline, body: e.body })); // the chat shows the last three
  return NextResponse.json({
    ticket: { id: t.id, title: t.title }, live: until === null, started: from, ended: until,
    cwd: s.cwd, branch: s.git_branch, noTranscript: !!s.no_transcript, ...slice, count, journal,
    window: liveWindow(t.segments, s) !== null, role: s.role ?? null,
  }, { headers: { "Cache-Control": "no-store" } });
}

// The open window this conversation runs in, if any: the newest live segment on it.
function liveWindow(segs: NonNullable<ReturnType<typeof getTicket>>["segments"], s: NonNullable<ReturnType<typeof getTicket>>["segments"][number]) {
  const same = s.session_id ? segs.filter((x) => x.session_id === s.session_id) : [s];
  return same.filter((x) => x.ended_at === null && isWezSurface(x.surface_id)).sort((a, b) => b.started_at.localeCompare(a.started_at))[0]?.surface_id ?? null;
}

// POST { text } → type it into the session's window and press Enter, as if you'd typed it
// there; { focus: true } → bring that window forward. The same for your own sessions, the
// manager, and agents: one way to talk to any terminal from the app. Local-only app.
// multipart { text, image… } → the same, with screenshots dropped or pasted into the chat:
// each is saved in the ticket's folder (~/.ops/artifacts/<ticket>, as a screenshot
// artifact) and its path goes into the message, which Claude Code reads as an image.
const IMG: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };
const MAX_IMG = 15 << 20, MAX_IMGS = 8;
async function saveImages(t: NonNullable<ReturnType<typeof getTicket>>, files: File[]): Promise<{ file: string; full: string }[] | string> {
  if (files.length > MAX_IMGS) return `at most ${MAX_IMGS} images in one message`;
  const dir = artifactDir(t.id), at = now(), out: { file: string; full: string }[] = [];
  for (const [i, f] of files.entries()) {
    const ext = IMG[f.type];
    if (!ext) return `${f.name || "that file"} isn't an image (png, jpg, gif or webp)`;
    if (f.size > MAX_IMG) return `${f.name || "an image"} is over 15 MB`;
    const file = `drop-${at.replace(/[-:.]/g, "").slice(0, 15)}-${i + 1}.${ext}`;
    const full = path.join(dir, file);
    fs.writeFileSync(full, Buffer.from(await f.arrayBuffer()));
    t.artifacts.push({ id: newId("a_"), kind: "screenshot", path: file, label: `Sent in the chat ${new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}${f.name ? ` · ${f.name}` : ""}`, added_at: at });
    out.push({ file, full });
  }
  saveTicket(t);
  logEvent({ ts: at, type: "artifact.add", ticket_id: t.id, data: { kind: "screenshot", count: out.length, from: "chat" } });
  return out;
}

export async function POST(req: Request, { params }: { params: Promise<{ ticket: string; segment: string }> }) {
  const type = req.headers.get("content-type") ?? "";
  const multipart = type.startsWith("multipart/form-data");
  if (!multipart && !type.startsWith("application/json")) return NextResponse.json({ error: "send application/json" }, { status: 415 });
  const { ticket, segment } = await params;
  const t = getTicket(ticket);
  const s = t?.segments.find((x) => x.id === segment);
  if (!t || !s) return NextResponse.json({ error: "no such session" }, { status: 404 });
  const form = multipart ? await req.formData().catch(() => null) : null;
  if (multipart && !form) return NextResponse.json({ error: "couldn't read the upload" }, { status: 400 });
  const b = form ? { text: String(form.get("text") ?? "") } : (await req.json().catch(() => null)) as { text?: string; focus?: boolean; interrupt?: boolean; answerPrompt?: boolean } | null;
  const images = form ? form.getAll("image").filter((x): x is File => typeof x !== "string" && x.size > 0) : [];
  const win = liveWindow(t.segments, s);
  if (!win) return NextResponse.json({ error: "this session isn't open in a window. Continue the conversation to reopen it, then send." }, { status: 409 });
  // { answerPrompt: true } → the window is stopped at a startup prompt (the trust question):
  // press the keys that answer it, as you would in the terminal. Refused if no prompt is up.
  if (b?.answerPrompt) {
    const p = promptOn(paneScreen(win));
    if (!p) return NextResponse.json({ error: "it isn't at a prompt right now" }, { status: 409 });
    if (!p.answer) return NextResponse.json({ error: `${p.prompt}: this one needs you in the terminal` }, { status: 409 });
    // Each key, then Enter (SUBMIT) on its own a moment later, as a person would press them.
    const pane = win.split(":")[1];
    const keys = p.answer.endsWith(SUBMIT) ? p.answer.slice(0, -SUBMIT.length) : p.answer;
    if (keys) execFileSync("/Applications/WezTerm.app/Contents/MacOS/wezterm", ["cli", "--no-auto-start", "send-text", "--pane-id", pane, "--no-paste", keys], { timeout: 4000, stdio: "ignore" });
    if (p.answer.endsWith(SUBMIT)) { await new Promise((f) => setTimeout(f, 300)); execFileSync("/Applications/WezTerm.app/Contents/MacOS/wezterm", ["cli", "--no-auto-start", "send-text", "--pane-id", pane, "--no-paste", SUBMIT], { timeout: 4000, stdio: "ignore" }); }
    logEvent({ ts: now(), type: "session.message", ticket_id: t.id, data: { segment_id: segment, window: win, prompt: p.prompt, answered: true } });
    return NextResponse.json({ ok: true, answered: p.prompt });
  }
  if (b?.interrupt) {
    const r = interruptWezPane(win);
    logEvent({ ts: now(), type: "session.interrupt", ticket_id: t.id, data: { segment_id: segment, window: win } });
    return r === "sent" ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r === "closed" ? "its window is closed" : "WezTerm isn't running" }, { status: 409 });
  }
  if (b?.focus) {
    const r = focusWezPane(win);
    return r === "focused" ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r === "closed" ? "its window is closed" : "WezTerm isn't running" }, { status: 409 });
  }
  let text = (b?.text ?? "").trim().slice(0, 4000);
  if (!text && !images.length) return NextResponse.json({ error: "nothing to send" }, { status: 400 });
  // Screenshots: saved first, then named in the message by their full path, each on its own
  // line after what you wrote, so Claude Code attaches them as images when it reads the prompt.
  if (images.length) {
    const saved = await saveImages(t, images);
    if (typeof saved === "string") return NextResponse.json({ error: saved }, { status: 400 });
    text = [text || (saved.length === 1 ? "Here's a screenshot:" : `Here are ${saved.length} screenshots:`), ...saved.map((x) => x.full)].join("\n");
  }
  const r = deliver(typeIntoWezPane, win, text, { seat: t.title.slice(0, 60), via: "the app", chat: { ticketId: t.id, segmentId: segment } });
  if (r === "undelivered") return NextResponse.json({ error: "Not sent: its input box wasn't empty or it held the message after Enter. It's in Needs you with a Send button." }, { status: 409 });
  if (r === "queued") { logEvent({ ts: now(), type: "session.message", ticket_id: t.id, data: { segment_id: segment, window: win, chars: text.length, queued: true } }); return NextResponse.json({ ok: true, queued: true }); }
  if (r !== "sent") return NextResponse.json({ error: r === "closed" ? "its window is closed" : "WezTerm isn't running" }, { status: 409 });
  logEvent({ ts: now(), type: "session.message", ticket_id: t.id, data: { segment_id: segment, window: win, chars: text.length } });
  return NextResponse.json({ ok: true });
}
