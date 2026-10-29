"use client";
// The stage map: one ticket on a true calendar, the same four rows on every ticket.
//
//   Needs   requirements, as diamonds on the day they're due or were met
//   Build   what gets made        Check   how we know it works        Ship   how it lands
//
// Sessions are not wired by hand. Each one sits on the single station it worked on, as a
// small square at the end of that station, and the manager agent decides which station
// that is. A session it hasn't placed yet shows as a grey "placing…" marker in Needs, on
// today, until the agent decides — and if the work needs a new station, the agent proposes
// one as a dashed shape you accept or dismiss.
//
// Two ways to start work, both from the map: "Branch a session from here" on any station,
// or "New session" for something not tied to any station yet.
import * as React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Crew, Dot, LabTicket, Station } from "@v2/lib/lab-ticket";
import { Conversation } from "./conversation";
import { markPingsSeen, usePings } from "./bell";

// The map reads like a Gantt: a name column on the left (NAME_W), one line per sub-task
// (LINE_H), the calendar to its right. Names never sit on the timeline, so nothing overlaps.
const DAY_W = 116, NAME_W = 380, LEFT = NAME_W + 20, TOP = 64, LINE_H = 50, STAGE_H = 32, ROW_PAD = 10, BAR_H = 24, D = 11;
type View = { x: number; y: number; k: number };
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const fmtMin = (m: number) => (m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}`);
type Proposal = { station: Station; from: string };

/** Live mode: real ticket, real terminals, the real manager agent. Absent = the lab. */
export type Live = {
  launch: (key: string, general: boolean) => Promise<string>; // returns a status line
  runManager: () => Promise<string>;
  accept: (proposalId: string) => Promise<void>;
  dismiss: (proposalId: string) => Promise<void>;
  proposals: { id: string; stationId: string; from: string; why: string }[]; // proposals already in ticket.stations
  managerSession: { segmentId: string; ticketId: string; label: string; live: boolean } | null; // the ticket's task lead window
  openManager: () => Promise<string>; // a new task lead, from scratch
  resumeManager: () => Promise<string>; // the last task lead conversation, where it left off
  handToAgent: (subtask: string) => Promise<string>; // a worker agent in its own worktree
  crewTell: (agent: string, text: string) => Promise<string>;
  crewAct: (agent: string, action: "stop" | "merge") => Promise<string>;
};

export function StageMap({ ticket, live }: { ticket: LabTicket; live?: Live }) {
  // Drawn from the browser's clock, so it renders after mount.
  const ready = React.useSyncExternalStore(() => () => {}, () => true, () => false);
  return ready ? <Board ticket={ticket} live={live} /> : <div className="sm" />;
}

function Board({ ticket, live }: { ticket: LabTicket; live?: Live }) {
  // The lab keeps its own copy to play with. A live ticket always draws what the server
  // last sent, so an agent's answer, a new report or a merge shows up on the next refresh.
  const [labStations, setStations] = useState<Station[]>(ticket.stations);
  const [labSessions, setSessions] = useState<Dot[]>(ticket.dots.filter((d) => d.kind === "session"));
  const stations = live ? ticket.stations : labStations;
  const sessions = live ? ticket.dots.filter((d) => d.kind === "session") : labSessions;
  const [labProposal, setProposal] = useState<Proposal | null>(null);
  // Live: the proposal comes from the manager's saved state, not from local state.
  const [hidden, setHidden] = useState<string | null>(null);
  const liveProp = live?.proposals.find((p) => p.id !== hidden) ?? null;
  const liveStation = liveProp ? ticket.stations.find((x) => x.id === liveProp.stationId) : undefined;
  const proposal = useMemo<Proposal | null>(() => (live ? (liveProp && liveStation ? { from: liveProp.from, station: liveStation } : null) : labProposal), [live, liveProp, liveStation, labProposal]);
  // A ping link (?sub=ENTAPPS-143) opens on that sub-task. Board renders client-only, so window is there.
  const [sel, setSel] = useState<{ kind: "station" | "session" | "manager" | "history"; id: string } | null>(() => {
    const q = live ? new URLSearchParams(window.location.search) : null;
    if (q?.has("manager") && live?.managerSession) return { kind: "manager", id: live.managerSession.segmentId };
    const sub = q?.get("sub");
    const st = sub ? ticket.stations.find((x) => x.key === sub) : undefined;
    return st ? { kind: "station", id: st.id } : null;
  });
  const [report, setReport] = useState<{ url: string; title: string } | null>(null); // the delivery report open over the map
  // Pings for this ticket: the banner up top, and a glow on each sub-task they're about.
  const { pings } = usePings();
  const mine = live ? pings.filter((p) => p.key === ticket.key && !p.seen) : [];
  const glowing = new Set(mine.map((p) => p.subtask).filter(Boolean) as string[]);
  const [workerTalk, setWorkerTalk] = useState<{ ticketId: string; segmentId: string; label: string } | null>(null);
  // A sub-task named in a chat: its bar is spotlit for a few seconds.
  const [spot, setSpot] = useState<string | null>(null);
  const spotTimer = useRef(0);
  // Every sub-task key on this ticket with its name, so a chat can turn "ENTAPPS-144" into a link.
  const keysOf = useMemo(() => new Map([
    ...stations.filter((x) => /^[A-Z][A-Z0-9]+-\d+$/.test(x.key)).map((x) => [x.key, x.title] as const),
    ...sessions.map((d) => [d.label, d.text] as const), // session labels too: ENTAPPS-99-B
  ]), [stations, sessions]);
  const [toast, setToast] = useState<string | null>(null);
  const [openDone, setOpenDone] = useState<Set<string>>(new Set()); // stages whose finished sub-tasks are unfolded
  // Waiting for a task lead we just started: its chat opens here the moment it's live.
  const [waitingMgr, setWaitingMgr] = useState(false);
  const seq = useRef(0);
  const byId = useMemo(() => new Map(stations.map((s) => [s.id, s])), [stations]);
  const all = proposal && !stations.some((x) => x.id === proposal.station.id) ? [...stations, proposal.station] : stations;

  // ── layout ──────────────────────────────────────────────────────────────
  const first = Math.min(ticket.started, ...all.map((s) => s.start)) - 1;
  const last = Math.max(ticket.due, ...all.map((s) => s.end)) + 2;
  const days = Array.from({ length: last - first + 1 }, (_, i) => first + i);
  const dx = (d: number) => LEFT + (d - first) * DAY_W;
  // Each stage gets a header line, then one line per sub-task in date order. Finished ones
  // fold into a single "N done" line per stage (click to open them), so what's left stands out.
  const lineOf = new Map<string, number>(); // station id → line index within its stage
  const folded: Record<string, Station[]> = {};
  const shown: Record<string, Station[]> = {};
  for (const l of ticket.lines) {
    const mine = all.filter((x) => x.line === l.id).sort((a, b) => a.start - b.start || a.end - b.end || a.key.localeCompare(b.key));
    const done = mine.filter((x) => x.status === "done" && !(x.crew) && !glowing.has(x.key));
    const fold = done.length >= 3 && !openDone.has(l.id);
    folded[l.id] = fold ? done : [];
    shown[l.id] = fold ? mine.filter((x) => !done.includes(x)) : mine;
    shown[l.id].forEach((x, i) => lineOf.set(x.id, i + (fold ? 1 : 0)));
  }
  const unplaced = sessions.filter((s) => s.home === null);
  // An empty stage is just its header: no blank line under it.
  // Ship also lists what actually shipped: one line per pull request on this ticket.
  const ships = ticket.shipped ?? [];
  const lines = (line: string) => shown[line].length + (folded[line].length ? 1 : 0) + (line === "needs" ? unplaced.length : 0) + (line === "ship" ? ships.length : 0);
  const rowTop: Record<string, number> = {};
  let y = TOP;
  for (const l of ticket.lines) { rowTop[l.id] = y; y += STAGE_H + lines(l.id) * LINE_H + ROW_PAD; }
  // General: sessions that fit no one step, on the day they ran. A strip under Ship, only when there are any.
  const general = sessions.filter((s) => s.home === "general").sort((a, b) => a.day + a.hour / 24 - (b.day + b.hour / 24));
  const genX = (d: Dot) => dx(d.day) + DAY_W * (d.hour / 24);
  const genRow = new Map<string, number>();
  { const ends: number[] = []; for (const d of general) { let r = 0; while (ends[r] !== undefined && ends[r] > genX(d)) r++; ends[r] = genX(d) + DAY_W * 1.3; genRow.set(d.id, r); } }
  const genRows = general.length ? 1 + Math.max(...genRow.values()) : 0;
  rowTop.general = y;
  if (genRows) y += STAGE_H + genRows * LINE_H + ROW_PAD;
  // room under the last row, so the floating toolbar never covers it
  const height = y + 80, width = dx(last + 1) + 230; // room on the right for a name tag past the last bar
  const lineY = (stage: string, i: number) => rowTop[stage] + STAGE_H + i * LINE_H + LINE_H / 2;
  const yOf = (s: Station) => lineY(s.line, lineOf.get(s.id) ?? 0);
  const box = (s: Station) => s.kind === "requirement"
    ? { x: dx(s.start) + DAY_W / 2 - D, y: yOf(s) - D, w: D * 2, h: D * 2 }
    : { x: dx(s.start) + 6, y: yOf(s) - BAR_H / 2, w: Math.max(DAY_W * 0.6, dx(s.end) - dx(s.start) + DAY_W) - 12, h: BAR_H };
  const color = (line: string) => ticket.lines.find((l) => l.id === line)!.color;
  const nowX = dx(0) + DAY_W * ((new Date().getHours() + new Date().getMinutes() / 60) / 24);

  // ── pan / zoom ──────────────────────────────────────────────────────────
  const wrap = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const fit = React.useCallback(() => {
    const el = wrap.current; if (!el) return;
    // Readable first: fit the width, but never shrink text below 85%. Tall maps scroll.
    const k = clamp(Math.min(el.clientWidth / width, 1.15), 0.85, 1.15);
    // A map wider than the screen opens with today in view (two-thirds across, so the recent
    // past shows), keeping the name column pinned at the left. A long ticket used to open at
    // its first day: ENTAPPS-19 runs from mid-September, so every bar was off screen.
    if (width * k <= el.clientWidth) { setView({ k, x: (el.clientWidth - width * k) / 2, y: 8 }); return; }
    const want = el.clientWidth * 0.66 - nowX * k;
    setView({ k, x: clamp(want, el.clientWidth - width * k, 0), y: 8 });
  }, [width, nowX]);
  const fitted = useRef(false);
  useEffect(() => { if (!fitted.current) { fitted.current = true; fit(); } }, [fit]);
  useEffect(() => {
    const el = wrap.current; if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        const r = el.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
        setView((v) => { const k = clamp(v.k * Math.exp(-e.deltaY * 0.01), 0.3, 2.5); return { k, x: sx - ((sx - v.x) * k) / v.k, y: sy - ((sy - v.y) * k) / v.k }; });
      } else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);
  const pan = useRef<{ sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null);
  // The name column stays at the screen's left while the calendar pans: anything wrapped in
  // <g transform={pinX}> is shifted back by the pan, in map units.
  const pin = -view.x / view.k;
  const pinX = `translate(${pin} 0)`;
  // A sub-task named in a chat: its bar is spotlit and scrolled into view, for a few seconds.
  const spotlight = (key: string) => {
    const dot = sessions.find((d) => d.label === key);
    if (dot) {
      // A session: light up the station it sits on and open its conversation beside the chat.
      if (dot.ticketId) setWorkerTalk({ ticketId: dot.ticketId, segmentId: dot.id, label: dot.label });
      if (!dot.home || dot.home === "general") return true;
      key = stations.find((x) => x.id === dot.home)?.key ?? key;
    }
    const st = stations.find((x) => x.key === key);
    if (!st) return false;
    setSpot(st.id);
    window.clearTimeout(spotTimer.current);
    spotTimer.current = window.setTimeout(() => setSpot(null), 4000);
    const el = wrap.current;
    if (el) {
      const b = box(st), cw = el.clientWidth - Math.min(560, el.clientWidth * 0.46); // the map left of the chat
      setView((v) => ({ ...v, x: cw / 2 - (b.x + b.w / 2) * v.k, y: el.clientHeight / 2 - (b.y + b.h / 2) * v.k }));
    }
    return true;
  };

  // ── the simulated manager agent ─────────────────────────────────────────
  // In the lab it "reads" the unplaced session for a few seconds, then proposes where it
  // belongs: here, a new requirement in Needs, because the session is about a rule nobody
  // has decided yet. The real agent will read the live transcript.
  useEffect(() => {
    if (live || proposal || !unplaced.length) return;
    const s = unplaced[0];
    const t = window.setTimeout(() => {
      setProposal({ from: s.id, station: { id: `p-${s.id}`, key: "new", title: "Decide how long Box keeps deleted NDAs", kind: "requirement", line: "needs", status: "todo", start: 1, end: 1 } });
    }, 6000);
    return () => window.clearTimeout(t);
  }, [live, unplaced, proposal]);
  const accept = () => {
    if (!proposal) return;
    if (live && liveProp) { setHidden(liveProp.id); void live.accept(liveProp.id).then(() => setToast("Accepted · it's on the map. Create it in Jira from its card when you're ready.")); return; }
    const st = { ...proposal.station, id: `n-acc-${++seq.current}`, key: `LAB-${57 + seq.current}` };
    setStations((xs) => [...xs, st]);
    setSessions((xs) => xs.map((s) => (s.id === proposal.from ? { ...s, home: st.id, touches: [st.id] } : s)));
    setProposal(null);
    setToast(`${st.key} added to Needs · ${proposal.from === "x7" ? "LAB-40-G" : "the session"} now sits on it`);
  };
  const dismiss = () => {
    if (!proposal) return;
    if (live && liveProp) { setHidden(liveProp.id); void live.dismiss(liveProp.id).then(() => setToast("Dismissed · the task lead will look again")); return; }
    setSessions((xs) => xs.map((s) => (s.id === proposal.from ? { ...s, home: "b8", touches: ["b8"] } : s)));
    setProposal(null);
    setToast("Dismissed · the task lead put the session on LAB-52 instead");
  };
  useEffect(() => { if (!toast) return; const t = window.setTimeout(() => setToast(null), 5000); return () => window.clearTimeout(t); }, [toast]);

  // ── starting work ───────────────────────────────────────────────────────
  const letter = () => String.fromCharCode(65 + sessions.length);
  const branch = (st: Station) => {
    if (live) { setToast("Opening a terminal…"); void live.launch(st.key, false).then(setToast); return; }
    const id = `s-new-${++seq.current}`;
    setSessions((xs) => [...xs, { id, kind: "session", label: `${ticket.key}-${letter()}`, text: `Branched from ${st.key}: ${st.title}`, day: 0, hour: new Date().getHours(), minutes: 0, live: true, touches: [st.id], home: st.id }]);
    setSel({ kind: "session", id });
  };
  const fresh = () => {
    if (live) { setToast("Opening a terminal…"); void live.launch(ticket.key, true).then(setToast); return; }
    const id = `s-new-${++seq.current}`;
    setSessions((xs) => [...xs, { id, kind: "session", label: `${ticket.key}-${letter()}`, text: "New session, not tied to a station yet", day: 0, hour: new Date().getHours(), minutes: 0, live: true, touches: [], home: null }]);
    setSel({ kind: "session", id });
  };

  const onHome = (st: Station) => sessions.filter((s) => s.home === st.id);
  const selStation = sel?.kind === "station" ? all.find((s) => s.id === sel.id) ?? null : null;
  const selSession = sel?.kind === "session" ? sessions.find((s) => s.id === sel.id) ?? null : null;
  const needsArrows = selStation ? all.flatMap((s) => (s.needs ?? []).filter((n) => s.id === selStation.id || n === selStation.id).map((n) => [byId.get(n), s] as const)).filter(([a]) => a) : [];

  return (
    <div className="sm">
      <div className="sm-board" ref={wrap}
        onPointerDown={(e) => { if (e.button !== 0) return; (e.currentTarget as Element).setPointerCapture(e.pointerId); pan.current = { sx: e.clientX, sy: e.clientY, ox: view.x, oy: view.y, moved: false }; }}
        onPointerMove={(e) => { const p = pan.current; if (!p) return; if (Math.abs(e.clientX - p.sx) + Math.abs(e.clientY - p.sy) > 3) p.moved = true; setView((v) => ({ ...v, x: p.ox + e.clientX - p.sx, y: p.oy + e.clientY - p.sy })); }}
        onPointerUp={() => { const p = pan.current; pan.current = null; if (p && !p.moved) setSel(null); }}>
        <svg width="100%" height="100%" className="sm-svg">
          <defs><marker id="sm-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0 10 5 0 10z" className="sm-arrowhead" /></marker></defs>
          <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
            {/* the calendar: a header and a hairline per day, nothing else */}
            {days.map((d) => {
              const date = new Date(); date.setDate(date.getDate() + d);
              return (
                <g key={d} className={d === 0 ? "today" : ""}>
                  <line x1={dx(d)} x2={dx(d)} y1={TOP - 8} y2={height} className="sm-day" />
                  <text x={dx(d) + 10} y={TOP - 40} className="sm-dow">{date.toLocaleDateString("en-GB", { weekday: "short" })}</text>
                  <text x={dx(d) + 10} y={TOP - 20} className="sm-date">{date.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</text>
                </g>
              );
            })}
            {/* the name column's ground, so names read on their own surface */}

            {/* each stage: a header across the whole width, then its lines */}
            {ticket.lines.map((l) => {
              const top = rowTop[l.id];
              return (
                <g key={l.id}>
                  <rect x={0} y={top} width={width} height={STAGE_H} className="sm-stage-bg" />
                  {/* zebra lines, so the eye follows a name to its bar */}
                  {Array.from({ length: lines(l.id) }, (_, i) => i % 2 ? <rect key={i} x={0} y={top + STAGE_H + i * LINE_H} width={width} height={LINE_H} className="sm-zebra" /> : null)}
                  {/* the folded line: "12 done", click to open them */}
                  {folded[l.id].length > 0 && (
                    <g className="sm-fold" onPointerDown={(e) => e.stopPropagation()} onClick={() => setOpenDone((o) => new Set(o).add(l.id))}>
                      <rect x={0} y={top + STAGE_H} width={width} height={LINE_H} className="sm-fold-hit" />
                      <text x={16} y={lineY(l.id, 0) + 5} className="sm-fold-t" transform={pinX}>▸ {folded[l.id].length} done · show them</text>
                      {(() => { const a = Math.min(...folded[l.id].map((x) => x.start)), z = Math.max(...folded[l.id].map((x) => x.end)); return <rect x={dx(a) + 6} y={lineY(l.id, 0) - 5} width={Math.max(DAY_W * 0.6, dx(z) - dx(a) + DAY_W) - 12} height={10} rx={5} style={{ fill: l.color }} className="sm-fold-bar" />; })()}
                    </g>
                  )}
                  {l.id === "ship" && ships.map((p, i) => {
                    const yy = lineY("ship", shown.ship.length + (folded.ship.length ? 1 : 0) + i);
                    const x = dx(p.day) + DAY_W / 2;
                    return (
                      <a key={p.url} href={p.url} target="_blank" rel="noreferrer" className={`sm-pr ${p.state}`} onPointerDown={(e) => e.stopPropagation()}>
                        <rect x={0} y={yy - LINE_H / 2} width={width} height={LINE_H} className="sm-line-hit" />
                        <foreignObject x={16} y={yy - LINE_H / 2} width={NAME_W - 20} height={LINE_H} transform={pinX}>
                          <div className={`sm-name ${p.state === "merged" ? "done" : ""}`} title={`PR #${p.number} · ${p.title}`}>
                            <span className="sm-key-tag">#{p.number}</span>
                            <span className="sm-name-c">
                              <span className="sm-name-t">{p.title}</span>
                              <span className="sm-name-s"><i className={`sm-name-w ${p.state === "merged" ? "ok" : "agent"}`}>{p.state === "merged" ? "merged" : "PR open"}</i><i>{p.key}</i></span>
                            </span>
                          </div>
                        </foreignObject>
                        {/* a merge is a moment: a filled marker on the day it merged; an open PR, an outline */}
                        <circle cx={x} cy={yy} r={9} className="sm-pr-dot" />
                        {p.state === "merged" && <path d={`M ${x - 4} ${yy} l 3 3 5.5 -6`} className="sm-pr-tick" />}
                        <text x={x + 16} y={yy + 4} className="sm-pr-t">PR #{p.number}{p.state === "open" ? " · open" : ""}</text>
                      </a>
                    );
                  })}
                  {openDone.has(l.id) && (
                    <text x={NAME_W - 4} y={top + STAGE_H + 14} className="sm-fold-hide" textAnchor="end" transform={pinX} onPointerDown={(e) => e.stopPropagation()} onClick={() => setOpenDone((o) => { const n = new Set(o); n.delete(l.id); return n; })}>hide done ▴</text>
                  )}
                </g>
              );
            })}
            <line x1={nowX} x2={nowX} y1={TOP - 8} y2={height} className="sm-now" />
            <text x={nowX + 5} y={TOP + 4} className="sm-now-t">Now</text>
            <line x1={dx(ticket.due + 1)} x2={dx(ticket.due + 1)} y1={TOP - 8} y2={height} className="sm-due" />
            <text x={dx(ticket.due + 1) + 5} y={TOP + 4} className="sm-due-t">Due</text>

            {needsArrows.map(([a, b]) => {
              const A = box(a!), B = box(b);
              const x1 = A.x + A.w, y1 = A.y + A.h / 2, x2 = B.x, y2 = B.y + B.h / 2, mx = Math.max(x1 + 20, (x1 + x2) / 2);
              return <path key={`${a!.id}>${b.id}`} d={`M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2 - 3} ${y2}`} className="sm-need" markerEnd="url(#sm-arrow)" />;
            })}

            {all.filter((s) => lineOf.has(s.id)).map((s) => {
              const b = box(s), c = color(s.line), here = onHome(s);
              const isProposed = proposal?.station.id === s.id;
              const cls = `sm-st ${s.status}${sel?.id === s.id || spot === s.id ? " sel" : ""}${spot === s.id ? " spot" : ""}${isProposed ? " proposed" : ""}${s.crew ? ` crew-${s.crew.state}` : ""}${glowing.has(s.key) ? " pinged" : ""}`;
              const yy = yOf(s);
              return (
                <g key={s.id} className={cls} onPointerDown={(e) => e.stopPropagation()} onClick={() => setSel({ kind: "station", id: s.id })}>
                  <rect x={0} y={yy - LINE_H / 2} width={width} height={LINE_H} className="sm-line-hit" />
                  {s.kind === "requirement" ? (
                    <>
                      <path d={`M ${b.x + D} ${b.y} l ${D} ${D} -${D} ${D} -${D} -${D} z`} className="sm-shape" style={{ stroke: c, fill: s.status === "done" ? c : "var(--sheet)" }} />
                      {s.status === "done" && <path d={`M ${b.x + D - 5} ${b.y + D} l 3.5 3.5 7 -7`} className="sm-tick" />}
                    </>
                  ) : (
                    <rect x={b.x} y={b.y} width={b.w} height={BAR_H} rx={BAR_H / 2} className="sm-shape" style={{ stroke: c, fill: s.status === "done" ? c : s.status === "inprogress" ? `color-mix(in srgb, ${c} 22%, var(--sheet))` : "var(--sheet)" }} />
                  )}



                  {/* who's on it: the active agent or session gets a name tag on the bar, so you can
                      see at a glance who is working where; finished ones are small squares. */}
                  {(() => {
                    const active = here.filter((d) => d.who?.active);
                    const quiet = here.filter((d) => !d.who?.active);
                    const sy = s.kind === "requirement" ? b.y + D : b.y + BAR_H / 2;
                    const TAG_W = 190;
                    // On the bar, at its right end; a short bar's tag extends left past its start.
                    const right = s.kind === "requirement" ? b.x + D * 2 + 6 : b.x + b.w - TAG_W - 2;
                    let x = s.kind === "requirement" ? b.x - 14 : (active.length ? right - (active.length - 1) * (TAG_W + 6) - 12 : b.x + b.w - 14);
                    return (
                      <>
                        {quiet.map((d) => {
                          const g = (
                            <g key={d.id} transform={`translate(${x} ${sy})`} className={`sm-sess${sel?.id === d.id ? " sel" : ""}${d.who?.role === "you" ? "" : " agent"}`}
                              onClick={(e) => { e.stopPropagation(); setSel({ kind: "session", id: d.id }); }}>
                              <rect x={-7} y={-7} width={14} height={14} rx={4} />
                              <title>{d.who ? `${d.who.name} · ${d.who.role === "you" ? "your session" : d.who.role}${d.who.doing ? ` · ${d.who.doing}` : ""}` : d.label}</title>
                            </g>
                          );
                          x -= 18;
                          return g;
                        })}
                        {active.map((d, i) => (
                          <g key={d.id} transform={`translate(${right - i * (TAG_W + 6)} ${sy})`} className={`sm-who ${d.who!.role}${d.who!.doing === "needs you" ? " needs" : ""}${sel?.id === d.id ? " sel" : ""}`}
                            onClick={(e) => { e.stopPropagation(); setSel({ kind: "session", id: d.id }); }}>
                            <foreignObject x={0} y={-11} width={TAG_W} height={22}>
                              <div className="sm-who-tag">
                                <i className="sm-who-dot" />
                                <b>{d.who!.name}</b>
                                <span>{d.who!.role === "you" ? "your session" : d.who!.role === "reviewer" ? "reviewer" : "agent"}{d.who!.doing ? ` · ${d.who!.doing}` : ""}</span>
                              </div>
                            </foreignObject>
                          </g>
                        ))}
                      </>
                    );
                  })()}
                  {/* the name, in its pinned column, drawn last so a bar scrolling left slides under it */}
                  <rect x={0} y={yy - LINE_H / 2} width={NAME_W + 8} height={LINE_H} className="sm-names-bg" transform={pinX} />
                  <foreignObject x={16} y={yy - LINE_H / 2} width={NAME_W - 20} height={LINE_H} transform={pinX}>
                    <div className={`sm-name ${s.status}`} title={`${s.key} · ${s.title}`}>
                      <KeyTag k={s.key} />
                      <span className="sm-name-c">
                        <span className="sm-name-t">{isProposed && <b className="sm-prop">Proposed · </b>}{s.title}</span>
                        <StateWord s={s} on={here} />
                      </span>
                    </div>
                  </foreignObject>
                </g>
              );
            })}

            {/* the General strip: sessions the manager judged fit no one step */}
            {genRows > 0 && (
              <g>
                <rect x={0} y={rowTop.general} width={width} height={STAGE_H} className="sm-stage-bg" />
                <text x={16} y={rowTop.general + STAGE_H / 2 + 5} className="sm-row general" transform={pinX}>General</text>
                <text x={NAME_W - 4} y={rowTop.general + STAGE_H / 2 + 5} className="sm-stage-n" textAnchor="end" transform={pinX}>sessions on the whole ticket</text>
                {general.map((d) => {
                  const x = genX(d) + 10, yy = lineY("general", genRow.get(d.id) ?? 0);
                  return (
                    <g key={d.id} transform={`translate(${x} ${yy})`} className={`sm-sess general${d.live ? " live" : ""}${sel?.id === d.id ? " sel" : ""}`} onPointerDown={(e) => e.stopPropagation()} onClick={() => setSel({ kind: "session", id: d.id })}>
                      {d.live && <circle r={13} className="sm-pulse" />}
                      <rect x={-8} y={-8} width={16} height={16} rx={4} />
                      <text x={16} y={4}>{d.label}</text>
                      <title>{d.label} · {d.why ?? d.text}</title>
                    </g>
                  );
                })}
              </g>
            )}

            {/* sessions the manager hasn't placed yet: grey, in Needs, on today */}
            {unplaced.map((d, i) => {
              const x = dx(0) + 18, yy = lineY("needs", lines("needs") - unplaced.length + i);
              return (
                <g key={d.id} transform={`translate(${x} ${yy})`} className={`sm-unplaced${sel?.id === d.id ? " sel" : ""}`} onPointerDown={(e) => e.stopPropagation()} onClick={() => setSel({ kind: "session", id: d.id })}>
                  <circle r={13} className="sm-pulse grey" />
                  <rect x={-8} y={-8} width={16} height={16} rx={4} />
                  <text x={18} y={4}>{d.label} · task lead is placing it…</text>
                </g>
              );
            })}
            {/* the name column's stage headers, pinned on top of everything that scrolls */}
            {ticket.lines.map((l) => {
              const top = rowTop[l.id];
              const left = shown[l.id].filter((x) => x.status !== "done").length;
              return (
                <g key={`lbl-${l.id}`}>
                  <rect x={0} y={top} width={NAME_W + 8} height={STAGE_H} className="sm-stage-bg sm-stage-pin" transform={pinX} />
                  <text x={16} y={top + STAGE_H / 2 + 5} className="sm-row" style={{ fill: l.color }} transform={pinX}>{l.name}</text>
                  <text x={NAME_W - 4} y={top + STAGE_H / 2 + 5} className="sm-stage-n" textAnchor="end" transform={pinX}>
                    {l.id === "ship" && ships.length ? [ships.filter((p) => p.state === "merged").length && `${ships.filter((p) => p.state === "merged").length} merged`, ships.filter((p) => p.state === "open").length && `${ships.filter((p) => p.state === "open").length} PR open`].filter(Boolean).join(" · ")
                      : (shown[l.id].length + folded[l.id].length) ? [left && `${left} open`, shown[l.id].length + folded[l.id].length - left && `${shown[l.id].length + folded[l.id].length - left} done`].filter(Boolean).join(" · ") : "none"}
                  </text>
                </g>
              );
            })}
          </g>
        </svg>

        {ticket.stations.some((x) => x.crew) && <CrewStrip stations={ticket.stations} onPick={(id) => setSel({ kind: "station", id })} />}
        <div className="sm-bar" onPointerDown={(e) => e.stopPropagation()}>
          {live && (
            <span className="sm-mgr">
              {/* Live: talk to it here. Not running: open its window (it starts in the background) and its chat. */}
              {/* Live: talk to it here. Closed: reopen that same conversation, as the task lead. Never had one: start it. */}
              <button type="button" className="sm-mgr-b" onClick={() => {
                const m = live.managerSession;
                if (m?.live) { setSel({ kind: "manager", id: m.segmentId }); if (mine.length) void markPingsSeen({ seen: mine.map((p) => p.id) }); return; }
                if (m) { setToast("Reopening the task lead where it left off…"); void live.resumeManager().then((r) => { setToast(r); setSel({ kind: "manager", id: m.segmentId }); }); return; }
                // A new task lead: start it in the background, then open its chat here as soon as it's up.
                setToast("Starting the task lead · its chat opens here in a few seconds"); setWaitingMgr(true); void live.openManager().then(setToast);
              }}>◆ Talk to the task lead{live.managerSession?.live && <i className="sm-mgr-live">live</i>}{mine.length > 0 && <i className="sm-mgr-n" title={`${mine.length} update${mine.length === 1 ? "" : "s"} waiting`}>{mine.length}</i>}</button>
              {live.managerSession && !live.managerSession.live && <button type="button" className="sm-mgr-c" onClick={() => { setToast("Starting a new task lead…"); setWaitingMgr(true); void live.openManager().then(setToast); }} title="A new task lead conversation, with the latest instructions and none of the old chat">start a fresh one</button>}
            </span>
          )}
          <button type="button" className="sm-new" onClick={fresh}>＋ New session</button>
          {live && <button type="button" className="sm-ask" onClick={() => { setToast("The task lead is reading the unplaced sessions…"); void live.runManager().then(setToast); }}>Ask the task lead to place sessions</button>}
          <span className="sm-key"><i className="k-sq" />session <i className="k-sq live" />live <i className="k-sq grey" />placing… <i className="k-dia" />requirement</span>
        </div>
        {ticket.history && ticket.history.length > 0 && (
          <button type="button" className="sm-hist-b" onPointerDown={(e) => e.stopPropagation()} onClick={() => setSel(sel?.kind === "history" ? null : { kind: "history", id: "history" })}>History · {ticket.history.length}</button>
        )}
        <div className="sm-tools" onPointerDown={(e) => e.stopPropagation()}>
          <button type="button" onClick={() => setView((v) => ({ ...v, k: clamp(v.k * 1.2, 0.3, 2.5) }))}>+</button>
          <span>{Math.round(view.k * 100)}%</span>
          <button type="button" onClick={() => setView((v) => ({ ...v, k: clamp(v.k / 1.2, 0.3, 2.5) }))}>−</button>
          <button type="button" onClick={fit}>Fit</button>
        </div>
        {proposal && (
          <div className="sm-proposal" onPointerDown={(e) => e.stopPropagation()}>
            <div><b>Task lead:</b> session {sessions.find((s) => s.id === proposal.from)?.label} looks like a new requirement, <i>“{proposal.station.title}”</i>.</div>
            <div className="sm-proposal-a"><button type="button" className="ok" onClick={accept}>Add it to Needs</button><button type="button" onClick={dismiss}>No, it belongs elsewhere</button></div>
          </div>
        )}
        {toast && <div className="sm-toast">{toast}</div>}
      </div>

      {report && (
        <div className="sm-rep-wrap" onPointerDown={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) setReport(null); }} onWheel={(e) => e.stopPropagation()}>
          <div className="sm-rep">
            <header><b>{report.title}</b><a href={report.url} target="_blank" rel="noreferrer">Open in a tab ↗</a><button type="button" className="sm-x" onClick={() => setReport(null)} aria-label="Close">×</button></header>
            <iframe src={report.url} title={report.title} sandbox="allow-same-origin allow-scripts allow-popups" />
          </div>
        </div>
      )}
      {sel?.kind === "history" && ticket.history && (
        <aside className="sm-side sm-hist" onPointerDown={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()}>
          <button type="button" className="sm-x" onClick={() => setSel(null)} aria-label="Close">×</button>
          <div className="sm-k">History · {ticket.key}</div>
          <h3>Who did what</h3>
          <ol className="sm-hist-l">
            {[...ticket.history].reverse().map((e, i) => (
              <li key={`${e.ts}-${i}`}>
                <span className="sm-hist-t">{new Date(e.ts).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit" })}</span>
                {e.subtask && <button type="button" className="sm-chip" onClick={() => setSel({ kind: "station", id: e.subtask! })}>{e.subtask}</button>}
                <span>{e.text}</span>
              </li>
            ))}
          </ol>
        </aside>
      )}
      {/* The task lead's chat underneath; the worker's conversation, when opened from a card,
          slides in on top of it, and closing it brings you back to the task lead. */}
      {waitingMgr && live?.managerSession?.live && sel?.kind !== "manager" && <OpenOnce run={() => { setWaitingMgr(false); setSel({ kind: "manager", id: live.managerSession!.segmentId }); }} />}
      {sel?.kind === "manager" && live?.managerSession && (
        <Conversation key={`m-${sel.id}`} label={`${ticket.key} task lead`} ticketId={live.managerSession.ticketId} segmentId={sel.id} station="The task lead · the whole ticket" onClose={() => setSel(null)} keys={keysOf} onKey={spotlight} onReport={(url) => setReport({ url, title: "Report" })} />
      )}
      {workerTalk && (
        <div className="cvs-over">
          <Conversation key={`w-${workerTalk.segmentId}`} label={workerTalk.label} ticketId={workerTalk.ticketId} segmentId={workerTalk.segmentId} station={workerTalk.label.includes("worker") ? "How the worker did it" : "Terminal session"} onClose={() => setWorkerTalk(null)} keys={keysOf} onKey={spotlight} onReport={(url) => setReport({ url, title: "Report" })} />
          {sel?.kind === "manager" && <button type="button" className="cvs-back" onClick={() => setWorkerTalk(null)}>← Back to the task lead</button>}
        </div>
      )}
      {selSession?.ticketId && (
        <Conversation key={selSession.id} label={selSession.label} ticketId={selSession.ticketId} segmentId={selSession.id}
          station={selSession.home === "general" ? "General · fits no one step" : selSession.home ? `On ${byId.get(selSession.home)?.key} · ${byId.get(selSession.home)?.title}` : undefined} onClose={() => setSel(null)} />
      )}
      {(selStation || (selSession && !selSession.ticketId)) && (
        <aside className="sm-side" onPointerDown={(e) => e.stopPropagation()}>
          <button type="button" className="sm-x" onClick={() => setSel(null)} aria-label="Close">×</button>
          {selStation && (
            <>
              <div className="sm-k">{selStation.kind === "requirement" ? "Requirement" : "Sub-task"} · {selStation.key} · {ticket.lines.find((l) => l.id === selStation.line)!.name}</div>
              <h3>{selStation.title}</h3>
              <p className={`sm-state ${selStation.status}`}>{selStation.status === "done" ? (selStation.kind === "requirement" ? "Met" : "Done") : selStation.status === "inprogress" ? "In progress" : "Not started"}</p>
              {/* the newest note, on top, when there is one: a draft waiting on him is the thing to see */}
              {(() => { const n = selStation.files?.find((f) => f.kind === "note"); return n ? (
                <button type="button" className="sm-file-top" onClick={() => setReport({ url: n.url, title: `${selStation.key} · ${n.name}` })}>📝 <b>{noteName(n.name)}</b><span>newest note · open</span></button>
              ) : null; })()}
              {selStation.reports?.length ? (
                <div className="sm-reports">
                  {selStation.reports.map((r, i) => (
                    <div key={r.id} className={`sm-report ${r.outcome}${i ? " old" : ""}`}>
                      <button type="button" onClick={() => setReport({ url: r.url, title: `${selStation.key} · ${r.title}` })}>
                        <b>{i ? "Earlier report" : "📄 Report"}</b> · {r.title}<span>{r.agent} · {new Date(r.at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
                      </button>
                      {r.conversation && <button type="button" className="sm-report-c" onClick={() => setWorkerTalk({ ...r.conversation!, label: `${selStation.key} · ${r.agent}` })}>See how it did it →</button>}
                    </div>
                  ))}
                </div>
              ) : null}
              {selStation.files?.length ? (
                <div className="sm-files">
                  <div className="sm-files-h">Files made here</div>
                  {selStation.files.filter((f) => f.kind !== "image").slice(0, 6).map((f) => (
                    <button key={f.url} type="button" className={`sm-file ${f.kind}`} onClick={() => setReport({ url: f.url, title: `${selStation.key} · ${f.name}` })}>
                      <i>{f.kind === "note" ? "📝" : "📊"}</i><span>{noteName(f.name)}</span><small>{new Date(f.at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</small>
                    </button>
                  ))}
                  {selStation.files.some((f) => f.kind === "image") && (
                    <div className="sm-file-imgs">
                      {selStation.files.filter((f) => f.kind === "image").slice(0, 6).map((f) => (
                        // eslint-disable-next-line @next/next/no-img-element -- local thumbnails, no optimiser
                        <button key={f.url} type="button" onClick={() => setReport({ url: f.url, title: `${selStation.key} · ${f.name}` })} title={f.name}><img src={f.url} alt={f.name} loading="lazy" /></button>
                      ))}
                    </div>
                  )}
                </div>
              ) : null}
              {selStation.crew && <CrewCard crew={selStation.crew} live={live} />}
              {(selStation.needs ?? []).length > 0 && <p>Waits on: {(selStation.needs ?? []).map((n) => <span key={n} className={`sm-chip ${byId.get(n)?.status}`}>{byId.get(n)?.key}</span>)}</p>}
              {(() => { const h = (ticket.history ?? []).filter((e) => e.subtask === selStation.key).slice(-3).reverse(); return h.length ? (
                <ol className="sm-hist-l small clip"><li className="sm-hist-cap">Latest</li>{h.map((e, i) => <li key={`${e.ts}-${i}`}><span className="sm-hist-t">{new Date(e.ts).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit" })}</span><span>{e.text}</span></li>)}</ol>
              ) : null; })()}
              <p>{onHome(selStation).length ? `${onHome(selStation).length} session${onHome(selStation).length === 1 ? "" : "s"} · ${fmtMin(onHome(selStation).reduce((a, d) => a + (d.minutes ?? 0), 0))}` : "No sessions yet"}</p>
              {proposal?.station.id !== selStation.id && <button type="button" className="sm-primary" onClick={() => branch(selStation)}>▶ Branch a session from here</button>}
              {live && !selStation.crew && selStation.kind === "subtask" && selStation.status !== "done" && proposal?.station.id !== selStation.id && (
                <button type="button" className="sm-agent" onClick={() => { setToast(`Handing ${selStation.key} to an agent…`); void live.handToAgent(selStation.key).then(setToast); }}>🤖 Hand to an agent</button>
              )}
              <p className="sm-fine">Opens a terminal that starts with this {selStation.kind === "requirement" ? "requirement" : "sub-task"}&apos;s context and its earlier sessions. If the work wanders, the task lead moves the session to where it belongs.</p>
            </>
          )}
          {selSession && (
            <>
              <div className="sm-k">Terminal session · {selSession.label}{selSession.live ? " · live" : ""}</div>
              <h3>{selSession.text}</h3>
              {selSession.minutes !== undefined && <p>{fmtMin(selSession.minutes)} active</p>}
              <p>{selSession.home === "general" ? <>General · fits no one step</> : selSession.home ? <>On <b>{byId.get(selSession.home)?.key}</b> {byId.get(selSession.home)?.title}</> : <span className="sm-placing">{live ? "Not placed yet. The task lead places it once the session has said enough." : "The task lead is reading this session to decide where it belongs."}</span>}</p>
              {selSession.why && <p className="sm-why"><b>Placed by the task lead:</b> {selSession.why}</p>}
              {selSession.touches.length > 1 && <p className="sm-fine">Also touched: {selSession.touches.filter((t) => t !== selSession.home).map((t) => byId.get(t)?.key).join(", ")}</p>}
            </>
          )}
        </aside>
      )}
    </div>
  );
}

const STATE: Record<Crew["state"], string> = { working: "Working", review: "Done · a reviewer is checking it", waiting: "Waiting", "needs-you": "Needs you", changes: "Sent back · fixing the review notes", approved: "Approved · waiting for you to merge" };


/** Runs once after it mounts: a render-time trigger for a one-off state change. */
function OpenOnce({ run }: { run: () => void }) {
  const done = useRef(false);
  useEffect(() => { if (!done.current) { done.current = true; run(); } }, [run]);
  return null;
}

/** A file's name in words: "for-christen/note-draft.md" → "Note to Christen (draft)". */
function noteName(rel: string): string {
  const parts = rel.replace(/\.(md|txt|csv|json)$/i, "").split("/");
  const file = parts.pop()!.replace(/[-_]+/g, " ").trim();
  const folder = parts.pop()?.replace(/[-_]+/g, " ").trim();
  const draft = /\bdraft\b/i.test(file);
  const base = file.replace(/\bdraft\b/i, "").trim() || "note";
  const to = folder?.match(/^for (.+)$/i)?.[1];
  const words = to ? `${base[0].toUpperCase()}${base.slice(1)} to ${to.replace(/\b\w/g, (c) => c.toUpperCase())}` : `${base[0].toUpperCase()}${base.slice(1)}${folder ? ` (${folder})` : ""}`;
  return draft ? `${words} (draft)` : words;
}

/** One plain word after a sub-task's name, so its state reads without decoding colours. */
function StateWord({ s, on }: { s: Station; on?: Dot[] }) {
  const c = s.crew;
  const working = (on ?? []).filter((d) => d.who?.active);
  // A finished agent still says where its work went: "PR #73 open".
  const shipped = (on ?? []).find((d) => d.who && d.who.role === "worker" && /^PR #/.test(d.who.doing));
  const word = c ? (c.state === "needs-you" ? "needs you" : c.state === "approved" ? "ready to merge" : c.state === "review" ? "in review" : c.state === "changes" ? "fixing notes" : `${c.name} working`)
    : s.status === "done" ? "done" : s.end < 0 ? "late" : s.status === "inprogress" ? "in progress" : "";
  const tone = c ? (c.state === "needs-you" ? "bad" : c.state === "approved" ? "ok" : "agent") : s.status === "done" ? "ok" : s.end < 0 ? "bad" : "";
  return (
    <span className="sm-name-s">
      {s.reports?.length ? <i className="sm-name-r" title="Has a delivery report">report</i> : null}
      {word && <i className={`sm-name-w ${tone}`}>{word}</i>}
      {!c && working.map((d) => <i key={d.id} className={`sm-name-w ${d.who!.role === "you" ? "you" : "agent"}`}>{d.who!.name} · {d.who!.doing || "live"}</i>)}
      {!c && shipped && <i className="sm-name-w ok">{shipped.who!.doing}</i>}
    </span>
  );
}

/** The sub-task's number, small and grey, before its name: "144", so a key in the chat has a bar to match. */
function KeyTag({ k }: { k: string }) {
  const n = k.match(/-(\d+)$/)?.[1];
  return n ? <span className="sm-key-tag">{n}</span> : null;
}

// What needs you first, then what's ready, then what's moving.
const ORDER: Crew["state"][] = ["needs-you", "approved", "review", "changes", "working", "waiting"];

/** One line across the top: what the crew is doing and what needs you. Click a chip to jump to it. */
function CrewStrip({ stations, onPick }: { stations: Station[]; onPick: (id: string) => void }) {
  const on = stations.filter((s) => s.crew);
  const n = (k: Crew["state"], who?: Crew["who"]) => on.filter((s) => s.crew!.state === k && (!who || s.crew!.who === who)).length;
  const tokens = on.reduce((a, s) => a + (s.crew!.tokens ?? 0), 0);
  return (
    <div className="sm-strip" onPointerDown={(e) => e.stopPropagation()}>
      <span className="sm-strip-h">Crew</span>
      <span className="sm-strip-sum"><b>Task lead</b> overseeing · {n("working", "agent") + n("changes", "agent")} agent{n("working", "agent") + n("changes", "agent") === 1 ? "" : "s"} working · {n("review")} in review{n("approved") ? ` · ${n("approved")} ready to merge` : ""}{n("needs-you") ? ` · ${n("needs-you")} need${n("needs-you") === 1 ? "s" : ""} you` : ""}{tokens ? ` · ${tokens}k tokens so far` : ""}</span>
      <span className="sm-strip-chips">
        {on.sort((a, b) => ORDER.indexOf(a.crew!.state) - ORDER.indexOf(b.crew!.state)).map((s) => (
          <button key={s.id} type="button" className={`sm-chip-c ${s.crew!.who} ${s.crew!.state}`} onClick={() => onPick(s.id)} title={s.title}>
            <i />{s.crew!.name} · {STATE[s.crew!.state]} · <span className="mono">{s.key}</span>
          </button>
        ))}
      </span>
    </div>
  );
}

function CrewCard({ crew, live }: { crew: Crew; live?: Live }) {
  const [draft, setDraft] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const act = (p: Promise<string>) => { setMsg("…"); void p.then(setMsg); };
  const real = live && crew.id;
  return (
    <div className={`sm-crewcard ${crew.who} ${crew.state}`}>
      <div><b>{crew.name}</b> · {STATE[crew.state]}</div>
      {crew.question && <div className="sm-crew-q"><b>It asks:</b> {crew.question}</div>}
      {crew.note && <div>{crew.note}</div>}
      {crew.verdict && <div className="sm-fine"><b>Task lead&apos;s verdict:</b> {crew.verdict.ready ? "ready to merge" : "not ready"}{crew.verdict.evidence.length ? ` · ${crew.verdict.evidence.join(" · ")}` : ""}</div>}
      {crew.branch && <div className="mono sm-fine">{crew.branch}</div>}
      {crew.tokens !== undefined && <div className="sm-fine">{crew.tokens}k tokens so far</div>}
      {real ? (
        <>
          {crew.state !== "approved" && (
            <div className="sm-crew-say">
              <input value={draft} placeholder={crew.state === "needs-you" ? "Answer it…" : `Message ${crew.name}…`} onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && draft.trim()) { act(live.crewTell(crew.id!, draft.trim())); setDraft(""); } }} />
            </div>
          )}
          <div className="sm-crew-actions">
            {crew.state === "approved" && <button type="button" className="ok" onClick={() => act(live.crewAct(crew.id!, "merge"))}>Merge into the ticket</button>}
            <button type="button" onClick={() => act(live.crewAct(crew.id!, "stop"))}>Stop it</button>
          </div>
          {msg && <div className="sm-fine">{msg}</div>}
        </>
      ) : (
        <>
          {crew.who === "agent" && crew.state === "working" && <div className="sm-crew-actions"><button type="button">Watch its terminal</button><button type="button">Take over</button></div>}
          {crew.state === "review" && <div className="sm-crew-actions"><button type="button" className="ok">Merge into the ticket</button><button type="button">Send back with notes</button></div>}
        </>
      )}
    </div>
  );
}
