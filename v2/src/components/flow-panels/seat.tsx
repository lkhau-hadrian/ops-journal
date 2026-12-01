"use client";
// Everything about one seat, and every control for it, in one place. Each button runs the
// same `ops` command a terminal would, so the crew log reads the same whoever pressed it.
import { useState } from "react";
import type { Flow, Seat } from "@v2/lib/flow";
import { LEVEL, post, showTerm } from "@v2/lib/flow-ui";
import { planLine } from "@/lib/plan";
import { progressWord } from "@/lib/built";
import { St } from "../flow-canvas";
import { timing } from "../gantt-tab";
import { Asks, Panel, ReportBlock, useAct } from "./parts";

export function SeatPanel({ s, now, byId, onClose, talking, onTalk, toast, onGantt, gantts, onNote, onLand, onKickoff, onWorkshop }: { onKickoff?: () => void; onWorkshop?: () => void; onNote?: () => void; onLand: (r: unknown) => void; s: Seat; now: number; byId: Map<string, Seat>; onClose: () => void; talking: boolean; onTalk: () => void; toast: (t: string) => void; onGantt: (dept: string) => void; gantts: Flow["gantts"] }) {
  const r = s.report;
  const parent = s.parent ? byId.get(s.parent) : null;
  // A merge's toast carries the PR it opened.
  const { busy, act } = useAct(toast, (label, res) => { const pr = (res as { pr?: { url: string } } | undefined)?.pr; return pr ? `${label}: ${pr.url}` : label; });
  const [answer, setAnswer] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null); // a sub-task key awaiting "yes, hand it out"
  const key = s.kind === "manager" ? s.title : parent?.kind === "manager" ? parent.title : null;
  const workerId = s.id.startsWith("agent:") ? s.id.slice(6) : null;
  const held = new Set([...byId.values()].filter((x) => x.parent === s.id && x.subtask && (x.kind === "worker") && x.live).map((x) => x.subtask!.key));
  const sess = s.chat;
  return (
    <Panel s={s} onClose={onClose}>
      <div className="fm-p-k">{LEVEL[s.kind]}{parent ? ` · reports to ${parent.kind === "manager" ? `the ${parent.task.split(/[:.]/)[0].slice(0, 40)} task lead` : parent.title}` : ""}</div>
      {s.kind === "manager" ? <><h2>{s.task}</h2><p className="fm-p-task mono">{s.title}</p></>
        : s.subtask ? <><h2>{s.subtask.title}</h2><p className="fm-p-task">{s.title} · <span className="mono">{s.subtask.key}</span>{s.kind === "reviewer" ? " · reviewing" : ""}</p></>
        : <><h2>{s.title}</h2><p className="fm-p-task">{s.task}</p></>}
      <p className={`fm-p-st s-${s.stuck ? "stuck" : s.state}`}>{s.kind !== "you" && <St s={s} />}{s.state === "working" && !s.stuck ? ` · ${s.doing}` : ""}{s.workerState ? ` · ${s.workerState.replace("-", " ")}` : ""}{s.window ? ` · window ${s.window.split(":")[1]}` : ""}</p>
      <Asks s={s} toast={toast} />
      {(() => {
        // The ticket's timing in one line, with the way to its row on the Gantt tab.
        const m = s.kind === "manager" ? s : parent?.kind === "manager" ? parent : null;
        const g = m?.dept ? gantts.find((x) => x.dept === m.dept) : null;
        const row = g?.rows.find((r) => r.key === m?.title);
        if (!m || !g || !row) return null;
        return (
          <button type="button" className={`fm-p-when${row.lateDays > 0 ? " late" : ""}`} onClick={() => onGantt(m.dept!)} title="Show this ticket on the Gantt tab">
            <span>{timing(row, g.today)}</span><em>On the Gantt →</em>
          </button>
        );
      })()}
      <div className="fm-p-acts">
        {sess && s.kind !== "you" && !talking && <button type="button" className="fm-pri" onClick={onTalk}>{s.live ? "Talk to it" : "Read its chat"}</button>}
        {!s.live && s.kind === "vp" && <button type="button" className="fm-pri" disabled={!!busy} onClick={() => void act("Starting the VP", () => post("/api/lead/vp/all").then(onLand))}>Start it</button>}
        {!s.live && s.kind === "director" && s.dept && <button type="button" className="fm-pri" disabled={!!busy} onClick={() => void act(`Starting the ${s.title} · its chat opens here once it's up`, () => post(`/api/lead/director/${s.dept}`).then(onLand))}>{sess ? "Start a new one" : "Start it"}</button>}
        {s.kind === "manager" && !s.plan && onKickoff && <button type="button" className={sess ? undefined : "fm-pri"} onClick={onKickoff} title="Opens the Workshop on the kick-off: the payload the Planner will get from the project manager's records, and the button that starts it (gh#193)">Kick off…</button>}
        {!s.live && s.kind === "manager" && !sess && <button type="button" className="fm-pri" disabled={!!busy} onClick={() => void act(`Starting the ${s.title} task lead`, () => post("/api/launch", { key: s.title, manager: true }).then(onLand))}>Start a task lead</button>}
        {!s.live && sess && s.kind !== "you" && <button type="button" disabled={!!busy} onClick={() => void act(`Reopening ${s.title}`, () => post("/api/resume", { ticket: sess.ticketId, segment: sess.segmentId }).then(onLand))}>Reopen it</button>}
        {s.live && sess && s.stuck && s.canAnswer && <button type="button" className="fm-pri" disabled={!!busy} onClick={() => void act(`Answered the prompt for ${s.title}`, () => post(`/api/session/${sess.ticketId}/${sess.segmentId}`, { answerPrompt: true }))} title="Press the keys that answer the startup prompt it's stopped at">Answer the prompt</button>}
        {s.live && sess && s.state === "working" && <button type="button" disabled={!!busy} onClick={() => void act(`Interrupted ${s.title}`, () => post(`/api/session/${sess.ticketId}/${sess.segmentId}`, { interrupt: true }))} title="Press Esc in its terminal: it stops this step and waits">Interrupt</button>}
        {s.live && sess && <button type="button" disabled={!!busy} onClick={() => void act("Showing its terminal", () => showTerm(sess, onLand))}>Show terminal</button>}
        {workerId && key && s.workerState === "needs-you" && <button type="button" className="fm-pri" onClick={() => setAnswer(answer === null ? "" : null)}>Answer</button>}
        {workerId && key && s.workerState === "approved" && s.kind === "worker" && <><button type="button" className="fm-pri" disabled={!!busy} onClick={() => void act("Pull request opened", () => post(`/api/crew/${key}`, { action: "merge", agent: workerId }))}>Open a pull request</button><button type="button" disabled={!!busy} onClick={() => void act("Merged locally", () => post(`/api/crew/${key}`, { action: "merge-local", agent: workerId }))}>Merge locally</button></>}
        {workerId && key && s.live && s.workerState && ["working", "needs-you", "review", "changes", "approved"].includes(s.workerState) && <button type="button" disabled={!!busy} onClick={() => void act(`Stopped ${s.title}`, () => post(`/api/crew/${key}`, { action: "stop", agent: workerId }))} title="Closes its window; its branch keeps whatever it committed">Stop</button>}
        {onNote && <button type="button" onClick={onNote} title="A sticky beside this card, connected to it: its send icon files it in this department's running doc">Add note</button>}
        {s.ticket && <a href={s.ticket.url} target="_blank" rel="noreferrer">Jira ↗</a>}
        {s.kind === "manager" && s.dept && <a href={`/t/${s.dept}/${s.title}${s.loop ? "?tab=loop" : ""}`}>{s.loop ? "Its workspace →" : "Its map →"}</a>}
        {(s.kind === "builder" || s.kind === "reviewer") && parent?.dept && !parent.issue && <a href={`/t/${parent.dept}/${parent.title}?tab=loop`}>The ticket’s workspace →</a>}
        {s.kind === "director" && s.dept && s.dept !== "mc" && <a href={s.dept === "legal" ? "/" : `/d/${s.dept}`}>Its Gantt →</a>}
        {onWorkshop && <button type="button" onClick={onWorkshop} title="Every epic's lanes on one Gantt, the links between them, and the PMs waiting on you">Its Workshop</button>}
        {s.kind === "director" && s.dept === "mc" && <a href="https://github.com/lkhau-hadrian/ops-journal/issues" target="_blank" rel="noreferrer">Its issues ↗</a>}
      </div>
      {answer !== null && workerId && key && (
        <form className="ib-answer" onSubmit={(e) => { e.preventDefault(); const t = answer.trim(); if (!t) return; void act(`Sent to ${s.title}`, () => post(`/api/crew/${key}`, { action: "tell", agent: workerId, text: t })).then(() => setAnswer(null)); }}>
          <textarea value={answer} onChange={(e) => setAnswer(e.target.value)} rows={3} placeholder={`Your answer to ${s.title}…`} autoFocus onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) (e.currentTarget.form as HTMLFormElement).requestSubmit(); }} />
          <div><button type="submit" className="pri" disabled={!answer.trim() || !!busy}>Send</button><button type="button" onClick={() => setAnswer(null)}>Cancel</button><span className="quiet">⌘↵ sends</span></div>
        </form>
      )}
      {(s.kind === "manager" || s.kind === "planner") && s.plan && <p className="fm-p-plan">{planLine(s.plan)} · it&apos;s open beside the map</p>}
      {s.subtasks && s.subtasks.length > 0 && !s.plan && (
        <>
          <h4>Sub-tasks · {s.progress ? progressWord(s.progress) : `${s.subtasks.filter((x) => x.status === "done").length}/${s.subtasks.length}`}</h4>
          <ol className="fm-p-subs">{s.subtasks.map((x) => (
            <li key={x.key} className={`s-${x.status}`}>
              <b>{x.key}</b> {x.title}{x.requirement ? <em> · requirement</em> : null}
              {held.has(x.key) && <em> · an agent has it</em>}
              {x.status !== "done" && !x.requirement && !held.has(x.key) && key && (
                confirm === x.key
                  ? <span className="fm-hand"><button type="button" className="pri" disabled={!!busy} onClick={() => { setConfirm(null); void act(`Handed ${x.key} to an agent`, () => post(`/api/crew/${key}`, { action: "hand", subtask: x.key })); }}>Yes, hand it out</button><button type="button" onClick={() => setConfirm(null)}>No</button></span>
                  : <button type="button" className="fm-hand-b" onClick={() => setConfirm(x.key)}>Hand to an agent</button>
              )}
            </li>
          ))}</ol>
        </>
      )}
      {s.lastSaid.length > 3 && <><h4>Last said</h4><p className="fm-p-said">“{s.lastSaid}”</p></>}
      {r && <ReportBlock r={r} now={now} />}
      <h4>Its messages</h4>
    </Panel>
  );
}
