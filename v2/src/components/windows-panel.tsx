"use client";
// Every terminal window, named by the seat in it, so the windows on screen never have to
// be told apart by hand. Duplicates (two windows on one seat) and untracked windows (no
// seat) are called out, each with a Close button; one button closes all the duplicates.
import { useCallback, useEffect, useState } from "react";
import type { Seat } from "@v2/lib/flow";
import { StatusDot } from "./status-dot";
import { dotWord, prReady } from "@v2/lib/status-dot";

type Win = { surface: string; pane: number; title: string; duplicate: boolean; tmux?: string; seat: { kind: string; id: string | null; title: string } };
const ORDER: Record<string, number> = { vp: 0, director: 1, pm: 2, manager: 3, worker: 4, reviewer: 5, session: 6, untracked: 7 };
const WORD: Record<string, string> = { vp: "VP", director: "Director", pm: "Project manager", manager: "Task lead", worker: "Agent", reviewer: "Reviewer", session: "Your session", untracked: "Not tracked" };

export function WindowsPanel({ seats, onClose, onPick }: { seats: Map<string, Seat>; onClose: () => void; onPick: (seatId: string) => void }) {
  const [wins, setWins] = useState<Win[] | null>(null);
  const [busy, setBusy] = useState("");
  const load = useCallback(async () => {
    const r = await fetch("/api/windows", { cache: "no-store" }).catch(() => null);
    if (r?.ok) setWins(((await r.json()) as { windows: Win[] }).windows);
  }, []);
  useEffect(() => { void load(); const t = window.setInterval(load, 5000); return () => window.clearInterval(t); }, [load]);
  const close = async (list: Win[]) => {
    setBusy(list.map((w) => w.pane).join(","));
    for (const w of list) await fetch("/api/windows", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ close: w.surface, pane: w.pane }) }).catch(() => null);
    setBusy(""); void load();
  };
  if (!wins) return <div className="fm-side-h"><h2>Windows</h2><p className="quiet">Reading WezTerm…</p></div>;
  const sorted = [...wins].sort((a, b) => (ORDER[a.seat.kind] ?? 9) - (ORDER[b.seat.kind] ?? 9) || a.seat.title.localeCompare(b.seat.title));
  const dups = wins.filter((w) => w.duplicate);
  const loose = wins.filter((w) => w.seat.kind === "untracked");
  // The map's seat for a window, when the map shows it (agents, your sessions by label).
  const seatFor = (w: Win) => (w.seat.id && seats.has(w.seat.id) ? w.seat.id : w.seat.kind === "session" ? [...seats.values()].find((s) => s.kind === "session" && s.window === w.surface)?.id ?? null : null);
  return (
    <div className="fm-panel fm-wins">
      <button type="button" className="sm-x" onClick={onClose} aria-label="Close">×</button>
      <div className="fm-p-k">Terminal windows</div>
      <h2>{wins.length} open</h2>
      <p className="fm-p-task">{dups.length ? `${dups.length} duplicate${dups.length === 1 ? "" : "s"}: two windows on one seat. ` : "One window per seat. "}{loose.length ? `${loose.length} not tracked by Mission Control.` : ""}</p>
      {dups.length > 0 && <div className="fm-p-acts"><button type="button" className="fm-pri" disabled={!!busy} onClick={() => void close(dups)}>Close the {dups.length} duplicate{dups.length === 1 ? "" : "s"}</button></div>}
      <ol className="fm-winlist">
        {sorted.map((w) => {
          const sid = seatFor(w), seat = sid ? seats.get(sid) : null;
          return (
            <li key={w.pane} className={`${w.duplicate ? "dup" : ""}${w.seat.kind === "untracked" ? " loose" : ""}`}>
              <span className="fm-w-kind">{WORD[w.seat.kind] ?? w.seat.kind}</span>
              <StatusDot state={seat?.state} stuck={seat?.stuck} ready={prReady(seat?.pr)} />
              <button type="button" className="fm-w-title" disabled={!sid} onClick={() => sid && onPick(sid)} title={sid ? "Show it on the map" : w.title}>{w.seat.kind === "untracked" ? w.title.replace(/^[✳◑●○] /, "") || "(untitled)" : w.seat.title}</button>
              {seat && <span className={`fm-w-st${seat.stuck ? " stuck" : ""}`} title={dotWord(seat.state, seat.stuck, prReady(seat.pr))}>{seat.stuck ? "stuck" : dotWord(seat.state, null, prReady(seat.pr))}</span>}
              {w.duplicate && <em>duplicate</em>}
              <button type="button" className="fm-w-x" disabled={busy.split(",").includes(String(w.pane))} onClick={() => void close([w])} aria-label={`Close window ${w.pane}`} title={w.tmux ? "Closes this window only: the session keeps running and stays open in the app" : undefined}>Close</button>
            </li>
          );
        })}
      </ol>
      <p className="quiet fm-w-note">Each window is named after its seat (the heartbeat renames them every pass). Closing a window stops that seat; the app can reopen it. A seat running in tmux keeps running when its window closes: open it again from its card.</p>
    </div>
  );
}
