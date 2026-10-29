"use client";
// The ask bar (⌘K): type a question for the VP, a director or a manager, and it travels the
// chain for real: every live manager under that seat is asked for a fresh report, then the
// directors, then the seat itself, and its answer lands here. While it runs, the bar shows
// each hop as it's asked and as it answers, and the map's pulses draw the same thing.
import { useCallback, useEffect, useRef, useState } from "react";
import type { Request } from "@/lib/requests";

type Target = { to: "vp" | "director" | "pm" | "manager"; scope: string; label: string };
const DEPT_NAME: Record<string, string> = { legal: "Legal", "people-ops": "People Ops", entapps: "EntApps" };
const STATE: Record<Request["state"], string> = { "fanning-out": "Reaching the task leads…", gathering: "Task leads are reporting…", answering: "Writing the answer…", answered: "Answered", "timed-out": "Timed out; last reports used" };
const ago = (iso: string) => { const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000); return s < 60 ? "just now" : s < 3600 ? `${Math.round(s / 60)}m ago` : `${Math.round(s / 3600)}h ago`; };

export function AskBar({ targets, open, onClose, onToast }: { targets: Target[]; open: boolean; onClose: () => void; onToast: (t: string) => void }) {
  const [q, setQ] = useState("");
  const [target, setTarget] = useState<Target>(targets[0]);
  const [reqs, setReqs] = useState<Request[]>([]);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const load = useCallback(async () => {
    const r = await fetch("/api/requests", { cache: "no-store" }).catch(() => null);
    if (r?.ok) setReqs(((await r.json()) as { requests: Request[] }).requests);
  }, []);
  useEffect(() => { if (open) { void load(); setTimeout(() => input.current?.focus(), 0); } }, [open, load]);
  // While a request is running, step it every 20s (the heartbeat does too, every 10 min).
  const running = reqs.some((r) => r.state !== "answered" && r.state !== "timed-out");
  useEffect(() => {
    if (!open && !running) return;
    const t = window.setInterval(async () => {
      if (running) await fetch("/api/requests", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ step: true }) }).catch(() => null);
      void load();
    }, running ? 20_000 : 60_000);
    return () => window.clearInterval(t);
  }, [open, running, load]);

  const send = async () => {
    const question = q.trim(); if (!question) return;
    setBusy(true);
    try {
      const r = await fetch("/api/requests", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ to: target.to, scope: target.scope, question }) });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(b.error ?? `HTTP ${r.status}`);
      setQ(""); onToast(`Asked ${target.label}. Watch it travel.`); void load();
    } catch (e) { onToast(`Couldn't: ${(e as Error).message}`); }
    setBusy(false);
  };
  if (!open) return null;
  const parse = (s: string) => {
    // "legal: what's late?" or "vp status" picks the target from the words before the colon.
    const m = s.match(/^\s*([a-z][\w -]*?)\s*[:,]\s*(.*)$/i);
    if (!m) return;
    const name = m[1].toLowerCase();
    const t = targets.find((x) => x.label.toLowerCase() === name || x.scope.toLowerCase() === name || (x.to === "vp" && name === "vp") || x.label.toLowerCase().startsWith(name));
    if (t) { setTarget(t); setQ(m[2]); }
  };
  return (
    <div className="ask" onPointerDown={(e) => e.stopPropagation()}>
      <div className="ask-row">
        <select value={`${target.to}:${target.scope}`} onChange={(e) => setTarget(targets.find((t) => `${t.to}:${t.scope}` === e.target.value) ?? targets[0])} aria-label="Who to ask">
          {targets.map((t) => <option key={`${t.to}:${t.scope}`} value={`${t.to}:${t.scope}`}>{t.label}</option>)}
        </select>
        <input ref={input} value={q} onChange={(e) => { setQ(e.target.value); parse(e.target.value); }} placeholder={`Ask ${target.label}… ("where are we?", "what's late this week?")`} onKeyDown={(e) => { if (e.key === "Enter") void send(); if (e.key === "Escape") onClose(); }} />
        <button type="button" className="fm-pri" disabled={busy || !q.trim()} onClick={() => void send()}>Ask</button>
        <button type="button" className="ask-x" onClick={onClose} aria-label="Close">×</button>
      </div>
      {reqs.length > 0 && (
        <ol className="ask-list">
          {reqs.slice(0, 3).map((r) => {
            const asked = r.hops.filter((h) => h.asked).length, answered = r.hops.filter((h) => h.answered).length;
            const who = r.to === "vp" ? "VP" : r.to === "director" ? `${DEPT_NAME[r.scope] ?? r.scope} director` : r.to === "pm" ? `${r.scope} project manager` : `${r.scope} task lead`;
            return (
              <li key={r.id} className={`st-${r.state}`}>
                <div className="ask-q"><b>You asked {who}:</b> “{r.question}” <time>{ago(r.ts)}</time></div>
                <div className="ask-prog">
                  <span className={`ask-st`}>{STATE[r.state]}</span>
                  <span className="ask-hops">{r.hops.map((h) => <i key={`${h.level}:${h.scope}`} className={h.answered ? (h.by === "rollup" ? "roll" : "done") : h.asked ? "asked" : ""} title={`${h.level} ${h.scope}: ${h.answered ? (h.by === "rollup" ? "rolled up" : "reported") : h.asked ? "asked" : "waiting"}${h.headline ? ` · ${h.headline}` : ""}`} />)}</span>
                  <span className="quiet">{answered}/{r.hops.length} reported{asked > answered ? `, ${asked - answered} asked` : ""}</span>
                </div>
                {r.answer && (
                  <div className="ask-ans">
                    <p>{r.answer.headline}</p>
                    {r.answer.needsLannon.length > 0 && <ul>{r.answer.needsLannon.slice(0, 4).map((n, i) => <li key={i}>{n}</li>)}</ul>}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
