"use client";
// The Recent tab (gh#382): the chats, terminals and Workshops Lannon opened, newest first, so one
// click takes him back to any of them without panning the map. The one in the slot has a solid bar
// in its department's colour, ones opened earlier this visit a thin one; ◎ pans to the card, × drops the row.
import { useCallback, useEffect, useMemo, useState } from "react";
import type { Seat } from "@v2/lib/flow";
import { deptColor, deptName } from "@v2/lib/depts";
import { dotOf, dotWord, prReady } from "@v2/lib/status-dot";
import { dropped, opened, readRecent, readSeen, recentId, writeRecent, writeSeen, type Recent, type RecentOpen } from "@v2/lib/recent";
import { roadmapDoor } from "@v2/lib/workshop-doors";
import { StatusDot } from "./status-dot";
import { ICON } from "./drawer";

const KIND: Record<Recent["kind"], string> = { chat: "Chat", terminal: "Terminal", workshop: "Workshop" };
const LEAF: Partial<Record<Seat["kind"], string>> = { builder: "Builder", reviewer: "Reviewer", planner: "Planner" };

/** Its LED reads needs you (blinking blue): its window asks, or its plan waits on him, and it isn't stuck. */
export const needsYou = (s: Seat | undefined) => !!s && !s.stuck && (s.state === "waiting" || !!s.verify);

/** A seat as a row names it: "ENTAPPS-320 task lead", "ENTAPPS-100 project manager", "#382 Builder". */
export function labelOf(s: Seat): string {
  if (s.kind === "manager") return `${s.title} task lead`;
  if (s.epic) return `${s.task} project manager`;
  if (s.kind === "project") return s.project?.epic ? `${s.project.epic} project manager` : s.title;
  if (s.issue) return `Issue ${s.title}`;
  const leaf = LEAF[s.kind];
  return leaf && s.parent ? `${s.parent.replace(/^\w+:/, "")} ${leaf}` : s.title;
}

/** What the slot shows now, as a row, in the order the drawer picks it; null when the slot is empty. */
export function inSlot(o: { roadmapKey: string | null; directorWs: boolean; planKey: string | null; chat: RecentOpen["chat"] | null; terminal: boolean; seats: Seat[] }): Omit<Recent, "at"> | null {
  const open: RecentOpen = o.roadmapKey ? { roadmap: o.roadmapKey } : o.directorWs ? { director: true } : o.planKey ? { plan: o.planKey } : o.chat ? { chat: o.chat } : {};
  const id = recentId(open);
  if (!id) return null;
  const c = o.chat?.chat;
  const s = open.roadmap ? o.seats.find((x) => roadmapDoor(x) === open.roadmap)
    : open.director ? o.seats.find((x) => x.kind === "director" && x.dept === "mc")
    : open.plan ? o.seats.find((x) => x.id === `mgr:${open.plan}`) ?? o.seats.find((x) => (x.kind === "manager" || x.kind === "issue") && x.plan?.key === open.plan) ?? o.seats.find((x) => x.issue && `gh#${x.issue.number}` === open.plan)
    : o.seats.find((x) => x.chat?.segmentId === c?.segmentId && x.chat?.ticketId === c?.ticketId);
  const title = s ? labelOf(s) : open.roadmap ? `${open.roadmap} project manager` : open.plan ? open.plan : o.chat?.title ?? "";
  const dept = (open.chat ? o.chat?.dept : null) ?? s?.dept ?? (open.plan?.startsWith("gh#") ? "mc" : null);
  return { ...open, id, kind: open.chat ? (o.terminal ? "terminal" : "chat") : "workshop", seat: s?.id ?? null, title, dept };
}

/** The list, kept per viewer, and the rows opened this visit; open records one, remove is its ×. */
export function useRecent() {
  const [list, setList] = useState<Recent[]>(() => readRecent());
  const [seen, setSeen] = useState<string[]>(() => readSeen());
  useEffect(() => writeRecent(list), [list]);
  useEffect(() => writeSeen(seen), [seen]);
  const open = useCallback((r: Omit<Recent, "at">) => { setList((l) => opened(l, r)); setSeen((s) => (s.includes(r.id) ? s : [...s, r.id])); }, []);
  const remove = useCallback((id: string) => setList((l) => dropped(l, id)), []);
  return { list, seen, open, remove };
}
export type RecentList = ReturnType<typeof useRecent>;

const ago = (at: number, now: number) => { const s = Math.max(0, (now - at) / 1000); return s < 60 ? "just now" : s < 3600 ? `${Math.round(s / 60)}m ago` : s < 86400 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86400)}d ago`; };

export function RecentPanel({ recent, seats, current, onOpen, onMap, canMap, onClose }: {
  recent: RecentList; seats: Seat[]; current: string | null; onOpen: (r: Recent) => void; onMap: (seat: string) => void; canMap: (seat: string) => boolean; onClose: () => void;
}) {
  const bySeat = useMemo(() => new Map(seats.map((s) => [s.id, s])), [seats]);
  const now = Date.now();
  const waiting = recent.list.filter((r) => needsYou(r.seat ? bySeat.get(r.seat) : undefined)).length;
  return (
    <div className="fm-panel fm-recent">
      <button type="button" className="sm-x" onClick={onClose} aria-label="Close">×</button>
      <div className="fm-p-k">Recent</div>
      <h2>{recent.list.length ? `${recent.list.length} opened` : "Nothing opened yet"}</h2>
      <p className="fm-p-task">{recent.list.length ? `Newest first. Click one to open it in the slot; the map stays where it is.${waiting ? ` ${waiting} need${waiting === 1 ? "s" : ""} you.` : ""}` : "The chats, terminals and Workshops you open land here, newest first, so you can go back to one in a click."}</p>
      <ol className="fm-rclist">
        {recent.list.map((r) => {
          const s = r.seat ? bySeat.get(r.seat) : undefined;
          const bar = r.id === current ? "now" : recent.seen.includes(r.id) ? "seen" : "";
          const word = s ? (needsYou(s) ? "needs you" : dotWord(s.state, s.stuck, prReady(s.pr))) : "not on the map";
          return (
            <li key={r.id} className={bar} style={{ "--c": deptColor(r.dept) ?? "var(--ink-3)" } as React.CSSProperties}>
              <StatusDot dot={s ? (needsYou(s) ? "waiting" : dotOf(s.state, s.stuck, prReady(s.pr))) : "none"} />
              <button type="button" className="fm-rc-open" onClick={() => onOpen(r)} aria-current={bar === "now" ? "true" : undefined} title={`Open its ${KIND[r.kind].toLowerCase()} in the slot`}>
                <b>{r.title}</b>
                <span>{[deptName(r.dept), KIND[r.kind], word, ago(r.at, now)].filter(Boolean).join(" · ")}</span>
              </button>
              <button type="button" className="fm-rc-b" disabled={!r.seat || !canMap(r.seat)} onClick={() => r.seat && onMap(r.seat)} aria-label={`Show ${r.title} on the map`} title="On the map: pan and zoom to its card">
                <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="square" aria-hidden="true"><circle cx="10" cy="10" r="5" /><path d="M10 1v4M10 15v4M1 10h4M15 10h4" /></svg>
              </button>
              <button type="button" className="fm-rc-b" onClick={() => recent.remove(r.id)} aria-label={`Remove ${r.title} from Recent`} title="Remove from the list">×</button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** The tab's count: the rows whose seat needs him. */
export const recentNeeds = (list: Recent[], seats: Seat[]) => { const ids = new Set(seats.filter(needsYou).map((s) => s.id)); return list.filter((r) => r.seat && ids.has(r.seat)).length; };

/** The tab's clock, the same one as on the folded strip. */
export const RecentIcon = () => <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="square" aria-hidden="true"><path d={ICON.recent} /></svg>;
