"use client";
// One terminal session as a conversation: bubbles, newest at the bottom, the way V1's
// desk shows them. Long replies fold to their one-line summary until opened. While the
// session is live it re-reads every few seconds, so new turns appear as they happen.
// A long chat opens on its last 20 exchanges and loads the ones before as you scroll up;
// each re-read asks only for what's new (gh#84). What you type lives in its own Composer
// and each message is a memoised Row, so typing and quiet re-reads redraw no history.
// It wears its department's colour (your bubbles, its name, Send), so whose chat you're in
// is never in doubt; the VP and anything outside a department stay neutral.
import * as React from "react";
import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { Markdown } from "@/components/markdown";
import { mergeTail } from "@v2/lib/chat-slice";
import { seenIn, type ChatStatus } from "@/lib/chat-status";
import { PlanCard } from "./plan-view";
import { BEFORE_RELOAD, keep, take } from "@v2/lib/view-keep";
import { StatusDot } from "./status-dot";
import { chatDot, dotWord, prReady, type PrLike, type SeatState } from "@v2/lib/status-dot";

type Turn = { id: string; ts: string; role: "user" | "assistant"; text: string; summary: string | null; tools: string[]; images?: string[] };
type Session = { ticket: { id: string; title: string }; live: boolean; started: string; ended: string | null; cwd: string | null; branch: string | null; noTranscript: boolean; count: number; journal: { ts: string; headline: string; body: string }[]; window: boolean; role: string | null };
// What the route answers: the session, plus one page of turns (see the route's comment).
type Page = Session & { turns: Turn[]; more?: boolean; reset?: boolean; error?: string };
const PAGE = 50; // exchanges per page (gh#89: was 20)
// What the status route answers (gh#149): the session's step this second, plus what's typed in
// its box and not sent, and this chat's messages that didn't go.
type Live = ChatStatus & { window: boolean; typed: string | null; undelivered: { id: string; text: string; ts: string; why: string }[]; error?: string };

const time = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const LONG = 420; // characters before a reply folds
// A journal headline's **bold** as bold, not as asterisks.
const strong = (t: string) => t.split(/\*\*(.+?)\*\*/g).map((x, i) => (i % 2 ? <b key={i}>{x}</b> : x));

// The numbered options at the end of a reply ("1. Tell the main session…"): the last run of
// numbered lines, 2-5 of them, each short. Markdown links inside keep their text.
function optionsOf(text: string): { n: string; label: string }[] {
  const lines = text.trimEnd().split("\n");
  const run: { n: string; label: string }[] = [];
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = lines[i].match(/^\s*(\d)[.)]\s+(.+)$/);
    if (!m) { if (run.length || !lines[i].trim()) { if (run.length) break; continue; } break; }
    run.unshift({ n: m[1], label: m[2].replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/[*`]/g, "").trim() });
  }
  return run.length >= 2 && run.length <= 5 && run.every((o, i) => o.n === String(i + 1) && o.label.length <= 90) ? run : [];
}

/** The task lead's numbered choices as buttons; pressing one answers with its number and words. */
function Options({ text, busy, pick }: { text: string; busy: boolean; pick: (n: string) => void }) {
  const opts = optionsOf(text);
  if (!opts.length) return null;
  return <div className="cvs-opts">{opts.map((o) => <button key={o.n} type="button" disabled={busy} onClick={() => pick(`${o.n}. ${o.label}`)}><b>{o.n}</b>{o.label}</button>)}</div>;
}

// A report linked by its file path (~/.ops/reports/<SUB>/<id>/index.html) becomes its app
// address, so it opens over the map rather than going nowhere.
// The shared markdown renderer only links full https addresses, so a report link becomes one
// on a placeholder host that the panel catches (keyClick) and opens over the map.
function tidyLinks(text: string): string {
  return text
    .replace(/\(([^)\s]*\/\.ops\/reports\/)([^)]*?)\)/g, (_m, _p, rest) => `(/api/report/${rest.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")})`)
    // A file in ~/.ops/artifacts/<ticket>/… becomes its app address too.
    .replace(/`?(?:~|\/Users\/[^/\s]+)\/\.ops\/artifacts\/(\d+)\/([^\s`)]+)`?/g, (_m, t, f) => `[${f.split("/").pop()}](/api/files/${t}/${f})`)
    .replace(/\]\((\/api\/(?:report|files)\/[^)\s]+)\)/g, "](https://mc.local$1)");
}

// Turn each known sub-task key in a reply into a link the panel catches. Keys inside code
// spans are left alone. The link text stays the key; its name shows on hover.
function linkKeys(text: string, keys: Map<string, string>): string {
  return text
    .replace(/\s*\[s_[a-z0-9]+\]/g, "") // session ids are for commands, not for reading
    .split(/(`[^`]*`|\]\([^)]*\))/).map((part) => part.startsWith("`") || part.startsWith("](") ? part
      // A session label (ENTAPPS-99-B) before a sub-task key, so the longer match wins.
      : part.replace(/(?<![/\w])([A-Z][A-Z0-9]+-\d+)(-[A-Z]{1,2})?\b/g, (m, k, s) => s ? (keys.has(m) ? `[${m}](https://mc.local/#sess:${m})` : m) : keys.has(k) ? `[${k}](https://mc.local/#sub:${k})` : k)).join("");
}

// One message. Memoised: it redraws only when its turn, or what it shows of it, changes.
// brief: it's the chat's very first message and the app wrote it. options: it's the task
// lead's latest reply while live, so its numbered choices are buttons.
const Row = memo(function Row({ t, ticketId, manager, brief, options, busy, pick, opened, toggle, keys, keyClick, toDoc }: { t: Turn; ticketId: string; manager: boolean; brief: boolean; options: boolean; busy: boolean; pick: (n: string) => void; opened: boolean; toggle: (id: string) => void; keys?: Map<string, string>; keyClick: (e: React.MouseEvent) => void; toDoc?: (t: Turn) => void }) {
  // The brief the app sent to start the session isn't something you typed: show it as one line.
  if (brief && t.role === "user" && /^You're the (manager|task lead) for Jira ticket/.test(t.text)) {
    return (
      <details className="cvs-brief">
        <summary>◆ Opened as the ticket&apos;s task lead, holding the whole ticket · <span>show what it was given</span></summary>
        <div className="cvs-b-t">{t.text}</div>
      </details>
    );
  }
  if (brief && t.role === "user" && t.text.startsWith("You're starting a session from Mission Control")) {
    const focus = t.text.match(/Focus: sub-task (\S+) "([^"]+)"/);
    return (
      <details className="cvs-brief">
        <summary>▶ Started from Mission Control {focus ? <>on <b>{focus[1]}</b> {focus[2]}</> : <>as a general session</>} · <span>show the brief it was given</span></summary>
        <div className="cvs-b-t">{t.text}</div>
      </details>
    );
  }
  // The task lead talks to you: show its replies whole. A worker's long logs still fold.
  const long = t.role === "assistant" && t.text.length > LONG && !manager;
  const shown = long && !opened ? t.summary ?? `${t.text.slice(0, LONG).trimEnd()}…` : t.text;
  return (
    <div className={`cvs-b ${t.role}`}>
      <div className="cvs-b-who">{t.role === "user" ? "You" : "Claude"} · {time(t.ts)}{t.tools.length > 0 && <span className="cvs-tools"> · {t.tools.length} tool{t.tools.length === 1 ? "" : "s"}</span>}</div>
      {/* Claude writes markdown; render it. What you typed stays as you typed it. */}
      {t.role === "assistant" ? <div onClick={keyClick}><Markdown text={tidyLinks(keys?.size ? linkKeys(shown, keys) : shown)} className="cvs-md" /></div> : <div className="cvs-b-t">{(t.images?.length ? shown.replace(/\[Image #\d+\]\s*/g, "") : shown).replace(/^\/\S+\/\.ops\/artifacts\/\d+\/drop-\S+$/gm, "").trim()}</div>}
      {t.images && t.images.length > 0 && <div className="cvs-imgs">{t.images.map((f) => <a key={f} href={`/api/files/${ticketId}/${encodeURIComponent(f)}`} target="_blank" rel="noreferrer"><img src={`/api/files/${ticketId}/${encodeURIComponent(f)}`} alt="Screenshot" loading="lazy" /></a>)}</div>}
      {/* The task lead's numbered choices, as buttons, on its latest reply while it's live. */}
      {options && <Options text={t.text} busy={busy} pick={pick} />}
      {long && <button type="button" className="cvs-more" onClick={() => toggle(t.id)}>{opened ? "Show less" : t.summary ? "Read the full reply" : "Show all"}</button>}
      {toDoc && t.role === "assistant" && <button type="button" className="cvs-todoc" onClick={() => toDoc(t)} title="Add this reply to the doc that's open">+ Add to doc</button>}
    </div>
  );
});

// "40 s", "3 min 05 s", "1 h 12 min": how long it's been at this step.
const took = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); return s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`; };

/** The one line under the last message (gh#149): what the session is doing this second, with a
 *  timer that rises between reads, the reply so far while it streams, and what you sent until
 *  the session's transcript shows it arrived. Its own component: the timer ticks only this. */
const StatusLine = memo(function StatusLine({ live, pending, focus }: { live: Live | null; pending: { text: string; at: string } | null; focus: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  const draftBox = useRef<HTMLDivElement>(null); // the reply so far keeps its newest lines in view
  useLayoutEffect(() => { const el = draftBox.current; if (el) el.scrollTop = el.scrollHeight; }, [live?.draft]);
  const ticking = (!!live && live.state !== "done") || !!pending;
  useEffect(() => { if (!ticking) return; const i = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(i); }, [ticking]);
  if (!live) return <div className="cvs-st" aria-live="polite"><span className="cvs-st-dot" />Checking what it&apos;s doing…</div>;
  const seen = pending ? seenIn(live.prompts, pending.text, pending.at) : null;
  const timer = live.since && live.state !== "done" && live.state !== "starting" ? ` · ${took(now - Date.parse(live.since))}` : "";
  const turn = live.turnSince && live.since && live.state !== "done" && Date.parse(live.since) - Date.parse(live.turnSince) > 10_000 ? <span className="cvs-st-sub">{took(now - Date.parse(live.turnSince))} on this turn</span> : null;
  return (
    <div className={`cvs-st ${live.state}`} aria-live="polite">
      {/* Sent only once the transcript has it; until then, said as it is. */}
      {pending && !seen && <div className="cvs-st-row pend"><span className="cvs-st-dot" />Typed into its terminal · waiting for it to show in its conversation · {took(now - Date.parse(pending.at))}</div>}
      {live.typed && <div className="cvs-st-row warn"><span className="cvs-st-dot" /><span><b>Not delivered yet</b> · &ldquo;{live.typed.length > 90 ? `${live.typed.slice(0, 90)}…` : live.typed}&rdquo; is sitting in its input box, typed but not submitted. Press Enter in its terminal, or clear it there.</span><button type="button" onClick={focus}>↗ Go to its terminal</button></div>}
      {live.undelivered.map((u) => <div key={u.id} className="cvs-st-row warn"><span className="cvs-st-dot" /><span><b>Not delivered yet</b> · &ldquo;{u.text.length > 90 ? `${u.text.slice(0, 90)}…` : u.text}&rdquo;: {u.why}. Send it again from Needs you.</span></div>)}
      <div className="cvs-st-row main">
        <StatusDot dot={chatDot(live.state)} />
        <span className="cvs-st-l">{live.label}{live.state === "quiet" && live.doing ? ` · ${live.doing}` : timer}</span>
        {turn}
        {live.state === "stuck" && <button type="button" onClick={focus}>↗ Answer in its terminal</button>}
      </div>
      {live.state === "writing" && live.draft && <div className="cvs-st-draft" ref={draftBox}>{live.draft}</div>}
    </div>
  );
});

// The text box, its screenshots and Send. Its own component, so typing redraws only this.
// The chat hands dropped screenshots in through add(); onSend resolves true once it's sent.
type ComposerApi = { add: (files: Iterable<File>) => number };
const Composer = forwardRef<ComposerApi, { placeholder: string; busy: boolean; msg: string | undefined; onSend: (text: string, files: File[]) => Promise<boolean>; onDoc?: (text: string, files: File[]) => Promise<boolean>; sendLabel?: string; keepAs?: string }>(function Composer({ placeholder, busy, msg, onSend, onDoc, sendLabel = "Send", keepAs }, ref) {
  // What he'd typed comes back after an update's reload (gh#189); screenshots don't, they're files.
  const [draft, setDraft] = useState(() => (keepAs && typeof window !== "undefined" ? take<string>(`draft:${keepAs}`, location.pathname) ?? "" : ""));
  const typed = useRef(draft);
  useEffect(() => { typed.current = draft; }, [draft]);
  useEffect(() => {
    if (!keepAs) return;
    const save = () => { if (typed.current.trim()) keep(`draft:${keepAs}`, location.pathname, typed.current); };
    window.addEventListener(BEFORE_RELOAD, save);
    return () => window.removeEventListener(BEFORE_RELOAD, save);
  }, [keepAs]);
  // Screenshots to go with the next message: dropped on the chat, pasted into the box, or picked.
  const [shots, setShots] = useState<{ file: File; url: string }[]>([]);
  const addShots = (files: Iterable<File>) => {
    const imgs = [...files].filter((f) => /^image\/(png|jpeg|gif|webp)$/.test(f.type));
    if (imgs.length) setShots((cur) => [...cur, ...imgs.map((file) => ({ file, url: URL.createObjectURL(file) }))].slice(0, 8));
    return imgs.length;
  };
  useImperativeHandle(ref, () => ({ add: addShots }));
  const dropShot = (i: number) => setShots((cur) => { URL.revokeObjectURL(cur[i]?.url ?? ""); return cur.filter((_, j) => j !== i); });
  const live = useRef(shots);
  useEffect(() => { live.current = shots; }, [shots]);
  useEffect(() => () => live.current.forEach((x) => URL.revokeObjectURL(x.url)), []);
  const picker = useRef<HTMLInputElement>(null);
  const send = async () => {
    if (!draft.trim() && !shots.length) return;
    if (await onSend(draft, shots.map((x) => x.file))) { setDraft(""); shots.forEach((x) => URL.revokeObjectURL(x.url)); setShots([]); }
  };
  return (
    <div className="cvs-send">
      {shots.length > 0 && (
        <div className="cvs-shots">{shots.map((x, i) => (
          <figure key={x.url}><img src={x.url} alt={x.file.name || "Screenshot"} /><button type="button" onClick={() => dropShot(i)} aria-label="Remove this screenshot">×</button></figure>
        ))}</div>
      )}
      <textarea value={draft} rows={2} placeholder={placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onPaste={(e) => { const files = [...e.clipboardData.items].filter((x) => x.kind === "file").map((x) => x.getAsFile()).filter((f): f is File => !!f); if (files.length && addShots(files)) e.preventDefault(); }}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }} />
      <div className="cvs-send-r">
        <button type="button" className="cvs-continue" disabled={busy || (!draft.trim() && !shots.length)} onClick={() => void send()}>{sendLabel}</button>
        {onDoc && <button type="button" className="cvs-todoc-b" disabled={!draft.trim() && !shots.length} title="Add what you wrote to the doc that's open: you see it first"
          onClick={async () => { if (await onDoc(draft, shots.map((x) => x.file))) { setDraft(""); shots.forEach((x) => URL.revokeObjectURL(x.url)); setShots([]); } }}>Add to doc</button>}
        <button type="button" className="cvs-attach" onClick={() => picker.current?.click()} title="Add screenshots (or drop them on the chat, or paste)" aria-label="Add screenshots">
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm1 12h14l-4.5-6-3.5 4.5-2.5-3L5 17Zm4-7.5A1.5 1.5 0 1 0 9 6.5a1.5 1.5 0 0 0 0 3Z" fill="currentColor" /></svg>
        </button>
        <input ref={picker} type="file" accept="image/png,image/jpeg,image/gif,image/webp" multiple hidden onChange={(e) => { if (e.target.files) addShots(e.target.files); e.target.value = ""; }} />
        <span>{msg ?? "Goes into its terminal as if you typed it there. If it asks permission for a command, answer in its terminal."}</span>
      </div>
    </div>
  );
});

// keys/onKey: the ticket's sub-tasks, so a key in a reply (ENTAPPS-144) becomes a link that
// lights up its bar on the map, with its name on hover.
// onReport: open a delivery report over the map when a reply links one.
// toDoc: a running doc is open beside the chat (#108): "Add to doc" on the box and on each reply.
// onTerminal: the seat's live terminal can show in this slot instead (gh#152): Chat / Terminal.
export function Conversation({ label, ticketId, segmentId, station, onClose, keys, onKey, onReport, color, toDoc, onTerminal, plan, onPlan, seat }: { label: string; ticketId: string; segmentId: string; station?: string; onClose: () => void; keys?: Map<string, string>; onKey?: (key: string) => boolean; onReport?: (url: string) => void; color?: string | null; toDoc?: (text: string, images: string[], from: string) => void; onTerminal?: () => void;
  /** A big ticket's plan (gh#174): drawn under the latest reply, where "Shall I begin?" sits, with Approve and Change; an approved one folds to its line. */
  plan?: { key: string; approved: boolean; onToast?: (t: string) => void };
  /** The Workshop tab: back to the ticket's plan or kick-off in the drawer (gh#174, gh#353). */
  onPlan?: () => void;
  /** The seat as the map reads it (gh#200): its LED and word in the header, in place of "live". */
  seat?: { state: SeatState; stuck: string | null; pr?: PrLike | null } | null }) {
  const [s, setS] = useState<Session | null>(null);
  // One page or more of the conversation, oldest first; more = there's older still to load.
  const [turns, setTurns] = useState<Turn[]>([]);
  const [more, setMore] = useState(false);
  const [older, setOlder] = useState(false); // loading the page above
  const [err, setErr] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  // The header stays one line high so the conversation keeps the panel: the station (often a
  // whole report) and "what this session did" open on a click.
  const [info, setInfo] = useState(false);
  const [resume, setResume] = useState<{ busy: boolean; msg: string } | null>(null);
  const [watchUntil, setWatchUntil] = useState(0); // after Continue: re-read even though it's not live yet
  const reopen = async () => {
    setResume({ busy: true, msg: "Reopening it in a terminal…" });
    try {
      const r = await fetch("/api/resume", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ticket: ticketId, segment: segmentId }) });
      const b = await r.json();
      setResume({ busy: false, msg: !r.ok ? `Couldn't reopen it: ${b.error}` : b.opening ? "It's already opening in a terminal" : b.already_open ? "It's already open: brought its window to the front" : "Reopened in a new terminal, right where it left off" });
      if (r.ok) setWatchUntil(Date.now() + 90_000); // keep re-reading until the reopened window shows up
    } catch (e) { setResume({ busy: false, msg: `Couldn't reopen it: ${(e as Error).message}` }); }
  };
  const stick = useRef(true); // follow new turns unless you've scrolled up
  // Talking to it: what you type goes into its window, as if you'd typed it there. The
  // reply shows up here on the next re-read.
  const [sent, setSent] = useState<{ busy: boolean; msg: string } | null>(null);
  const [pending, setPending] = useState<{ text: string; at: string } | null>(null); // your last message, until its transcript shows it
  const [live, setLive] = useState<Live | null>(null);
  const [poke, setPoke] = useState(0); // a turn just ended: re-read the chat now
  const [dropping, setDropping] = useState(false);
  const composer = useRef<ComposerApi>(null);
  const url = `/api/session/${ticketId}/${segmentId}`;
  const call = useCallback((body: unknown) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then(async (r) => ({ ok: r.ok, b: await r.json().catch(() => ({})) })), [url]);
  const send = useCallback(async (raw: string, files: File[]) => {
    const text = raw.trim();
    if (!text && !files.length) return false;
    setSent({ busy: true, msg: files.length ? `Sending with ${files.length} screenshot${files.length === 1 ? "" : "s"}…` : "Sending…" });
    const up = () => { const f = new FormData(); f.set("text", text); for (const x of files) f.append("image", x, x.name || "screenshot.png"); return fetch(url, { method: "POST", body: f }).then(async (r) => ({ ok: r.ok, b: await r.json().catch(() => ({})) })); };
    const { ok, b } = await (files.length ? up() : call({ text })).catch((e) => ({ ok: false, b: { error: String(e) } }));
    if (ok) { setSent({ busy: false, msg: b.queued ? "Typed in · it takes it once its current turn ends" : "Typed into its terminal · Sent once its conversation shows it" }); setPending({ text: text || (files.length === 1 ? "Here's a screenshot:" : `Here are ${files.length} screenshots:`), at: new Date(Date.now() - 2000).toISOString() }); stick.current = true; }
    else setSent({ busy: false, msg: `Not sent: ${String(b.error ?? "").replace(/^Not sent:\s*/, "")}` });
    return ok;
  }, [url, call]);
  const pickOption = useCallback((n: string) => { void send(n, []); }, [send]);
  const focus = useCallback(async () => { const { ok, b } = await call({ focus: true }); setSent({ busy: false, msg: !ok ? `Couldn't bring it forward: ${b.error}` : b.inApp ? (onTerminal ? "It has no WezTerm window: switch to Terminal above" : "It has no WezTerm window: it opens in the app's terminal") : "Its terminal is in front now" }); }, [call, onTerminal]);
  // A sub-task link in a reply ([ENTAPPS-144](#sub:ENTAPPS-144)) lights up its bar instead of navigating.
  // Read through a ref, so the rows keep one handler however often the page above redraws.
  const handlers = useRef({ onKey, onReport });
  useEffect(() => { handlers.current = { onKey, onReport }; }, [onKey, onReport]);
  const keyClick = useCallback((e: React.MouseEvent) => {
    const { onKey, onReport } = handlers.current;
    const a = (e.target as HTMLElement).closest("a");
    const href = a?.getAttribute("href") ?? "";
    const k = href.match(/#(?:sub|sess):([A-Z][A-Z0-9]+-\d+(?:-[A-Z]{1,2})?)$/)?.[1];
    if (k && onKey) { e.preventDefault(); onKey(k); return; }
    const rep = href.match(/\/api\/(?:report\/[^\s)]+\/index\.html|files\/\d+\/[^\s)]+)/)?.[0];
    if (rep && onReport) { e.preventDefault(); onReport(rep); }
  }, []);
  const toggle = useCallback((id: string) => setOpen((o) => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n; }), []);
  // The session around the turns changes rarely; keep the same object while it doesn't.
  const keep = (b: Page) => {
    const { turns: _t, more: _m, reset: _r, error: _e, ...meta } = b; void _t; void _m; void _r; void _e;
    setS((cur) => (cur && JSON.stringify(cur) === JSON.stringify(meta) ? cur : meta));
  };
  const shown = useRef<Turn[]>([]);
  useEffect(() => { shown.current = turns; }, [turns]);
  const end = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let alive = true, timer = 0;
    // The first read takes the last page; every one after asks only for what came after
    // the newest turn on screen, and lays it over the end.
    const load = () => {
      const last = shown.current.at(-1)?.id;
      fetch(last ? `${url}?after=${encodeURIComponent(last)}` : `${url}?last=${PAGE}`).then((r) => r.json()).then((b: Page) => {
        if (!alive) return;
        if (b.error) { setErr(b.error); return; }
        keep(b);
        if (!last || b.reset) { setTurns(b.turns); setMore(!!b.more); } else setTurns((cur) => mergeTail(cur, b.turns));
        if (b.live || Date.now() < watchUntil) timer = window.setTimeout(load, b.live ? 5000 : 2500);
      }).catch((e) => alive && setErr(String(e)));
    };
    load();
    return () => { alive = false; window.clearTimeout(timer); };
  }, [url, watchUntil, poke]);
  // The status line's read (gh#149): every 2 s while it's working, 5 s once it's done, so a step
  // change shows within a few seconds and a permission dialog well inside 30.
  const talking = !!(s?.live && s.window);
  useEffect(() => {
    if (!talking) { setLive(null); return; }
    let alive = true, timer = 0;
    const read = () => {
      fetch(`${url}/status`).then((r) => r.json()).then((b: Live) => {
        if (!alive) return;
        if (!b.error) setLive((cur) => (cur && JSON.stringify(cur) === JSON.stringify(b) ? cur : b));
        timer = window.setTimeout(read, b.state === "done" || b.error ? 5000 : 2000);
      }).catch(() => { if (alive) timer = window.setTimeout(read, 5000); });
    };
    read();
    return () => { alive = false; window.clearTimeout(timer); };
  }, [url, talking]);
  // Once the transcript has your message, it's sent: the box says so, and the pending line goes.
  const arrived = pending && live ? seenIn(live.prompts, pending.text, pending.at) : null;
  useEffect(() => { if (arrived) { setPending(null); setSent({ busy: false, msg: "Sent · it has your message" }); } }, [arrived]);
  // A turn that ends re-reads the chat at once, so its reply lands with the Done line, not 5 s later.
  const lastState = useRef<string | null>(null);
  useEffect(() => { const was = lastState.current; lastState.current = live?.state ?? null; if (was && was !== "done" && live?.state === "done") setPoke((n) => n + 1); }, [live?.state]);
  useEffect(() => { if (stick.current) end.current?.scrollIntoView({ block: "end" }); }, [live?.state, live?.draft, live?.typed, live?.undelivered.length, !!pending]);
  // The page above: loaded with the scroll held, so the message you were reading stays put.
  const below = useRef<number | null>(null); // distance from the bottom before the page went in
  const loadOlder = useCallback(() => {
    const first = shown.current[0]?.id;
    if (!first || older) return;
    setOlder(true);
    fetch(`${url}?before=${encodeURIComponent(first)}&last=${PAGE}`).then((r) => r.json()).then((b: Page) => {
      if (b.error) { setErr(b.error); return; }
      const el = body.current;
      if (el) below.current = el.scrollHeight - el.scrollTop;
      if (b.reset) setTurns(b.turns); else setTurns((cur) => (cur[0]?.id === first ? [...b.turns, ...cur] : cur));
      setMore(!!b.more);
    }).catch((e) => setErr(String(e))).finally(() => setOlder(false));
  }, [url, older]);
  useLayoutEffect(() => {
    const el = body.current;
    if (el && below.current !== null) { el.scrollTop = el.scrollHeight - below.current; below.current = null; }
  }, [turns[0]?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const newest = turns.at(-1)?.id;
  const grown = turns.at(-1)?.text.length; // the newest reply can grow in place
  useEffect(() => { if (stick.current) end.current?.scrollIntoView({ block: "end" }); }, [newest, grown]);
  const onScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (el.scrollTop < 60 && more && !older) loadOlder();
  };
  const talk = talking;
  const manager = s?.role === "manager";
  // Screenshots dropped for the doc go in as data URLs: the section carries them, the chat's files stay the chat's.
  const docBox = useCallback(async (text: string, files: File[]) => {
    if (!toDoc) return false;
    const images = await Promise.all(files.map((f) => new Promise<string>((ok) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.readAsDataURL(f); })));
    toDoc(text, images, "Lannon, in the chat");
    return true;
  }, [toDoc]);
  const docReply = useCallback((t: Turn) => toDoc?.(t.text, [], `${label}'s reply`), [toDoc, label]);

  return (
    <aside className={`cvs${dropping ? " dropping" : ""}`} style={color ? ({ "--cvs": color } as React.CSSProperties) : undefined} onPointerDown={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()}
      onDragOver={(e) => { if (!talk || ![...e.dataTransfer.types].includes("Files")) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; if (!dropping) setDropping(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropping(false); }}
      onDrop={(e) => { if (!talk) return; e.preventDefault(); setDropping(false); if (!composer.current?.add(e.dataTransfer.files)) setSent({ busy: false, msg: "Only images go in: png, jpg, gif or webp" }); }}>
      {dropping && <div className="cvs-drop" aria-hidden><span>Drop to add to your message</span></div>}
      <header className="cvs-h">
        <div className="cvs-h-l">
          <div className="cvs-k">Terminal session · <span className="mono">{label}</span>{seat ? <span className={`cvs-seat${seat.stuck ? " stuck" : ""}`} title={seat.stuck ?? undefined}><StatusDot state={seat.state} stuck={seat.stuck} ready={prReady(seat.pr)} />{dotWord(seat.state, seat.stuck, prReady(seat.pr))}</span> : s?.live && <span className="cvs-live">live</span>}</div>
          <h3 className={info ? "open" : ""} title={info ? undefined : station ?? s?.ticket.title ?? ""}>{station ?? s?.ticket.title ?? ""}</h3>
          {info && s && <div className="cvs-m">{time(s.started)}{s.ended ? ` – ${time(s.ended)}` : ""} · {s.cwd?.split("/").pop() ?? "?"}{s.branch ? ` · ${s.branch}` : ""} · {s.count} message{s.count === 1 ? "" : "s"}</div>}
        </div>
        <div className="cvs-h-r">
          {(onTerminal || onPlan) && <div className="cvs-seg" role="group" aria-label="View">{onPlan && <button type="button" onClick={onPlan}>Workshop</button>}<button type="button" className="on" aria-pressed="true">Chat</button>{onTerminal && <button type="button" onClick={onTerminal}>Terminal</button>}</div>}
          {talk && !onTerminal && <button type="button" className="cvs-term" onClick={focus} title="Bring its terminal window to the front">↗ Go to its terminal</button>}
          <button type="button" className="cvs-x" onClick={onClose} aria-label="Close">×</button>
        </div>
      </header>
      {s && (
        <div className={`cvs-j${info ? " open" : ""}`}>
          {info
            ? <><b>What this session did</b>{s.journal.slice(-3).map((j) => <p key={j.ts}><span>{time(j.ts)}</span> {strong(j.headline)}</p>)}</>
            : s.journal.length > 0 && <p className="cvs-j-one"><span>{time(s.journal.at(-1)!.ts)}</span> {strong(s.journal.at(-1)!.headline)}</p>}
          <button type="button" className="cvs-j-t" onClick={() => setInfo((m) => !m)} aria-expanded={info}>{info ? "Less" : "More"}</button>
        </div>
      )}
      <div className="cvs-body" ref={body} onScroll={onScroll}>
        {err && <p className="cvs-empty">Couldn&apos;t load it: {err}</p>}
        {!s && !err && <p className="cvs-empty">Loading the conversation…</p>}
        {s?.noTranscript && <p className="cvs-empty">This terminal ran as a child session, so Claude Code saved no transcript for it.</p>}
        {s && !s.noTranscript && s.count === 0 && <p className="cvs-empty">Nothing said yet.</p>}
        {more && <button type="button" className="cvs-earlier" disabled={older} onClick={loadOlder}>{older ? "Loading earlier messages…" : "Show earlier messages"}</button>}
        {turns.map((t, i) => {
          const options = t.role === "assistant" && manager && talk && i === turns.length - 1;
          return <Row key={t.id} t={t} ticketId={ticketId} manager={manager} brief={i === 0 && !more} options={options} busy={options && !!sent?.busy} pick={pickOption} opened={open.has(t.id)} toggle={toggle} keys={keys} keyClick={keyClick} toDoc={toDoc ? docReply : undefined} />;
        })}
        {plan && s && !s.noTranscript && <div className="cvs-plan"><PlanCard ticketKey={plan.key} compact={plan.approved} onToast={plan.onToast} /></div>}
        {talk && <StatusLine live={live} pending={pending} focus={focus} />}
        <div ref={end} />
      </div>
      <footer className="cvs-f">
        {talk && <Composer ref={composer} placeholder={`Message ${manager ? "the task lead" : label}… (Enter to send, Shift+Enter for a new line, drop or paste screenshots)`} busy={!!sent?.busy} msg={sent?.msg} onSend={send} onDoc={toDoc ? docBox : undefined} keepAs={`${ticketId}/${segmentId}`} />}
        {/* Not live, but a doc is open: the box still writes to the doc. */}
        {!talk && toDoc && <Composer ref={composer} placeholder="Write or paste something for the doc that's open… (you see it before it goes in)" busy={false} msg="Goes into the doc beside the chat, after you check it" onSend={docBox} sendLabel="Add to doc" />}
        {s && !s.noTranscript && s.count > 0 && !talk && (
          <div className="cvs-go">
            <button type="button" className="cvs-continue" disabled={resume?.busy} onClick={reopen}>{resume?.busy ? "Reopening…" : s.live ? "↗ Go to this conversation" : "▶ Continue this conversation"}</button>
            <span>{resume?.msg ?? (s.live ? "It's open in a terminal now" : "Picks up exactly where it stopped, with every message")}</span>
          </div>
        )}
        <div className="cvs-f-row">
          <a href={`http://localhost:3002/ticket/${ticketId}`} target="_blank" rel="noreferrer">Open in Mission Control V1 ↗</a>
          {s?.live && <span>Updating as you work</span>}
        </div>
      </footer>
    </aside>
  );
}
