"use client";
// The Docs tab (#108): every department's running doc and the reports before it. On the left a
// graphite rail (Recent, Pinned, Department → project → doc, search, agents' "new doc?" cards);
// beside it the doc's outline, slim, as Google Docs shows one; then the doc, each section the
// page an agent wrote, in a sandboxed frame with its own styles. Every doc reads as the same
// five chapters (#124): the column shows all five in order, an empty one too, and the outline
// lists them with their entries, each a jump with its own address. The docs list and the
// outline both fold, for a full-width read. The column is laid out at DOC_W and scaled
// to the screen, so a section reads the same at 1920 and on an iPad, and ink stays where it was
// drawn. Lannon edits a section's text in place (every save a new version), reorders, deletes,
// and draws on it (InkLayer).
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { DocHeights, DocMeta, DocRef, DocRow, DocsState, DocSuggestion, SearchHit, Section } from "@/lib/docs-types";
import { DOC_W, type Ink, type Layout } from "@/lib/doc-ink";
import { SUMMARY_ID, outline, pagesOf, type Chapter } from "@/lib/doc-kit";
import { LOOKS, LOOK_NAME, lookOf } from "@/lib/doc-skin";
import { InkLayer, InkToolbar, useInk, type Tool } from "./doc-ink-layer";

export type Rail = { docs: DocRow[]; names: Record<string, string>; state: DocsState; suggestions: DocSuggestion[] };
const GAP = 28; // between sections, in doc units
const BORDER = 1; // a section's rule, inside which its band and page sit
const HEAD = 96, SUB = 44; // a chapter's heading and a project's sub-heading inside it, in doc units
type Row = { kind: "chapter"; c: Chapter; top: number } | { kind: "project"; key: string; name: string; top: number } | { kind: "section"; s: Section; top: number; prev?: string; next?: string };
const entries = (c: Chapter) => { const n = c.sections.filter((s) => !s.deleted).length; return n ? `${n} entr${n === 1 ? "y" : "ies"}` : "Nothing here yet"; };
const UNSEEN = 480; // a section nobody has opened yet: its placeholder's height until its page says how tall it is
const keyOf = (r: DocRef) => `${r.dept}/${r.doc}`;
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const post = (url: string, body: unknown) => fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error ?? r.statusText); return j; });

// A fold that stays as he left it, per browser (and for this visit only when storage is blocked).
const kept = new Map<string, string>();
const watch = (cb: () => void) => { window.addEventListener("mc-kept", cb); window.addEventListener("storage", cb); return () => { window.removeEventListener("mc-kept", cb); window.removeEventListener("storage", cb); }; };
function useKept(key: string, first: boolean): [boolean, (on: boolean) => void] {
  const read = () => { try { return kept.get(key) ?? localStorage.getItem(key) ?? (first ? "1" : "0"); } catch { return kept.get(key) ?? (first ? "1" : "0"); } };
  const v = useSyncExternalStore(watch, read, () => (first ? "1" : "0"));
  return [v === "1", (on) => { kept.set(key, on ? "1" : "0"); try { localStorage.setItem(key, on ? "1" : "0"); } catch { /* storage blocked */ } window.dispatchEvent(new Event("mc-kept")); }];
}
const FOLD = { list: "M3 4h14v12H3zM8 4v12", outline: "M3 5h14M7 10h10M7 15h10M3 10h.5M3 15h.5" };
const Fold = ({ icon, on, label, onClick }: { icon: keyof typeof FOLD; on: boolean; label: string; onClick: () => void }) => (
  <button type="button" className={`dx-foldb${on ? " on" : ""}`} onClick={onClick} aria-pressed={on} aria-label={label} title={label}>
    <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="square" aria-hidden="true"><path d={FOLD[icon]} /></svg>
  </button>
);

export function DocsTab({ open }: { open?: DocRef }) {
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
    if (open || !rail) return;
    const last = rail.state.recent.find((r) => rail.docs.some((d) => d.dept === r.dept && d.id === r.doc));
    const first = last ?? (() => { const d = rail.docs.find((x) => x.dept === "legal" && x.status === "running") ?? rail.docs.find((x) => x.status === "running") ?? rail.docs[0]; return d ? { dept: d.dept, doc: d.id } : null; })();
    if (first) router.replace(`/docs/${first.dept}/${first.doc}`);
  }, [open, rail, router]);

  return (
    <div className={`dx${drawer ? " dx-drawer" : ""}${railOpen ? "" : " dx-norail"}`}>
      <DocRail rail={rail} open={open} reload={loadRail} onPick={() => setDrawer(false)} />
      <button type="button" className="dx-railtoggle" onClick={() => setDrawer((d) => !d)} aria-expanded={drawer}>{drawer ? "Close" : "Docs"}</button>
      {open ? <DocReader key={keyOf(open)} at={open} rail={rail} reloadRail={loadRail} railOpen={railOpen} onRail={onRail} /> : <div className="dx-empty">{rail && !rail.docs.length ? "No docs yet. The first `ops doc append` makes one." : "Opening…"}</div>}
    </div>
  );
}

// ---- the rail -----------------------------------------------------------------------------

function DocRail({ rail, open, reload, onPick }: { rail: Rail | null; open?: DocRef; reload: () => void; onPick: () => void }) {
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
      <em>{d.status === "running" ? `running · ${d.count}` : `${d.count}`}</em>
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

// ---- the reader ---------------------------------------------------------------------------

/**
 * One doc, with its outline on its left edge. On /docs the outline is a slim column between the
 * docs list and the page; in the flow map's drawer (`panel`) it starts folded and opens over the
 * doc, so it never takes width from the page, and the doc picker sits on top. `added` bumps when
 * something outside (the chat) added a section.
 */
export function DocReader({ at, rail, reloadRail, panel, onClose, onPick, added = 0, railOpen = true, onRail }: { at: DocRef; rail: Rail | null; reloadRail: () => void; panel?: boolean; onClose?: () => void; onPick?: (r: DocRef) => void; added?: number; railOpen?: boolean; onRail?: () => void }) {
  const router = useRouter();
  const [doc, setDoc] = useState<DocMeta | null>(null);
  const [inkInit, setInkInit] = useState<Ink[] | null>(null);
  const [err, setErr] = useState("");
  const [heights, setHeights] = useState<Record<string, number>>({});
  const [scale, setScale] = useState(1);
  const [inView, setInView] = useState({ section: "", chapter: "" }); // what he's reading, marked in the contents
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  // The outline: a column when there is room for one (open unless he folded it); over the doc in the
  // flow map's panel and in a narrow window, where it starts folded. Each remembers how he left it.
  const roomy = !panel && (typeof window === "undefined" || window.innerWidth > 1100);
  const [outlined, setOutlined] = useKept(panel ? "mc-docs-outline-panel" : roomy ? "mc-docs-outline" : "mc-docs-outline-narrow", roomy);
  const [showDeleted, setShowDeleted] = useState(false);
  const [tool, setTool] = useState<Tool>("read");
  const [inkOn, setInkOn] = useState(true);
  const [pdfMsg, setPdfMsg] = useState("");
  const [navy, setNavy] = useState<string[]>([]); // sections on navy: ink drawn in "ink" shows white there
  const pane = useRef<HTMLDivElement>(null);
  const base = `/api/docs/${at.dept}/${at.doc}`;

  const load = useCallback(() => fetch(base, { cache: "no-store" }).then(async (r) => { if (!r.ok) throw new Error((await r.json()).error); return r.json(); })
    .then((j: { doc: DocMeta; ink: { shapes: Ink[] }; navy?: string[]; heights?: DocHeights }) => {
      setDoc(j.doc); setNavy(j.navy ?? []); setInkInit((cur) => cur ?? j.ink.shapes);
      // Each section's last measured height comes with the doc, so it lays out before any frame loads.
      setHeights((cur) => ({ ...Object.fromEntries(Object.entries(j.heights ?? {}).map(([id, v]) => [id, v.h])), ...cur }));
    }).catch((e) => setErr(String(e.message ?? e))), [base]);
  useEffect(() => { load(); post("/api/docs", { action: "state", dept: at.dept, doc: at.doc, opened: true }).then(reloadRail).catch(() => {}); }, [load, at.dept, at.doc, reloadRail]);
  useEffect(() => { if (added) load(); }, [added, load]);

  // Heights: each frame reports where its page's content ends, and the frame is made exactly that
  // tall. The newest version's height is saved with the doc a moment later.
  const look = lookOf(doc?.look);
  const measured = useRef<DocHeights>({});
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const on = (e: MessageEvent) => {
      const m = e.data as { mc?: number; t?: string; sid?: string; h?: number; n?: number };
      if (!m?.mc || m.t !== "h" || !m.sid || !m.h) return;
      setHeights((cur) => (cur[m.sid!] === m.h ? cur : { ...cur, [m.sid!]: m.h! }));
      const s = doc && pagesOf(doc, true).find((x) => x.id === m.sid);
      if (!s || (s.versions.at(-1)?.n ?? 0) !== (m.n ?? 0)) return; // an older version being looked at: not the section's height
      measured.current[s.id] = { h: m.h, n: m.n ?? 0 };
      t ??= setTimeout(save, 1200); // at most this long after a measure, however many more arrive
    };
    const save = () => { t = undefined; const heights = measured.current; measured.current = {}; if (Object.keys(heights).length) post(base, { action: "heights", heights }).catch(() => {}); };
    window.addEventListener("message", on);
    return () => { window.removeEventListener("message", on); clearTimeout(t); save(); };
  }, [doc, base]);

  // The column is DOC_W wide, scaled down to fit the pane.
  useEffect(() => {
    const el = pane.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setScale(Math.min(1, (el.clientWidth - (el.clientWidth < 900 ? 20 : 32)) / DOC_W)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [!!doc]); // eslint-disable-line react-hooks/exhaustive-deps -- the pane appears once the doc has loaded

  const chapters = useMemo(() => (doc ? outline(doc, showDeleted) : []), [doc, showDeleted]);
  // A section's band keeps its size on screen however far the column is scaled down (two rows
  // when the column is narrow), so its buttons stay big enough to press. The layout the ink
  // uses is each section's page, below its band: ink is anchored to the page, not the band.
  const bandPx = DOC_W * scale < 560 ? 88 : 56, band = bandPx / scale;
  // The column, top to bottom: each chapter's heading (all five, always), then its entries, under a
  // project's sub-heading where the doc has several. A section moves only among its own neighbours.
  const { layout, rows, total } = useMemo(() => {
    let y = 0;
    const layout: Layout = [], rows: Row[] = [];
    for (const c of chapters) {
      rows.push({ kind: "chapter", c, top: y }); y += HEAD + GAP;
      for (const g of c.groups.length ? c.groups : [{ project: "", sections: c.sections }]) {
        if (g.project) { rows.push({ kind: "project", key: `${c.id}/${g.project}`, name: g.project, top: y }); y += SUB; }
        const movable = g.sections.filter((s) => s.id !== SUMMARY_ID);
        for (const s of g.sections) {
          const h = heights[s.id] ?? UNSEEN, i = movable.indexOf(s);
          rows.push({ kind: "section", s, top: y, prev: i > 0 ? movable[i - 1].id : undefined, next: i >= 0 ? movable[i + 1]?.id : undefined });
          layout.push({ id: s.id, top: y + BORDER + band, h }); y += BORDER + band + h + BORDER + GAP;
        }
      }
    }
    return { layout, rows, total: Math.max(0, y - GAP) };
  }, [chapters, heights, band]);
  const chapterOfId = useMemo(() => new Map(chapters.flatMap((c) => c.sections.map((s) => [s.id, c.id] as const))), [chapters]);
  const ink = useInk(base, inkInit);

  // Where he left off: the section in view and the scroll, saved as he reads; restored on open.
  const restored = useRef(false);
  useEffect(() => {
    const el = pane.current;
    if (!el || !doc || restored.current || !rail) return;
    // The address names a chapter (#decisions) or an entry (#s=<id>; a bare id is how links were written before chapters).
    const hash = decodeURIComponent(location.hash.slice(1));
    const place = rail.state.places[keyOf(at)];
    const target = hash && layout.find((l) => l.id === (hash.startsWith("s=") ? hash.slice(2) : hash));
    const chapter = !target && hash ? rows.find((r) => r.kind === "chapter" && r.c.id === hash) : undefined;
    if (!target && !chapter && !place) { restored.current = true; return; }
    // Wait until the frames above the target have reported their heights.
    const t = setTimeout(() => {
      restored.current = true;
      if (target) el.scrollTo({ top: (target.top - band - BORDER) * scale });
      else if (chapter) el.scrollTo({ top: chapter.top * scale });
      else if (place) { const l = place.section && layout.find((x) => x.id === place.section); el.scrollTo({ top: l ? l.top * scale + place.scroll : place.scroll }); }
    }, 700);
    return () => clearTimeout(t);
  }, [doc, rail, layout, rows, scale, at.dept, at.doc]); // eslint-disable-line react-hooks/exhaustive-deps -- at is a new object on every render of the page above
  useEffect(() => {
    const el = pane.current;
    if (!el) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const on = () => {
      const y = el.scrollTop / scale + 80;
      const cur = [...layout].reverse().find((l) => l.top - band <= y) ?? layout[0];
      // The chapter whose heading he has passed, and its entry in view (none while he is on an empty chapter's heading).
      const head = [...rows].reverse().find((r) => r.kind === "chapter" && r.top <= y) ?? rows[0];
      const chapter = head?.kind === "chapter" ? head.c.id : "", section = cur && chapterOfId.get(cur.id) === chapter ? cur.id : "";
      setInView((v) => (v.section === section && v.chapter === chapter ? v : { section, chapter }));
      clearTimeout(t);
      t = setTimeout(() => {
        if (!restored.current || !cur) return;
        post("/api/docs", { action: "state", dept: at.dept, doc: at.doc, place: { section: cur.id, scroll: Math.max(0, el.scrollTop - cur.top * scale) } }).catch(() => {});
      }, 900);
    };
    el.addEventListener("scroll", on, { passive: true });
    on();
    return () => { el.removeEventListener("scroll", on); clearTimeout(t); };
  }, [layout, rows, chapterOfId, scale, band, at.dept, at.doc]);

  // To a chapter or an entry, and the address gets its anchor, so a link to it lands in the same place.
  const go = (to: { section?: string; chapter?: string }, y = 0) => {
    const l = to.section ? layout.find((x) => x.id === to.section) : undefined;
    const head = to.chapter ? rows.find((r) => r.kind === "chapter" && r.c.id === to.chapter) : undefined;
    const top = l ? (y ? l.top + y - 12 : l.top - band - BORDER) : head?.top;
    if (top === undefined || !pane.current) return;
    pane.current.scrollTo({ top: top * scale, behavior: "smooth" });
    history.replaceState(null, "", l ? `#s=${l.id}` : `#${to.chapter}`);
    if (!roomy) setOutlined(false); // there the outline lies over the doc: out of the way of what he asked for
  };
  // A link in a page: to another section of the doc (the summary's timeline), or to a heading of its own.
  useEffect(() => {
    const on = (e: MessageEvent) => {
      const m = e.data as { mc?: number; t?: string; sid?: string; id?: string; y?: number; doc?: string };
      if (!m?.mc || !m.sid) return;
      // Another doc (a department's summary lists its projects' docs): "<dept>/<doc>", or "<dept>/<doc>:<section>".
      const to = m.t === "open" ? /^([a-z0-9-]+)\/([a-z0-9-]+)(?::([a-z0-9-]+))?$/.exec(m.doc ?? "") : null;
      if (to) { if (panel) onPick?.({ dept: to[1], doc: to[2] }); else router.push(`/docs/${to[1]}/${to[2]}${to[3] ? `#s=${to[3]}` : ""}`); }
      if (m.t === "goto" && m.id) go({ section: m.id });
      if (m.t === "jump" && typeof m.y === "number") go({ section: m.sid }, m.y);
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, [layout, rows, scale, band, panel, onPick, router]); // eslint-disable-line react-hooks/exhaustive-deps -- go reads only the first four
  const act = async (body: Record<string, unknown>) => { try { await post(base, body); await load(); reloadRail(); } catch (e) { alert((e as Error).message); } };
  // Up or down among its own chapter's (and project's) entries: the two swap places in the doc's order.
  const swap = (id: string, other?: string) => {
    const ids = doc!.sections.map((s) => s.id), i = ids.indexOf(id), j = other ? ids.indexOf(other) : -1;
    if (i < 0 || j < 0) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    act({ action: "reorder", ids });
  };
  const pinned = !!rail?.state.pinned.some((r) => r.dept === at.dept && r.doc === at.doc);
  const savePdf = async (sections?: string[]) => {
    await ink.flush();
    setPdfMsg("Making the PDF…");
    try { const r = await post(`${base}/pdf`, { sections }); setPdfMsg(`Saved ${r.path.replace(/^.*\/Documents\//, "~/Documents/")}`); load(); }
    catch (e) { setPdfMsg(`PDF failed: ${(e as Error).message}`); }
  };

  if (err) return <div className="dx-empty">This doc can’t be opened: {err}</div>;
  if (!doc) return <div className="dx-empty">Opening…</div>;
  const deptLabel = rail?.names[doc.dept] ?? doc.dept;
  const deleted = doc.sections.filter((s) => s.deleted).length, live = doc.sections.length - deleted;
  // The outline: the five chapters, numbered, each with its count and its entries indented under it,
  // one line each (the whole title on hover). A chapter folds; an empty one is lighter; what he's reading is marked.
  const outline_ = outlined && (
    <nav className={`dx-outline${panel ? " over" : ""}`} aria-label="Outline">
      <header><b>Outline</b><Fold icon="outline" on label="Fold the outline" onClick={() => setOutlined(false)} /></header>
      <ol className="dx-chs">
        {chapters.map((c) => {
          const open = !folded[c.id], n = c.sections.filter((s) => !s.deleted).length;
          return (
            <li key={c.id} className={`${c.id === inView.chapter ? "on" : ""}${n ? "" : " none"}`}>
              <div className="dx-chrow">
                <button type="button" className="dx-fold" onClick={() => setFolded((f) => ({ ...f, [c.id]: open }))} aria-expanded={open} aria-label={`${open ? "Fold" : "Unfold"} ${c.title}`}>{n ? (open ? "▾" : "▸") : ""}</button>
                <button type="button" className="dx-chgo" onClick={() => go({ chapter: c.id })} title={c.title}><i>{c.n}</i><span>{c.title}</span><em>{n || ""}</em></button>
              </div>
              {open && c.sections.length > 0 && (
                <ol>
                  {(c.groups.length ? c.groups : [{ project: "", sections: c.sections }]).flatMap((g) => [
                    ...(g.project ? [<li key={`p:${g.project}`} className="dx-toc-sub" title={g.project}>{g.project}</li>] : []),
                    ...g.sections.map((s) => { const t = s.id === SUMMARY_ID ? "Summary and timeline" : s.title; return (
                      <li key={s.id} className={`${s.id === inView.section ? "on" : ""}${s.deleted ? " del" : ""}`}><button type="button" onClick={() => go({ section: s.id })} title={`${t} · ${day(s.versions.at(-1)?.at ?? s.added)}`}>{t}</button></li>
                    ); }),
                  ])}
                </ol>
              )}
            </li>
          );
        })}
      </ol>
      {deleted > 0 && <button type="button" className="dx-link" onClick={() => setShowDeleted((v) => !v)}>{showDeleted ? "Hide" : "Show"} {deleted} deleted</button>}
      {(doc.pdfs ?? []).length > 0 && (
        <>
          <h4>PDFs</h4>
          <ul className="dx-pdfs">{doc.pdfs!.slice(-6).reverse().map((p) => <li key={p.at} title={p.path}>{when(p.at)} · {p.sections} section{p.sections === 1 ? "" : "s"}<br /><span>{p.path.replace(/^.*\/remarkable\//, "")}</span></li>)}</ul>
        </>
      )}
    </nav>
  );

  const docs = rail?.docs ?? [];
  return (
    <>
      {!panel && outline_}
      <div className={`dx-main${panel ? " dx-panel" : ""}`}>
        {panel && (
          <div className="dx-ph">
            <Fold icon="outline" on={outlined} label={outlined ? "Fold the outline" : "Open the outline"} onClick={() => setOutlined(!outlined)} />
            <select value={keyOf(at)} onChange={(e) => { const [dept, doc] = e.target.value.split("/"); onPick?.({ dept, doc }); }} aria-label="Which doc">
              {[...new Set(docs.map((d) => d.dept))].map((dept) => (
                <optgroup key={dept} label={rail?.names[dept] ?? dept}>
                  {docs.filter((d) => d.dept === dept).map((d) => <option key={d.id} value={`${d.dept}/${d.id}`}>{d.status === "running" ? "● " : "○ "}{d.title}{d.project ? ` · ${d.project.replace(/-/g, " ")}` : ""}</option>)}
                </optgroup>
              ))}
              {!docs.some((d) => d.dept === at.dept && d.id === at.doc) && <option value={keyOf(at)}>{at.dept}/{at.doc}</option>}
            </select>
            <a href={`/docs/${at.dept}/${at.doc}`} target="_blank" rel="noreferrer" title="Open the full Docs page">Full view ↗</a>
            {onClose && <button type="button" className="dx-px" onClick={onClose} aria-label="Close the doc">×</button>}
          </div>
        )}
        <header className="dx-head">
          {!panel && (
            <div className="dx-folds">
              <Fold icon="list" on={railOpen} label={railOpen ? "Fold the docs list" : "Open the docs list"} onClick={() => onRail?.()} />
              <Fold icon="outline" on={outlined} label={outlined ? "Fold the outline" : "Open the outline"} onClick={() => setOutlined(!outlined)} />
            </div>
          )}
          <div className="dx-headt">
            <p className="dx-eyebrow">{deptLabel}{doc.project ? ` · ${doc.project.replace(/-/g, " ")}` : ""} · {doc.status === "running" ? "running doc" : `archived ${doc.archived ? day(doc.archived) : ""}`}</p>
            <h1>{doc.title}</h1>
            <p className="dx-sub">
              {live} section{live === 1 ? "" : "s"} · started {day(doc.created)}
              {doc.status === "running" && <span className="dx-cmd"> · agents add here: <code>ops doc append {doc.dept}{doc.id !== doc.dept ? ` --doc ${doc.id.replace(/-\d{8}-\d{4}.*$/, "")}` : ""}</code></span>}
              {doc.source && <> · copied from {doc.source.replace(/^.*\/Documents\//, "~/Documents/")}</>}
            </p>
          </div>
          <div className="dx-acts">
            <button type="button" onClick={() => post("/api/docs", { action: "state", dept: at.dept, doc: at.doc, pin: !pinned }).then(reloadRail)}>{pinned ? "Unpin" : "Pin"}</button>
            <select value={look} aria-label="The look of this doc's pages" title="The look of this doc's pages. Navy prints light."
              onChange={(e) => { if (ink.shapes.length && !confirm("Your ink was drawn on the current look. Text can sit a little differently in another look, so ink may end up slightly off. Switch anyway?")) return; setHeights({}); act({ action: "set", look: e.target.value }); }}>
              {LOOKS.map((l) => <option key={l} value={l}>{LOOK_NAME[l]}</option>)}
            </select>
            <select value={doc.order} onChange={(e) => act({ action: "set", order: e.target.value })} aria-label="Where new sections go">
              <option value="newest-top">Newest at top</option><option value="newest-bottom">Newest at bottom</option>
            </select>
            <button type="button" onClick={() => savePdf()}>Save as PDF</button>
          </div>
        </header>
        {panel && outline_}
        {pdfMsg && <p className="dx-pdfmsg" role="status">{pdfMsg}</p>}
        <InkToolbar tool={tool} setTool={setTool} inkOn={inkOn} setInkOn={setInkOn} ink={ink} />
        <div className={`dx-pane${tool !== "read" ? " drawing" : ""}`} ref={pane}>
          <div className="dx-outer" style={{ width: DOC_W * scale, height: total * scale }}>
            <div className="dx-col" style={{ width: DOC_W, height: total, transform: `scale(${scale})` }}>
              {rows.map((r) => r.kind === "chapter" ? (
                <div key={r.c.id} id={r.c.id} className={`dx-ch${r.c.id === inView.chapter ? " on" : ""}`} style={{ top: r.top, height: HEAD }}><i>{r.c.n}</i><div><b>{r.c.title}</b><em>{entries(r.c)}</em></div></div>
              ) : r.kind === "project" ? (
                <div key={r.key} className="dx-chsub" style={{ top: r.top, height: SUB }}>{r.name}</div>
              ) : (
                <SectionBlock key={r.s.id} s={r.s} top={r.top} band={band} bandPx={bandPx} scale={scale} h={heights[r.s.id]} base={base} look={look} cover={r.s.id === SUMMARY_ID} first={!r.prev} last={!r.next}
                  onMove={(by) => swap(r.s.id, by < 0 ? r.prev : r.next)} onAct={act} onPdf={() => savePdf([r.s.id])} />
              ))}
              <InkLayer ink={ink} layout={layout} height={total} scale={scale} tool={tool} visible={inkOn} navy={navy} />
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

// One section: its header (date, title, who, versions, actions) and its page in a sandboxed frame.
function SectionBlock({ s, top, band, bandPx, scale, h, base, look, cover, first, last, onMove, onAct, onPdf }: {
  s: Section; top: number; band: number; bandPx: number; scale: number; h?: number; base: string; look: string; cover: boolean; first: boolean; last: boolean;
  onMove: (by: -1 | 1) => void; onAct: (b: Record<string, unknown>) => Promise<void>; onPdf: () => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [editing, setEditing] = useState(false);
  const [history, setHistory] = useState(false);
  const [viewing, setViewing] = useState<number | null>(null);
  const [nonce, setNonce] = useState(0);
  const [loaded, setLoaded] = useState(""); // the page (src) the frame has finished loading
  const newest = s.versions.at(-1)?.n ?? 0; // 0: chapter 1's summary, shown from the doc before its first save
  const src = `${base}/s/${s.id}?v=${viewing ?? newest}&r=${nonce}&look=${look}`; // look: reload when the doc's look changes
  const send = (m: Record<string, unknown>) => frame.current?.contentWindow?.postMessage({ mc: 1, ...m }, "*");

  const startEdit = () => { setViewing(null); setEditing(true); setTimeout(() => send({ t: "edit", on: true }), 50); };
  const cancel = () => { setEditing(false); setNonce((n) => n + 1); };
  const save = () => new Promise<void>((done) => {
    const on = (e: MessageEvent) => {
      const m = e.data as { mc?: number; t?: string; sid?: string; html?: string };
      if (e.source !== frame.current?.contentWindow || !m?.mc || m.t !== "html" || m.sid !== s.id) return;
      window.removeEventListener("message", on);
      onAct({ action: "edit", section: s.id, html: m.html }).then(() => { setEditing(false); setNonce((n) => n + 1); done(); });
    };
    window.addEventListener("message", on);
    send({ t: "get" });
  });
  const updates = s.versions.length - 1;
  // A page's ticked steps (lib/doc-kit.ts) are kept here: its sandboxed frame has no storage of its own.
  useEffect(() => {
    const k = `mc-doc-ticks:${base}/${s.id}`;
    const on = (e: MessageEvent) => {
      const m = e.data as { mc?: number; t?: string; ticks?: Record<string, boolean> };
      if (e.source !== frame.current?.contentWindow || !m?.mc) return;
      try {
        if (m.t === "ticks" && m.ticks) localStorage.setItem(k, JSON.stringify(m.ticks));
        if (m.t === "ticks?") frame.current?.contentWindow?.postMessage({ mc: 1, t: "ticks", ticks: JSON.parse(localStorage.getItem(k) ?? "{}") }, "*");
      } catch {}
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, [base, s.id]);

  return (
    <section id={s.id} className={`dx-sec${cover ? " cover" : ""}${s.deleted ? " del" : ""}${editing ? " editing" : ""}`} style={{ top }}>
      <div className="dx-sec-h" style={{ height: band }}>
       <div className={`dx-sec-hi${bandPx > 56 ? " two" : ""}`} style={{ width: (DOC_W - 2 * BORDER) * scale, height: bandPx, transform: `scale(${1 / scale})` }}>
        <div className="dx-sec-t">
          <em>{cover ? "Summary · kept current" : <>{day(s.added)}{s.key ? ` · ${s.key}` : ""} · {s.by}{s.kind === "living" ? " · living" : ""}</>}</em>
          <b>{s.title}</b>
        </div>
        <div className="dx-sec-a">
          {updates > 0 && newest > 0 && <button type="button" className="dx-ver" onClick={() => setHistory((v) => !v)} aria-expanded={history}>{s.kind === "living" ? `updated ${updates} time${updates === 1 ? "" : "s"}` : `${s.versions.length} versions`}</button>}
          {updates === 0 && newest > 0 && <button type="button" className="dx-ver" onClick={() => setHistory((v) => !v)} aria-expanded={history}>History</button>}
          {editing ? (
            <><button type="button" className="dx-primary" onClick={save}>Save</button><button type="button" onClick={cancel}>Cancel</button></>
          ) : s.deleted ? (
            <button type="button" onClick={() => onAct({ action: "undelete", section: s.id })}>Bring back</button>
          ) : (
            <>
              {newest > 0 && <button type="button" onClick={startEdit}>Edit</button>}
              {!cover && <button type="button" onClick={() => onMove(-1)} disabled={first} aria-label="Move up">↑</button>}
              {!cover && <button type="button" onClick={() => onMove(1)} disabled={last} aria-label="Move down">↓</button>}
              <button type="button" onClick={onPdf}>PDF</button>
              {!cover && <button type="button" onClick={() => { if (confirm(`Delete “${s.title}” from this doc? Every version is kept and it can be brought back.`)) onAct({ action: "delete", section: s.id }); }}>Delete</button>}
            </>
          )}
        </div>
        {history && (
          <ol className="dx-hist">
            {[...s.versions].reverse().map((v) => (
              <li key={v.n} className={(viewing ?? newest) === v.n ? "on" : ""}>
                <span>v{v.n} · {when(v.at)} · {v.by}{v.note ? ` · ${v.note}` : ""}</span>
                <button type="button" onClick={() => setViewing(v.n === newest ? null : v.n)}>{(viewing ?? newest) === v.n ? "Showing" : "Show"}</button>
                {v.n !== newest && <button type="button" onClick={() => { onAct({ action: "restore", section: s.id, version: v.n }); setViewing(null); }}>Restore</button>}
              </li>
            ))}
          </ol>
        )}
        {viewing && <p className="dx-viewing">Showing version {viewing} of {newest}. <button type="button" onClick={() => setViewing(null)}>Back to the latest</button></p>}
       </div>
      </div>
      <iframe ref={frame} src={src} title={s.title} loading="lazy" style={{ height: h ?? UNSEEN }} onLoad={() => setLoaded(src)}
        sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox" referrerPolicy="no-referrer" />
      {/* Until its page has loaded a section shows what it is, at its last known height: never an empty block. */}
      {loaded !== src && <div className="dx-skel" style={{ top: band }} aria-hidden="true"><b>{s.title}</b><i /><i /><i /><i /><i /></div>}
    </section>
  );
}
