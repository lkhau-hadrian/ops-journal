"use client";
// One of Mission Control's epics on the flow map (gh#248): an issue with sub-issues, a project
// under the Mission Control director like a Jira epic under Legal's, its project manager's seat
// (pm gh#N) and its open sub-issues as the task leads under it. The card: PROJECT MANAGER and
// its state, the epic's title and number, its progress, a strip of its sub-issues' states and
// the "+N more" chip that unfolds the rest. Its side panel is flow-panels/epic.tsx (gh#389).
import * as React from "react";
import type { Seat } from "@v2/lib/flow";
import { progressLine, type SubState } from "@v2/lib/mc-epics";
import { dotWord } from "@v2/lib/status-dot";
import { StatusDot } from "./status-dot";
import { VerifyMark } from "./verify-mark";

// A sub-issue's Builder as #200's LED reads it: stuck is a running seat that can't go on.
export const asDot = (st: SubState) => ({ state: st === "stuck" ? ("working" as const) : st, stuck: st === "stuck" });
export const subWord = (st: SubState) => dotWord(asDot(st).state, asDot(st).stuck);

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
