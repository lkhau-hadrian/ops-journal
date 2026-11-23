// What a chat's session is doing this second, for the line under its last message (gh#149):
// thinking, running a tool, writing a reply, done and waiting for you, stuck at a permission
// dialog, or quiet too long. Pure: the route reads the transcript and the window's screen and
// hands them here, so the chat (client) can import the types and seenIn.
//
// Two sources, because neither alone is enough. The transcript has what finished: your
// message lands the second it's submitted, a tool call when the model asks for it, the end of
// a turn. But Claude Code writes an answer only once the whole API reply is in, so a reply
// still streaming, and the timer on a long think, are only on the screen: its spinner
// ("✻ Pondering… (1m 29s · ↓ 6.1k tokens · thinking)"), the text as it arrives, the dialog.
// Probed in a scratch window on 23 Nov: 69 transcript lines for the whole of a 10 s reply,
// then 74 the second it ended.
import type { DialogKind } from "./quiet.ts";

export type ChatState = "thinking" | "running" | "writing" | "done" | "stuck" | "quiet" | "starting";
export type ChatStatus = {
  state: ChatState;
  label: string; // "Thinking…" · "Running: npm test" · "Writing a reply…" · "Done · waiting for you" · "Stuck: …"
  since: string | null; // when this step began, for the rising timer
  turnSince: string | null; // when this turn began (your message)
  draft: string | null; // the reply so far, read off the screen while it streams
  quietMin: number | null; // minutes since the transcript last moved, when that's long
  doing: string | null; // under a quiet line: what it was last on
  prompts: { ts: string; text: string }[]; // your last few messages as the transcript has them
  lastWrite: string | null;
};

// ---------- the transcript ----------

const VERB: Record<string, string> = { Edit: "Editing", Write: "Writing", Read: "Reading", Bash: "Running", Grep: "Searching", Glob: "Finding files", Agent: "Delegating", WebFetch: "Fetching", WebSearch: "Searching the web", TodoWrite: "Planning", Skill: "Using a skill" };

/** A tool call as one line: "Editing stage-map.tsx", "Running · npm test". The flow map's too (agents-live.ts). */
export function hint(name: string, input: Record<string, unknown> | undefined): string {
  const s = (k: string) => (typeof input?.[k] === "string" ? (input[k] as string) : "");
  const file = s("file_path").split("/").pop();
  const what = s("description") || file || s("pattern") || s("command").slice(0, 70) || s("url") || s("query");
  const v = VERB[name] ?? (name.startsWith("mcp__") ? name.split("__").slice(1).join(" · ").replace(/-/g, " ") : name);
  return what ? `${v} · ${what}` : v;
}


type Entry = { type?: string; subtype?: string; timestamp?: string; isSidechain?: boolean; isApiErrorMessage?: boolean; message?: { id?: string; stop_reason?: string | null; content?: unknown } };
export type TurnRead = {
  phase: "thinking" | "running" | "ended" | "none";
  since: string | null;
  turnSince: string | null;
  tool: string | null; // the open tool, as a hint ("Running · npm test")
  command: string | null; // its shell command when it's Bash, whole, for the Stuck line
  lastWrite: string | null;
  prompts: { ts: string; text: string }[];
};

const textOf = (c: unknown) => typeof c === "string" ? c : Array.isArray(c) ? (c as { type?: string; text?: string }[]).filter((p) => p?.type === "text").map((p) => p.text ?? "").join(" ") : "";

/** One pass over a session's transcript lines (from its start): where its current turn is. */
export function readTurn(lines: string[], from: string | null = null): TurnRead {
  const r: TurnRead = { phase: "none", since: null, turnSince: null, tool: null, command: null, lastWrite: null, prompts: [] };
  const open = new Map<string, { hint: string; command: string | null }>(); // tool_use id → its line
  let endedOn: string | undefined; // the message that ended the turn: its later blocks (thinking, then text) are one write
  for (const raw of lines) {
    if (!raw) continue;
    let j: Entry;
    try { j = JSON.parse(raw); } catch { continue; }
    if (!j.timestamp || j.isSidechain || (from && j.timestamp < from)) continue;
    const ts = j.timestamp, c = j.message?.content;
    if (j.type === "user") {
      const parts = Array.isArray(c) ? (c as { type?: string; tool_use_id?: string }[]) : [];
      const results = parts.filter((p) => p?.type === "tool_result");
      if (results.length) {
        for (const p of results) open.delete(p.tool_use_id ?? "");
        r.lastWrite = ts;
        if (r.phase !== "ended") { const o = [...open.values()].at(-1); r.phase = o ? "running" : "thinking"; r.since = ts; r.tool = o?.hint ?? null; r.command = o?.command ?? null; }
        continue;
      }
      const text = textOf(c).trim();
      if (!text) continue;
      if (/^\[Request interrupted/.test(text)) { r.phase = "ended"; r.since = ts; r.lastWrite = ts; r.tool = null; r.command = null; open.clear(); continue; }
      // A background job finishing starts a turn of its own; other <…> lines (a slash command's output) don't.
      if (text.startsWith("<") && !text.startsWith("<task-notification>")) continue;
      r.phase = "thinking"; r.since = ts; r.turnSince = ts; r.tool = null; r.command = null; r.lastWrite = ts; open.clear();
      if (!text.startsWith("<")) r.prompts = [...r.prompts, { ts, text: text.slice(0, 600) }].slice(-4);
      continue;
    }
    if (j.type === "system" && j.subtype === "turn_duration") { if (r.phase !== "none") { r.phase = "ended"; open.clear(); r.tool = null; r.command = null; } r.lastWrite = ts; continue; }
    if (j.type !== "assistant" || !Array.isArray(c)) continue;
    r.lastWrite = ts;
    const id = j.message?.id;
    if (r.phase === "ended" && id && id === endedOn) continue;
    if (r.phase === "ended" || r.phase === "none") { r.phase = "thinking"; r.since = ts; r.turnSince = ts; } // a turn we saw no message for (resumed, or queued)
    for (const p of c as { type?: string; id?: string; name?: string; input?: Record<string, unknown> }[]) {
      if (p?.type === "tool_use" && p.name) {
        const h = hint(p.name, p.input), cmd = p.name === "Bash" && typeof p.input?.command === "string" ? p.input.command : null;
        open.set(p.id ?? ts, { hint: h, command: cmd }); r.phase = "running"; r.since = ts; r.tool = h; r.command = cmd;
      }
      else if (p?.type === "thinking" || p?.type === "text") { if (!open.size) { r.phase = "thinking"; r.since = ts; } }
    }
    const stop = j.message?.stop_reason;
    if (j.isApiErrorMessage || stop === "end_turn" || stop === "stop_sequence") { r.phase = "ended"; r.since = ts; r.tool = null; r.command = null; open.clear(); endedOn = id; }
  }
  return r;
}

// ---------- the screen ----------

export type ScreenRead = {
  spinner: { secs: number | null; thinking: boolean } | null; // Claude's own "working" line
  done: boolean; // its "✻ Crunched for 10s · done 9:28 AM" line, after your last message
  dialog: { kind: DialogKind; text: string } | null; // the dialog it's stopped at, as surface.ts promptOn reads it (gh#111)
  draft: string | null; // the text block it's writing now
};

const RULE = /^\s*─{3,}/;
const secsOf = (s: string) => { const m = s.match(/(?:(\d+)h\s*)?(?:(\d+)m\s*)?(\d+)s\b/); return m ? Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3]) : null; };
// "✻ Pondering… (2s · thinking with high effort)" · "✢ Brewing… " — one glyph, one word, an ellipsis.
const SPIN = /^[^\s❯⏺⎿│>] (\p{L}[\p{L}'-]*)…\s*(?:\((.*)\))?\s*$/u;
// "✻ Crunched for 10s · done 9:28 AM" · "✻ Baked for 4s · done 9:24 AM · 1 shell still running"
const DONE = /^[^\s❯⏺⎿│>] \p{L}[\p{L}'-]* for (?:\d+h )?(?:\d+m )?\d+s\b/u;
// A tool call's block ("⏺ Bash(npm test)", "⏺ Write(/tmp/x)"), not a text block.
const TOOL_BLOCK = /^⏺ [\w.:-]+\(/;

/** A Claude window's screen (plain text, faint suggestion dropped), read for the chat's status.
 *  `dialog` is what surface.ts promptOn read off the same screen (gh#111): the route reads it,
 *  so this file stays free of node modules for the chat to import. */
export function readScreen(screen: string | null, dialog: { kind: DialogKind; text: string } | null = null): ScreenRead {
  const out: ScreenRead = { spinner: null, done: false, dialog: null, draft: null };
  if (!screen) return out;
  // A dialog (permission, trust, login) is the stop line; nothing under it is running.
  if (dialog) { out.dialog = { kind: dialog.kind, text: dialog.text }; return out; }
  const lines = screen.split("\n").map((l) => l.replace(/\s+$/, ""));
  // The input box is the last two full rules; everything above them is the conversation.
  const rules = lines.map((l, i) => (RULE.test(l) ? i : -1)).filter((i) => i >= 0);
  const content = lines.slice(0, rules.length >= 2 ? rules.at(-2)! : lines.length);
  // Only what came after your last message counts (the last turn's done line stays above it).
  let start = 0;
  for (let i = content.length - 1; i >= 0; i--) if (/^❯ \S/.test(content[i])) { start = i + 1; break; }
  const turn = content.slice(start);
  for (let i = turn.length - 1; i >= 0; i--) {
    const l = turn[i];
    if (DONE.test(l)) { out.done = true; break; }
    const s = l.match(SPIN);
    if (s) { out.spinner = { secs: s[2] ? secsOf(s[2]) : null, thinking: /thinking/i.test(s[2] ?? "") }; break; }
    if (/^⏺ /.test(l)) break; // a block below any spinner line: it's writing, not spinning
  }
  // The block it's on now: the last ⏺ after your message, when that's text (not a tool call).
  // A long reply scrolls its ⏺ (and your message) off the top: with neither on screen, the
  // indented lines above the box are the reply, from as far up as the screen goes.
  const b: number | undefined = turn.map((l, i) => (/^⏺ /.test(l) ? i : -1)).filter((i) => i >= 0).at(-1);
  const head = b === undefined && start === 0 && turn.some((l) => /^ {2}\S/.test(l)) && !turn.some((l) => /^\S/.test(l) && !/^\s*$/.test(l)) ? -1 : null;
  if (head !== null || (b !== undefined && !TOOL_BLOCK.test(turn[b]))) {
    const paras: string[][] = [[]];
    for (const l of head !== null ? turn : [turn[b!].slice(2), ...turn.slice(b! + 1)]) {
      if (SPIN.test(l) || DONE.test(l) || /Update available! Run:/.test(l) || /^\s*⎿/.test(l)) continue;
      if (!l.trim()) { if (paras.at(-1)!.length) paras.push([]); continue; }
      paras.at(-1)!.push(l.trim());
    }
    const text = paras.filter((p) => p.length).map((p) => p.join(" ")).join("\n\n").trim();
    if (text) out.draft = text.length > 1600 ? `…${text.slice(-1600)}` : text;
  }
  return out;
}

// ---------- the two together ----------

export const QUIET_MIN = 5;

const clip = (x: string, n = 90) => (x.length > n ? `${x.slice(0, n)}…` : x);
/** What a dialog is asking. A permission one names the open tool call's command, from the
 *  transcript (the screen wraps it), else its own question ("…to create notes.md"). */
function stuckWhat(d: { kind: DialogKind; text: string }, command: string | null): string {
  if (d.kind === "trust") return "at the trust-this-folder question";
  if (d.kind === "login") return "it needs a login";
  if (command) return `asking permission for ${clip(command)}`;
  const q = d.text.match(/Do you want to ([^?]*)\?/)?.[1];
  return q ? `asking permission to ${clip(q)}` : "at a permission dialog";
}

/** "Running · npm test" → "Running: npm test". */
const asLine = (h: string) => h.replace(" · ", ": ");

/** What to show, from the transcript's turn and the screen (null when the screen can't be read). */
export function chatStatus(t: TurnRead, s: ScreenRead | null, at = Date.now()): ChatStatus {
  const base = { since: t.since, turnSince: t.turnSince, draft: null, quietMin: null, doing: null, prompts: t.prompts, lastWrite: t.lastWrite };
  if (s?.dialog) return { ...base, state: "stuck", label: `Stuck: ${stuckWhat(s.dialog, t.command)}. Answer in its terminal`, since: t.lastWrite };
  const ended = t.phase === "ended" || t.phase === "none";
  // The screen's done line can beat the transcript by a beat; a spinner means a new turn began.
  if ((ended && !s?.spinner) || (s?.done && !s.spinner && t.phase !== "running")) return { ...base, state: t.phase === "none" && !s?.done ? "starting" : "done", label: t.phase === "none" && !s?.done ? "Starting up…" : "Done · waiting for you", turnSince: null };
  let st: ChatStatus;
  if (t.phase === "running" && t.tool) st = { ...base, state: "running", label: asLine(t.tool) };
  else if (s && !s.spinner && !s.done && s.draft) st = { ...base, state: "writing", label: "Writing a reply…", draft: s.draft };
  else st = { ...base, state: "thinking", label: "Thinking…" };
  // Quiet: nothing written for a while, and the turn hasn't ended. A long tool run or think can
  // be honest, so it says what it's still on.
  const quiet = t.lastWrite ? Math.floor((at - Date.parse(t.lastWrite)) / 60_000) : null;
  if (quiet !== null && quiet >= QUIET_MIN) {
    const still = st.state === "running" ? `still on ${st.label}` : s?.spinner ? `its spinner still runs${s.spinner.secs ? ` (${Math.round(s.spinner.secs / 60)} min)` : ""}` : st.state === "writing" ? "still writing" : "nothing on its screen moving";
    return { ...st, state: "quiet", label: `Quiet for ${quiet} min`, quietMin: quiet, doing: still };
  }
  return st;
}

const norm = (x: string) => x.replace(/<\/?pasted_content[^>]*>/g, " ").replace(/\s+/g, " ").trim();

/** Whether a message you sent has reached the session: one of its prompts (no earlier than
 *  30 s before you sent it) holds its first 160 characters. The same rule as undelivered.ts. */
export function seenIn(prompts: { ts: string; text: string }[], text: string, sentAt: string): string | null {
  const want = norm(text).slice(0, 160), from = Date.parse(sentAt) - 30_000;
  if (!want) return null;
  return prompts.find((p) => Date.parse(p.ts) >= from && norm(p.text).includes(want))?.ts ?? null;
}
