"use client";
// Talk to a department's director (on its Gantt) or the VP (in the top bar). Shows the
// latest report at a glance; pressing it opens the chat here, starting the agent behind the
// app the first time, or reopening the last conversation where it left off.
import { useCallback, useEffect, useState } from "react";
import { Conversation } from "./conversation";
import type { Report } from "@/lib/chain";
import { deptColor } from "@v2/lib/depts";

type Lead = { at: number; report: Report | null; session: { ticketId: string; segmentId: string; live: boolean } | null };
const HEALTH: Record<Report["health"], string> = { "on-track": "on track", "at-risk": "at risk", blocked: "blocked", done: "done" };

export function LeadButton({ level, scope, label, dark, compact }: { level: "director" | "vp"; scope: string; label: string; dark?: boolean; compact?: boolean }) {
  const [lead, setLead] = useState<Lead | null>(null);
  const [open, setOpen] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [msg, setMsg] = useState("");
  const url = `/api/lead/${level}/${scope}`;
  const load = useCallback(async () => {
    const r = await fetch(url, { cache: "no-store" }).catch(() => null);
    if (r?.ok) setLead({ ...(await r.json()), at: Date.now() });
  }, [url]);
  useEffect(() => {
    const first = window.setTimeout(load, 0);
    const t = window.setInterval(load, waiting ? 3000 : 60_000);
    return () => { window.clearTimeout(first); window.clearInterval(t); };
  }, [load, waiting]);
  // Started it: open the chat as soon as its window is up.
  useEffect(() => {
    if (!waiting || !lead?.session?.live) return;
    const t = window.setTimeout(() => { setWaiting(false); setMsg(""); setOpen(true); }, 0);
    return () => window.clearTimeout(t);
  }, [waiting, lead?.session?.live]);
  const press = async () => {
    const s = lead?.session;
    if (s?.live) return setOpen(true);
    setWaiting(true);
    setMsg(s ? `Reopening the ${label.toLowerCase()} where it left off…` : `Starting the ${label.toLowerCase()} · its chat opens here in a few seconds`);
    const r = s
      ? await fetch("/api/resume", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ticket: s.ticketId, segment: s.segmentId }) })
      : await fetch(url, { method: "POST" });
    if (!r.ok) { setWaiting(false); setMsg(`Couldn't open it: ${(await r.json().catch(() => ({}))).error ?? r.status}`); }
    window.setTimeout(() => setWaiting(false), 90_000);
  };
  const rep = lead?.report;
  const age = rep && lead ? Math.round((lead.at - Date.parse(rep.at)) / 60_000) : 0;
  return (
    <>
      <button type="button" className={`lead-b${dark ? " dark" : ""}`} onClick={press}
        title={rep ? `${rep.headline}${rep.needsLannon.length ? `\nNeeds you: ${rep.needsLannon.join("; ")}` : ""}\n(${age < 60 ? `${age}m` : `${Math.round(age / 60)}h`} ago, ${rep.by === "agent" ? "its own report" : "rolled up from below"})` : "No report yet"}>
        ◆ Talk to the {label}
        {!compact && rep && <i className={`lead-h ${rep.health}`}>{HEALTH[rep.health]}</i>}
        {!compact && rep && rep.needsLannon.length > 0 && <i className="lead-n" title="Decisions only you can make">{rep.needsLannon.length}</i>}
        {lead?.session?.live && <i className="lead-live">live</i>}
      </button>
      {!dark && !compact && rep && <span className="lead-head">{rep.headline}</span>}
      {msg && <span className="lead-msg">{msg}</span>}
      {open && lead?.session && (
        <div className="lead-panel">
          <Conversation key={lead.session.segmentId} label={label} ticketId={lead.session.ticketId} segmentId={lead.session.segmentId}
            station={level === "vp" ? "The VP · every department" : `The director · ${label.replace(/^Director · /, "")}`} onClose={() => setOpen(false)} color={level === "director" ? deptColor(scope) : null} />
        </div>
      )}
    </>
  );
}
