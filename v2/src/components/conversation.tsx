"use client";
// One terminal session as a conversation: bubbles, newest at the bottom, the way V1's
// desk shows them. Long replies fold to their one-line summary until opened. While the
// session is live it re-reads every few seconds, so new turns appear as they happen.
import * as React from "react";
import { useEffect, useRef, useState } from "react";
import { Markdown } from "@/components/markdown";

type Turn = { id: string; ts: string; role: "user" | "assistant"; text: string; summary: string | null; tools: string[] };
type Session = { ticket: { id: string; title: string }; live: boolean; started: string; ended: string | null; cwd: string | null; branch: string | null; noTranscript: boolean; turns: Turn[]; journal: { ts: string; headline: string; body: string }[]; window: boolean; role: string | null };

const time = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const LONG = 420; // characters before a reply folds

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

// keys/onKey: the ticket's sub-tasks, so a key in a reply (ENTAPPS-144) becomes a link that
// lights up its bar on the map, with its name on hover.
// onReport: open a delivery report over the map when a reply links one.
export function Conversation({ label, ticketId, segmentId, station, onClose, keys, onKey, onReport }: { label: string; ticketId: string; segmentId: string; station?: string; onClose: () => void; keys?: Map<string, string>; onKey?: (key: string) => boolean; onReport?: (url: string) => void }) {
  const [s, setS] = useState<Session | null>(null);
  const [err, setErr] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [resume, setResume] = useState<{ busy: boolean; msg: string } | null>(null);
  const [watchUntil, setWatchUntil] = useState(0); // after Continue: re-read even though it's not live yet
  const reopen = async () => {
    setResume({ busy: true, msg: "Reopening it in a terminal…" });
    try {
      const r = await fetch("/api/resume", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ticket: ticketId, segment: segmentId }) });
      const b = await r.json();
      setResume({ busy: false, msg: !r.ok ? `Couldn't reopen it: ${b.error}` : b.already_open ? "It's already open: brought its window to the front" : "Reopened in a new terminal, right where it left off" });
      if (r.ok) setWatchUntil(Date.now() + 90_000); // keep re-reading until the reopened window shows up
    } catch (e) { setResume({ busy: false, msg: `Couldn't reopen it: ${(e as Error).message}` }); }
  };
  const stick = useRef(true); // follow new turns unless you've scrolled up
  // Talking to it: what you type goes into its window, as if you'd typed it there. The
  // reply shows up here on the next re-read.
  const [draft, setDraft] = useState("");
  const [sent, setSent] = useState<{ busy: boolean; msg: string } | null>(null);
  const call = (body: unknown) => fetch(`/api/session/${ticketId}/${segmentId}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then(async (r) => ({ ok: r.ok, b: await r.json().catch(() => ({})) }));
  const send = async (pick?: string) => {
    const text = (pick ?? draft).trim(); if (!text) return;
    setSent({ busy: true, msg: "Sending…" });
    const { ok, b } = await call({ text }).catch((e) => ({ ok: false, b: { error: String(e) } }));
    if (ok) { if (!pick) setDraft(""); setSent({ busy: false, msg: pick ? "Sent · the reply appears here in a few seconds" : "Sent · the reply appears here in a few seconds" }); stick.current = true; }
    else setSent({ busy: false, msg: `Not sent: ${b.error}` });
  };
  const pickOption = (n: string) => { void send(n); };
  const focus = async () => { const { ok, b } = await call({ focus: true }); setSent({ busy: false, msg: ok ? "Its terminal is in front now" : `Couldn't bring it forward: ${b.error}` }); };
  // A sub-task link in a reply ([ENTAPPS-144](#sub:ENTAPPS-144)) lights up its bar instead of navigating.
  const keyClick = (e: React.MouseEvent) => {
    const a = (e.target as HTMLElement).closest("a");
    const href = a?.getAttribute("href") ?? "";
    const k = href.match(/#(?:sub|sess):([A-Z][A-Z0-9]+-\d+(?:-[A-Z]{1,2})?)$/)?.[1];
    if (k && onKey) { e.preventDefault(); onKey(k); return; }
    const rep = href.match(/\/api\/(?:report\/[^\s)]+\/index\.html|files\/\d+\/[^\s)]+)/)?.[0];
    if (rep && onReport) { e.preventDefault(); onReport(rep); }
  };
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let alive = true, timer = 0;
    const load = () => fetch(`/api/session/${ticketId}/${segmentId}`).then((r) => r.json()).then((b) => {
      if (!alive) return;
      if (b.error) setErr(b.error); else setS(b);
      if (b.live || Date.now() < watchUntil) timer = window.setTimeout(load, b.live ? 5000 : 2500);
    }).catch((e) => alive && setErr(String(e)));
    load();
    return () => { alive = false; window.clearTimeout(timer); };
  }, [ticketId, segmentId, watchUntil]);
  useEffect(() => { if (stick.current) end.current?.scrollIntoView({ block: "end" }); }, [s?.turns.length]);
  const onScroll = (e: React.UIEvent<HTMLDivElement>) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; };
  const toggle = (id: string) => setOpen((o) => { const n = new Set(o); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <aside className="cvs" onPointerDown={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()}>
      <header className="cvs-h">
        <div>
          <div className="cvs-k">Terminal session · <span className="mono">{label}</span>{s?.live && <span className="cvs-live">live</span>}</div>
          <h3>{station ?? s?.ticket.title ?? ""}</h3>
          {s && <div className="cvs-m">{time(s.started)}{s.ended ? ` – ${time(s.ended)}` : ""} · {s.cwd?.split("/").pop() ?? "?"}{s.branch ? ` · ${s.branch}` : ""} · {s.turns.length} message{s.turns.length === 1 ? "" : "s"}</div>}
        </div>
        <div className="cvs-h-r">
          {s?.live && s.window && <button type="button" className="cvs-term" onClick={focus} title="Bring its terminal window to the front">↗ Go to its terminal</button>}
          <button type="button" className="cvs-x" onClick={onClose} aria-label="Close">×</button>
        </div>
      </header>
      {s && s.journal.length > 0 && (
        <div className="cvs-j">
          <b>What this session did</b>
          {s.journal.slice(-3).map((j) => <p key={j.ts}><span>{time(j.ts)}</span> {j.headline}</p>)}
        </div>
      )}
      <div className="cvs-body" onScroll={onScroll}>
        {err && <p className="cvs-empty">Couldn&apos;t load it: {err}</p>}
        {!s && !err && <p className="cvs-empty">Loading the conversation…</p>}
        {s?.noTranscript && <p className="cvs-empty">This terminal ran as a child session, so Claude Code saved no transcript for it.</p>}
        {s && !s.noTranscript && s.turns.length === 0 && <p className="cvs-empty">Nothing said yet.</p>}
        {s?.turns.map((t, i) => {
          // The brief the app sent to start the session isn't something you typed: show it as one line.
          if (i === 0 && t.role === "user" && /^You're the (manager|task lead) for Jira ticket/.test(t.text)) {
            return (
              <details key={`${i}-${t.id}`} className="cvs-brief">
                <summary>◆ Opened as the ticket&apos;s task lead, holding the whole ticket · <span>show what it was given</span></summary>
                <div className="cvs-b-t">{t.text}</div>
              </details>
            );
          }
          if (i === 0 && t.role === "user" && t.text.startsWith("You're starting a session from Mission Control")) {
            const focus = t.text.match(/Focus: sub-task (\S+) "([^"]+)"/);
            return (
              <details key={`${i}-${t.id}`} className="cvs-brief">
                <summary>▶ Started from Mission Control {focus ? <>on <b>{focus[1]}</b> {focus[2]}</> : <>as a general session</>} · <span>show the brief it was given</span></summary>
                <div className="cvs-b-t">{t.text}</div>
              </details>
            );
          }
          // The task lead talks to you: show its replies whole. A worker's long logs still fold.
          const long = t.role === "assistant" && t.text.length > LONG && s.role !== "manager";
          const shown = long && !open.has(t.id) ? t.summary ?? `${t.text.slice(0, LONG).trimEnd()}…` : t.text;
          return (
            <div key={`${i}-${t.id}`} className={`cvs-b ${t.role}`}>
              <div className="cvs-b-who">{t.role === "user" ? "You" : "Claude"} · {time(t.ts)}{t.tools.length > 0 && <span className="cvs-tools"> · {t.tools.length} tool{t.tools.length === 1 ? "" : "s"}</span>}</div>
              {/* Claude writes markdown; render it. What you typed stays as you typed it. */}
              {t.role === "assistant" ? <div onClick={keyClick}><Markdown text={tidyLinks(keys?.size ? linkKeys(shown, keys) : shown)} className="cvs-md" /></div> : <div className="cvs-b-t">{shown}</div>}
              {/* The task lead's numbered choices, as buttons, on its latest reply while it's live. */}
              {t.role === "assistant" && s.role === "manager" && s.live && s.window && i === s.turns.length - 1 && <Options text={t.text} busy={!!sent?.busy} pick={pickOption} />}
              {long && <button type="button" className="cvs-more" onClick={() => toggle(t.id)}>{open.has(t.id) ? "Show less" : t.summary ? "Read the full reply" : "Show all"}</button>}
            </div>
          );
        })}
        <div ref={end} />
      </div>
      <footer className="cvs-f">
        {s?.live && s.window && (
          <div className="cvs-send">
            <textarea value={draft} rows={2} placeholder={`Message ${s.role === "manager" ? "the task lead" : label}… (Enter to send, Shift+Enter for a new line)`}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }} />
            <div className="cvs-send-r">
              <button type="button" className="cvs-continue" disabled={sent?.busy || !draft.trim()} onClick={() => void send()}>Send</button>
              <span>{sent?.msg ?? "Goes into its terminal as if you typed it there. If it asks permission for a command, answer in its terminal."}</span>
            </div>
          </div>
        )}
        {s && !s.noTranscript && s.turns.length > 0 && !(s.live && s.window) && (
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
