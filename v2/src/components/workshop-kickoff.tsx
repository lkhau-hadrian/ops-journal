"use client";
// The Workshop before a plan (gh#193 193-4): the kick-off. It shows the payload the Planner will get,
// read now from the project manager's own records (GET /api/kickoff/<KEY>, ops kickoff --dry), takes
// his words, and Kick off starts one Planner with it (POST, ops kickoff --by workshop). Telling the PM
// "let's work on <KEY>" sends the same payload. An issue's (gh#311) is Plan first: the brief its Planner opens with.
// While it reads, each source shows as it answers (gh#320, ?progress=1), and a slow one by name. A ticket on the build loop
// (gh#331) shows what each sub-task becomes, and Kick off onto a plan sends --from-loop. Client component: types only.
import { useEffect, useState } from "react";
import type { Kickoff } from "@/lib/kickoff";
import type { Becomes } from "@/lib/kickoff-loop";
import type { AgentNode } from "@/lib/plan-agents";
import { nodeLook } from "@v2/lib/workshop";
import { useCols } from "./workshop";
import { AgentGraph } from "./workshop-graph";

type Got = { payload: Kickoff; file: string; open: string; becomes?: Becomes[] } | { brief: string; cwd: string } | { error: string };
type Src = { label: string; ms?: number; late?: true };

/** The kick-off's sources, each with its time once it answers (gh#320). */
function Sources({ srcs, stopped }: { srcs: Src[]; stopped?: boolean }) {
  if (!srcs.length) return null;
  return (
    <ul className="wk-srcs">
      {srcs.map((x) => <li key={x.label} className={x.late ? "late" : x.ms === undefined ? "wait" : ""}><span>{x.label}</span><span className="mono">{x.late ? `too slow, ${(x.ms! / 1000).toFixed(1)} s` : x.ms === undefined ? (stopped ? "not read" : "waiting…") : `${x.ms} ms`}</span></li>)}
    </ul>
  );
}

/** "What each sub-task becomes" (gh#331, §6.2): a ticket on the loop, one row per sub-task, by the Q11 rule. */
function BecomesTable({ rows, branch }: { rows: Becomes[]; branch: string }) {
  return (
    <section className="wk-sec">
      <div className="wk-sec-h"><h4>What each sub-task becomes</h4><span>on the loop now, on {branch}</span></div>
      <div className="wk-detail">
        <div className="wk-becomes">
          <table>
            <thead><tr><th>Sub-task</th><th>On the loop</th><th>In Jira</th><th>Becomes</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.key} className={r.kind}>
                <td className="mono" title={r.title}>{r.key}</td><td>{r.loop}</td><td>{r.jira || "—"}</td><td className="to">{r.becomes}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        <p className="quiet wk-small">Done means merged on GitHub or Done in Jira. Closed without a merge isn&apos;t done: its change set starts from its tag. The running one keeps going while the Planner draws, and nothing restarts.</p>
      </div>
    </section>
  );
}

// The kick-off's agents: the task lead and the Planner that Kick off starts; the rest is the Planner's to propose.
const KICK_NODES: AgentNode[] = [{ id: "lead", kind: "lead", label: "Task lead", steps: [] }, { id: "planner", kind: "planner", label: "Planner", steps: [] }];
const KICK_EDGES = [{ from: "lead", to: "planner", label: "kick-off payload" }, { from: "planner", to: "lead", label: "the plan", back: true }];

/** `head` draws the header (the Workshop's, with Kick off and Auto in it), given what Kick off does, whether it's under way, and whether it's from the loop. */
export function KickoffView({ ticketKey, onDone, onToast, head }: { ticketKey: string; onDone: () => void; onToast: (t: string) => void; head?: (go: () => void, busy: boolean, fromLoop: boolean) => React.ReactNode }) {
  const [ref, cols] = useCols();
  const [got, setGot] = useState<Got | null>(null);
  const [srcs, setSrcs] = useState<Src[]>([]);
  const [words, setWords] = useState("");
  const [busy, setBusy] = useState(false);
  const fromLoop = !!got && "payload" in got && !!got.becomes;
  useEffect(() => {
    let alive = true;
    const take = (l: string) => {
      const j = JSON.parse(l) as { sources?: Record<string, string>; progress?: { label: string; ms: number; late?: true }; done?: Got; error?: string };
      if (j.sources) setSrcs(Object.values(j.sources).map((label) => ({ label })));
      if (j.progress) { const p = j.progress; setSrcs((xs) => xs.map((x) => (x.label === p.label ? { label: x.label, ms: p.ms, ...(p.late ? { late: true as const } : {}) } : x))); }
      if (j.done) setGot(j.done);
      else if ("error" in j) setGot({ error: j.error || "The kick-off stopped without saying why" });
    };
    (async () => {
      const r = await fetch(`/api/kickoff/${encodeURIComponent(ticketKey)}?progress=1`, { cache: "no-store" });
      if (!r.body || !(r.headers.get("content-type") ?? "").includes("ndjson")) { const b = await r.json(); if (alive) setGot(b); return; }
      const read = r.body.getReader(), dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { done, value } = await read.read();
        if (!alive) { void read.cancel(); return; }
        buf += dec.decode(value, { stream: !done });
        for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (l) take(l); }
        if (done) break;
      }
      if (buf.trim()) take(buf.trim());
    })().catch(() => { if (alive) setGot((g) => g ?? { error: "Couldn't reach Mission Control" }); });
    return () => { alive = false; };
  }, [ticketKey]);
  const go = async () => {
    setBusy(true);
    const r = await fetch(`/api/kickoff/${encodeURIComponent(ticketKey)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ words, ...(fromLoop ? { fromLoop: true } : {}) }) }).catch(() => null);
    const b = await r?.json().catch(() => ({}));
    setBusy(false);
    if (!r?.ok) { onToast(`Couldn't: ${b?.error ?? "Mission Control didn't answer"}`); return; }
    onToast(b.note ?? "Kicked off: the Planner is reading");
    onDone();
  };
  const top = head?.(() => void go(), busy, fromLoop);
  if (!got) return <div>{top}<p className="pc-wait">Reading the project manager&apos;s records…</p><Sources srcs={srcs} /></div>;
  if ("error" in got) return <div>{top}<p className="pc-err">{got.error}</p><Sources srcs={srcs} stopped /></div>;
  if ("brief" in got) return (
    <div className="wk-kick brief">
      {top}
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
  const k = got.payload, pm = k.pm, button = fromLoop ? "Kick off onto a plan" : "Kick off";
  const becomes = got.becomes && k.loop ? <BecomesTable rows={got.becomes} branch={k.loop.branch} /> : null;
  const list = (items: string[], none: string) => (items.length ? <ul className="wk-list">{items.map((x, i) => <li key={i}>{x}</li>)}</ul> : <p className="quiet wk-small">{none}</p>);
  const looks = Object.fromEntries(KICK_NODES.map((n) => [n.id, nodeLook(n, undefined, { key: ticketKey, plan: null, boxes: {} })]));
  const agents = (
    <section className="wk-sec">
      <div className="wk-sec-h"><h4>Agents</h4></div>
      <AgentGraph nodes={KICK_NODES} edges={KICK_EDGES} looks={looks} dir="kick" ticket={ticketKey} />
    </section>
  );
  const kick = (
    <section className="wk-sec">
      <div className="wk-sec-h"><h4>Kick off</h4></div>
      <div className="wk-detail">
        <label className="wk-small" htmlFor={`kick-${ticketKey}`}>Your words (optional), carried to the Planner</label>
        <textarea id={`kick-${ticketKey}`} className="wk-words" rows={3} value={words} onChange={(e) => setWords(e.target.value)} placeholder={`let's work on ${ticketKey}`} />
        <div className="wk-row"><button type="button" className="pri" disabled={busy} onClick={() => void go()}>{busy ? "Kicking off…" : button}</button>
          <span className="quiet wk-small">{fromLoop ? <>Starts one Planner beside the loop, with this payload. The running sub-task keeps going; on your approve its step takes over the loop&apos;s branch, seats and PR. Nothing is built anew until you approve the plan.</> : <>Starts one Planner with this payload. Saying &ldquo;let&apos;s work on {ticketKey}&rdquo; to the project manager sends the same one. Nothing is built until you approve the plan.</>}</span></div>
      </div>
    </section>
  );
  const payload = (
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
  );
  const time = <section className="wk-sec"><div className="wk-sec-h"><h4>Timeline</h4></div><p className="quiet wk-small">Drawn from the plan&apos;s steps once the Planner proposes them.</p></section>;
  const next = (
    <section className="wk-sec">
      <div className="wk-sec-h"><h4>What happens next</h4></div>
      <ol className="wk-list"><li>The task lead&apos;s inbox gets the payload</li><li>The Planner opens with it in its brief</li><li>When it proposes, the needs-you dot shows on the task lead</li></ol>
    </section>
  );
  // As the template lays it out: one column in the middle panel; two on a 15" page; three on a monitor.
  return (
    <div className="wk-kick">
      {top}
      <div ref={ref} className={`wk-kb c${cols}`}>
        {cols === 1 ? <>{kick}{becomes}{payload}{agents}{time}</>
          : cols === 2 ? <><div className="wk-col">{agents}{kick}{time}</div><div className="wk-col">{becomes}{payload}</div></>
          : <><div className="wk-col">{agents}{time}</div><div className="wk-col">{becomes}{payload}</div><div className="wk-col">{kick}{next}</div></>}
      </div>
    </div>
  );
}
