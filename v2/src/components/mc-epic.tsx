"use client";
// One of Mission Control's epics on the flow map (gh#248): an issue with sub-issues, a project
// under the Mission Control director like a Jira epic under Legal's, its project manager's seat
// (pm gh#N) and its open sub-issues as the task leads under it. The card: PROJECT MANAGER and
// its state, the epic's title and number, its progress, a strip of its sub-issues' states and
// the "+N more" chip that unfolds the rest. The panel: every open sub-issue with its Builder's
// state, its PM's Workshop (gh#317: the roadmap of gh#N, read from GitHub), and the way to GitHub.
import * as React from "react";
import { useState } from "react";
import type { Seat } from "@v2/lib/flow";
import { deptColor } from "@v2/lib/depts";
import { progressLine, type SubState } from "@v2/lib/mc-epics";
import { dotWord } from "@v2/lib/status-dot";
import { StatusDot } from "./status-dot";
import { VerifyMark } from "./verify-mark";

// A sub-issue's Builder as #200's LED reads it: stuck is a running seat that can't go on.
const asDot = (st: SubState) => ({ state: st === "stuck" ? ("working" as const) : st, stuck: st === "stuck" });
const subWord = (st: SubState) => dotWord(asDot(st).state, asDot(st).stuck);

export function EpicCard({ s, folded, onFold, pr }: { s: Seat; folded: boolean; onFold: () => void; pr?: React.ReactNode }) {
  const e = s.epic!;
  const chip = folded ? (e.hidden > 0 ? `+${e.hidden} more` : null) : e.subs.some((x) => !x.live) ? "fold" : null;
  return (
    <>
      <div className="fm-c-row">
        <span className="fm-c-lvl">Project manager</span>
        <span className={`fm-c-st s-${s.stuck ? "stuck" : s.state}`}><StatusDot state={s.chat ? s.state : null} stuck={s.stuck} />{dotWord(s.chat ? s.state : null, s.stuck)}</span>
      </div>
      {s.verify && <VerifyMark v={s.verify} />}
      <div className="fm-c-name wrap">{s.title}</div>
      <div className="fm-c-key">{s.task} · epic</div>
      <div className="fm-c-proj"><b>{progressLine(e)}</b></div>
      <div className="fm-c-subs fm-epic-subs" title={`${e.done} closed · ${e.subs.length} open`}>
        {Array.from({ length: e.done }, (_, i) => <i key={`d${i}`} className="s-done" />)}
        {e.subs.map((x) => <i key={x.number} className={`s-${x.state}`} title={`#${x.number} · ${subWord(x.state)}`} />)}
        {chip && <button type="button" className="fm-epic-more" onPointerDown={(ev) => ev.stopPropagation()} onClick={(ev) => { ev.stopPropagation(); onFold(); }}
          title={folded ? "Show every open sub-issue under it" : "Fold it to its running sub-issues"}>{chip}</button>}
      </div>
      {pr}
      {s.state === "working" && !s.stuck && <div className="fm-c-doing">{s.doing}</div>}
      {s.state === "waiting" && s.ask && <div className="fm-c-ask">“{s.ask}”</div>}
    </>
  );
}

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
