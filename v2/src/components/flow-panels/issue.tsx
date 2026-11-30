"use client";
// One of Mission Control's GitHub issues: what it asks, and one button to start a session on
// it (ops launch gh#N, in its own worktree, like a task lead) or to talk to the one that's on it.
// Plan first or Build now (gh#220): Plan first is pre-picked on a big issue; its plan then shows on the leaf and opens beside the map.
import { useState } from "react";
import type { Seat } from "@v2/lib/flow";
import { post } from "@v2/lib/flow-ui";
import { issueDoor } from "@v2/lib/workshop-doors";
import { planLine } from "@/lib/plan";
import { St } from "../flow-canvas";
import { StatusDot } from "../status-dot";
import { Asks, Panel } from "./parts";

export function IssuePanel({ s, onClose, talking, onTalk, toast, onLand, onPlan }: { s: Seat; onLand: (r: unknown) => void; onClose: () => void; talking: boolean; onTalk: () => void; toast: (t: string) => void; onPlan: (key: string) => void }) {
  const i = s.issue!, door = issueDoor(s)!;
  const [busy, setBusy] = useState(false);
  const start = async (plan?: boolean) => {
    setBusy(true);
    try { const r = await post("/api/launch", { issue: i.number, ...(plan === undefined ? {} : { plan }) }) as { already_open?: boolean; note?: string }; onLand(r); toast(r.already_open ? `#${i.number}'s session is already open: its terminal is here` : r.note ?? `Starting a session on #${i.number} · its terminal is here`); }
    catch (e) { toast(`Couldn't: ${(e as Error).message}`); }
    setBusy(false);
  };
  return (
    <Panel s={s} onClose={onClose}>
      <div className="fm-p-k">Task lead · GitHub issue · Mission Control</div>
      <h2>{i.title}</h2>
      <p className="fm-p-task"><span className="mono">#{i.number}</span>{i.assignee ? ` · ${i.assignee}` : " · unassigned"}{i.milestone ? ` · ${i.milestone}` : ""} · opened {new Date(i.createdAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</p>
      {i.labels.length > 0 && <div className="fm-c-labels">{i.labels.map((l) => <span key={l}>{l}</span>)}</div>}
      <p className={`fm-p-st s-${s.stuck ? "stuck" : s.state}`}>{s.chat || s.stuck ? <St s={s} /> : <><StatusDot state={null} />No session has worked on it yet</>}{s.state === "working" && !s.stuck ? ` · ${s.doing}` : ""}</p>
      <Asks s={s} toast={toast} />
      {s.plan && <p className="fm-p-plan">{planLine(s.plan)}</p>}
      <div className="fm-p-acts">
        {s.chat && !talking && <button type="button" className="fm-pri" onClick={onTalk}>{s.live ? "Talk to it" : "Read its chat"}</button>}
        {/* Its Workshop (gh#311): the plan once there is one, else the kick-off on gh#N. */}
        <button type="button" className={s.plan && !(s.chat && !talking) ? "fm-pri" : undefined} onClick={() => onPlan(door.key)} title={s.plan ? undefined : "Opens the Workshop on the kick-off: the brief its Planner will get, and the button that starts it (Plan first)"}>{door.label}</button>
        {!s.live && s.plan && s.plan.status !== "approved" && <button type="button" disabled={busy} onClick={() => void start()} title="Its Planner's window again, in its own conversation">Wake its Planner</button>}
        {!s.live && !s.plan && <>
          <button type="button" className={i.big && !(s.chat && !talking) ? "fm-pri" : undefined} disabled={busy} onClick={() => void start(true)} title="A Planner reads the issue and the code, and draws the steps and the design for you to approve before anything is built">Plan first</button>
          <button type="button" className={!i.big && !(s.chat && !talking) ? "fm-pri" : undefined} disabled={busy} onClick={() => void start(false)} title="Opens a session on this issue in its own worktree and branch, as today">{s.chat ? "Build now · another session" : "Build now"}</button>
        </>}
        <a href={i.url} target="_blank" rel="noreferrer">GitHub ↗</a>
      </div>
    </Panel>
  );
}
