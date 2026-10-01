import type { JournalEntry } from "@/lib/types";
import { Scannable } from "./scannable";
import { fmtK, weighted } from "@/lib/format";
export function Journal({ entries, limit, showTicket }: { entries: (JournalEntry & { ticket_id?: string; ticket_title?: string })[]; limit?: number; showTicket?: boolean }) {
  const list = [...entries].sort((a, b) => b.ts.localeCompare(a.ts)).slice(0, limit ?? entries.length);
  if (list.length === 0) return <p className="text-mut">Nothing yet. Entries arrive from the heartbeat while a ticket runs, and from stop and close.</p>;
  return (
    <ol className="m-0 list-none p-0">
      {list.map((e) => (
        <li key={e.id} className="entry">
          <time><b>{e.ts.slice(0, 10)}</b>{new Date(e.ts).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}{e.usage_delta && <><br />{fmtK(weighted(e.usage_delta))} wt</>}</time>
          <div>
            {showTicket && e.ticket_id && <a href={`/ticket/${e.ticket_id}`} className="lbl mb-1 block hover:text-ink">{e.ticket_id} · {e.ticket_title}</a>}
            <h3><Scannable text={e.headline} /></h3>
            {e.body && <p><Scannable text={e.body} /></p>}
            <ul>
              {e.loop_step && <li><span className="tag">Loop step</span>{e.loop_step}</li>}
              {e.lessons.map((l, i) => <li key={i}><span className="tag">Lesson</span><Scannable text={l} /></li>)}
              {e.resolved && <li className="text-green"><span className="tag text-green">Resolved</span>{e.resolved}</li>}
              {e.watch_for && <li className="text-amber"><span className="tag text-amber">Watch for</span><Scannable text={e.watch_for} /></li>}
              {e.waiting_on && <li className="text-amber"><span className="tag text-amber">Waiting on you</span><Scannable text={e.waiting_on} /></li>}
            </ul>
            {e.code_notes && e.code_notes.length > 0 && <div className="mt-2 border-t border-line-soft pt-2"><span className="tag">Code changes</span><ul className="m-0 mt-1 flex list-none flex-col gap-1 p-0 text-[15.5px]">{e.code_notes.map((n) => <li key={n.path} className="flex flex-col"><span className="mono text-[15px]"><span className="text-ink">{n.path}</span> <span className="text-green">+{n.added}</span> <span className="text-red">-{n.removed}</span></span><span className="text-text">{n.why}</span></li>)}</ul></div>}
          </div>
        </li>
      ))}
    </ol>
  );
}
