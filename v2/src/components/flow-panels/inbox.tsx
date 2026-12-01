"use client";
// The inbox: what needs Lannon, in one short queue, each line with its buttons. Questions
// and stuck seats first, approved work next, then the decisions the reports ask for. A
// button does the thing itself (opens the PR, sends the answer) and the line disappears when
// the record behind it changes. Re-reads every 5 seconds.
import { useCallback, useEffect, useState } from "react";
import type { Action, Item } from "@v2/lib/inbox";
import { deptColor } from "@v2/lib/depts";
import { AskOptions } from "../ask-options";
import { PlanGraph } from "../plan-view";

const KIND: Record<Item["kind"], string> = { stuck: "Stuck", question: "Question", approve: "Ready to go in", plan: "Plan to approve", decision: "Decision", undelivered: "Not delivered", unsent: "Unsent", choice: "Question", permission: "Permission", rebase: "Behind main", merged: "Merged", flag: "Flag", jump: "Jump", defect: "Defect" };
const ago = (iso: string, now: number) => { const s = Math.max(0, (now - Date.parse(iso)) / 1000); return s < 3600 ? `${Math.max(1, Math.round(s / 60))}m` : s < 86400 ? `${Math.round(s / 3600)}h` : `${Math.round(s / 86400)}d`; };

async function post(url: string, body: unknown) {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(b.error ?? `HTTP ${r.status}`);
  return b;
}

export function InboxPanel({ onSeat, onTalk, onToast }: { onSeat: (seatId: string) => void; onTalk: (label: string, ticketId: string, segmentId: string, dept: string | null) => void; onToast: (t: string) => void }) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [now, setNow] = useState(0);
  const [open, setOpen] = useState<string | null>(null); // item showing its answer box
  const [text, setText] = useState("");
  const [busy, setBusy] = useState("");
  const [report, setReport] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await fetch("/api/inbox", { cache: "no-store" }).catch(() => null);
    if (r?.ok) { setItems(((await r.json()) as { items: Item[] }).items); setNow(Date.now()); }
  }, []);
  useEffect(() => { void load(); const t = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, 5000); return () => window.clearInterval(t); }, [load]);

  const run = async (it: Item, a: Action) => {
    setBusy(it.id + a.do);
    try {
      if (a.do === "talk") onTalk(it.who, a.ticketId, a.segmentId, it.dept);
      else if (a.do === "report" || a.do === "jira") setReport(a.url);
      else if (a.do === "resume") { await post("/api/resume", { ticket: a.ticketId, segment: a.segmentId }); onToast(`Reopening ${it.who}`); }
      else if (a.do === "resend") { await post("/api/undelivered", { id: a.id, action: "resend" }); onToast(`Sent to ${it.who}`); }
      else if (a.do === "dismiss") { await post("/api/undelivered", { id: a.id, action: "dismiss" }); onToast("Dismissed"); }
      else if (a.do === "choose") { const r = await post("/api/choice", { id: a.id, n: a.n }) as { cleared?: boolean }; onToast(r.cleared ? `Chose ${a.label} in ${it.who}'s window` : `Pressed ${a.label} in ${it.who}'s window; the line clears once it takes it`); }
      else if (a.do === "rebase") { const r = await post("/api/rebase", { key: it.key, subtask: it.subtask, to: a.to, action: a.push ? "push" : "leave" }) as { text?: string }; onToast(r.text ?? (a.push ? "Pushed" : "Left as it is")); void load(); }
      else if (a.do === "send-unsent") { await post("/api/unsent", { id: a.id, action: "send" }); onToast(`Sent in ${it.who}`); }
      else if (a.do === "dismiss-unsent") { await post("/api/unsent", { id: a.id, action: "dismiss" }); onToast("Dismissed"); }
      else if (a.do === "permit") { const r = await post("/api/permission", { id: a.id, answer: a.answer }) as { cleared?: boolean }; onToast(`${a.label}: ${r.cleared ? `answered in ${it.who}'s window` : `sent to ${it.who}'s window, waiting for it to take it`}`); }
      else if (a.do === "jump") { const r = await post("/api/jump", { id: a.id, pick: a.pick }) as { said?: string }; onToast(r.said ?? `${a.label}: carried to ${it.key}`); }
      else if (a.do === "allow-list") { await post("/api/permission", { d1: a.choice }); onToast(`D1 recorded: ${a.label}. Seats still ask until the list is applied to them`); }
      else if (a.do === "after-merge") { const r = await post("/api/after-merge", { id: a.id, answer: a.answer, key: a.key }) as { note?: string }; onToast(r.note ?? a.label); }
      else if (a.do === "answer-prompt") { await post(`/api/session/${a.ticketId}/${a.segmentId}`, { answerPrompt: true }); onToast(`Answered the prompt for ${it.who}`); }
      else if (a.do === "merge" || a.do === "merge-local") { const r = await post(`/api/crew/${it.key}`, { action: a.do, agent: a.agent }) as { pr?: { url: string } }; onToast(a.do === "merge" ? `Pull request opened${r.pr ? `: ${r.pr.url}` : ""}` : "Merged locally"); }
      else if (a.do === "plan-approve") { await post(`/api/plan/${encodeURIComponent(it.key!)}`, { action: "approve", revision: a.revision }); onToast(`Approved plan r${a.revision}. Nothing is built yet: steps start once the scheduler runs them`); }
      else if (a.do === "plan-change") {
        if (open !== it.id) { setOpen(it.id); setText(""); setBusy(""); return; }
        const t = text.trim(); if (!t) { setBusy(""); return; }
        await post(`/api/plan/${encodeURIComponent(it.key!)}`, { action: "change", note: t });
        onToast("Sent to the Planner: it redraws, and the next revision replaces this one"); setOpen(null); setText("");
      }
      else if (a.do === "tell") {
        if (open !== it.id) { setOpen(it.id); setText(""); setBusy(""); return; }
        const t = text.trim(); if (!t) { setBusy(""); return; }
        await post(`/api/crew/${it.key}`, { action: "tell", agent: a.agent, text: t });
        onToast(`Sent to ${it.who}`); setOpen(null); setText("");
      }
    } catch (e) { onToast(`Couldn't: ${(e as Error).message}`); }
    setBusy(""); void load();
  };

  if (!items) return <div className="fm-side-h"><h2>Needs you</h2><p className="quiet">Reading…</p></div>;
  const urgent = items.filter((i) => i.rank < 30), decisions = items.filter((i) => i.rank >= 30);
  return (
    <div className="ib">
      <div className="fm-side-h ib-h">
        <h2>Needs you <span className="ib-n">{items.length}</span></h2>
        <p className="quiet">{urgent.length ? `${urgent.length} to act on now, ${decisions.length} decisions from the reports.` : items.length ? "Nothing urgent. The reports ask for these decisions." : "Nothing needs you right now."}</p>
      </div>
      <ol className="ib-list">
        {items.map((it, i) => {
          const sep = i === urgent.length && decisions.length > 0 && urgent.length > 0;
          const prev = items[i - 1];
          const cont = !!it.group && prev?.group === it.group; // another line from the same report
          if (cont) {
            const last = items[i + 1]?.group !== it.group;
            return (
              <li key={it.id} className={`ib-item k-${it.kind} cont${last ? " last" : ""}`} style={{ "--c": it.dept ? deptColor(it.dept) ?? "var(--ink-3)" : "var(--ink)" } as React.CSSProperties}>
                <p className="ib-title">{it.title}</p>
                {last && it.actions.length > 0 && <div className="ib-acts">{it.actions.map((a) => <button key={a.do} type="button" disabled={busy === it.id + a.do} onClick={() => void run(it, a)}>{a.label}</button>)}</div>}
              </li>
            );
          }
          const more = it.group ? items.filter((x) => x.group === it.group).length : 1;
          const lastOfGroup = !it.group || items[i + 1]?.group !== it.group;
          return (
            <li key={it.id} className={`ib-item k-${it.kind}${it.group ? " head" : ""}`} style={{ "--c": it.dept ? deptColor(it.dept) ?? "var(--ink-3)" : "var(--ink)" } as React.CSSProperties}>
              {sep && <div className="ib-sep">From the reports</div>}
              <div className="ib-top">
                <span className="ib-kind">{it.kind === "decision" ? (more > 1 ? `${more} decisions` : "Decision") : KIND[it.kind]}</span>
                <button type="button" className="ib-who" onClick={() => onSeat(it.seat)} title="Show on the map">{it.who}</button>
                <time>{ago(it.since, now)}</time>
              </div>
              {(it.ticket || it.key) && <p className="ib-ticket">{it.ticket ?? it.key}{it.ticket && it.key ? <span>{it.key}{it.subtask ? ` · ${it.subtask}` : ""}</span> : null}</p>}
              {it.detail && it.detail !== it.title && it.kind === "decision" && <p className="ib-detail">{it.detail}</p>}
              <p className="ib-title">{it.title}</p>
              {it.detail && it.detail !== it.title && it.kind !== "decision" && <p className={`ib-detail${it.ask ? " full" : ""}`}>{it.detail}</p>}
              {it.steps && it.steps.length > 0 && <div className="ib-plan"><PlanGraph steps={it.steps} wrap={2} /></div>}
              {it.ask && it.key && <AskOptions ask={it.ask} ticketKey={it.key} subtask={it.subtask} agent={(it.actions.find((a) => a.do === "tell") as { agent?: string } | undefined)?.agent} planner={it.planner} onToast={onToast} onDone={() => void load()} />}
              {it.choice && (
                <div className="ask-opts">
                  <ol>
                    {it.actions.flatMap((a) => a.do === "choose" ? [a] : []).map((a) => {
                      const o = it.choice!.options.find((x) => x.n === a.n)!;
                      return (
                        <li key={a.n}>
                          <button type="button" className={o.recommended ? "rec" : ""} disabled={!!busy || it.choice!.sent !== null} onClick={() => void run(it, a)}>
                            <b>{o.n}</b><span>{o.label.replace(/\s*\(Recommended\)\s*$/i, "")}{o.desc && <i>{o.desc}</i>}</span>{o.recommended && <em>Recommended</em>}
                          </button>
                        </li>
                      );
                    })}
                  </ol>
                  {it.choice.options.length > 0 && !it.actions.length && <p className="ask-by">{it.choice.options.map((o) => `${o.n}. ${o.label}`).join(" · ")}</p>}
                </div>
              )}
              {it.actions.some((a) => a.do !== "choose") && lastOfGroup && (
                <div className="ib-acts">
                  {it.actions.filter((a) => a.do !== "choose").map((a) => a.do === "plan-open" ? <a key={a.do} className="ib-link" href={a.url}>{a.label}</a> : a.do === "pr-open" ? <a key={a.do} className="ib-link" href={a.url} target="_blank" rel="noreferrer">{a.label}</a> : <button key={a.do + (("agent" in a && a.agent) || ("url" in a && a.url) || ("push" in a && String(a.push)) || "") + (a.do === "permit" || a.do === "allow-list" || a.do === "jump" ? a.label : "")} type="button" className={a.do === "merge" || a.do === "tell" || a.do === "answer-prompt" || a.do === "resend" || a.do === "send-unsent" || a.do === "plan-approve" || (a.do === "permit" && a.answer === "once") || (a.do === "allow-list" && a.choice === 0) || (a.do === "rebase" && a.push) ? "pri" : ""} disabled={busy === it.id + a.do} onClick={() => void run(it, a)}>{a.label}</button>)}
                </div>
              )}
              {open === it.id && (
                <form className="ib-answer" onSubmit={(e) => { e.preventDefault(); const a = it.actions.find((x) => x.do === "tell" || x.do === "plan-change"); if (a) void run(it, a); }}>
                  <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} placeholder={it.actions.some((x) => x.do === "plan-change") ? "What to change in the plan…" : `Your answer to ${it.who}…`} autoFocus onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) (e.currentTarget.form as HTMLFormElement).requestSubmit(); }} />
                  <div><button type="submit" className="pri" disabled={!text.trim() || !!busy}>Send</button><button type="button" onClick={() => setOpen(null)}>Cancel</button><span className="quiet">⌘↵ sends</span></div>
                </form>
              )}
            </li>
          );
        })}
      </ol>
      {report && (
        <div className="ib-report">
          <button type="button" className="sm-x" onClick={() => setReport(null)} aria-label="Close">×</button>
          <iframe src={report} title="Report" />
        </div>
      )}
    </div>
  );
}
