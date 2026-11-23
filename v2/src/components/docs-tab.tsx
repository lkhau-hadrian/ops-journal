"use client";
// The Docs tab (#108): every department's running doc and the reports before it. On the left a
// graphite rail (Recent, Pinned, Department → project → doc, search, agents' "new doc?" cards);
// beside it the doc that's open (DocReader, docs-reader.tsx). The docs list folds, for a full-width read.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { DocReader } from "./docs-reader";
import type { DocRef, DocRow, DocsState, DocSuggestion, SearchHit, WaitingRow } from "@/lib/docs-types";

export type Rail = { docs: DocRow[]; names: Record<string, string>; state: DocsState; suggestions: DocSuggestion[]; /** how many things wait on Lannon, across every running doc */ waiting?: number; /** per doc he has looked at: how much is new since (#150) */ fresh?: Record<string, number> };
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
export const keyOf = (r: DocRef) => `${r.dept}/${r.doc}`;
export const post = (url: string, body: unknown) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error ?? r.statusText); return j; });

// A fold that stays as he left it, per browser (and for this visit only when storage is blocked).
const kept = new Map<string, string>();
const watch = (cb: () => void) => { window.addEventListener("mc-kept", cb); window.addEventListener("storage", cb); return () => { window.removeEventListener("mc-kept", cb); window.removeEventListener("storage", cb); }; };
export function useKept(key: string, first: boolean): [boolean, (on: boolean) => void] {
  const read = () => { try { return kept.get(key) ?? localStorage.getItem(key) ?? (first ? "1" : "0"); } catch { return kept.get(key) ?? (first ? "1" : "0"); } };
  const v = useSyncExternalStore(watch, read, () => (first ? "1" : "0"));
  return [v === "1", (on) => { kept.set(key, on ? "1" : "0"); try { localStorage.setItem(key, on ? "1" : "0"); } catch { /* storage blocked */ } window.dispatchEvent(new Event("mc-kept")); }];
}
const FOLD = { list: "M3 4h14v12H3zM8 4v12", outline: "M3 5h14M7 10h10M7 15h10M3 10h.5M3 15h.5" };
export const Fold = ({ icon, on, label, onClick }: { icon: keyof typeof FOLD; on: boolean; label: string; onClick: () => void }) => (
  <button type="button" className={`dx-foldb${on ? " on" : ""}`} onClick={onClick} aria-pressed={on} aria-label={label} title={label}>
    <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="square" aria-hidden="true"><path d={FOLD[icon]} /></svg>
  </button>
);

export function DocsTab({ open, waiting }: { open?: DocRef; waiting?: boolean }) {
  const router = useRouter();
  const [rail, setRail] = useState<Rail | null>(null);
  const [drawer, setDrawer] = useState(false);
  const [railOpen, setRailOpen] = useKept("mc-docs-list", true); // the docs list, folded away for a wider read
  // Under 1100px the list is a drawer over the page, so its button opens that instead.
  const onRail = () => (window.innerWidth <= 1100 ? setDrawer((d) => !d) : setRailOpen(!railOpen));
  const loadRail = useCallback(() => fetch("/api/docs", { cache: "no-store" }).then((r) => r.json()).then(setRail).catch(() => {}), []);
  useEffect(() => { loadRail(); }, [loadRail]);

  // /docs on its own returns to the doc he had open last, else Legal's running doc.
  useEffect(() => {
    if (open || waiting || !rail) return;
    const last = rail.state.recent.find((r) => rail.docs.some((d) => d.dept === r.dept && d.id === r.doc));
    const first = last ?? (() => { const d = rail.docs.find((x) => x.dept === "legal" && x.status === "running") ?? rail.docs.find((x) => x.status === "running") ?? rail.docs[0]; return d ? { dept: d.dept, doc: d.id } : null; })();
    if (first) router.replace(`/docs/${first.dept}/${first.doc}`);
  }, [open, waiting, rail, router]);

  return (
    <div className={`dx${drawer ? " dx-drawer" : ""}${railOpen ? "" : " dx-norail"}`}>
      <DocRail rail={rail} open={open} waiting={waiting} reload={loadRail} onPick={() => setDrawer(false)} />
      <button type="button" className="dx-railtoggle" onClick={() => setDrawer((d) => !d)} aria-expanded={drawer}>{drawer ? "Close" : "Docs"}</button>
      {waiting ? <WaitingView railOpen={railOpen} onRail={onRail} /> : open ? <DocReader key={keyOf(open)} at={open} rail={rail} reloadRail={loadRail} railOpen={railOpen} onRail={onRail} /> : <div className="dx-empty">{rail && !rail.docs.length ? "No docs yet. The first `ops doc append` makes one." : "Opening…"}</div>}
    </div>
  );
}

// ---- the rail -----------------------------------------------------------------------------

function DocRail({ rail, open, waiting, reload, onPick }: { rail: Rail | null; open?: DocRef; waiting?: boolean; reload: () => void; onPick: () => void }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [found, setHits] = useState<SearchHit[] | null>(null);
  const hits = q.trim().length < 2 ? null : found; // a cleared search shows the rail again
  const [shut, setShut] = useState<Record<string, boolean>>({});
  useEffect(() => {
    if (q.trim().length < 2) return;
    const t = setTimeout(() => fetch(`/api/docs/search?q=${encodeURIComponent(q)}`).then((r) => r.json()).then((j) => setHits(j.hits)).catch(() => {}), 220);
    return () => clearTimeout(t);
  }, [q]);
  if (!rail) return <aside className="dx-rail"><p className="dx-quiet">Loading docs…</p></aside>;
  const byKey = new Map(rail.docs.map((d) => [`${d.dept}/${d.id}`, d]));
  const isOpen = (d: { dept: string; id: string }) => open?.dept === d.dept && open?.doc === d.id;
  const row = (d: DocRow, label?: string) => (
    <Link key={`${d.dept}/${d.id}`} href={`/docs/${d.dept}/${d.id}`} onClick={onPick} className={`dx-doc${d.status === "archived" ? " old" : ""}${isOpen(d) ? " on" : ""}`}>
      <i aria-hidden="true">{d.status === "running" ? "●" : "○"}</i>
      <span>{label ?? d.title}</span>
      {rail.fresh?.[`${d.dept}/${d.id}`] ? <b className="dx-docnew" title={`${rail.fresh[`${d.dept}/${d.id}`]} new since you last looked`}>{rail.fresh[`${d.dept}/${d.id}`]} new</b> : <em>{d.status === "running" ? `running · ${d.count}` : `${d.count}`}</em>}
    </Link>
  );
  const quick = (refs: DocRef[]) => refs.flatMap((r) => { const d = byKey.get(keyOf(r)); return d ? [row(d, `${rail.names[d.dept] ?? d.dept} · ${d.title}`)] : []; });
  const depts = [...new Set(rail.docs.map((d) => d.dept))].sort((a, b) => (a === "legal" ? -1 : b === "legal" ? 1 : (rail.names[a] ?? a).localeCompare(rail.names[b] ?? b)));
  const startNew = async (dept: string) => {
    const name = rail.names[dept] ?? dept;
    if (!confirm(`Start a new running doc for ${name}? The current one is archived and stays readable.`)) return;
    const r = await post("/api/docs", { action: "new", dept });
    reload(); router.push(`/docs/${dept}/${r.doc.id}`);
  };
  const answer = async (s: DocSuggestion, start: boolean) => {
    const r = await post("/api/docs", { action: "suggestion", id: s.id, start });
    reload(); if (r.doc) router.push(`/docs/${r.doc.dept}/${r.doc.id}`);
  };

  return (
    <aside className="dx-rail" aria-label="Docs">
      <div className="dx-search">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search every doc" aria-label="Search every doc: titles, section text, your notes" />
      </div>
      {hits ? (
        <div className="dx-hits">
          <h4>{hits.length ? `${hits.length} found` : "Nothing found"}</h4>
          {hits.map((h, i) => (
            <Link key={i} href={`/docs/${h.dept}/${h.doc}${h.section ? `#s=${h.section}` : ""}`} onClick={onPick} className="dx-hit">
              <b>{h.where === "note" ? "Your note · " : ""}{h.sectionTitle ?? h.docTitle}</b>
              <span>{h.snippet}</span>
              <em>{rail.names[h.dept] ?? h.dept} · {h.docTitle}</em>
            </Link>
          ))}
        </div>
      ) : (
        <>
          <Link href="/docs/waiting" onClick={onPick} className={`dx-doc dx-waitlink${waiting ? " on" : ""}`}><i aria-hidden="true">◆</i><span>Waiting on me</span><em>{rail.waiting || ""}</em></Link>
          {rail.suggestions.map((s) => (
            <div key={s.id} className="dx-sug">
              <b>New doc? {s.title}</b>
              <span>{s.why}</span>
              <em>{s.by} · {rail.names[s.dept] ?? s.dept}</em>
              <div><button type="button" onClick={() => answer(s, true)}>Start</button><button type="button" onClick={() => answer(s, false)}>No</button></div>
            </div>
          ))}
          {rail.state.recent.length > 0 && <section><h4>Recent</h4>{quick(rail.state.recent)}</section>}
          {rail.state.pinned.length > 0 && <section><h4>Pinned</h4>{quick(rail.state.pinned)}</section>}
          {depts.map((dept) => {
            const docs = rail.docs.filter((d) => d.dept === dept);
            const own = docs.filter((d) => !d.project), projects = [...new Set(docs.filter((d) => d.project).map((d) => d.project!))].sort();
            const closed = shut[dept];
            return (
              <section key={dept} className="dx-dept">
                <h4><button type="button" onClick={() => setShut((s) => ({ ...s, [dept]: !closed }))} aria-expanded={!closed}>{closed ? "▸" : "▾"} {rail.names[dept] ?? dept}</button>
                  <button type="button" className="dx-new" onClick={() => startNew(dept)} title={`Start a new running doc for ${rail.names[dept] ?? dept}`}>New doc</button></h4>
                {!closed && (
                  <>
                    {own.map((d) => row(d))}
                    {projects.map((p) => (
                      <div key={p} className="dx-proj">
                        <h5>{p.replace(/-/g, " ")}</h5>
                        {docs.filter((d) => d.project === p).map((d) => row(d))}
                      </div>
                    ))}
                  </>
                )}
              </section>
            );
          })}
        </>
      )}
    </aside>
  );
}

// ---- what's waiting, across every doc -----------------------------------------------------

type Owed = { doc: string; title: string; owner: string; state: "not written" | "behind"; since: number; at?: string };
/**
 * Everything waiting, in one place (#132): what each doc's owner said needs Lannon, grouped by
 * department, then what is blocked on someone else, then the docs that haven't said. Each item
 * opens its doc at "Open and next". It is as current as each owner's last report, and says when.
 */
function WaitingView({ railOpen, onRail }: { railOpen: boolean; onRail: () => void }) {
  const [d, setD] = useState<{ items: WaitingRow[]; owed: Owed[]; names: Record<string, string> } | null>(null);
  useEffect(() => { fetch("/api/docs/waiting", { cache: "no-store" }).then((r) => r.json()).then(setD).catch(() => setD({ items: [], owed: [], names: {} })); }, []);
  if (!d) return <div className="dx-empty">Opening…</div>;
  const mine = d.items.filter((i) => i.lannon), others = d.items.filter((i) => !i.lannon);
  const group = (rows: WaitingRow[]) => [...new Set(rows.map((r) => r.dept))].map((dept) => ({ dept, rows: rows.filter((r) => r.dept === dept) }));
  const item = (r: WaitingRow, k: number) => (
    <li key={`${r.dept}/${r.doc}/${k}`}>
      <Link href={`/docs/${r.dept}/${r.doc}#open`}>{r.what}</Link>
      <em>{r.project ? `${r.project} · ` : ""}{r.lannon ? "" : `waits on ${r.on} · `}{r.by} · {when(r.at)}</em>
    </li>
  );
  const list = (rows: WaitingRow[]) => group(rows).map((g) => (
    <section key={g.dept}><h3>{d.names[g.dept] ?? g.dept} <span>{g.rows.length}</span></h3><ul>{g.rows.map(item)}</ul></section>
  ));
  return (
    <div className="dx-main dx-wait">
      <header className="dx-head">
        <div className="dx-folds"><Fold icon="list" on={railOpen} label={railOpen ? "Fold the docs list" : "Open the docs list"} onClick={onRail} /></div>
        <div className="dx-headt">
          <p className="dx-eyebrow">Every running doc</p>
          <h1>Waiting on me</h1>
          <p className="dx-sub">{mine.length ? `${mine.length} thing${mine.length === 1 ? "" : "s"} across ${group(mine).length} department${group(mine).length === 1 ? "" : "s"}` : "Nothing is waiting on you"}, as each director and project manager last reported.</p>
        </div>
      </header>
      <div className="dx-pane dx-waitpane">
        <div className="dx-waitcol">
          {list(mine)}
          {others.length > 0 && <><h2>Blocked on someone else <span>{others.length}</span></h2>{list(others)}</>}
          {d.owed.length > 0 && (
            <>
              <h2>Haven’t said <span>{d.owed.length}</span></h2>
              <p className="dx-waitnote">These docs’ owners haven’t written where things stand, or have added to the doc since. Anything waiting there isn’t in this list.</p>
              <ul className="dx-owed">
                {d.owed.map((o) => (
                  <li key={o.doc}><Link href={`/docs/${o.doc}`}>{o.title}</Link><em>{o.state === "not written" ? `its ${o.owner} hasn’t written it` : `${o.since} entr${o.since === 1 ? "y" : "ies"} added since ${o.at ? when(o.at) : "it was written"}`}</em></li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
