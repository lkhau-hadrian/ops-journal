"use client";
// The side panel for one of Mission Control's epics (gh#248): every open sub-issue with its Builder's
// state, its PM's Workshop (gh#317: the roadmap of gh#N, read from GitHub), and the way to GitHub.
import * as React from "react";
import { useState } from "react";
import type { Seat } from "@v2/lib/flow";
import { deptColor } from "@v2/lib/depts";
import { progressLine } from "@v2/lib/mc-epics";
import { dotWord } from "@v2/lib/status-dot";
import { asDot, subWord } from "../mc-epic";
import { StatusDot } from "../status-dot";

export function EpicPanel({ s, byId, folded, onFold, onClose, onPick, talking, onTalk, toast, onLand, onWorkshop }: { onWorkshop?: () => void; s: Seat; byId: Map<string, Seat>; folded: boolean; onFold: () => void; onClose: () => void; onPick: (id: string) => void; talking: boolean; onTalk: () => void; toast: (t: string) => void; onLand: (r: unknown) => void }) {
  const e = s.epic!;
  const [busy, setBusy] = useState(false);
  // Its project manager (ops lead pm gh#N), started or reopened the way a Jira project's is.
  const act = async (label: string, url: string, body?: unknown) => {
    setBusy(true);
    try {
      const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(b.error ?? `HTTP ${r.status}`);
      onLand(b); toast(label);
    } catch (err) { toast(`Couldn't: ${(err as Error).message}`); }
    setBusy(false);
  };
  return (
    <div className="fm-panel" style={{ "--c": deptColor(s.dept ?? "") ?? "var(--ink-3)" } as React.CSSProperties}>
      <button type="button" className="sm-x" onClick={onClose} aria-label="Close">×</button>
      <div className="fm-p-k">Project manager · under the {byId.get(s.parent ?? "")?.title ?? "director"}</div>
      <h2>{s.title}</h2>
      <p className="fm-p-task"><span className="mono">{s.task}</span> · {progressLine(e)}{e.subs.length ? ` · ${e.subs.length} open` : ""}</p>
      <p className={`fm-p-st s-${s.stuck ? "stuck" : s.state}`}><StatusDot state={s.chat ? s.state : null} stuck={s.stuck} />{s.chat || s.stuck ? dotWord(s.state, s.stuck) : "No project manager yet"}{s.state === "working" && !s.stuck ? ` · ${s.doing}` : ""}</p>
      {s.ask && <p className="fm-p-ask"><b>Asking you:</b> {s.ask}</p>}
      {s.pr && <a className={`fm-p-pr on-${s.pr.waits.on}`} href={s.pr.url} target="_blank" rel="noreferrer"><b>PR #{s.pr.number}</b> {s.pr.waits.why} ↗</a>}
      <div className="fm-p-acts">
        {s.chat && !talking && <button type="button" className="fm-pri" onClick={onTalk}>{s.live ? "Talk to it" : "Read its chat"}</button>}
        {!s.live && !s.chat && <button type="button" className="fm-pri" disabled={busy} onClick={() => void act(`Starting the ${s.task} project manager`, `/api/lead/pm/${encodeURIComponent(s.task)}`)} title="Open a project manager for this epic: it reads its sub-issues and reports to the director">Start a project manager</button>}
        {!s.live && s.chat && <button type="button" disabled={busy} onClick={() => void act(`Reopening the ${s.task} project manager`, "/api/resume", { ticket: s.chat!.ticketId, segment: s.chat!.segmentId })}>Reopen it</button>}
        {onWorkshop && <button type="button" onClick={onWorkshop} title="The epic's roadmap: its sub-issues in order, their dates, and the closed ones kept">Its Workshop</button>}
        {e.hidden > 0 || !folded ? <button type="button" onClick={onFold}>{folded ? `Show all ${e.subs.length} on the map` : "Fold to the running ones"}</button> : null}
        <a href={e.url} target="_blank" rel="noreferrer">GitHub ↗</a>
      </div>
      <ul className="fm-p-mgrs">
        {e.subs.map((x) => {
          const on = byId.has(`issue:${x.number}`);
          const body = <><b><StatusDot {...asDot(x.state)} />#{x.number} {x.title}</b><span>{x.live ? `Builder ${subWord(x.state)}` : "no session running"}{on ? "" : " · folded"}</span></>;
          return <li key={x.number}>{on ? <button type="button" onClick={() => onPick(`issue:${x.number}`)}>{body}</button> : <a href={x.url} target="_blank" rel="noreferrer">{body}</a>}</li>;
        })}
        {!e.subs.length && <li className="quiet">No open sub-issues.</li>}
      </ul>
      {e.done > 0 && <p className="quiet">{e.done} closed sub-issue{e.done === 1 ? "" : "s"} counted above, not drawn.</p>}
    </div>
  );
}
