"use client";
// The bell: what needs Lannon, on every page. A count while anything is unseen (also in the
// tab title, so it shows from another tab), and a list that opens the thing itself: the
// sub-task's map, its report, how the worker did it. Re-reads every 10 seconds.
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { approveRowOf } from "@/lib/approve-id";

export type Ping = {
  id: string; ts: string; kind: "complete" | "question" | "stuck" | "manager"; key: string; dept: string | null;
  subtask?: string; title: string; body?: string; report?: string; conversation?: { ticketId: string; segmentId: string }; next?: string; seen?: string;
};
const ICON: Record<Ping["kind"], string> = { complete: "✓", question: "?", stuck: "!", manager: "◆" };
const BASE = "Mission Control";

// A plan waiting on you, or a must-ask, opens its row on /approve (gh#404), never a terminal. Another
// question is for you to answer the agent, on its sub-task. Everything else (a sub-task finished, the
// manager flagging something) opens the manager's chat, to talk through next.
export const pingHref = (p: Ping) => approveRowOf(p) ?? `/t/${p.dept ?? "legal"}/${p.key}${p.kind === "question" && p.subtask ? `?sub=${p.subtask}` : "?manager"}`;

export function usePings() {
  const [data, setData] = useState<{ pings: Ping[]; unseen: number }>({ pings: [], unseen: 0 });
  useEffect(() => {
    let alive = true;
    const load = () => fetch("/api/pings").then((r) => r.json()).then((b) => { if (alive) setData(b); }).catch(() => {});
    load();
    const t = window.setInterval(load, 10_000);
    const onSeen = () => load();
    window.addEventListener("mc:pings", onSeen);
    return () => { alive = false; window.clearInterval(t); window.removeEventListener("mc:pings", onSeen); };
  }, []);
  return data;
}

export async function markPingsSeen(body: { seen: string[] | "all"; key?: string }) {
  await fetch("/api/pings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => {});
  window.dispatchEvent(new Event("mc:pings"));
}

export function Bell() {
  const { pings, unseen } = usePings();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  // The count in the tab title, so it shows while you're in another tab. Next resets the
  // title when it renders the page's metadata, so keep it set rather than setting it once.
  useEffect(() => {
    const apply = () => {
      const base = document.title.replace(/^\(\d+\)\s*/, "") || BASE;
      const want = unseen ? `(${unseen}) ${base}` : base;
      if (document.title !== want) document.title = want;
    };
    apply();
    const el = document.querySelector("title");
    const obs = el ? new MutationObserver(apply) : null;
    if (el && obs) obs.observe(el, { childList: true, characterData: true, subtree: true });
    return () => obs?.disconnect();
  }, [unseen]);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [open]);
  const fresh = pings.filter((p) => !p.seen), older = pings.filter((p) => p.seen).slice(0, 8);
  const row = (p: Ping) => (
    <Link key={p.id} href={pingHref(p)} className={`bell-row ${p.kind}${p.seen ? " seen" : ""}`} onClick={() => { setOpen(false); if (!p.seen) void markPingsSeen({ seen: [p.id] }); }}>
      <i>{ICON[p.kind]}</i>
      <span><b>{p.title}</b>{p.body && <em>{p.body.split("\n")[0]}</em>}<small>{p.key} · {new Date(p.ts).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit" })}</small></span>
    </Link>
  );
  return (
    <div className="bell" ref={box}>
      <button type="button" className={`bell-b${unseen ? " on" : ""}`} onClick={() => setOpen((o) => !o)} aria-label={`${unseen} things need you`}>
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 3a6 6 0 0 0-6 6v3.6L4.3 15.4A1 1 0 0 0 5.2 17h13.6a1 1 0 0 0 .9-1.6L18 12.6V9a6 6 0 0 0-6-6Zm0 18a2.5 2.5 0 0 0 2.45-2h-4.9A2.5 2.5 0 0 0 12 21Z" fill="currentColor" /></svg>
        {unseen > 0 && <span className="bell-n">{unseen}</span>}
      </button>
      {open && (
        <div className="bell-p">
          <header><b>Needs you</b>{fresh.length > 0 && <button type="button" onClick={() => void markPingsSeen({ seen: "all" })}>Mark all seen</button>}</header>
          {fresh.length ? fresh.map(row) : <p className="bell-empty">Nothing needs you right now.</p>}
          {older.length > 0 && <><div className="bell-sep">Earlier</div>{older.map(row)}</>}
        </div>
      )}
    </div>
  );
}
