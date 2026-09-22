"use client";
// The stream: one reading column, in time order, that reads the day back to you.
// Your prompts, Claude's replies (one line each), the work between them folded
// to a quiet line, journal entries with their code ledger, all interleaved.
// Click any line: the full thing opens in a drawer on the right. Chips filter.
import { useEffect, useMemo, useRef, useState } from "react";
import type { JournalEntry, Ticket } from "@/lib/types";
import type { Turn } from "@/lib/harvest";
import { fmtDate, fmtK, fmtTime } from "@/lib/format";
import { Markdown } from "./markdown";
import { DiffView } from "./diff";

type Seg = { id: string; started_at: string; ended_at: string | null; git_branch: string | null; turns: Turn[] };
type Work = { kind: "work"; ts: string; seg: Seg; n: number; wt: number; files: string[]; turns: Turn[] };
type Item =
  | { kind: "you"; ts: string; seg: Seg; turn: Turn }
  | { kind: "claude"; ts: string; seg: Seg; turn: Turn }
  | Work
  | { kind: "entry"; ts: string; entry: JournalEntry }
  | { kind: "seg"; ts: string; seg: Seg };
type Filter = "All" | "Journal" | "Code" | "Talk";

const wt = (u: Turn["usage"]) => (u ? u.input + u.output * 5 + u.cache_write * 1.25 + u.cache_read * 0.1 : 0);
const plain = (s: string) => s.replace(/```[\s\S]*?```/g, " [code] ").replace(/^\s{0,3}#{1,6}\s+/gm, "").replace(/\*\*([^*]+)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1").replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, "$1").replace(/^\s*[-*•]\s+/gm, "").replace(/^\s*\d+[.)]\s+/gm, "").replace(/^\s*\|.*\|\s*$/gm, "").replace(/\s+/g, " ").trim();
const oneLine = (s: string, n = 170) => { const t = plain(s); const m = t.match(/^[^.!?]*[.!?]/); const x = m ? m[0] : t; return x.length > n ? x.slice(0, n - 1) + "…" : x; };
const stripImg = (s: string) => s.replace(/\[Image #\d+\]\s*-?\s*/g, "").trim();

export function Stream({ ticket: t }: { ticket: Ticket }) {
  const [segs, setSegs] = useState<Seg[] | null>(null);
  const [filter, setFilter] = useState<Filter>("All");
  const [sel, setSel] = useState<Item | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const scrolled = useRef(false);
  useEffect(() => { let on = true; const load = async () => { const r = await fetch(`/api/tickets/${t.id}/turns`, { cache: "no-store" }); if (r.ok && on) setSegs((await r.json()).segments); }; load(); const iv = setInterval(load, 15000); return () => { on = false; clearInterval(iv); }; }, [t.id, t.segments.length]);

  const items = useMemo<Item[]>(() => {
    if (!segs) return [];
    const out: Item[] = [];
    for (const s of segs) {
      out.push({ kind: "seg", ts: s.started_at, seg: s });
      // Pass 1: user, claude-with-text, and runs of tool-only turns → work.
      let run: Turn[] = [];
      const flushWork = () => { if (!run.length) return; out.push({ kind: "work", ts: run[0].ts, seg: s, n: run.reduce((a, x) => a + Math.max(1, x.tools.length), 0), wt: run.reduce((a, x) => a + wt(x.usage), 0), files: [...new Set(run.flatMap((x) => (x.files ?? []).map((f) => f.path)))], turns: run }); run = []; };
      for (const u of s.turns) {
        if (u.role === "assistant" && !u.text.trim()) { run.push(u); continue; }
        flushWork();
        out.push(u.role === "user" ? { kind: "you", ts: u.ts, seg: s, turn: u } : { kind: "claude", ts: u.ts, seg: s, turn: u });
      }
      flushWork();
    }
    // Pass 2: between two prompts keep Claude's first and last line; fold the middle into one work line.
    const folded: Item[] = []; let block: Item[] = [];
    const flushBlock = () => {
      if (block.length <= 2) { folded.push(...block); block = []; return; }
      const mid = block.slice(1, -1);
      const w: Work = { kind: "work", ts: mid[0].ts, seg: (mid[0] as Work).seg, n: 0, wt: 0, files: [], turns: [] };
      const fs = new Set<string>();
      for (const m of mid) { if (m.kind === "work") { w.n += m.n; w.wt += m.wt; m.files.forEach((f) => fs.add(f)); w.turns.push(...m.turns); } else if (m.kind === "claude") { w.n += m.turn.tools.length; w.wt += wt(m.turn.usage); (m.turn.files ?? []).forEach((f) => fs.add(f.path)); w.turns.push(m.turn); } }
      w.files = [...fs];
      folded.push(block[0]); if (w.turns.length) folded.push(w); folded.push(block[block.length - 1]); block = [];
    };
    for (const it of out) { if (it.kind === "claude" || it.kind === "work") block.push(it); else { flushBlock(); folded.push(it); } }
    flushBlock();
    for (const e of t.journal) folded.push({ kind: "entry", ts: e.ts, entry: e });
    return folded.sort((a, b) => a.ts.localeCompare(b.ts));
  }, [segs, t.journal]);

  const shown = items.filter((it) => filter === "All" || it.kind === "seg" || (filter === "Journal" && it.kind === "entry") || (filter === "Code" && ((it.kind === "entry" && (it.entry.code_notes?.length ?? 0) > 0) || (it.kind === "work" && it.files.length > 0) || (it.kind === "claude" && (it.turn.files?.length ?? 0) > 0))) || (filter === "Talk" && (it.kind === "you" || it.kind === "claude")));
  useEffect(() => { if (!scrolled.current && items.length && listRef.current) { listRef.current.scrollTop = listRef.current.scrollHeight; scrolled.current = true; } }, [items.length]);
  const entries = t.journal.length;
  const isSel = (it: Item) => sel && sel.kind === it.kind && sel.ts === it.ts;

  return (
    <div className={`grid min-h-0 flex-1 ${sel ? "grid-cols-[minmax(0,1fr)_minmax(320px,40%)]" : "grid-cols-1"}`}>
      <div className="flex min-h-0 flex-col">
        <div className="flex shrink-0 items-center gap-1.5 border-b border-line-soft px-6 py-2.5">
          {(["All", "Journal", "Code", "Talk"] as Filter[]).map((f) => <button key={f} onClick={() => setFilter(f)} className={`chip ${filter === f ? "on" : ""}`}>{f === "Talk" ? "You & Claude" : f}</button>)}
          <span className="mono ml-auto text-[11px] text-faint">{segs ? `${entries} entries · ${items.filter((i) => i.kind === "you").length} prompts` : "reading transcript…"}</span>
        </div>
        <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-6 pb-6 pt-1">
          <div className="grid grid-cols-[60px_minmax(0,1fr)] gap-x-4">
            {shown.map((it, i) => {
              const prev = shown[i - 1];
              const newDay = !prev || fmtDate(prev.ts) !== fmtDate(it.ts);
              const showTime = it.kind === "you" || it.kind === "entry" || it.kind === "seg" || !prev || +new Date(it.ts) - +new Date(prev.ts) > 10 * 60e3;
              const on = isSel(it) ? "on" : "";
              const key = `${it.kind}-${it.ts}-${i}`;
              return (
                <div key={key} className="contents">
                  {newDay && <div className="day col-span-2">{fmtDate(it.ts)}</div>}
                  <div className="mono pt-[7px] text-right text-[11px] text-faint">{showTime && it.kind !== "seg" ? fmtTime(it.ts) : ""}</div>
                  {it.kind === "seg" && <div className="mono flex items-center gap-2 py-1.5 text-[10.5px] uppercase tracking-[0.06em] text-faint"><span>segment</span><span>{it.seg.git_branch ?? "—"}</span><span>{fmtTime(it.ts)}{it.seg.ended_at ? ` → ${fmtTime(it.seg.ended_at)}` : " · live"}</span></div>}
                  {it.kind === "you" && <button onClick={() => setSel(it)} className={`sline you ${on}`}>{stripImg(it.turn.summary ?? it.turn.text) || it.turn.text}{(it.turn.images?.length ?? 0) > 0 && <span className="work ml-2">▣ screenshot</span>}</button>}
                  {it.kind === "claude" && <button onClick={() => setSel(it)} className={`sline cl ${on}`}>{it.turn.summary ?? oneLine(it.turn.text)}</button>}
                  {it.kind === "work" && <button onClick={() => setSel(it)} className={`sline work ${on}`}>Claude ran <b>{it.n} command{it.n === 1 ? "" : "s"}</b>{it.files.length > 0 && <> · touched <b>{it.files.length} file{it.files.length === 1 ? "" : "s"}</b></>} · {fmtK(it.wt)} wt</button>}
                  {it.kind === "entry" && <EntryCard e={it.entry} on={!!on} onOpen={() => setSel(it)} />}
                </div>
              );
            })}
          </div>
          {segs && shown.length === 0 && <p className="pt-4 text-mut">Nothing here yet. Turns appear once a segment is running; entries every ten minutes from the heartbeat.</p>}
        </div>
      </div>
      {sel && <Drawer item={sel} ticketId={t.id} onClose={() => setSel(null)} />}
    </div>
  );
}

function EntryCard({ e, on, onOpen }: { e: JournalEntry; on: boolean; onOpen: () => void }) {
  // In the stream an entry is one headline. Body, lessons, flags and the code
  // ledger wait in the drawer. Two small facts ride along: files changed, cost.
  const notes = e.code_notes?.length ?? 0;
  const cost = e.usage_delta ? wt({ input: e.usage_delta.input_tokens ?? 0, output: e.usage_delta.output_tokens ?? 0, cache_write: e.usage_delta.cache_creation_input_tokens ?? 0, cache_read: e.usage_delta.cache_read_input_tokens ?? 0 }) : 0;
  return (
    <button onClick={onOpen} className={`entry-card block w-full text-left ${on ? "on" : ""}`}>
      <div className="mono mb-1 flex gap-3 text-[10.5px] uppercase tracking-[0.07em]"><span className="text-violet">Journal</span>{notes > 0 && <span className="text-mut">✎ {notes} file{notes === 1 ? "" : "s"}</span>}{e.waiting_on && <span className="text-amber">on you</span>}{cost > 0 && <span className="text-faint">{fmtK(cost)} wt</span>}</div>
      <h4 className="m-0 max-w-[62ch] text-[15px] font-semibold leading-[1.4] text-ink [text-wrap:balance]">{e.headline}</h4>
    </button>
  );
}

function Drawer({ item, ticketId, onClose }: { item: Item; ticketId: string; onClose: () => void }) {
  return (
    <aside className="flex min-h-0 flex-col overflow-y-auto border-l border-line bg-bg">
      <div className="flex shrink-0 items-center justify-between border-b border-line-soft px-4 py-2">
        <span className="mono text-[11px] text-mut">{item.kind === "you" ? "you" : item.kind === "claude" ? "claude" : item.kind === "work" ? "work" : item.kind === "entry" ? "journal entry" : "segment"} · {fmtDate(item.ts)} {fmtTime(item.ts)}</span>
        <button onClick={onClose} className="mono text-[11px] text-mut hover:text-ink" aria-label="close">close ×</button>
      </div>
      <div className="flex flex-col gap-4 p-4 text-[13px]">
        {(item.kind === "you" || item.kind === "claude") && <TurnDetail turn={item.turn} segId={item.seg.id} ticketId={ticketId} />}
        {item.kind === "work" && <WorkDetail w={item} ticketId={ticketId} />}
        {item.kind === "entry" && <EntryDetail e={item.entry} />}
        {item.kind === "seg" && <div className="mono text-[12px]">{fmtDate(item.ts)} {fmtTime(item.ts)} → {item.seg.ended_at ? fmtTime(item.seg.ended_at) : "live"} · {item.seg.git_branch ?? "—"} · {item.seg.turns.length} turns</div>}
      </div>
    </aside>
  );
}

function TurnDetail({ turn, segId, ticketId }: { turn: Turn; segId: string; ticketId: string }) {
  return (<>
    {turn.summary && <div className="border-l-2 border-line pl-2 text-[12.5px] italic text-mut">{turn.summary}</div>}
    {turn.superseded && turn.superseded.length > 0 && <div><div className="lbl mb-1">Re-sent · earlier version</div>{turn.superseded.map((x) => <div key={x.ts} className="border-l-2 border-line-soft pl-2 text-[12px] text-mut"><span className="mono text-[10.5px]">{fmtTime(x.ts)}</span> {x.text}</div>)}</div>}
    {turn.text ? <Markdown text={turn.text} /> : <span className="text-mut">No text in this turn.</span>}
    {turn.images && turn.images.length > 0 && <div className="flex flex-col gap-2">{turn.images.map((f) => (
      <a key={f} href={`/api/artifact/${ticketId}/${f}`} target="_blank" rel="noreferrer" title="Open full size">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`/api/artifact/${ticketId}/${f}`} alt="pasted screenshot" className="w-full border border-line" />
      </a>))}</div>}
    {turn.files && turn.files.length > 0 && <Files ticketId={ticketId} segId={segId} files={turn.files.map((f) => f.path)} />}
    {turn.tools.length > 0 && <div><div className="lbl mb-1">Tools · {turn.tools.length}</div><ol className="mono m-0 flex list-none flex-col gap-1 p-0 text-[11.5px]">{turn.tools.map((x, i) => <li key={i} className="border-l-2 border-line pl-2"><b className="font-sans text-ink">{x.name}</b>{x.hint && <span className="text-mut"> · {x.hint}</span>}</li>)}</ol></div>}
    {turn.usage && <Tokens u={turn.usage} />}
  </>);
}

function WorkDetail({ w, ticketId }: { w: Work; ticketId: string }) {
  const u = w.turns.reduce((a, x) => ({ input: a.input + (x.usage?.input ?? 0), output: a.output + (x.usage?.output ?? 0), cache_write: a.cache_write + (x.usage?.cache_write ?? 0), cache_read: a.cache_read + (x.usage?.cache_read ?? 0) }), { input: 0, output: 0, cache_write: 0, cache_read: 0 });
  return (<>
    <p className="m-0 text-text">Between two messages Claude ran {w.n} command{w.n === 1 ? "" : "s"} across {w.turns.length} turn{w.turns.length === 1 ? "" : "s"}{w.files.length ? ` and wrote to ${w.files.length} file${w.files.length === 1 ? "" : "s"}` : ""}.</p>
    {w.files.length > 0 && <Files ticketId={ticketId} segId={w.seg.id} files={w.files} />}
    <div><div className="lbl mb-1">What ran</div><ol className="mono m-0 flex list-none flex-col gap-1 p-0 text-[11.5px]">{w.turns.flatMap((x) => x.tools).slice(0, 40).map((x, i) => <li key={i} className="border-l-2 border-line pl-2"><b className="font-sans text-ink">{x.name}</b>{x.hint && <span className="text-mut"> · {x.hint}</span>}</li>)}</ol></div>
    <Tokens u={u} />
  </>);
}

function EntryDetail({ e }: { e: JournalEntry }) {
  return (<>
    <h3 className="m-0 text-[15px] leading-snug [text-wrap:balance]">{e.headline}</h3>
    <Markdown text={e.body} />
    <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[12.5px]">
      {e.loop_step && <li><span className="tag">Loop step</span>{e.loop_step}</li>}
      {e.lessons.map((l, i) => <li key={i}><span className="tag">Lesson</span>{l}</li>)}
      {e.resolved && <li className="text-green"><span className="tag text-green">Resolved</span>{e.resolved}</li>}
      {e.watch_for && <li className="text-amber"><span className="tag text-amber">Watch for</span>{e.watch_for}</li>}
      {e.waiting_on && <li className="text-amber"><span className="tag text-amber">On you</span>{e.waiting_on}</li>}
    </ul>
    {e.code_notes && e.code_notes.length > 0 && <div className="border-t border-line-soft pt-2"><div className="lbl mb-1">Code changes · {e.code_notes.length}</div>{e.code_notes.map((n) => <div key={n.path} className="grid grid-cols-[minmax(0,1fr)_72px] gap-2 border-t border-line-soft py-1.5 first:border-t-0 text-[12.5px]"><div><div>{n.why}</div><div className="mono truncate text-[11px] text-mut">{n.path}</div></div><div className="mono num text-right text-[11px]"><span className="text-green">+{n.added}</span> <span className="text-red">−{n.removed}</span></div></div>)}</div>}
  </>);
}

function Tokens({ u }: { u: { input: number; output: number; cache_write: number; cache_read: number } }) {
  return <div><div className="lbl mb-1">Tokens</div><table className="t mono text-[11.5px]"><tbody>{[["input", u.input], ["output", u.output], ["cache write", u.cache_write], ["cache read", u.cache_read], ["weighted", Math.round(wt(u))]].map(([k, v]) => <tr key={String(k)}><td className="text-mut">{k}</td><td className="num text-right">{Number(v).toLocaleString()}</td></tr>)}</tbody></table></div>;
}

// Files a turn (or a run of work) touched, each expandable to its diff since segment start.
function Files({ ticketId, segId, files }: { ticketId: string; segId: string; files: string[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const [diffs, setDiffs] = useState<Record<string, { status: string; added: number; removed: number; patch: string }>>({});
  const toggle = async (p: string) => {
    if (open === p) { setOpen(null); return; }
    setOpen(p);
    if (!diffs[p]) { const r = await fetch(`/api/tickets/${ticketId}/diff?segment=${segId}&file=${encodeURIComponent(p)}`, { cache: "no-store" }); if (r.ok) { const j = await r.json() as { files: { path: string; status: string; added: number; removed: number; patch: string }[] }; if (j.files[0]) setDiffs((d) => ({ ...d, [p]: j.files[0] })); } }
  };
  return (
    <div><div className="lbl mb-1">Files touched · {files.length}</div>
      <div className="flex flex-col">{files.map((f) => { const d = diffs[f]; return (
        <div key={f} className="border-b border-line-soft py-1 last:border-b-0">
          <button onClick={() => toggle(f)} className="flex w-full items-baseline gap-2 text-left hover:text-ink">
            <span className="mono min-w-0 flex-1 truncate text-[11.5px]" title={f}>{f}</span>
            {d && <span className="mono num shrink-0 text-[10.5px]"><span className="text-green">+{d.added}</span> <span className="text-red">−{d.removed}</span></span>}
            <span className="mono shrink-0 text-[10px] text-faint">{open === f ? "▾ hide" : "▸ diff"}</span>
          </button>
          {open === f && <div className="mt-1.5">{d ? <DiffView patch={d.patch} status={d.status} /> : <span className="text-[11px] text-mut">loading diff…</span>}</div>}
        </div>); })}</div>
      <div className="mono mt-1 text-[10.5px] text-faint">diff is since segment start, working tree included</div>
    </div>
  );
}
