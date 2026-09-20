"use client";
// The condensed back-and-forth of a ticket's Claude sessions, iMessage-style.
// Journal entries sit inline where the heartbeat wrote them. Click a bubble or
// an entry: the full turn (text, tools, tokens) or the full entry opens on the right.
import { useEffect, useMemo, useRef, useState } from "react";
import type { JournalEntry, Ticket } from "@/lib/types";
import type { Turn } from "@/lib/harvest";
import { fmtK, fmtTime, fmtDate } from "@/lib/format";

type Seg = { id: string; started_at: string; ended_at: string | null; git_branch: string | null; turns: Turn[] };
type Item = { kind: "turn"; ts: string; seg: Seg; turn: Turn } | { kind: "entry"; ts: string; entry: JournalEntry } | { kind: "seg"; ts: string; seg: Seg };
const wt = (u: Turn["usage"]) => (u ? u.input + u.output * 5 + u.cache_write * 1.25 + u.cache_read * 0.1 : 0);
const snip = (s: string, n = 150) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1) + "…" : t; };

export function Conversation({ ticket: t }: { ticket: Ticket }) {
  const [segs, setSegs] = useState<Seg[] | null>(null);
  const [sel, setSel] = useState<Item | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const scrolledOnce = useRef(false);
  useEffect(() => { let on = true; const load = async () => { const r = await fetch(`/api/tickets/${t.id}/turns`, { cache: "no-store" }); if (r.ok && on) setSegs((await r.json()).segments); }; load(); const iv = setInterval(load, 15000); return () => { on = false; clearInterval(iv); }; }, [t.id, t.segments.length]);
  const items = useMemo<Item[]>(() => {
    if (!segs) return [];
    const out: Item[] = [];
    for (const s of segs) { out.push({ kind: "seg", ts: s.started_at, seg: s }); for (const turn of s.turns) out.push({ kind: "turn", ts: turn.ts, seg: s, turn }); }
    for (const e of t.journal) out.push({ kind: "entry", ts: e.ts, entry: e });
    return out.sort((a, b) => a.ts.localeCompare(b.ts));
  }, [segs, t.journal]);
  const turns = items.filter((i) => i.kind === "turn").length;
  // open at the newest turn, once the transcript first arrives
  useEffect(() => { if (!scrolledOnce.current && items.length && listRef.current) { listRef.current.scrollTop = listRef.current.scrollHeight; scrolledOnce.current = true; } }, [items.length]);
  return (
    <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_400px]">
      <div className="flex min-h-0 flex-col border-r border-line">
        <div className="flex items-center justify-between border-b border-line-soft px-4 py-1.5 text-[11px] text-mut"><span>{segs ? `${turns} turns · ${t.journal.length} entries · ${segs.length} segment${segs.length === 1 ? "" : "s"}` : "loading transcript…"}</span><span className="mono">dark = you · grey = Claude · violet = journal entry</span></div>
        <div ref={listRef} className="flex flex-col gap-1.5 overflow-y-auto px-4 py-3">
          {items.map((it, i) => {
            const key = it.kind === "turn" ? it.turn.id : it.kind === "entry" ? it.entry.id : it.seg.id;
            const on = sel && (sel.kind === it.kind) && ((sel.kind === "turn" && it.kind === "turn" && sel.turn.id === it.turn.id) || (sel.kind === "entry" && it.kind === "entry" && sel.entry.id === it.entry.id) || (sel.kind === "seg" && it.kind === "seg" && sel.seg.id === it.seg.id));
            if (it.kind === "seg") return <div key={key} className="lbl my-1 flex items-center gap-2"><span className="h-px flex-1 bg-line" />segment · {fmtDate(it.ts)} {fmtTime(it.ts)} · {it.seg.git_branch ?? "—"}{it.seg.ended_at ? ` → ${fmtTime(it.seg.ended_at)}` : " · live"}<span className="h-px flex-1 bg-line" /></div>;
            if (it.kind === "entry") return <button key={key} onClick={() => setSel(it)} className={`bub-entry text-left ${on ? "on" : ""}`}><span className="tag text-violet">Journal · {fmtTime(it.ts)}</span><span className="font-semibold">{it.entry.headline}</span></button>;
            const tr = it.turn; const prev = items[i - 1];
            const showTime = !prev || prev.kind !== "turn" || +new Date(tr.ts) - +new Date(prev.ts) > 5 * 60e3;
            const toolSummary = Object.entries(tr.tools.reduce((a, x) => ({ ...a, [x.name]: (a[x.name] ?? 0) + 1 }), {} as Record<string, number>)).map(([n, c]) => `${n}${c > 1 ? "×" + c : ""}`).join(" · ");
            if (tr.role === "assistant" && !tr.text) return (
              <div key={key} className="contents">
                {showTime && <div className="mono self-center py-1 text-[10.5px] text-faint">{fmtTime(tr.ts)}</div>}
                <button onClick={() => setSel(it)} className={`mono self-start px-1 text-left text-[10.5px] text-mut hover:text-ink ${on ? "text-ink underline" : ""}`}>⚙ {toolSummary}{tr.usage ? ` · ${fmtK(wt(tr.usage))} wt` : ""}</button>
              </div>
            );
            return (
              <div key={key} className="contents">
                {showTime && <div className="mono self-center py-1 text-[10.5px] text-faint">{fmtTime(tr.ts)}</div>}
                <button onClick={() => setSel(it)} className={`bub text-left ${tr.role} ${on ? "on" : ""}`}>
                  {snip(tr.text)}
                  {(tr.tools.length > 0 || tr.usage) && <div className="meta">{toolSummary && <span>⚙ {toolSummary}</span>}{tr.usage && <span>{fmtK(wt(tr.usage))} wt</span>}</div>}
                </button>
              </div>
            );
          })}
          {segs && items.length === 0 && <p className="text-mut">No transcript yet. Turns appear once a segment is running on a Claude session.</p>}
        </div>
      </div>
      <div className="flex min-h-0 flex-col overflow-y-auto">
        {!sel && <div className="p-4 text-mut">Click a bubble or a journal entry to expand it here.</div>}
        {sel?.kind === "turn" && (
          <div className="flex flex-col gap-3 p-4">
            <div className="flex items-center justify-between"><span className={`pill ${sel.turn.role === "user" ? "ink" : ""}`}>{sel.turn.role === "user" ? "you" : "claude"}</span><span className="mono text-[11px] text-mut">{fmtDate(sel.ts)} {fmtTime(sel.ts)}{sel.turn.model ? ` · ${sel.turn.model}` : ""}</span></div>
            <div className="whitespace-pre-wrap text-[13px] leading-relaxed text-text">{sel.turn.text || <span className="text-mut">No text in this turn.</span>}</div>
            {sel.turn.tools.length > 0 && <div><div className="lbl mb-1">Tools · {sel.turn.tools.length}</div><ol className="mono m-0 flex list-none flex-col gap-1 p-0 text-[11.5px]">{sel.turn.tools.map((x, i) => <li key={i} className="border-l-2 border-line pl-2"><b className="font-sans text-ink">{x.name}</b>{x.hint && <span className="text-mut"> · {x.hint}</span>}</li>)}</ol></div>}
            {sel.turn.usage && <div><div className="lbl mb-1">Tokens</div><table className="t mono text-[11.5px]"><tbody>{[["input", sel.turn.usage.input], ["output", sel.turn.usage.output], ["cache write", sel.turn.usage.cache_write], ["cache read", sel.turn.usage.cache_read], ["weighted", Math.round(wt(sel.turn.usage))]].map(([k, v]) => <tr key={String(k)}><td className="text-mut">{k}</td><td className="num text-right">{Number(v).toLocaleString()}</td></tr>)}</tbody></table></div>}
          </div>
        )}
        {sel?.kind === "entry" && (
          <div className="flex flex-col gap-2 p-4">
            <span className="tag text-violet">Journal entry · {fmtDate(sel.ts)} {fmtTime(sel.ts)}</span>
            <h3 className="text-[14px] leading-snug">{sel.entry.headline}</h3>
            <p className="m-0 whitespace-pre-line text-[13px] leading-relaxed">{sel.entry.body}</p>
            <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[12.5px]">
              {sel.entry.loop_step && <li><span className="tag">Loop step</span>{sel.entry.loop_step}</li>}
              {sel.entry.lessons.map((l, i) => <li key={i}><span className="tag">Lesson</span>{l}</li>)}
              {sel.entry.resolved && <li className="text-green"><span className="tag text-green">Resolved</span>{sel.entry.resolved}</li>}
              {sel.entry.watch_for && <li className="text-amber"><span className="tag text-amber">Watch for</span>{sel.entry.watch_for}</li>}
              {sel.entry.waiting_on && <li className="text-amber"><span className="tag text-amber">Waiting on you</span>{sel.entry.waiting_on}</li>}
            </ul>
          </div>
        )}
        {sel?.kind === "seg" && <div className="p-4 text-[12.5px]"><div className="lbl mb-1">Segment</div><div className="mono">{fmtDate(sel.ts)} {fmtTime(sel.ts)} → {sel.seg.ended_at ? fmtTime(sel.seg.ended_at) : "live"} · {sel.seg.git_branch ?? "—"} · {sel.seg.turns.length} turns</div></div>}
      </div>
    </div>
  );
}
