"use client";
// The Workshop before a plan (gh#193 193-4): the kick-off. It shows the payload the Planner will get,
// read now from the project manager's own records (GET /api/kickoff/<KEY>, ops kickoff --dry), takes
// his words, and Kick off starts one Planner with it (POST, ops kickoff --by workshop). Telling the PM
// "let's work on <KEY>" sends the same payload. An issue's (gh#311) is Plan first: the brief its Planner opens with. Client component: types only.
import { useEffect, useState } from "react";
import type { Kickoff } from "@/lib/kickoff";

type Got = { payload: Kickoff; file: string; open: string } | { brief: string; cwd: string } | { error: string };

export function KickoffView({ ticketKey, onDone, onToast }: { ticketKey: string; onDone: () => void; onToast: (t: string) => void }) {
  const [got, setGot] = useState<Got | null>(null);
  const [words, setWords] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch(`/api/kickoff/${encodeURIComponent(ticketKey)}`, { cache: "no-store" }).then((r) => r.json()).then((b) => { if (alive) setGot(b); }).catch(() => { if (alive) setGot({ error: "Couldn't reach Mission Control" }); });
    return () => { alive = false; };
  }, [ticketKey]);
  const go = async () => {
    setBusy(true);
    const r = await fetch(`/api/kickoff/${encodeURIComponent(ticketKey)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ words }) }).catch(() => null);
    const b = await r?.json().catch(() => ({}));
    setBusy(false);
    if (!r?.ok) { onToast(`Couldn't: ${b?.error ?? "Mission Control didn't answer"}`); return; }
    onToast(b.note ?? "Kicked off: the Planner is reading");
    onDone();
  };
  if (!got) return <p className="pc-wait">Reading the project manager&apos;s records…</p>;
  if ("error" in got) return <p className="pc-err">{got.error}</p>;
  if ("brief" in got) return (
    <div className="wk-kick">
      <section className="wk-sec">
        <div className="wk-sec-h"><h4>Kick off</h4><span>Plan first: starts one Planner on this issue</span></div>
        <div className="wk-detail">
          <button type="button" className="pri" disabled={busy} onClick={() => void go()}>{busy ? "Kicking off…" : "Kick off"}</button>
          <p className="quiet wk-small">The same as Plan first on its card. Nothing is built until you approve the plan.</p>
        </div>
      </section>
      <section className="wk-sec">
        <div className="wk-sec-h"><h4>The Planner&apos;s brief</h4><span>what it opens with, read from the issue</span></div>
        <div className="wk-detail">
          <pre className="wk-small wk-brief">{got.brief}</pre>
          <p className="quiet wk-small mono">{got.cwd}</p>
        </div>
      </section>
    </div>
  );
  const k = got.payload, pm = k.pm;
  const list = (items: string[], none: string) => (items.length ? <ul className="wk-list">{items.map((x, i) => <li key={i}>{x}</li>)}</ul> : <p className="quiet wk-small">{none}</p>);
  return (
    <div className="wk-kick">
      <section className="wk-sec">
        <div className="wk-sec-h"><h4>Kick off</h4><span>starts one Planner with this payload</span></div>
        <div className="wk-detail">
          <label className="wk-small" htmlFor={`kick-${ticketKey}`}>Your words (optional), carried to the Planner</label>
          <textarea id={`kick-${ticketKey}`} className="wk-words" rows={3} value={words} onChange={(e) => setWords(e.target.value)} placeholder={`let's work on ${ticketKey}`} />
          <button type="button" className="pri" disabled={busy} onClick={() => void go()}>{busy ? "Kicking off…" : "Kick off"}</button>
          <p className="quiet wk-small">Telling the project manager &ldquo;let&apos;s work on {ticketKey}&rdquo; sends this same payload. Nothing is built until you approve the plan.</p>
        </div>
      </section>
      <section className="wk-sec">
        <div className="wk-sec-h"><h4>The kick-off payload</h4><span>what the Planner gets, read from the project manager&apos;s records</span></div>
        <div className="wk-detail">
          <h5>The ticket</h5>
          <p>{k.ticket.key} · {k.ticket.title} · {k.ticket.status}{k.ticket.due ? ` · due ${k.ticket.due}` : ""}</p>
          {list(k.subtasks.map((s) => `${s.key} ${s.title} [${s.status}]${s.criteria.length ? ` · ${s.criteria.length} criteria` : ""}`), "No sub-tasks in Jira.")}
          <h5>From the project manager&apos;s doc{pm.epic ? ` (${pm.epic})` : ""}</h5>
          {list([...pm.doc.map((d) => `${d.title} (${d.chapter}): ${d.line}`), ...(pm.standing ? [`Where things stand${pm.standing.outlook ? ` (${pm.standing.outlook})` : ""}: ${pm.standing.headline}`] : [])], pm.epic ? "Its doc has nothing on this ticket." : "This ticket is in no project, so there's no project manager's doc.")}
          <h5>Waiting</h5>
          {list(pm.waiting.map((w) => `${w.what} (on ${w.on})`), "Nothing is waiting on this ticket.")}
          <h5>Already decided</h5>
          {list(pm.decisions.map((d) => d.replace(/^- /, "")), "No decisions yet on this ticket.")}
          <h5>Its pull requests</h5>
          {list(pm.prs.map((p) => `${p.repo} #${p.number} ${p.title} (${p.waits})`), "None open.")}
          <h5>The project manager&apos;s last report</h5>
          {list(pm.report, "Its last report doesn't name this ticket.")}
          <p className="quiet wk-small mono">{got.file}</p>
        </div>
      </section>
    </div>
  );
}
