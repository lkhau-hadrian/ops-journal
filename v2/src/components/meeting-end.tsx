"use client";
// Meeting mode on the flow map (#126 c). "Meeting" in the map's bar starts one, named ("EntApps
// Intake Triage") and dated by the day it starts; while it's on, a small banner with a timer sits
// on the map and every sticky written carries its mark (lib/meeting.ts). "End meeting" shows, side
// by side, the one section each card's doc will get (Meetings and notes, titled from the meeting),
// lists the stickies tied to nothing so he can tie them first, and waits: "Send all" files the
// sections and puts the board away as a saved board named after the meeting; "Cancel" changes nothing.
import { useEffect, useState } from "react";
import { lookOf, withSkin } from "@/lib/doc-skin";
import { DEFAULT_NAME, lasted, meetingPlan, meetingTitle, type MeetingPlan, type Sticky } from "@v2/lib/meeting";
import type { useSketch } from "./sketch-layer";
import { PreviewFrame } from "./preview-frame";

type Sketch = ReturnType<typeof useSketch>;
type Page = { dept: string; doc: string; docTitle: string; look: string | null; ids: string[]; title: string; html: string };
type Missing = { dept: string; project: string | null; name: string };
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const firstLine = (t: string) => t.trim().split("\n")[0].slice(0, 90);
const post = async (url: string, body: unknown) => {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok && !(j as { sent?: unknown[] }).sent?.length) throw new Error((j as { error?: string }).error ?? r.statusText);
  return j;
};

/** The bar's "Meeting" button: a name (pre-filled) and Start. While one is on, it's lit and does nothing else. */
export function MeetingStart({ sketch, onStart }: { sketch: Sketch; onStart: () => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(DEFAULT_NAME);
  const on = !!sketch.meeting;
  const start = () => { sketch.setMeeting({ name: name.trim() || DEFAULT_NAME, started: new Date().toISOString() }); setOpen(false); onStart(); };
  return (
    <div className="mt-start">
      <button type="button" className={`mt-b${on ? " on" : ""}`} onClick={() => !on && setOpen((v) => !v)} aria-pressed={on} aria-expanded={open} aria-label={on ? "In meeting" : "Meeting"}
        title={on ? `${meetingTitle(sketch.meeting!)} is on: end it from the banner on the map` : "Start a meeting: the notes you take are gathered under it, and filed in their docs when it ends"}>
        <i aria-hidden="true" /><span className="@max-4xl:hidden">{on ? "In meeting" : "Meeting"}</span>
      </button>
      {open && (
        <form className="mt-pop" onSubmit={(e) => { e.preventDefault(); start(); }} onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}>
          <label>Meeting<input value={name} onChange={(e) => setName(e.target.value)} autoFocus maxLength={80} aria-label="Meeting name" /></label>
          <p>{meetingTitle({ name, started: new Date().toISOString() })}</p>
          <footer><button type="submit" className="fm-pri">Start meeting</button><button type="button" onClick={() => setOpen(false)}>Cancel</button></footer>
        </form>
      )}
    </div>
  );
}

/** The banner while a meeting is on, its timer, and End meeting's preview. */
export function MeetingBanner({ sketch, nameOf, onEnded }: { sketch: Sketch; nameOf: (s: Sticky) => string; onEnded: (msg: string) => void }) {
  const m = sketch.meeting;
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => { if (!m) return; const t = window.setInterval(() => setTick(Date.now()), 1000); return () => window.clearInterval(t); }, [m]);
  const [end, setEnd] = useState<{ plan: MeetingPlan; ended: string; pages: Page[] | null; missing: Missing[]; err: string; busy: boolean } | null>(null);
  if (!m) return null;
  const notes = sketch.shapes.filter((s) => s.kind === "sticky" && s.meet === m.started && s.text.trim()).length;
  const secs = Math.max(0, Math.floor((tick - Date.parse(m.started)) / 1000));
  const clock = `${secs >= 3600 ? `${Math.floor(secs / 3600)}:` : ""}${String(Math.floor(secs / 60) % 60).padStart(secs >= 3600 ? 2 : 1, "0")}:${String(secs % 60).padStart(2, "0")}`;

  // End meeting: what each doc will get, asked of the server without writing (dry), so the preview is the page that goes in.
  const ask = async () => {
    const plan = meetingPlan(sketch.shapes, m), ended = new Date().toISOString();
    setEnd({ plan, ended, pages: plan.groups.length ? null : [], missing: [], err: "", busy: false });
    if (!plan.groups.length) return;
    try {
      const j = await post("/api/docs", { action: "meeting", dry: true, meeting: m, ended, groups: plan.groups.map((g) => ({ dept: g.tag.dept, project: g.tag.project, ids: g.ids, texts: g.texts })) }) as { pages: Page[]; missing: Missing[] };
      setEnd((e) => (e ? { ...e, pages: j.pages, missing: j.missing ?? [] } : e));
    } catch (err) { setEnd((e) => (e ? { ...e, pages: [], err: `Couldn't build the preview: ${(err as Error).message}` } : e)); }
  };
  // Send all: the sections in, each sticky linked to where it went, then the board put away under the meeting's name.
  const sendAll = async () => {
    if (!end?.pages) return;
    setEnd({ ...end, busy: true, err: "" });
    let shapes = sketch.shapes;
    if (end.pages.length) {
      try {
        const j = await post("/api/docs", { action: "meeting", meeting: m, ended: end.ended, groups: end.plan.groups.map((g) => ({ dept: g.tag.dept, project: g.tag.project, ids: g.ids, texts: g.texts })) }) as { sent: { dept: string; doc: string; section: string; at: string; ids: string[] }[]; failed?: { doc: string; error: string }[] };
        const link = new Map(j.sent.flatMap((x) => x.ids.map((id) => [id, x] as const)));
        shapes = shapes.map((s) => { const x = link.get(s.id); return x && s.kind === "sticky" ? { ...s, doc: { dept: x.dept, doc: x.doc, section: x.section, at: x.at, text: s.text } } : s; });
        sketch.setShapes(() => shapes);
        if (j.failed?.length) { setEnd((e) => (e ? { ...e, busy: false, err: `Filed ${plural(j.sent.length, "section")}, but not in ${j.failed!.map((f) => `${f.doc} (${f.error})`).join(", ")}. The board stays on the map; End meeting again to retry.` } : e)); return; }
      } catch (err) { setEnd((e) => (e ? { ...e, busy: false, err: `Nothing was sent: ${(err as Error).message}` } : e)); return; }
    }
    const title = meetingTitle(m);
    try {
      const r = await fetch("/api/sketch/archive", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ shapes, title }) });
      if (!r.ok && shapes.length) throw new Error("save failed");
    } catch { setEnd((e) => (e ? { ...e, busy: false, err: "The notes are in their docs, but the board couldn't be saved, so it stays on the map. Put it away from the Draw bar." } : e)); return; }
    sketch.setShapes(() => []); sketch.setMeeting(null); setEnd(null);
    onEnded(`${title} ended: ${end.pages.length ? `${plural(end.pages.length, "section")} filed, ` : ""}board saved as "${title}"`);
  };

  const p = end?.plan;
  const others = end ? sketch.shapes.length - (p!.groups.reduce((n, g) => n + g.ids.length, 0) + p!.untied.length + p!.sent.length) : 0;
  const lost = new Set(end?.missing.map((x) => `${x.dept}/${x.project ?? ""}`));
  return (
    <>
      <div className="mt-banner" role="status" onPointerDown={(e) => e.stopPropagation()}>
        <i aria-hidden="true" /><b>{meetingTitle(m)}</b><span className="mt-clock" aria-label="Time in the meeting">{clock}</span>
        <span className="quiet">{plural(notes, "note")}</span>
        <button type="button" onClick={() => void ask()} disabled={!!end}>End meeting</button>
      </div>
      {end && p && (
        <div className="mt-end" role="dialog" aria-label={`End ${meetingTitle(m)}`} onPointerDown={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
          <header>
            <div><em>End meeting · {lasted(new Date(m.started), new Date(end.ended))}</em><b>{meetingTitle(m)}</b></div>
            <button type="button" className="dx-px" onClick={() => setEnd(null)} aria-label="Cancel" disabled={end.busy}>×</button>
          </header>
          <div className="mt-body">
            {end.pages === null ? <p className="mt-note">Building each doc&apos;s section…</p>
              : end.pages.length ? (
                <div className="mt-pages">
                  {end.pages.map((pg) => (
                    <section key={`${pg.dept}/${pg.doc}`} className="mt-page">
                      <h3><span>Meetings and notes · a new section in</span>{pg.docTitle}<em>{plural(pg.ids.length, "note")}</em></h3>
                      <div className="dx-add-prev"><span className="dx-add-new">New section</span><PreviewFrame title={`Preview for ${pg.docTitle}`} html={withSkin(pg.html, lookOf(pg.look))} /></div>
                    </section>
                  ))}
                </div>
              ) : !end.err && <p className="mt-note">No notes from this meeting are tied to a card, so no doc changes. Send all puts the board away.</p>}
            {(p.untied.length > 0 || end.missing.length > 0) && (
              <div className="mt-warn">
                {p.untied.length > 0 && <>
                  <b>{plural(p.untied.length, "note")} tied to nothing, not sent.</b> Cancel, drag each one&apos;s dot onto its card, then End meeting again. Otherwise they&apos;re kept on the saved board.
                  <ul>{p.untied.map((u) => <li key={u.id}>{firstLine(u.text)}</li>)}</ul>
                </>}
                {end.missing.length > 0 && <>
                  <b>No running doc for {[...new Set(end.missing.map((x) => x.name))].join(", ")}: not sent.</b> Start one from the Docs tab, or tie those notes to another card.
                  <ul>{p.groups.filter((g) => lost.has(`${g.tag.dept}/${g.tag.project ?? ""}`)).flatMap((g) => g.texts).map((t, i) => <li key={i}>{firstLine(t)}</li>)}</ul>
                </>}
              </div>
            )}
            {(p.sent.length > 0 || others > 0) && (
              <p className="mt-note">
                {p.sent.length > 0 && <>{plural(p.sent.length, "note")} already sent from {p.sent.length === 1 ? "its" : "their"} icon during the meeting ({[...new Set(p.sent.map((x) => { const s = sketch.shapes.find((y) => y.id === x.id); return s && s.kind === "sticky" ? nameOf(s as Sticky) : ""; }).filter(Boolean))].join(", ")}) {p.sent.length === 1 ? "stays" : "stay"} as sent. </>}
                {others > 0 && <>{plural(others, "other thing")} on the board (shapes, arrows, notes from before) {others === 1 ? "is" : "are"} put away with it.</>}
              </p>
            )}
          </div>
          {end.err && <p className="dx-add-err" role="alert">{end.err}</p>}
          <footer>
            <button type="button" className="dx-primary" onClick={() => void sendAll()} disabled={end.busy || end.pages === null}>
              {end.busy ? "Sending…" : end.pages?.length ? `Send all (${plural(end.pages.length, "doc")}) and put the board away` : "Put the board away"}
            </button>
            <button type="button" onClick={() => setEnd(null)} disabled={end.busy}>Cancel</button>
          </footer>
        </div>
      )}
    </>
  );
}
