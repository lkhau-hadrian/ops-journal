"use client";
// The control room: every agent in the org, readable in a second. One line per agent,
// grouped as the org is: the VP, then a column per department with its director and each
// ticket's task lead, the task lead's workers as chips under it. A line says only who it is
// and what it's doing. Click one for everything else (what it said, its numbers, the
// controls) in a side panel. Re-reads every 4 seconds.
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { LiveAgent } from "@/lib/agents-live";
import type { Report } from "@/lib/chain";
import { Conversation } from "./conversation";

type Ticket = { key: string; title: string; status: string; owner: string; end: string | null };
export type OrgDept = { id: string; name: string; color: string; tickets: Ticket[]; done: number };
type Data = { at: string; agents: LiveAgent[]; reports: { vp: Report | null; directors: Record<string, Report>; managers: Record<string, Report> } };
// What a line points at: a running agent, or a seat with nobody in it yet.
type Seat = { title: string; sub: string; agent?: LiveAgent; report?: Report | null; start?: () => Promise<void>; href?: string; dept?: string; lead?: { level: "director" | "vp"; scope: string } };
// The right-hand chat: a conversation, or a director/VP still opening (its window is
// starting; the chat swaps in the moment it's live).
type Chat = ({ label: string; ticketId: string; segmentId: string } | { label: string; opening: { level: "director" | "vp"; scope: string; until: number } }) & { color?: string };

const HEALTH: Record<Report["health"], string> = { "on-track": "On track", "at-risk": "At risk", blocked: "Blocked", done: "Done" };
const k = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));
const dur = (m: number) => (m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`);
const ago = (iso: string | null, now: number) => {
  if (!iso) return "";
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.round(s / 60)}m` : `${Math.round(s / 3600)}h`;
};
// The one phrase a line shows.
const phrase = (a: LiveAgent | undefined, now: number) =>
  !a ? "Not running" : a.state === "working" ? a.doing : a.state === "waiting" ? `Waiting for you · ${ago(a.lastAt, now)}` : a.state === "idle" ? `Idle · ${ago(a.lastAt, now)}` : "Closed";

async function post(url: string, body?: unknown) {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(b.error ?? `HTTP ${r.status}`);
  return b;
}

export function ControlRoom({ depts }: { depts: OrgDept[] }) {
  const [d, setD] = useState<Data | null>(null);
  const [now, setNow] = useState(0);
  const [sel, setSel] = useState<string | null>(null); // the selected line's title
  const [chat, setChat] = useState<Chat | null>(null);
  const [toast, setToast] = useState("");
  const load = useCallback(async () => {
    const r = await fetch("/api/agents", { cache: "no-store" }).catch(() => null);
    if (r?.ok) { setD(await r.json()); setNow(Date.now()); }
  }, []);
  useEffect(() => {
    const first = window.setTimeout(load, 0);
    const t = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, 4000);
    return () => { window.clearTimeout(first); window.clearInterval(t); };
  }, [load]);
  useEffect(() => { if (!toast) return; const t = window.setTimeout(() => setToast(""), 5000); return () => window.clearTimeout(t); }, [toast]);
  const act = useCallback(async (done: string, fn: () => Promise<unknown>) => {
    try { await fn(); setToast(done); } catch (e) { setToast(`Couldn't: ${(e as Error).message}`); }
    void load();
  }, [load]);

  // Talk to a director or the VP: its chat, here, right away when it's live; otherwise
  // reopen its last conversation (or start it), and open the chat as soon as it's up.
  const talk = useCallback(async (level: "director" | "vp", scope: string, label: string, color?: string) => {
    setSel(null);
    const r = await fetch(`/api/lead/${level}/${scope}`, { cache: "no-store" }).then((x) => x.json()).catch(() => null) as { session: { ticketId: string; segmentId: string; live: boolean } | null } | null;
    const s = r?.session;
    if (s?.live) return setChat({ label, ticketId: s.ticketId, segmentId: s.segmentId, color });
    setChat({ label, opening: { level, scope, until: Date.now() + 120_000 }, color });
    try { await (s ? post("/api/resume", { ticket: s.ticketId, segment: s.segmentId }) : post(`/api/lead/${level}/${scope}`)); }
    catch (e) { setChat(null); setToast(`Couldn't open the ${label}: ${(e as Error).message}`); }
  }, []);
  // While one is opening, look every 2s for its live window.
  useEffect(() => {
    if (!chat || !("opening" in chat)) return;
    const { level, scope, until } = chat.opening;
    const t = window.setInterval(async () => {
      if (Date.now() > until) { setChat(null); setToast(`The ${chat.label} didn't open. Try again`); return; }
      const r = await fetch(`/api/lead/${level}/${scope}`, { cache: "no-store" }).then((x) => x.json()).catch(() => null) as { session: { ticketId: string; segmentId: string; live: boolean } | null } | null;
      if (r?.session?.live) setChat({ label: chat.label, ticketId: r.session.ticketId, segmentId: r.session.segmentId, color: chat.color });
    }, 2000);
    return () => window.clearInterval(t);
  }, [chat]);

  if (!d) return <div className="cr"><p className="quiet">Reading every agent…</p></div>;
  const live = d.agents.filter((a) => a.live);
  const working = live.filter((a) => a.state === "working").length;
  const waiting = live.filter((a) => a.state === "waiting").length;
  const vp = d.reports.vp;

  const seats = new Map<string, Seat>();
  const vpSeat: Seat = { title: "VP", sub: "Every department", agent: d.agents.find((a) => a.kind === "vp" && a.live), report: vp, lead: { level: "vp", scope: "all" }, start: () => act("Starting the VP", () => post("/api/lead/vp/all")) };
  seats.set(vpSeat.title, vpSeat);
  const cols = depts.map((dept) => {
    const dir: Seat = { title: `${dept.name} director`, sub: `${dept.tickets.length} open tickets`, dept: dept.color, agent: d.agents.find((a) => a.kind === "director" && a.scope === dept.id && a.live), report: d.reports.directors[dept.id] ?? null, lead: { level: "director", scope: dept.id }, start: () => act(`Starting the ${dept.name} director`, () => post(`/api/lead/director/${dept.id}`)), href: dept.id === "legal" ? "/" : `/d/${dept.id}` };
    seats.set(dir.title, dir);
    const mgrs = dept.tickets.map((t) => {
      const s: Seat = { title: `${t.key}`, sub: t.title, dept: dept.color, agent: d.agents.find((a) => a.kind === "manager" && a.scope === t.key && a.live), report: d.reports.managers[t.key] ?? null, start: () => act(`Starting the ${t.key} task lead`, () => post("/api/launch", { key: t.key, manager: true })), href: `/t/${dept.id}/${t.key}` };
      const crew = d.agents.filter((a) => a.parent === t.key && a.live).map((a): Seat => ({ title: `${a.name} · ${t.key}`, sub: `${a.kind === "reviewer" ? "Reviewing" : "Working on"} ${a.scope}`, agent: a, dept: dept.color }));
      seats.set(s.title, s); for (const c of crew) seats.set(c.title, c);
      return { s, crew };
    });
    return { dept, dir, active: mgrs.filter((m) => m.s.agent || m.crew.length), rest: mgrs.filter((m) => !m.s.agent && !m.crew.length) };
  });
  const picked = sel ? seats.get(sel) : undefined;

  return (
    <div className="cr">
      <header className="cr-sum">
        <p><b>{live.length} agents running.</b> {working ? <><span className="go">{working} working</span>, </> : "None working right now, "}<span className="you">{waiting} waiting for you</span>.</p>
        {vp && <p className="cr-sum-vp"><span className={`cr-h ${vp.health}`}>{HEALTH[vp.health]}</span> {vp.headline}</p>}
      </header>

      {vp && vp.needsLannon.length > 0 && (
        <section className="cr-needs">
          <h2>Needs you</h2>
          <ol>{vp.needsLannon.map((n, i) => <li key={i}>{n}</li>)}</ol>
        </section>
      )}

      <section className="cr-org">
        <Line seat={vpSeat} now={now} on={!!chat && chat.label === vpSeat.title} pick={() => void talk("vp", "all", vpSeat.title)} top />
        <div className="cr-cols">
          {cols.map(({ dept, dir, active, rest }) => (
            <div key={dept.id} className="cr-col" style={{ "--dept": dept.color } as React.CSSProperties}>
              <Line seat={dir} now={now} on={!!chat && chat.label === dir.title} pick={() => void talk("director", dept.id, dir.title, dept.color)} head />
              {active.map(({ s, crew }) => (
                <div key={s.title}>
                  <Line seat={s} now={now} on={sel === s.title} pick={setSel} />
                  {crew.length > 0 && <div className="cr-chips">{crew.map((c) => <Chip key={c.title} seat={c} on={sel === c.title} pick={setSel} />)}</div>}
                </div>
              ))}
              {rest.length > 0 && <p className="cr-rest">+ {rest.length} ticket{rest.length === 1 ? "" : "s"} with no agent</p>}
              {!active.length && !rest.length && <p className="cr-rest">No open tickets</p>}
            </div>
          ))}
        </div>
      </section>

      {picked && !chat && <Panel seat={picked} now={now} close={() => setSel(null)} chat={(a) => setChat({ label: a.name, ticketId: a.ticketId, segmentId: a.id, color: picked.dept })} act={act} />}
      {chat && "opening" in chat && (
        <aside className="cr-panel cr-opening">
          <button type="button" className="sm-x" onClick={() => setChat(null)} aria-label="Close">×</button>
          <div className="cr-p-k"><span className="cr-dot working" aria-hidden />Opening</div>
          <h3>{chat.label}</h3>
          <p className="cr-p-sub">It&apos;s reading every report below it first. The chat opens here in a few seconds.</p>
        </aside>
      )}
      {chat && !("opening" in chat) && (
        <div className="lead-panel">
          <Conversation key={chat.segmentId} label={chat.label} ticketId={chat.ticketId} segmentId={chat.segmentId} station={chat.label === "VP" ? "The VP · every department" : `The ${chat.label}`} onClose={() => setChat(null)} color={chat.color} />
        </div>
      )}
      {toast && <div className="cr-toast">{toast}</div>}
    </div>
  );
}

function Line({ seat, now, on, pick, head, top }: { seat: Seat; now: number; on: boolean; pick: (t: string | null) => void; head?: boolean; top?: boolean }) {
  const a = seat.agent;
  return (
    <button type="button" className={`cr-line ${a?.state ?? "off"}${on ? " on" : ""}${head ? " head flex-wrap" : ""}${top ? " top" : ""}`} onClick={() => pick(on ? null : seat.title)}>
      <span className={`cr-dot ${a?.state ?? "off"}`} aria-hidden />
      <span className="cr-who"><b>{seat.title}</b>{!head && !top && <span>{seat.sub}</span>}</span>
      <span className="cr-what">{seat.lead && !a ? "Click to talk" : phrase(a, now)}</span>
      {seat.report && seat.report.health !== "on-track" && <span className={`cr-h ${seat.report.health}`}>{HEALTH[seat.report.health]}</span>}
    </button>
  );
}

function Chip({ seat, on, pick }: { seat: Seat; on: boolean; pick: (t: string | null) => void }) {
  const a = seat.agent!;
  return (
    <button type="button" className={`cr-chip ${a.state}${on ? " on" : ""}`} onClick={() => pick(on ? null : seat.title)} title={a.doing}>
      <span className={`cr-dot ${a.state}`} aria-hidden />{a.name}
    </button>
  );
}

// Everything about one agent, and every control, in one place.
function Panel({ seat, now, close, chat, act }: { seat: Seat; now: number; close: () => void; chat: (a: LiveAgent) => void; act: (done: string, fn: () => Promise<unknown>) => Promise<void> }) {
  const a = seat.agent;
  const r = seat.report;
  const [msg, setMsg] = useState("");
  const url = a ? `/api/session/${a.ticketId}/${a.id}` : "";
  return (
    <aside className="cr-panel" style={seat.dept ? ({ "--dept": seat.dept } as React.CSSProperties) : undefined}>
      <button type="button" className="sm-x" onClick={close} aria-label="Close">×</button>
      <div className="cr-p-k"><span className={`cr-dot ${a?.state ?? "off"}`} aria-hidden />{a ? (a.state === "working" ? "Working" : a.state === "waiting" ? "Waiting for you" : a.state === "idle" ? "Idle" : "Closed") : "Not running"}</div>
      <h3>{seat.title}</h3>
      <p className="cr-p-sub">{seat.sub}</p>

      {a?.live && (
        <div className="cr-p-acts">
          <button type="button" className="pri" onClick={() => chat(a)}>Open chat</button>
          {a.state === "working" && <button type="button" onClick={() => void act(`Stopped ${a.name}`, () => post(url, { interrupt: true }))} title="Press Esc in its terminal: it stops this step and waits, keeping the conversation">Stop</button>}
          <button type="button" onClick={() => void act("Showing its terminal", () => post(url, { focus: true }).then((b: { inApp?: boolean }) => { if (b.inApp) chat(a); }))}>Show terminal</button>
        </div>
      )}
      {!a && seat.start && <div className="cr-p-acts"><button type="button" className="pri" onClick={() => void seat.start!()}>Start it</button></div>}
      {seat.href && <Link href={seat.href} className="cr-p-link">{seat.href.startsWith("/t/") ? "Open its map →" : "Open the Gantt →"}</Link>}

      {a?.live && (
        <form className="cr-send" onSubmit={(e) => { e.preventDefault(); const t = msg.trim(); if (!t) return; setMsg(""); void act(`Sent to ${a.name}`, () => post(url, { text: t })); }}>
          <input value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="Tell it something…" aria-label={`Message ${seat.title}`} />
          <button type="submit" disabled={!msg.trim()}>Send</button>
        </form>
      )}

      {a && (
        <section>
          <h4>Right now</h4>
          <p className="cr-p-now">{a.doing}<time> · {ago(a.lastAt, now)} ago</time></p>
          {a.lastSaid && <p className="cr-p-said">“{a.lastSaid}”</p>}
        </section>
      )}

      {r && (
        <section>
          <h4>Its report · {ago(r.at, now)} ago</h4>
          <p><span className={`cr-h ${r.health}`}>{HEALTH[r.health]}</span> {r.headline}</p>
          {r.needsLannon.length > 0 && <><h5>Needs you</h5><ul>{r.needsLannon.map((n, i) => <li key={i}>{n}</li>)}</ul></>}
          {r.blocked.length > 0 && <><h5>Blocked</h5><ul>{r.blocked.map((b, i) => <li key={i}>{b.what} <span className="quiet">on {b.on}</span></li>)}</ul></>}
          {r.next.length > 0 && <><h5>Next</h5><ul>{r.next.map((n, i) => <li key={i}>{n}</li>)}</ul></>}
        </section>
      )}

      {a && a.recent.length > 0 && (
        <section>
          <h4>Last steps</h4>
          <ol className="cr-p-feed">{a.recent.map((x, i) => <li key={i}><time>{ago(x.ts, now)}</time>{x.what}</li>)}</ol>
        </section>
      )}

      {a && (
        <section>
          <h4>Numbers</h4>
          <dl className="cr-p-m">
            <div><dt>Running</dt><dd>{dur(a.metrics.minutes)}</dd></div>
            <div><dt>Turns</dt><dd>{a.metrics.turns}</dd></div>
            <div><dt>Tool calls</dt><dd>{a.metrics.tools}</dd></div>
            <div><dt>Tokens written</dt><dd>{k(a.metrics.tokensOut)}</dd></div>
          </dl>
        </section>
      )}
    </aside>
  );
}
