"use client";
// The Director's Workshop (gh#260, 257-3): Mission Control's Director, one level above the PM's
// Workshop (gh#243). Every epic as a lane on one Gantt (#243's rows and drawing: its roadmap once
// its PM has one, else its sub-issues at their real dates), the links between issues drawn across
// lanes, a Plan-to-verify light on each PM whose roadmap waits on Lannon, and the blueprint, each
// part lit by the epics at work on it, once #258 writes it. Opens from the Director's card on the
// map; read only. In the Workshop shell (#208's frame and section heads).
import { useEffect, useMemo, useState } from "react";
import type { Seat } from "@v2/lib/flow";
import { atWork, directorLines, ghKey, laneOf, waitingPms, type DEpic, type DirectorData } from "@v2/lib/director-workshop";
import { fmt, type GRow } from "@v2/lib/roadmap-gantt";
import { dotWord } from "@v2/lib/status-dot";
import { DesignPicture } from "./plan-view";
import { Gantt } from "./roadmap-gantt";
import { StatusDot } from "./status-dot";
import { VerifyMark } from "./verify-mark";
import { Frame, Sec, useCols } from "./workshop";

/** /api/director, asked again 8 s after each answer, never while one is out or the tab is hidden. */
function useDirector() {
  const [d, setD] = useState<DirectorData | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let alive = true, timer = 0;
    const tick = async () => {
      if (document.visibilityState === "visible") {
        const r = await fetch("/api/director", { cache: "no-store" }).catch(() => null);
        const b = r ? ((await r.json().catch(() => null)) as DirectorData | null) : null;
        if (!alive) return;
        if (r?.ok && b) { setD(b); setErr(""); } else setErr(b?.error ?? "Couldn't reach Mission Control");
      }
      if (alive) timer = window.setTimeout(tick, 8000);
    };
    void tick();
    return () => { alive = false; window.clearTimeout(timer); };
  }, []);
  return { d, err };
}

/**
 * `seats`: the map's, for each PM's state. A row's key opens that issue's Workshop (`onTicket`) when it
 * has a plan, else the issue on GitHub; a lane's head picks its PM on the map (`onPm`).
 */
export function DirectorWorkshop({ size, seats, color, onClose, onChat, onTicket, onPm }: { size: "panel" | "page"; seats: Map<string, Seat>; color?: string | null; onClose?: () => void; onChat?: () => void; onTicket?: (key: string) => void; onPm?: (seatId: string) => void }) {
  const { d, err } = useDirector();
  const [ref, cols] = useCols();
  const [lit, setLit] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const lines = useMemo(() => (d ? directorLines(d) : []), [d]);
  const frame = (body: React.ReactNode) => <Frame size={size} kicker="The Director's Workshop" title="Mission Control" ticketKey="mc" color={color} onClose={onClose} onChat={onChat}>{body}</Frame>;
  if (!d) return frame(<p className={err ? "pc-err" : "pc-wait"}>{err || "Reading every epic…"}</p>);
  const lane = laneOf(lines), waiting = waitingPms(d), working = atWork(d);
  const epic = new Map(d.epics.map((e) => [ghKey(e.n), e]));
  const issue = new Map(d.issues.map((i) => [ghKey(i.n), i]));
  const rows = lines.filter((x): x is GRow => "key" in x);
  const plansWaiting = rows.filter((x) => x.dot);
  const cross = rows.flatMap((x) => x.after.filter((a) => lane.get(a) !== lane.get(x.key)).map((a) => [a, x.key] as const));
  const row = picked ? rows.find((x) => x.key === picked) ?? null : null;
  const pm = (e: DEpic) => () => onPm?.(`proj:${ghKey(e.n)}`);

  const head = (
    <div className="wk-h">
      {waiting[0]?.verify && <VerifyMark v={waiting[0].verify} />}
      <span className="wk-line">{d.epics.length} epic{d.epics.length === 1 ? "" : "s"} · {rows.filter((x) => x.state !== "done").length} open issues · {cross.length} link{cross.length === 1 ? "" : "s"} between epics · {waiting.length ? `${waiting.length} PM${waiting.length === 1 ? "" : "s"} wait${waiting.length === 1 ? "s" : ""} on you` : "no PM waits on you"}</span>
      <span className="wk-sp" />
      <a href="https://github.com/lkhau-hadrian/ops-journal/issues?q=is%3Aopen+label%3Aepic" target="_blank" rel="noreferrer" className="wk-link">Epics on GitHub ↗</a>
    </div>
  );
  // A lane's head: its PM's light and state, the epic, GitHub's count.
  const laneHead = (g: string) => {
    const e = epic.get(g);
    if (!e) return g;
    const s = seats.get(`proj:${g}`);
    return (
      <button type="button" className="dw-lane" onClick={pm(e)} title={`#${e.n} · ${e.title} · its project manager on the map`}>
        <span className="dw-l1"><b>#{e.n}</b>{e.verify ? <VerifyMark v={e.verify} compact /> : <span className="dw-pm"><StatusDot state={s?.chat ? s.state : null} stuck={s?.stuck} />{s?.chat ? dotWord(s.state, s.stuck) : "no PM yet"}</span>}<em>{e.done} of {e.total} done</em></span>
        <span className="dw-t">{e.title}</span>
      </button>
    );
  };
  const gantt = (
    <Sec h="Every epic's lanes" note="solid: what happened · hatched: planned · blue arrows: one epic waits on another, at today when it hasn't started · click a row">
      {lines.length ? <Gantt d={{ today: d.today, roadmap: null, epic: { key: "mc", title: "", dept: "mc", url: "", planStart: "", planEnd: "" } }} lines={lines} compact={cols === 1} lit={lit} picked={picked} groupH={40} pending
        onLight={setLit} onPick={(k) => setPicked(k === picked ? null : k)} onTicket={onTicket} ticketHref={(k) => issue.get(k)?.url ?? "#"} group={laneHead} cross={(a, b) => lane.get(a) !== lane.get(b)} />
        : <p className="wk-small">No open epics: an epic is an open issue with sub-issues.</p>}
    </Sec>
  );
  const waits = (
    <Sec h="Waiting on you" note={waiting.length + plansWaiting.length ? undefined : "nothing"}>
      <div className="wk-detail">
        {waiting.map((e) => <p key={e.n} className="dw-wait"><VerifyMark v={e.verify!} compact /><button type="button" className="dw-link" onClick={pm(e)}>#{e.n} project manager</button><span className="wk-small">its roadmap r{e.roadmap?.revision} · {e.title}</span></p>)}
        {plansWaiting.map((x) => <p key={x.key} className="dw-wait"><VerifyMark v={x.dot!} compact />{onTicket ? <button type="button" className="dw-link" onClick={() => onTicket(x.key)}>{x.key.replace(/^gh/, "")}</button> : <b>{x.key}</b>}<span className="wk-small">its plan · {x.title}</span></p>)}
        {!waiting.length && !plansWaiting.length && <p className="wk-small quiet">No roadmap or plan waits on your approval.</p>}
      </div>
    </Sec>
  );
  const blueprint = (
    <Sec h="The blueprint" note={d.blueprint ? `${d.blueprintNote} · lit: the parts ${working.length ? `the ${working.length} issue${working.length === 1 ? "" : "s"} at work touch` : "no issue at work touches"}${row ? `, and ${row.key.replace(/^gh/, "")}'s` : ""}` : undefined}>
      {/* #258's blueprint.json, drawn as #174's design picture: hover a part for the issues touching it. */}
      {d.blueprint ? <DesignPicture design={d.blueprint} lit={picked} also={working} onLight={setLit} wrap={cols === 1 ? 3 : undefined} /> : <p className="wk-small quiet dw-bp-none">{d.blueprintNote}</p>}
      {d.blueprint && <a className="dw-bp-open" href="/blueprint" target="_blank" rel="noreferrer">The whole blueprint: every part, file, version and hot file ↗</a>}
    </Sec>
  );
  const detail = row ? <Sec h={row.key.replace(/^gh/, "")} note="picked" onClear={() => setPicked(null)}><RowDetail row={row} rows={rows} lane={lane} d={d} onTicket={onTicket} /></Sec> : waits;
  return frame(
    <div ref={ref} className={`wk rg dw c${cols}`}>
      {head}
      {cols === 1 ? <div className="wk-one">{gantt}{detail}{row && waits}{blueprint}</div>
        : <><div className="wk-full">{gantt}</div><div className="wk-two"><div className="wk-col">{blueprint}</div><div className="wk-col wk-insp">{detail}{row && waits}</div></div></>}
    </div>,
  );
}

/** The row picked: its epic, its dates, what it waits on and what waits on it (the other epic named), and the way to it. */
function RowDetail({ row, rows, lane, d, onTicket }: { row: GRow; rows: GRow[]; lane: Map<string, string>; d: DirectorData; onTicket?: (k: string) => void }) {
  const i = d.issues.find((x) => ghKey(x.n) === row.key);
  const name = (k: string) => `${k.replace(/^gh/, "")}${lane.get(k) && lane.get(k) !== lane.get(row.key) ? ` (in ${lane.get(k)!.replace(/^gh/, "")})` : ""}`;
  const by = rows.filter((x) => x.after.includes(row.key)).map((x) => x.key);
  // What it waits on outside every open epic (a closed epic's piece, a standalone issue): named, not drawn.
  const off = (i?.after ?? []).map(ghKey).filter((k) => !rows.some((x) => x.key === k));
  return (
    <div className="wk-detail">
      <p><b>{row.title}</b></p>
      <p className="wk-small"><b className={`rg-st st-${row.state}`}>{row.state === "doing" ? "in progress" : row.state === "unplanned" ? "not started" : row.state}</b>{lane.get(row.key) ? ` · in ${lane.get(row.key)!.replace(/^gh/, "")}` : ""}</p>
      {row.start && <p className="wk-small">{row.state === "done" && row.end ? `${fmt(row.start)} – ${fmt(row.end)}` : `since ${fmt(row.start)}`}{row.state === "doing" && i?.started ? ", its first session" : ""}</p>}
      {(row.after.length > 0 || by.length > 0 || off.length > 0) && <><h5>Waits on · waited on by</h5><p className="wk-small">{row.after.length ? row.after.map(name).join(", ") : "nothing open"}{off.length ? ` · and ${off.map((k) => k.replace(/^gh/, "")).join(", ")}, off the lanes` : ""} · {by.length ? by.map(name).join(", ") : "nothing"}</p></>}
      <p className="wk-small quiet">From the &ldquo;Depends on&rdquo; line in each issue on GitHub.</p>
      <div className="rg-acts">
        {row.plan && onTicket && <button type="button" className="pri" onClick={() => onTicket(row.key)}>Open its Workshop ↗</button>}
        {i && <a className="wk-link" href={i.url} target="_blank" rel="noreferrer">GitHub ↗</a>}
      </div>
    </div>
  );
}
