"use client";
// A seat's live terminal, in the drawer where its chat sits (gh#152): its real Claude session,
// shown through the app's terminal server (src/lib/term-server.ts), so typing goes straight in and
// the spinner, tool calls and permission prompts show and are answered here. The same session is
// open in its WezTerm window too; closing this pane, switching seats or reloading only detaches.
//
// The header says which session it is (seat, ticket, folder) and wears the seat's colour, so a
// wrong one would show at once. The server picks the session from Mission Control's record and
// checks its labels; the pane never names a session itself. A dropped connection comes back by
// itself, with its screen; after ~30 s of trying it stops and offers Reconnect. A seat whose
// terminal ended offers Resume; one from before tmux offers its WezTerm window.
import * as React from "react";
import { useEffect, useRef, useState } from "react";
import type { Terminal as XTerm } from "@xterm/xterm";
import type { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { GIVE_UP, afterClose, backoff, osc52Text, shortPath, stateWord, viewId } from "@v2/lib/term-pane";

type Target =
  | { kind: "tmux"; name: string; ticketId: string; segmentId: string; cwd: string; title: string; port: number; token: string }
  | { kind: "wezterm"; surface: string; ticketId: string; segmentId: string }
  | { kind: "ended"; ticketId: string; segmentId: string; at: string | null; canResume: boolean }
  | { kind: "mismatch"; name: string; ticketId: string; segmentId: string; why: string }
  | { kind: "none"; why: string };
type Phase = "reading" | "connecting" | "live" | "retrying" | "stopped" | "busy" | "taken" | "ended" | "wezterm" | "mismatch" | "none";

const time = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const css = (el: Element, v: string, fallback: string) => getComputedStyle(el).getPropertyValue(v).trim() || fallback;

/** xterm's colours from the page's own tokens, so light and dark follow the app; the seat's colour is the cursor. */
function themeFor(el: HTMLElement, seat: string) {
  const dark = matchMedia("(prefers-color-scheme: dark)").matches && document.documentElement.dataset.theme !== "light" || document.documentElement.dataset.theme === "dark";
  const bg = css(el, "--term-bg", dark ? "#0f141d" : "#ffffff"), fg = css(el, "--term-fg", dark ? "#e6ebf3" : "#172033");
  return dark
    ? { background: bg, foreground: fg, cursor: seat, cursorAccent: bg, selectionBackground: "#3a4a6b", black: "#1b2230", red: "#f08a82", green: "#4fb286", yellow: "#d9b45a", blue: "#7b93f2", magenta: "#b98aff", cyan: "#5cc3d6", white: "#c9d1de", brightBlack: "#7f8a9c", brightRed: "#ffa39b", brightGreen: "#6fd3a5", brightYellow: "#f0cd78", brightBlue: "#9fb2ff", brightMagenta: "#d0b0ff", brightCyan: "#86dceb", brightWhite: "#ffffff" }
    : { background: bg, foreground: fg, cursor: seat, cursorAccent: bg, selectionBackground: "#cfd9f5", black: "#172033", red: "#b9382e", green: "#1c7c54", yellow: "#8a6a00", blue: "#2f4fc4", magenta: "#7a3fd1", cyan: "#0b7285", white: "#8a94a4", brightBlack: "#536075", brightRed: "#d4483c", brightGreen: "#22935f", brightYellow: "#a07c00", brightBlue: "#3456d1", brightMagenta: "#9b4dff", brightCyan: "#0c8599", brightWhite: "#172033" };
}

export function TerminalPane({ label, ticketId, segmentId, color, seat, onChat, onClose }: {
  label: string; ticketId: string; segmentId: string; color?: string | null;
  /** The seat as the map reads it, for the header's live state. */
  seat?: { state: string; stuck: string | null } | null;
  onChat: () => void; onClose: () => void;
}) {
  const [phase, setPhase] = useState<Phase>("reading");
  const [target, setTarget] = useState<Target | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLElement>(null);
  const term = useRef<{ x: XTerm; fit: FitAddon } | null>(null);
  const seatColor = color || "#9b4dff";

  // The terminal and its connection, made once per pane (a new seat is a new pane: its key).
  // `kick` is how the buttons ask it to look again: Reconnect, Take it here, after Resume.
  const kick = useRef<(o?: { take?: boolean }) => void>(() => {});
  useEffect(() => {
    let alive = true, x: XTerm | null = null, fit: FitAddon | null = null, sock: WebSocket | null = null, timer = 0, tries = 0, take = false;
    let cleanup = () => {};

    // Ask the app what this seat's terminal is, then open it if it's a live session.
    const look = async () => {
      window.clearTimeout(timer);
      let t: Target;
      try {
        const r = await fetch(`/api/term/${ticketId}/${segmentId}`, { cache: "no-store" });
        t = await r.json();
      } catch { t = { kind: "none", why: "Mission Control isn't answering" }; }
      if (!alive) return;
      setTarget(t);
      if (t.kind === "tmux") return connect(t);
      // The app not answering (a restart) is worth trying again; a seat with no terminal isn't.
      if (t.kind === "none" && /isn't answering|didn't start/.test(t.why)) return later();
      setPhase(t.kind);
    };
    const later = () => {
      if (tries >= GIVE_UP) { setPhase("stopped"); return; }
      setPhase("retrying");
      timer = window.setTimeout(look, backoff(tries++));
    };
    const connect = (t: Extract<Target, { kind: "tmux" }>) => {
      if (!x || !fit) return;
      setPhase(tries ? "retrying" : "connecting");
      try { fit.fit(); } catch { /* not laid out yet: the server's default size until the first refit */ }
      const q = new URLSearchParams({ ticket: t.ticketId, segment: t.segmentId, view: viewId(), cols: String(x.cols), rows: String(x.rows), ...(take ? { take: "1" } : {}) });
      take = false;
      const me = new WebSocket(`ws://127.0.0.1:${t.port}/?${q}`, ["mc-term", t.token]);
      me.binaryType = "arraybuffer";
      sock = me;
      let fresh = true;
      me.onmessage = (e) => {
        if (typeof e.data !== "string") {
          // A new attach repaints the whole screen: start from a clean one so nothing old shows under it.
          if (fresh) { fresh = false; x?.reset(); }
          x?.write(new Uint8Array(e.data as ArrayBuffer));
          return;
        }
        const m = JSON.parse(e.data) as { t: string };
        if (m.t === "hello") { tries = 0; setPhase("live"); setNote(""); x?.focus(); }
      };
      me.onclose = (e) => {
        if (sock !== me || !alive) return; // closed by us
        sock = null;
        const next = afterClose(e.code);
        if (next !== "again") { setPhase(next); return; }
        later(); // ended, detached, a restart, a dropped line: ask again (a new token, or the end, comes back)
      };
    };
    kick.current = (o = {}) => { tries = 0; take = !!o.take; void look(); };

    void (async () => {
      const [{ Terminal }, { FitAddon }] = await Promise.all([import("@xterm/xterm"), import("@xterm/addon-fit")]);
      if (!alive || !box.current) return;
      x = new Terminal({
        fontFamily: 'ui-monospace, "SF Mono", Menlo, monospace', fontSize: 13, lineHeight: 1.15, scrollback: 0, // tmux keeps the history
        cursorBlink: true, macOptionIsMeta: true, theme: themeFor(frame.current ?? box.current, seatColor),
      });
      fit = new FitAddon();
      x.loadAddon(fit);
      x.open(box.current);
      const t = x, f = fit;
      term.current = { x: t, fit: f };
      // tmux hands over what's selected in the session (OSC 52): onto the Mac's clipboard. Reads are never answered.
      const osc = t.parser.registerOscHandler(52, (d) => { const c = osc52Text(d); if (c) void navigator.clipboard?.writeText(c).catch(() => {}); return true; });
      const input = t.onData((d) => { if (sock?.readyState === WebSocket.OPEN) sock.send(JSON.stringify({ t: "in", d })); });
      const sized = t.onResize(({ cols, rows }) => { if (sock?.readyState === WebSocket.OPEN) sock.send(JSON.stringify({ t: "size", c: cols, r: rows })); });
      // ⌘C copies a selection, ⌘V pastes: the browser's, not keys for Claude.
      t.attachCustomKeyEventHandler((e) => !(e.metaKey && ["c", "v", "k"].includes(e.key.toLowerCase())));
      // The drawer is sized by dragging and the window by the Mac: refit to whatever the pane is now.
      let raf = 0;
      const ro = new ResizeObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { try { f.fit(); } catch { /* hidden */ } }); });
      ro.observe(box.current);
      const mq = matchMedia("(prefers-color-scheme: dark)");
      const retheme = () => { t.options.theme = themeFor(frame.current ?? box.current!, seatColor); };
      mq.addEventListener("change", retheme);
      cleanup = () => { cancelAnimationFrame(raf); ro.disconnect(); mq.removeEventListener("change", retheme); osc.dispose(); input.dispose(); sized.dispose(); t.dispose(); term.current = null; };
      void look();
    })();
    return () => {
      alive = false;
      window.clearTimeout(timer);
      const s = sock; sock = null; s?.close(1000, "pane closed"); // detaches: the session runs on
      kick.current = () => {};
      cleanup();
    };
  }, [ticketId, segmentId, seatColor]);

  const retry = () => kick.current();
  const takeIt = () => kick.current({ take: true });
  const act = async (what: "resume" | "focus") => {
    setBusy(what);
    try {
      const r = what === "resume"
        ? await fetch("/api/resume", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ticket: ticketId, segment: segmentId }) })
        : await fetch(`/api/session/${ticketId}/${segmentId}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ focus: true }) });
      const b = await r.json().catch(() => ({}));
      setNote(r.ok ? (what === "resume" ? "Reopening it: the terminal appears here in a few seconds" : "Its window is in front now") : `Couldn't: ${b.error ?? r.status}`);
      if (r.ok && what === "resume") window.setTimeout(retry, 2500);
    } finally { setBusy(""); }
  };

  const live = target?.kind === "tmux" ? target : null;
  const st = phase === "live" ? stateWord(seat) : null;
  const shown = phase === "live" || phase === "connecting" || phase === "retrying";
  return (
    <section ref={frame} className={`trm${shown ? "" : " off"}`} style={{ "--trm": seatColor } as React.CSSProperties} onPointerDown={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()} aria-label={`${label}'s terminal`}>
      <header className="trm-h">
        <div className="trm-h-l">
          <div className="trm-k">
            <span className="trm-dot" aria-hidden="true" />
            <b className="trm-name">{label}</b>
            {st && <span className={`trm-st ${st.cls}`}>{st.word}</span>}
            {phase === "retrying" && <span className="trm-st retry">Reconnecting…</span>}
          </div>
          <div className="trm-m mono" title={live ? `${live.name} · ${live.cwd}` : undefined}>
            ticket {ticketId}{live ? <> · {shortPath(live.cwd)} · <span className="trm-sess">{live.name}</span></> : null}
          </div>
        </div>
        <div className="trm-h-r">
          <div className="trm-seg" role="group" aria-label="View">
            <button type="button" onClick={onChat}>Chat</button>
            <button type="button" className="on" aria-pressed="true">Terminal</button>
          </div>
          <button type="button" className="cvs-x" onClick={onClose} aria-label="Close">×</button>
        </div>
      </header>
      <div className="trm-body">
        <div ref={box} className="trm-xterm" onClick={() => term.current?.x.focus()} />
        {!shown && (
          <div className="trm-say" role="status">
            {phase === "reading" && <p>Finding its terminal…</p>}
            {phase === "busy" && <><p><b>Open in another tab.</b> One Mission Control shows the terminal at a time.</p><button type="button" className="trm-b pri" onClick={takeIt}>Take it here</button></>}
            {phase === "taken" && <><p><b>Opened in another tab.</b> It&apos;s still running; this tab let go of it.</p><button type="button" className="trm-b pri" onClick={takeIt}>Take it back</button></>}
            {phase === "ended" && target?.kind === "ended" && <><p><b>{target.at ? `Ended at ${time(target.at)}.` : "Its terminal has ended."}</b> {target.canResume ? "Resume reopens the same conversation, where it stopped." : "There's no saved conversation to reopen."}</p>{target.canResume && <button type="button" className="trm-b pri" disabled={!!busy} onClick={() => void act("resume")}>{busy === "resume" ? "Reopening…" : "Resume"}</button>}</>}
            {phase === "wezterm" && <><p><b>This session runs in a WezTerm window.</b> It started before terminals could open here; the next time it&apos;s opened, it will.</p><button type="button" className="trm-b pri" disabled={!!busy} onClick={() => void act("focus")}>Bring its window forward</button></>}
            {phase === "mismatch" && target?.kind === "mismatch" && <><p><b>This isn&apos;t {label}&apos;s session.</b> Mission Control recorded {target.name} for it, but {target.why}. Nothing was opened.</p><button type="button" className="trm-b" onClick={retry}>Check again</button></>}
            {phase === "none" && target?.kind === "none" && <><p>{target.why === "no such session" ? "Mission Control has no record of this session." : `Can't open it: ${target.why}.`}</p><button type="button" className="trm-b" onClick={retry}>Try again</button></>}
            {phase === "stopped" && <><p><b>Can&apos;t reach its terminal.</b> The session keeps running; this tab stopped trying.</p><button type="button" className="trm-b pri" onClick={retry}>Reconnect</button></>}
            {note && <p className="trm-note">{note}</p>}
            <button type="button" className="trm-b ghost" onClick={onChat}>Read it as a chat</button>
          </div>
        )}
      </div>
    </section>
  );
}
