"use client";
// The side panel for a project: what it is, its task leads (worst first), and the way to its group on the Gantt.
// A project with a live project manager is that agent too: the panel shows its state and
// report, opens its chat, or starts it (Lannon's call: `ops lead pm <EPIC>` behind the app).
import type { Seat } from "@v2/lib/flow";
import { post, shortDay, showTerm } from "@v2/lib/flow-ui";
import { peopleOf } from "@v2/lib/people";
import { dotWord, prReady } from "@v2/lib/status-dot";
import { Owner, St, Step } from "../flow-canvas";
import { ReportOn } from "../report-on";
import { Panel, ReportBlock, useAct } from "./parts";

export function ProjectPanel({ s, now, byId, folded, onFold, onClose, onPick, onGantt, talking, onTalk, toast, onNote, onLand, onWorkshop }: { onWorkshop?: () => void; onNote?: () => void; onLand: (r: unknown) => void; s: Seat; now: number; byId: Map<string, Seat>; folded: boolean; onFold: () => void; onClose: () => void; onPick: (id: string) => void; onGantt: () => void; talking: boolean; onTalk: () => void; toast: (t: string) => void }) {
  const p = s.project!;
  const r = s.report;
  const { busy, act } = useAct(toast);
  const rank = (m: Seat) => (m.report?.health === "blocked" ? 0 : m.state === "waiting" ? 1 : (m.ticket?.lateDays ?? 0) > 0 ? 2 : (m.report?.blocked?.length ?? 0) > 0 ? 3 : m.live ? 4 : 5);
  // In the project's order (its Blocks links, else planned dates); within a step, worst first.
  const mgrs = [...byId.values()].filter((m) => m.parent === s.id && m.kind === "manager").sort((a, b) => (a.order?.step ?? 99) - (b.order?.step ?? 99) || rank(a) - rank(b));
  const sess = s.chat;
  return (
    <Panel s={s} onClose={onClose}>
      <div className="fm-p-k">{p.epic ? "Project manager" : "No project"} · under the {byId.get(s.parent ?? "")?.title ?? "director"}</div>
      <h2>{p.epic ? s.title : "Tickets with no project"}</h2>
      <p className="fm-p-task">{p.epic ? <span className="mono">{p.epic}</span> : s.task}{p.planEnd ? ` · ${p.planStart ? `${shortDay(p.planStart)} – ` : "due "}${shortDay(p.planEnd)}` : ""}</p>
      <p className="fm-p-st">{p.open} open{p.blocked ? ` · ${p.blocked} blocked` : ""}{p.late ? ` · ${p.late} late` : ""}{p.waiting ? ` · ${p.waiting} waiting` : ""}</p>
      {p.epic && p.open > 0 && <p className={`fm-p-order${p.orderBy === "dates" ? " guess" : ""}`}>{p.orderBy === "links" ? "In order: from the tickets' Blocks links in Jira" : "In planned-date order: no Blocks links between its tickets in Jira yet"}{p.loops?.length ? ` · ⚠ links go in a circle: ${p.loops.join(", ")}` : ""}</p>}
      {p.epic && <p className={`fm-p-st s-${s.stuck ? "stuck" : s.state}`}><St s={s} />{s.state === "working" && !s.stuck ? ` · ${s.doing}` : ""}{!s.live && !sess ? " · start it to talk to this project" : ""}</p>}
      {s.ask && <p className="fm-p-ask"><b>Asking you:</b> {s.ask}</p>}
      <div className="fm-p-acts">
        {p.epic && sess && !talking && <button type="button" className="fm-pri" onClick={onTalk}>{s.live ? "Talk to it" : "Read its chat"}</button>}
        {p.epic && !s.live && !sess && <button type="button" className="fm-pri" disabled={!!busy} onClick={() => void act(`Starting the ${p.epic} project manager`, () => post(`/api/lead/pm/${p.epic}`).then(onLand))} title="Open a project manager for this epic: it reads its tickets' reports and reports to the director">Start a project manager</button>}
        {p.epic && !s.live && sess && <button type="button" disabled={!!busy} onClick={() => void act(`Reopening the ${p.epic} project manager`, () => post("/api/resume", { ticket: sess.ticketId, segment: sess.segmentId }).then(onLand))}>Reopen it</button>}
        {s.live && sess && s.stuck && s.canAnswer && <button type="button" className="fm-pri" disabled={!!busy} onClick={() => void act(`Answered the prompt for ${s.title}`, () => post(`/api/session/${sess.ticketId}/${sess.segmentId}`, { answerPrompt: true }))}>Answer the prompt</button>}
        {s.live && sess && <button type="button" disabled={!!busy} onClick={() => void act("Showing its terminal", () => showTerm(sess, onLand))}>Show terminal</button>}
        {onWorkshop && <button type="button" onClick={onWorkshop} title="The epic's roadmap: its tickets in order, their dates, and the done ones kept">Its Workshop</button>}
        <button type="button" className={p.epic && (s.live || sess) ? undefined : "fm-pri"} onClick={onGantt}>On the Gantt →</button>
        {onNote && <button type="button" onClick={onNote} title="A sticky beside this card, connected to it: its send icon files it in this project's running doc">Add note</button>}
        <button type="button" onClick={onFold}>{folded ? "Show its task leads" : "Fold its task leads away"}</button>
        {p.epic && <ReportOn on={p.epic} name={s.title} />}
        {p.url && <a href={p.url} target="_blank" rel="noreferrer">Jira ↗</a>}
      </div>
      {p.owners.some((o) => o.trim()) && (
        <p className="fm-p-people">Report on{peopleOf(p.owners).filter((x) => x.name).map((x) => <ReportOn key={x.name} on={x.name} name={x.name} className="ro-person" label={x.name} />)}</p>
      )}
      {r && <ReportBlock r={r} now={now} />}
      {!folded && (
        <ul className="fm-p-mgrs">
          {mgrs.map((m) => (
            <li key={m.id}><button type="button" onClick={() => onPick(m.id)}>
              <b>{m.order && <Step o={m.order} />}{m.ticket && <Owner name={m.ticket.owner} size="s" />}{m.task}</b>
              <span>{m.title}{m.ticket ? ` · ${m.ticket.owner || "unassigned"}` : ""}{m.order?.waitsOn.length ? ` · after ${m.order.waitsOn.join(", ")}` : ""} · {m.report?.health === "blocked" ? "blocked" : m.state === "waiting" ? "asking you" : m.ticket && m.ticket.lateDays > 0 ? `${m.ticket.lateDays}d late` : (m.report?.blocked?.length ?? 0) > 0 ? `waiting on ${m.report!.blocked[0].on}` : dotWord(m.state, null, prReady(m.pr))}</span>
            </button></li>
          ))}
          {!mgrs.length && <li className="quiet">No open tickets in it.</li>}
        </ul>
      )}
    </Panel>
  );
}
