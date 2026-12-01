"use client";
// The ticket's workspace: the build loop, large. Columns are the loop's stages (Queued ·
// Build · Review · Fix · PR open · Merged), rows are the items in queue order, and the
// current item's cell is lit, showing who's on it, since when, and the last line said. Side
// panels: the branch and worktree (with the tags the branch reset kept), the PR and its
// checks, the review notes per round, the item's report, and the conversation with either
// seat. Four actions, each on Lannon's word (the because field must be filled): queue an
// item, wake a seat, open the PR, close as already done. They POST to /api/loop/<KEY>,
// which runs this checkout's ops; nothing else writes.
//
// Client component: it reads the loop through the API and imports only types and the pure
// helpers from build-loop (never store, crew or harvest).
import { useCallback, useEffect, useMemo, useState } from "react";
import { approved as isApproved, stageOf, staleReview, type Item, type ItemState, type Loop, type LoopSummary, type SeatRole, type SeatState } from "@/lib/build-loop";
import { sheetVerdict } from "@/lib/criteria";
import { dialogLine } from "@/lib/quiet";
import { Conversation } from "./conversation";
import { LoopWidget } from "./loop-widget";
import { Drawer } from "./drawer";
import { AskOptions } from "./ask-options";

type Workspace = {
  at: string; key: string; loop: Loop; summary: LoopSummary;
  sessions: Record<SeatRole, { ticketId: string; segmentId: string; started: string; live: boolean }[]>;
  checks: Record<number, "success" | "failure" | "pending" | null>;
  tags: { tag: string; sha: string }[];
  head?: string | null;
};

const COLS: { id: string; label: string; of: (s: ItemState) => boolean }[] = [
  { id: "queued", label: "Queued", of: (s) => s === "queued" },
  { id: "build", label: "Build", of: (s) => s === "building" },
  { id: "review", label: "Review", of: (s) => s === "in review" },
  { id: "fix", label: "Fix", of: (s) => s === "changes" },
  { id: "pr", label: "PR open", of: (s) => s === "pr-open" },
  { id: "merged", label: "Merged", of: (s) => s === "merged" || s === "closed" },
];
const SEAT_WORD: Record<SeatState, string> = { live: "working", waiting: "asking you", idle: "idle", "dead-auth": "logged out", ended: "session ended", off: "off" };
const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");
const ago = (iso: string | null | undefined, now: number) => { if (!iso) return ""; const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000)); return m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`; };
/** Who is on an item at its stage: the Builder while it's built or fixed, the Reviewer while it's reviewed. */
const seatOn = (s: ItemState): SeatRole | null => (s === "building" || s === "changes" ? "builder" : s === "in review" ? "reviewer" : null);

export function LoopWorkspace({ dept, ticketKey, subtasks }: { dept: string; ticketKey: string; subtasks: { key: string; title: string; status: string }[] }) {
  const [w, setW] = useState<Workspace | null>(null);
  const [err, setErr] = useState("");
  const [sel, setSel] = useState<string | null>(null); // the item whose panels show
  const [chat, setChat] = useState<SeatRole | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const load = useCallback(() => fetch(`/api/loop/${ticketKey}`, { cache: "no-store" }).then(async (r) => {
    const b = await r.json();
    if (!r.ok) { setErr(b.error ?? `HTTP ${r.status}`); setW(null); return; }
    setW(b); setErr(""); setNow(Date.now());
  }).catch((e) => setErr(String(e))), [ticketKey]);
  useEffect(() => {
    const t = window.setTimeout(() => void load(), 0); // first read after mount, not during the effect
    const i = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, 5000);
    return () => { window.clearTimeout(t); window.clearInterval(i); };
  }, [load]);

  const titles = useMemo(() => new Map(subtasks.map((s) => [s.key, s.title])), [subtasks]);
  const notQueued = useMemo(() => subtasks.filter((s) => s.status !== "done" && !w?.loop.items.some((i) => i.key === s.key)), [subtasks, w]);
  const item = w?.loop.items.find((i) => i.key === sel) ?? w?.loop.items.find((i) => stageOf(i.state)) ?? null;

  if (err && !w) return <div className="ws ws-empty"><p>{/no crew yet/.test(err) ? "No agent has worked on this ticket yet. Hand a sub-task out from the stage map and its loop starts here." : err}</p></div>;
  if (!w) return <div className="ws ws-empty"><p className="quiet">Reading the loop…</p></div>;
  const { loop, summary } = w;
  // A seat at a dialog (the beat keeps it on the item on the branch): its line replaces the seat's state.
  const dialog = loop.items.find((i) => i.dialog)?.dialog;
  return (
    <div className="ws">
      <section className="ws-grid @container" aria-label="The build loop" data-keep-scroll="tc-loop">
        <header className="ws-head">
          <div className="ws-seats">
            {(["builder", "reviewer"] as const).map((role) => {
              const s = summary.seats[role];
              const d = dialog?.[role];
              return (
                <button key={role} type="button" className={`ws-seat s-${s.state}${d ? " s-dialog" : ""}${chat === role ? " on" : ""}`} onClick={() => setChat(chat === role ? null : role)} title={s.lastSaid || `${role}: ${SEAT_WORD[s.state]}`}>
                  <i /><b>{role === "builder" ? "Builder" : "Reviewer"}{s.agent ? <span className="ws-seat-ag"> {s.agent}</span> : null}</b>
                  <span>{d ? dialogLine(d, now) : SEAT_WORD[s.state]}{s.item ? ` on ${s.item}` : ""}{s.since && !d ? ` · ${ago(s.since, now)}` : ""}</span>
                  {d && <em title={d.text}>{d.text.slice(0, 90)}</em>}
                  {s.lastSaid && !d && <em>“{s.lastSaid.slice(0, 90)}”</em>}
                </button>
              );
            })}
            {dialog?.lead && <div className="ws-seat s-dialog" title={dialog.lead.text}><i /><b>Task lead</b><span>{dialogLine(dialog.lead, now)}</span><em>{dialog.lead.text.slice(0, 90)}</em></div>}
          </div>
          <div className="ws-ring"><LoopWidget loop={summary} /></div>
        </header>
        <div className="ws-cols" style={{ gridTemplateColumns: `minmax(200px, 1.3fr) repeat(${COLS.length}, minmax(96px, 1fr))` }}>
          <div className="ws-h">Item</div>
          {COLS.map((c) => <div key={c.id} className="ws-h">{c.label}</div>)}
          {loop.items.map((i) => {
            const on = seatOn(i.state);
            const seat = on ? summary.seats[on] : null;
            const d = on ? i.dialog?.[on] : undefined;
            return (
              <Row key={i.key} i={i} title={titles.get(i.key) ?? ""} selected={item?.key === i.key} onPick={() => setSel(i.key)} now={now}
                lit={(c) => c.of(i.state)} who={d ? `${on === "builder" ? "Builder" : "Reviewer"} · ${dialogLine(d, now)}` : seat && seat.item === i.key ? `${on === "builder" ? "Builder" : "Reviewer"} · ${SEAT_WORD[seat.state]}` : on ? (on === "builder" ? "Builder" : "Reviewer") : null} lastSaid={seat?.item === i.key ? seat.lastSaid : ""} />
            );
          })}
          {!loop.items.length && <div className="ws-none quiet" style={{ gridColumn: "1 / -1" }}>Nothing on the loop yet. Queue a sub-task below.</div>}
        </div>
        {summary.onLoop && notQueued.length > 0 && <Queue ticketKey={ticketKey} candidates={notQueued} onDone={load} />}
        {!summary.onLoop && <p className="ws-old">On the old per-agent path{summary.seats.builder.agent && summary.current ? ` until ${summary.seats.builder.agent} finishes ${summary.current.key}` : ""}. Its agents run the old commands; the loop takes over on the next hand-off once they’re done.</p>}
      </section>

      {/* The item's panels and a seat's chat share one drawer, so the loop keeps its six columns. */}
      <Drawer id="workspace" name="ws" room={640} tabs={[{ id: "details", label: "Branch, item and review rounds", icon: "details" }]} tab="details"
        chat={chat && (() => {
          const s = w.sessions[chat][0] ?? (summary.seats[chat].chat ? { ...summary.seats[chat].chat!, started: "", live: false } : undefined);
          return s
            ? <Conversation key={s.segmentId} label={`${ticketKey} · ${chat === "builder" ? "Builder" : "Reviewer"}`} ticketId={s.ticketId} segmentId={s.segmentId} station={`${chat === "builder" ? "Builder" : "Reviewer"} · ${summary.seats[chat].item ?? "no item"}`} onClose={() => setChat(null)}
                keys={titles} onReport={(url) => window.open(url, "_self")} />
            : <div className="cvs ws-nochat"><header><b>{chat === "builder" ? "Builder" : "Reviewer"}</b><button type="button" className="sm-x" onClick={() => setChat(null)} aria-label="Close">×</button></header><p className="quiet">{`This seat has had no session yet. It opens when its first item starts${chat === "reviewer" ? ", once the Builder says done" : ""}.`}</p></div>;
        })()}
        side={<div className="ws-side flex min-h-0 flex-1 flex-col gap-[18px] overflow-auto">
          <Facts loop={loop} tags={w.tags} />
          {item && <ItemPanel ticketKey={ticketKey} item={item} title={titles.get(item.key) ?? ""} checks={item.pr ? w.checks[item.pr.number] ?? null : null} summary={summary} head={w.head} onDone={load} />}
        </div>} />
      <span className="quiet ws-dept" hidden>{dept}</span>
    </div>
  );
}

function Row({ i, title, selected, onPick, lit, who, lastSaid, now }: { i: Item; title: string; selected: boolean; onPick: () => void; lit: (c: (typeof COLS)[number]) => boolean; who: string | null; lastSaid: string; now: number }) {
  return (
    <>
      <button type="button" className={`ws-item${selected ? " sel" : ""}`} onClick={onPick}>
        <b className="mono">{i.key}</b>
        <span>{title}</span>
      </button>
      {COLS.map((c) => {
        const here = lit(c);
        const left = c.id === "merged" && here, waiting = c.id === "queued" && here;
        return (
          <button key={c.id} type="button" className={`ws-cell${here && !left && !waiting ? " lit" : ""}${left ? " left" : ""}${waiting ? " wait" : ""}${selected ? " sel" : ""}`} onClick={onPick} aria-label={`${i.key} ${c.label}`}>
            {waiting && <div className="ws-cell-in quiet"><span>queued · {ago(i.queued, now)}</span></div>}
            {here && !waiting && (
              <div className="ws-cell-in">
                <b>{left ? (i.state === "merged" ? `merged${i.pr ? ` #${i.pr.number}` : ""}` : "closed") : c.id === "pr" && i.pr ? `PR #${i.pr.number}` : who ?? c.label}</b>
                <span>{left ? when(i.pr?.merged ?? i.updated) : `since ${when(i.updated)} · ${ago(i.updated, now)}`}{i.rounds.length && !left ? ` · round ${i.rounds.length + (i.state === "changes" || i.state === "in review" ? 1 : 0)}` : ""}</span>
                {!left && lastSaid && <em>“{lastSaid.slice(0, 80)}”</em>}
              </div>
            )}
          </button>
        );
      })}
    </>
  );
}

/** The branch, the worktree, the base, and the tags the branch reset kept (a closed item's work, leftovers). */
function Facts({ loop, tags }: { loop: Loop; tags: Workspace["tags"] }) {
  return (
    <section className="ws-panel">
      <h4>Branch and worktree</h4>
      <dl>
        <dt>Branch</dt><dd className="mono">{loop.branch}</dd>
        <dt>Worktree</dt><dd className="mono">{loop.worktree || <span className="quiet">made on the first hand-off</span>}</dd>
        {loop.base && <><dt>Forked from</dt><dd className="mono">{loop.base.slice(0, 10)}</dd></>}
        {tags.length > 0 && <><dt>Kept under tags</dt><dd>{tags.map((t) => <div key={t.tag} className="mono">{t.tag} <span className="quiet">{t.sha}</span></div>)}</dd></>}
      </dl>
    </section>
  );
}

/** One item: its PR and checks, its review rounds, its report, and the actions that fit its state. */
function ItemPanel({ ticketKey, item, title, checks, summary, head, onDone }: { ticketKey: string; item: Item; title: string; checks: "success" | "failure" | "pending" | null; summary: LoopSummary; head?: string | null; onDone: () => void }) {
  const approved = isApproved(item);
  const inLoop = !["merged", "closed"].includes(item.state);
  return (
    <section className="ws-panel">
      <h4>{item.key}</h4>
      <h3>{title || item.key}</h3>
      <p className="ws-state">{item.state}{item.stale ? " (stale: pushed past the approved head)" : ""}{item.because ? <span className="quiet"> · queued on “{item.because}”</span> : null}</p>
      {item.question && <p className="ws-ask"><b>Asking you:</b> {item.question}</p>}
      {item.ask && !item.legacy && <AskOptions ask={item.ask} ticketKey={ticketKey} subtask={item.key} onDone={onDone} />}
      {item.pr && (
        <dl>
          <dt>Pull request</dt>
          <dd><a href={item.pr.url} target="_blank" rel="noreferrer">#{item.pr.number} ↗</a>{checks && <span className={`ws-check ${checks}`}> · checks {checks}</span>}{item.pr.merged && <span className="quiet"> · merged {when(item.pr.merged)}</span>}</dd>
        </dl>
      )}
      <Criteria item={item} head={head} />
      {item.rounds.length > 0 && (
        <>
          <h5>Review rounds</h5>
          <ol className="ws-rounds">{item.rounds.map((r) => <li key={r.n}><b className={r.verdict}>{r.verdict}</b> <span className="quiet">{when(r.at)}</span>{r.notes && <p>{r.notes}</p>}</li>)}</ol>
        </>
      )}
      {item.report && <p><a href={`/api/report/${item.key}/${item.report.split("/").pop()}/index.html`} className="ws-report">Open its report →</a></p>}
      {item.verdict && <p className="quiet">Task lead’s verdict: {item.verdict.ready ? "ready" : "not ready"}. {item.verdict.why}</p>}
      {summary.onLoop && <Actions ticketKey={ticketKey} item={item} approved={approved} inLoop={inLoop} seats={summary.seats} onDone={onDone} />}
    </section>
  );
}

/** The sub-task's criteria and the last round's score on each (JR-3), with the sheet's verdict (JR-4) and whether the branch moved past it (JR-2). */
function Criteria({ item, head }: { item: Item; head?: string | null }) {
  const c = item.contract;
  if (!c) return null;
  if (!c.criteria.length) return <p className="ws-crit-none quiet">No acceptance criteria in {c.from}’s description: the Reviewer has nothing to score.</p>;
  const scored = [...item.rounds].reverse().find((r) => r.criteria?.length);
  const v = sheetVerdict(scored?.criteria);
  const stale = scored && scored === item.rounds.at(-1) && staleReview(item, head);
  return (
    <>
      <h5>Criteria{v && <> · <b className={`ws-crit-v ${v}`}>{v}</b>{scored && <span className="quiet"> round {scored.n}{scored.head ? ` at ${scored.head.slice(0, 7)}` : ""}</span>}{stale && <span className="ws-crit-stale"> · stale: the branch moved since</span>}</>}</h5>
      <ul className="ws-crit">
        {c.criteria.map((k) => {
          const s = scored?.criteria?.find((x) => x.id === k.id);
          return <li key={k.id}><span className={`ws-crit-mark ${s ? s.verdict.replace("/", "") : "open"}`}>{s?.verdict ?? "–"}</span><div><b>{k.id}</b> {k.text}{s?.note && <p className="quiet">{s.note}</p>}</div></li>;
        })}
      </ul>
    </>
  );
}

/** The actions, each on Lannon's word: the because field must be filled before anything runs. */
function Actions({ ticketKey, item, approved, inLoop, seats, onDone }: { ticketKey: string; item: Item; approved: boolean; inLoop: boolean; seats: LoopSummary["seats"]; onDone: () => void }) {
  const [because, setBecause] = useState("");
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const [wakeText, setWakeText] = useState("");
  const act = async (label: string, body: Record<string, unknown>) => {
    if (!because.trim()) { setMsg("Say why first, in your words."); return; }
    setBusy(label); setMsg("");
    try {
      const r = await fetch(`/api/loop/${ticketKey}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, subtask: item.key, because }) });
      const b = await r.json().catch(() => ({}));
      setMsg(r.ok ? `${label}: done${b.pr?.url ? ` · ${b.pr.url}` : ""}` : `Couldn't: ${b.error ?? `HTTP ${r.status}`}`);
      if (r.ok) onDone();
    } catch (e) { setMsg(`Couldn't: ${(e as Error).message}`); }
    setBusy("");
  };
  if (!inLoop) return null;
  const onIt = item.state === "building" || item.state === "changes" ? "builder" : item.state === "in review" ? "reviewer" : null;
  return (
    <div className="ws-acts">
      <label>On your word<input value={because} onChange={(e) => setBecause(e.target.value)} placeholder="your words, e.g. “go”, “open it”, quoted into the log" /></label>
      <div className="ws-acts-row">
        {approved && <button type="button" className="pri" disabled={!!busy} onClick={() => void act("Pull request", { action: "pr" })}>Open the pull request</button>}
        {onIt && seats[onIt].state === "off" && <button type="button" className={approved ? "" : "pri"} disabled={!!busy} onClick={() => void act(`Woke the ${onIt}`, { action: "wake", role: onIt, text: wakeText })}>Wake the {onIt}</button>}
        {item.state !== "pr-open" && <button type="button" disabled={!!busy} onClick={() => void act("Closed as done", { action: "close" })} title="Nothing to merge: it was done elsewhere, or isn't needed">Close as already done</button>}
      </div>
      {onIt && seats[onIt].state === "off" && <label>A note for it<input value={wakeText} onChange={(e) => setWakeText(e.target.value)} placeholder="optional: what to do next" /></label>}
      {msg && <p className="ws-msg">{msg}</p>}
    </div>
  );
}

/** Queue a sub-task that isn't on the loop yet. */
function Queue({ ticketKey, candidates, onDone }: { ticketKey: string; candidates: { key: string; title: string }[]; onDone: () => void }) {
  const [picked, setPicked] = useState<string | null>(null);
  const pick = picked && candidates.some((c) => c.key === picked) ? picked : candidates[0]?.key ?? ""; // a gone candidate falls back to the first
  const setPick = setPicked;
  const [because, setBecause] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const go = async () => {
    if (!pick || !because.trim()) { setMsg("Pick a sub-task and say why, in your words."); return; }
    setBusy(true); setMsg("");
    try {
      const r = await fetch(`/api/loop/${ticketKey}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "queue", subtask: pick, because }) });
      const b = await r.json().catch(() => ({}));
      setMsg(r.ok ? (b.started ? `${pick} started: the Builder's window is opening` : `${pick} queued behind the item on the branch`) : `Couldn't: ${b.error ?? `HTTP ${r.status}`}`);
      if (r.ok) { setBecause(""); onDone(); }
    } catch (e) { setMsg(`Couldn't: ${(e as Error).message}`); }
    setBusy(false);
  };
  return (
    <div className="ws-queue">
      <h4>Queue an item</h4>
      <div className="ws-queue-row">
        <select value={pick} onChange={(e) => setPick(e.target.value)}>{candidates.map((c) => <option key={c.key} value={c.key}>{c.key} · {c.title}</option>)}</select>
        <input value={because} onChange={(e) => setBecause(e.target.value)} placeholder="on your word: e.g. “queue it”" />
        <button type="button" className="pri" disabled={busy} onClick={() => void go()}>Queue</button>
      </div>
      {msg && <p className="ws-msg">{msg}</p>}
    </div>
  );
}
