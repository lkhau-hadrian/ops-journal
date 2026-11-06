'use client';
/* eslint-disable react-hooks/set-state-in-effect, react-hooks/exhaustive-deps, react/no-unescaped-entities, @next/next/no-img-element, @next/next/no-page-custom-font --
   LITT's code as written, kept verbatim so the two stay comparable line for line. */
// The Legal tracker: a Gantt and board over Legal Ops work in ENTAPPS Jira.
// A 1:1 copy of LITT's /pm page (pm/frontend/src/App.tsx, Hadrian-MTV/litt @
// 19d4b1c), served by Mission Control's own /api/pm. Changes from the LITT file
// are marked "MC:" so a later LITT change can be ported on purpose.
import * as React from 'react';
import { useEffect, useMemo, useState } from 'react';
import { SOURCES, sourceOf, type Source, type SourceId } from '@/lib/pm/sources';
import { addChild, addComment, react, searchPeople, setSpeaker, useSource, createProject, createTask, deleteChild, deleteTask, editChild, fetchBoard, fetchComments, fetchDetail, fetchMe, fetchPeople, markRead, moveEpic, moveTheme, savePlan, updateTask, uploadFile, type Move, type Update } from './api';
import { applyTheme, loadGroup, loadTheme, loadScale, saveGroup, saveScale, type GroupChoice, type ThemeChoice } from './theme';
import { addDays, barSpan, dayAt, daysFor, dragPlan, fmtDay, groupByEpic, groupByTheme, groupingFor, iso, isWeekend, lateDays, onTimeline, parseDay, spansFor, statusFor, todayUTC, windowFor, type Drag, type Range, type Scale } from './timeline';
import type { Board, Child, Comment, CreateRequest, ProjectRequest, Detail as DetailData, FileRec, Milestone, Person, PlanResult, StatusCategory, Task, Theme, Speaker, Reaction } from '@/lib/pm/types';
import { sanitize } from './sanitize';
import { docxHtml, previewKind, textBody, viewUrl, type PreviewKind } from './preview';
import './pm.css';

const POLL_MS = 60_000;

// MC: terminal sessions behind each Jira ticket, from Mission Control's own journal.
type Session = { label: string; jiraKey: string; subtask: string | null; ticketId: string; ticketTitle: string; segmentId: string; start: string; end: string | null; activeMin: number; wallMin: number; running: boolean; repo: string | null; branch: string | null };
type SessionsState = { since: string | null; all: boolean; byKey: Record<string, Session[]>; setAll: (v: boolean) => void; setSince: (d: string | null) => void };
const SessionsCtx = React.createContext<SessionsState>({ since: null, all: false, byKey: {}, setAll: () => undefined, setSince: () => undefined });
const useSessions = () => React.useContext(SessionsCtx);
function SessionsProvider({ children }: { children: React.ReactNode }) {
  const [all, setAll] = useState(false);
  const [data, setData] = useState<{ since: string | null; byKey: Record<string, Session[]> }>({ since: null, byKey: {} });
  const load = React.useCallback(() => fetch(`/api/pm-sessions${all ? '?all=1' : ''}`).then((r) => r.json()).then((b) => setData({ since: b.since, byKey: b.sessions ?? {} })).catch(() => undefined), [all]);
  useEffect(() => { void load(); const id = window.setInterval(() => void load(), POLL_MS); return () => window.clearInterval(id); }, [load]);
  const setSince = (d: string | null) => { void fetch('/api/pm-sessions', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ since: d }) }).then(() => load()); };
  return <SessionsCtx.Provider value={{ since: data.since, all, byKey: data.byKey, setAll, setSince }}>{children}</SessionsCtx.Provider>;
}
const fmtMin = (m: number) => (m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`);
const sessionUrl = (s: Session) => `/ticket/${s.ticketId}`;

type IconName = 'calendar' | 'check' | 'chevron' | 'clock' | 'grid' | 'list' | 'plus' | 'sparkle' | 'sun' | 'moon' | 'auto' | 'download';
/** Line icons from the Figma design, 1.8px stroke. */
function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  const paths: Record<IconName, React.ReactNode> = {
    calendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 10h18" /></>,
    check: <path d="m5 12 4 4L19 6" />,
    chevron: <path d="m9 18 6-6-6-6" />,
    download: <><path d="M12 3v12" /><path d="m7 10 5 5 5-5" /><path d="M4 19h16" /></>,
    clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
    grid: <><rect x="4" y="4" width="6" height="6" rx="1" /><rect x="14" y="4" width="6" height="6" rx="1" /><rect x="4" y="14" width="6" height="6" rx="1" /><rect x="14" y="14" width="6" height="6" rx="1" /></>,
    list: <><path d="M9 6h11M9 12h11M9 18h11" /><circle cx="4" cy="6" r=".7" fill="currentColor" /><circle cx="4" cy="12" r=".7" fill="currentColor" /><circle cx="4" cy="18" r=".7" fill="currentColor" /></>,
    plus: <path d="M12 5v14M5 12h14" />,
    sparkle: <><path d="m12 3 1.4 4.1L17.5 9l-4.1 1.6L12 15l-1.6-4.4L6 9l4.4-1.9L12 3Z" /><path d="m19 15 .7 2.3L22 18l-2.3.7L19 21l-.7-2.3L16 18l2.3-.7L19 15Z" /></>,
    sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>,
    moon: <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" />,
    auto: <><circle cx="12" cy="12" r="9" /><path d="M12 3a9 9 0 0 1 0 18Z" fill="currentColor" stroke="none" /></>,
  };
  return (
    <svg aria-hidden="true" fill="none" height={size} viewBox="0 0 24 24" width={size}>
      <g stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8">{paths[name]}</g>
    </svg>
  );
}

type View = 'timeline' | 'board';

// MC: which department's board this page shows, and the words that go with it.
const SourceCtx = React.createContext<Source>(SOURCES.legal);
const useCopy = () => React.useContext(SourceCtx).copy;

// MC V2: `onOpen` replaces the side panel with a page of the host's own (the ticket's life cycle).
// `chrome={false}` drops the tracker's own top bar so the host's navigation stands alone.
type Host = { onOpen?: (t: Task) => void; chrome: boolean };
const HostCtx = React.createContext<Host>({ chrome: true });

export function Tracker({ source = 'legal', onOpen, chrome = true }: { source?: SourceId; onOpen?: (t: Task) => void; chrome?: boolean }) {
  useSource(source);
  return <HostCtx.Provider value={{ onOpen, chrome }}><SourceCtx.Provider value={sourceOf(source)}><SessionsProvider><Board_ key={source} /></SessionsProvider></SourceCtx.Provider></HostCtx.Provider>;
}

function Board_() {
  const copy = useCopy();
  const host = React.useContext(HostCtx);
  const [board, setBoard] = useState<Board | null>(null);
  const [error, setError] = useState('');
  const [view, setView] = useState<View>('timeline');
  const [selected, setSelectedState] = useState<Task | null>(null);
  // One click opens the side panel, as in LITT. A double click (MC V2) opens the host's own
  // page for the ticket, its map of every sub-task. The panel's backdrop would swallow the
  // second click of a double, so with a host page the panel waits a beat: a second click on
  // the same ticket within that beat opens the map instead.
  const pending = React.useRef<{ key: string; timer: number } | null>(null);
  const setSelected = (t: Task | null) => {
    if (!t || !host.onOpen) { setSelectedState(t); return; }
    const p = pending.current;
    if (p && p.key === t.key) { window.clearTimeout(p.timer); pending.current = null; host.onOpen(t); return; }
    if (p) window.clearTimeout(p.timer);
    pending.current = { key: t.key, timer: window.setTimeout(() => { pending.current = null; setSelectedState(t); }, 260) };
  };
  // What the create panel is making: a ticket, or a project (a Jira epic).
  const [creating, setCreating] = useState<false | 'ticket' | 'project'>(false);
  const [landed, setLanded] = useState<string | null>(null);
  useEffect(() => {
    if (!landed) return;
    const id = window.setTimeout(() => setLanded(null), 2400);
    return () => window.clearTimeout(id);
  }, [landed]);
  const [themeChoice, setThemeChoice] = useState<ThemeChoice>(loadTheme);
  const [flash, setFlash] = useState<{ text: string; error?: boolean; undo?: () => void } | null>(null);

  useEffect(() => {
    if (!flash) return;
    const id = window.setTimeout(() => setFlash(null), flash.undo ? 10_000 : 8000);
    return () => window.clearTimeout(id);
  }, [flash]);

  // Puts a ticket back the way it was before a drag: status, planned dates,
  // written to Jira through the same path as the drag. One level deep, 10 s.
  const undoFor = (t: Task) => () => {
    setFlash(null);
    const end = t.planEnd || undefined;
    void update(t, { status: t.statusCategory, end, start: end && t.planStart ? t.planStart : undefined }, { undo: true });
  };

  const plan = async (t: Task, start: string, end: string) => {
    const patch = (over: Partial<Task>) =>
      setBoard((b) => b && { ...b, tasks: b.tasks.map((x) => (x.key === t.key ? { ...x, ...over } : x)) });
    patch({ planStart: board?.canPlan.start ? start : t.planStart, planEnd: end, scheduled: true });
    try {
      const res: PlanResult = await savePlan(t.key, start, end);
      const kept = res.saved.includes('start') ? `${fmtDay(parseDay(start))} – ${fmtDay(parseDay(end))}` : `due ${fmtDay(parseDay(end))}`;
      setFlash({ text: `${t.key} saved to Jira: ${kept}.${res.skipped?.start ? ' Start date not saved — Jira has no editable Target start on ENTAPPS yet.' : ''}`, undo: t.planEnd ? undoFor(t) : undefined });

    } catch (e) {
      patch({ planStart: t.planStart, planEnd: t.planEnd, scheduled: t.scheduled });
      setFlash({ text: `${t.key} not saved: ${(e as Error).message}`, error: true });
    }
  };

  // MC: the light/dark choice applies to the tracker's root, not the whole app.
  const rootRef = React.useRef<HTMLDivElement>(null);
  useEffect(() => { if (rootRef.current) applyTheme(themeChoice, rootRef.current); }, [themeChoice]);

  const alive = React.useRef(true);
  const reload = React.useCallback(() =>
    fetchBoard()
      .then((b) => { if (alive.current) { setBoard(b); setError(''); } return b; })
      .catch((e: Error) => { if (alive.current) setError(e.message); return null; }), []);
  useEffect(() => {
    alive.current = true;
    void reload();
    const id = window.setInterval(() => void reload(), POLL_MS);
    return () => {
      alive.current = false;
      window.clearInterval(id);
    };
  }, [reload]);

  const move = async (t: Task, mv: Move) => {
    const anchor = mv.before ?? mv.after;
    if (mv.theme === t.theme && (!anchor || anchor === t.key)) return;
    const prev = board?.tasks ?? [];
    // Put the row where it was dropped straight away; Jira's rank follows.
    setBoard((b) => {
      if (!b) return b;
      const moved = { ...t, theme: mv.theme };
      const rest = b.tasks.filter((x) => x.key !== t.key);
      let at = rest.length;
      if (mv.before) at = rest.findIndex((x) => x.key === mv.before);
      else if (mv.after) at = rest.findIndex((x) => x.key === mv.after) + 1;
      if (at < 0) at = rest.length;
      return { ...b, tasks: [...rest.slice(0, at), moved, ...rest.slice(at)] };
    });
    setLanded(t.key);
    const name = (id: string) => board?.themes.find((th) => th.id === id)?.name ?? 'General';
    try {
      const fresh = await moveTheme(t.key, mv);
      if (fresh) setBoard((b) => b && { ...b, tasks: b.tasks.map((x) => (x.key === t.key ? { ...x, ...fresh, theme: mv.theme } : x)) });
      setFlash({ text: mv.theme === t.theme ? `${t.key} reordered in Jira.` : `${t.key} moved to ${name(mv.theme)} in Jira.` });
    } catch (e) {
      setBoard((b) => b && { ...b, tasks: prev });
      setFlash({ text: `${t.key} not moved: ${(e as Error).message}`, error: true });
    }
  };

  // Into another project: the Epic Link changes in Jira; the row lands where it was dropped.
  const moveToEpic = async (t: Task, mv: { epic: string; before?: string; after?: string }) => {
    const anchor = mv.before ?? mv.after;
    if (mv.epic === t.epic && (!anchor || anchor === t.key)) return;
    const prev = board?.tasks ?? [];
    setBoard((b) => {
      if (!b) return b;
      const moved = { ...t, epic: mv.epic };
      const rest = b.tasks.filter((x) => x.key !== t.key);
      let at = rest.length;
      if (mv.before) at = rest.findIndex((x) => x.key === mv.before);
      else if (mv.after) at = rest.findIndex((x) => x.key === mv.after) + 1;
      if (at < 0) at = rest.length;
      return { ...b, tasks: [...rest.slice(0, at), moved, ...rest.slice(at)] };
    });
    setLanded(t.key);
    const name = (k: string) => board?.epics.find((e) => e.key === k)?.title ?? 'No project';
    try {
      const fresh = await moveEpic(t.key, mv);
      if (fresh) setBoard((b) => b && { ...b, tasks: b.tasks.map((x) => (x.key === t.key ? { ...x, ...fresh, epic: mv.epic } : x)) });
      setFlash({ text: mv.epic === t.epic ? `${t.key} reordered in Jira.` : mv.epic ? `${t.key} moved into ${name(mv.epic)} in Jira.` : `${t.key} taken out of ${name(t.epic)} in Jira.` });
    } catch (e) {
      setBoard((b) => b && { ...b, tasks: prev });
      setFlash({ text: `${t.key} not moved: ${(e as Error).message}`, error: true });
    }
  };

  const update = async (t: Task, up: Update, opt: { undo?: boolean } = {}) => {
    const prev = board?.tasks ?? [];
    const patch = (over: Partial<Task>) =>
      setBoard((b) => b && { ...b, tasks: b.tasks.map((x) => (x.key === t.key ? { ...x, ...over } : x)) });
    const owner = up.owner !== undefined ? (up.ownerDisplay ?? board?.people.find((p) => p.name === up.owner)?.display ?? up.owner) : undefined;
    // Draw the final state at once, exactly as Jira will report it back, so the
    // bar doesn't jump when the reply lands: a done bar is drawn from its actual
    // dates, an open one from its plan, and work-began follows the placed start.
    const start = up.start && board?.canPlan.start ? up.start : undefined;
    patch({
      ...(up.status ? { statusCategory: up.status, status: up.status === 'inprogress' ? 'In Progress' : up.status === 'done' ? 'Done' : 'To Do' } : null),
      ...(owner !== undefined ? { owner } : null),
      ...(up.end ? { planEnd: up.end, scheduled: true } : null),
      ...(start ? { planStart: start } : null),
      ...(up.status === 'done' ? { actualStart: start ?? t.actualStart ?? t.planStart ?? up.end, actualEnd: up.end ?? t.planEnd ?? iso(todayUTC()) } : null),
      ...(up.status === 'inprogress' ? { actualStart: start ?? t.actualStart ?? iso(todayUTC()), actualEnd: '' } : null),
      ...(up.status === 'todo' ? { actualStart: '', actualEnd: '' } : null),
    });
    try {
      const res = await updateTask(t.key, up);
      if (res.task) patch(res.task);
      const bits = [
        up.status && (up.status === 'inprogress' ? (t.statusCategory === 'done' ? 'reopened' : 'started') : up.status === 'done' ? (up.plannedEnd && up.end && up.plannedEnd > up.end ? `marked done · finished early, ${Math.round((parseDay(up.plannedEnd) - parseDay(up.end)) / 86_400_000)} days ahead of ${fmtDay(parseDay(up.plannedEnd))}` : 'marked done') : 'put back to Not started'),
        owner !== undefined && (owner ? `assigned to ${owner}` : 'unassigned'),
        up.end && (up.status === 'done' ? `finished ${fmtDay(parseDay(up.end))}` : `due ${fmtDay(parseDay(up.end))}`),
      ].filter(Boolean);
      setFlash({ text: `${t.key} ${opt.undo ? 'put back' : bits.join(', ')} in Jira.${res.plan?.skipped?.start ? ' Start date not saved: Target start isn\u2019t editable on ENTAPPS yet.' : ''}`, undo: opt.undo || !up.status ? undefined : undoFor(t) });
    } catch (e) {
      setBoard((b) => b && { ...b, tasks: prev });
      setFlash({ text: `${t.key} not updated: ${(e as Error).message.replace(/^bad plan$/, 'Jira refused the dates')}`, error: true });
    }
  };

  // Removing a ticket deletes it in Jira, sub-tasks, files and comments included.
  // Nothing is assumed: the row stays until Jira confirms, then the board is
  // re-read from Jira so the page can never show a ticket Jira no longer has.
  const [deleting, setDeleting] = useState<string | null>(null);
  // The viewer has read a ticket's comments: drop its bubble here and now, and record it so
  // the next board load agrees. Nobody else's bubble moves.
  const read = React.useCallback((t: Task, through: string) => {
    setBoard((b) => b && {
      ...b,
      tasks: b.tasks.map((x) => (x.key === t.key ? { ...x, unread: 0 } : x)),
      epics: b.epics.map((x) => (x.key === t.key ? { ...x, unread: 0 } : x)),
    });
    markRead(t.key, through).catch(() => undefined);
  }, []);
  const remove = async (t: Task) => {
    setDeleting(t.key);
    try {
      // The API only answers OK once Jira confirms the ticket is gone, and it
      // keeps the key off the board while Jira's search index catches up.
      await deleteTask(t.key);
      setSelected(null);
      setBoard((b) => b && { ...b, tasks: b.tasks.filter((x) => x.key !== t.key) });
      setFlash({ text: `${t.key} deleted from Jira.` });
    } catch (e) {
      setFlash({ text: `${t.key} not deleted: ${(e as Error).message}`, error: true });
    } finally {
      setDeleting(null);
    }
  };

  const newProject = async (req: ProjectRequest) => {
    const res = await createProject(req);
    // The new epic is its own project group straight away; Jira's search catches up on the next load.
    if (res.task) setBoard((b) => b && { ...b, epics: [...b.epics.filter((e) => e.key !== res.task!.key), res.task!] });
    setCreating(false);
    setFlash({
      text: `${res.key} created in Jira${res.partial?.length ? `, but these didn't save: ${res.partial.join(', ')}. Fix them in Jira.` : ' as a new project.'}`,
      error: !!res.partial?.length,
    });
  };

  const create = async (req: CreateRequest) => {
    const res = await createTask(req);
    if (res.task) setBoard((b) => b && { ...b, tasks: [...b.tasks, res.task!] });
    setCreating(false);
    setFlash({
      text: `${res.key} created in Jira${res.partial?.length ? `, but these didn't save: ${res.partial.join(', ')}. Fix them in Jira.` : ' and added to the board.'}`,
      error: !!res.partial?.length,
    });
  };

  useEffect(() => {
    if (!selected && !creating) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && (setSelected(null), setCreating(false));
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected, creating]);

  return (
    <div className="pm" ref={rootRef}>
      <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=Manrope:wght@600;700&display=swap" precedence="default" />
      {host.chrome && (<>
      <header className="topbar">
          <div className="brand">
            <div className="brand-mark">H</div>
            <span className="brand-name">Hadrian</span>
            <span className="brand-divider" />
            <span className="product-name">{copy.product}</span>
          </div>
          <nav className="primary-nav" role="tablist" aria-label="View">
            {(['timeline', 'board'] as const).map((v) => (
              <button key={v} role="tab" aria-selected={view === v} className={`nav-item${view === v ? ' active' : ''}`} onClick={() => setView(v)}>
                <Icon name={v === 'timeline' ? 'calendar' : 'grid'} size={16} />{v === 'timeline' ? 'Timeline' : 'Board'}
              </button>
            ))}
          </nav>
          <div className="top-actions">
            {board && (
              <div className="sync-state" title={new Date(board.fetchedAt).toLocaleString()}>
                <span className={`sync-dot${board.stale ? ' stale' : ''}`} />{board.stale ? 'Jira unreachable' : 'Synced with Jira'}
                <span>{new Date(board.fetchedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>
              </div>
            )}
            <div className="theme-seg" role="group" aria-label="Colour theme">
              {(['light', 'dark', 'system'] as const).map((c) => (
                <button key={c} aria-pressed={themeChoice === c} onClick={() => setThemeChoice(c)} title={c === 'light' ? 'Light' : c === 'dark' ? 'Dark' : 'Follow system'}>
                  <Icon name={c === 'light' ? 'sun' : c === 'dark' ? 'moon' : 'auto'} size={15} />
                </button>
              ))}
            </div>
          </div>
        </header>
      </>)}
    <div className="page">
      {error && !board && <div className="notice error" role="alert">{error}</div>}
      {board?.stale && (
        <div className="notice" role="status">
          {board.error} · last loaded {new Date(board.fetchedAt).toLocaleTimeString()}
        </div>
      )}
      {!board && !error && <p className="foot">Loading from Jira…</p>}
      {flash && (
        <div className={`notice${flash.error ? ' error' : ' ok'}`} role="status">
          {flash.text}
          {flash.undo && <button type="button" className="undo" onClick={flash.undo}>Undo</button>}
        </div>
      )}
      {board && (view === 'timeline' ? <Timeline tasks={board.tasks} themes={board.themes} epics={board.epics} onMoveEpic={moveToEpic} canPlan={board.canPlan} canCreate={board.canCreate} landed={landed} onPlan={plan} onMove={move} onUpdate={update} onSelect={setSelected} onCreate={() => setCreating('ticket')} onCreateProject={() => setCreating('project')} /> : <Kanban tasks={board.tasks} themes={board.themes} onSelect={setSelected} />)}
      {creating === 'ticket' && board && <NewTicket themes={board.themes} epics={board.epics} people={board.people} canPlan={board.canPlan} onCreate={create} onClose={() => setCreating(false)} />}
      {creating === 'project' && board && <NewProject canPlan={board.canPlan} onCreate={newProject} onClose={() => setCreating(false)} />}
      {selected && board && <Detail task={board.tasks.find((t) => t.key === selected.key) ?? selected} themes={board.themes} epics={board.epics} onMoveEpic={moveToEpic} canPlan={board.canPlan} people={board.people} onPlan={plan} onMove={move} onUpdate={update} onOpenChild={(c) => window.open(c.url, '_blank', 'noreferrer')} onRemove={remove} onRead={read} onChanged={() => void reload()} deleting={deleting === selected.key} onClose={() => setSelected(null)} />}
    </div>
    </div>
  );
}

/** The four summary cards from the Figma design. */
function Metrics({ tasks, today }: { tasks: Task[]; today: number }) {
  const open = tasks.filter((t) => t.statusCategory !== 'done');
  const todo = open.filter((t) => t.statusCategory === 'todo');
  const active = open.filter((t) => t.statusCategory === 'inprogress');
  const late = open.filter((t) => lateDays(t, today) > 0);
  const weekEnd = addDays(today, 7);
  const dueSoon = active.filter((t) => t.planEnd && parseDay(t.planEnd) >= today && parseDay(t.planEnd) < weekEnd).length;
  const monthStart = Date.UTC(new Date(today).getUTCFullYear(), new Date(today).getUTCMonth(), 1);
  const doneMonth = tasks.filter((t) => t.statusCategory === 'done' && parseDay(t.actualEnd || t.end) >= monthStart).length;
  const unassigned = todo.filter((t) => !t.owner).length;
  const worst = late.reduce((m, t) => Math.max(m, lateDays(t, today)), 0);
  const month = new Date(today).toLocaleString('en-GB', { month: 'long', timeZone: 'UTC' });
  return (
    <section className="metrics" aria-label="Project summary">
      <article className="metric-card todo">
        <span>Not started</span><strong>{todo.length}</strong>
        <small>{unassigned ? `${unassigned} without an owner` : todo.length ? 'all have an owner' : 'nothing waiting'}</small>
      </article>
      <article className="metric-card started">
        <span>In progress</span><strong>{active.length}</strong>
        <small>{dueSoon ? `${dueSoon} due in the next 7 days` : 'none due this week'}</small>
      </article>
      <article className="metric-card done">
        <span>Done in {month}</span><strong>{doneMonth}</strong>
        <small>{tasks.filter((t) => t.statusCategory === 'done').length} finished overall</small>
      </article>
      <article className="metric-card late">
        <span>Late</span><strong>{late.length}</strong>
        <small>{late.length ? `worst is ${worst} day${worst === 1 ? '' : 's'} over` : 'everything is on time'}</small>
      </article>
    </section>
  );
}

function Counts({ tasks }: { tasks: Task[] }) {
  const open = tasks.filter((t) => t.statusCategory !== 'done');
  const active = open.filter((t) => t.statusCategory === 'inprogress').length;
  const undated = open.filter((t) => !t.scheduled).length;
  return (
    <p className="counts">
      {open.length} open · {active} in progress{undated ? ` · ${undated} still need an end date in Jira` : ''}
    </p>
  );
}

const firstName = (n: string) => n.split(' ')[0] || 'Unassigned';
const initials = (n: string) => n.split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '–';
const stateOf = (t: Task) => (t.statusCategory === 'done' ? 'done' : t.statusCategory === 'inprogress' ? 'inprog' : 'todo');

function labelFor(t: Task, end = t.planEnd, today = todayUTC()): string {
  if (t.statusCategory === 'done') return `Done ${fmtDay(parseDay(t.actualEnd || t.end))}`;
  const state = t.statusCategory === 'inprogress' ? 'In progress' : 'Not started';
  const late = lateDays(t, today, end);
  if (late) return `${state} · ${late} day${late === 1 ? '' : 's'} late, was due ${fmtDay(parseDay(end))}`;
  if (end) return `${state} · due ${fmtDay(parseDay(end))}`;
  return t.statusCategory === 'inprogress' ? 'In progress · no end date set' : 'Not scheduled';
}

const DOW = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

function colLabel(t: number, i: number, r: Range, today: number): { top: string; sub?: string; now: boolean } {
  if (r.scale === 'week') {
    const now = t <= today && today < t + 7 * 86_400_000;
    return { top: now ? 'This week' : fmtDay(t), now };
  }
  const d = new Date(t);
  const monday = d.getUTCDay() === 1;
  return { top: monday || i === 0 ? fmtDay(t) : '', sub: DOW[d.getUTCDay()], now: t === today };
}

/** The red bubble: comments this viewer hasn't read on a ticket. Nothing when none. */
function Unread({ n }: { n: number }) {
  if (!n) return null;
  return <span className="unread" title={`${n} new comment${n === 1 ? '' : 's'}`} aria-label={`${n} new comment${n === 1 ? '' : 's'}`}>{n > 9 ? '9+' : n}</span>;
}

/** A milestone: a dated sub-task, drawn as a diamond on its parent's row at its day.
 *  Green when done, red when the day has passed and it isn't, neutral otherwise.
 *  Clicking it opens the ticket, where the date can be changed. */
/** Where a milestone sits on the track, as a fraction of the window: the middle of its day.
 *  null when its day is outside the window. Shared by the diamond and the bar label. */
function milestoneX(date: string, range: Range): number | null {
  const d = parseDay(date);
  if (d < range.from || d >= range.to) return null;
  return (d + 43_200_000 - range.from) / (range.to - range.from);
}

function MilestoneMark({ m, range, today, onOpen }: { m: Milestone; range: Range; today: number; onOpen: () => void }) {
  const d = parseDay(m.date);
  const left = milestoneX(m.date, range);
  if (left === null) return null;
  const state = m.statusCategory === 'done' ? 'done' : d < today ? 'late' : 'todo';
  const says = state === 'done' ? ' · done' : state === 'late' ? ' · past due' : '';
  return (
    <button type="button" className={`milestone ${state}`} style={{ left: `${left * 100}%` }} onClick={(e) => { e.stopPropagation(); onOpen(); }}
      onPointerDown={(e) => e.stopPropagation()} title={`${m.title} · ${fmtDay(d)}${says}`} aria-label={`Milestone ${m.key}: ${m.title}, ${fmtDay(d)}${says}`} />
  );
}

type CanPlan = Board['canPlan'];
type OnPlan = (t: Task, start: string, end: string) => void;
type OnMove = (t: Task, mv: Move) => void;
type OnMoveEpic = (t: Task, mv: { epic: string; before?: string; after?: string }) => void;

/** A project's header row: the epic's name, key, how far along its tickets are, its due
 *  date (red when late) and owner. No bar on the calendar: its tickets' bars are the plan. */
function EpicHead({ epic, number, tasks, done, range, cols, today, todayX, over, onSelect }: { epic: Task; number: number; tasks: Task[]; done: number; range: Range; cols: React.CSSProperties; today: number; todayX: number; over: boolean; onSelect: (t: Task) => void }) {
  const late = lateDays(epic, today) > 0;
  const due = epic.planEnd ? `due ${fmtDay(parseDay(epic.planEnd))}` : 'no end date';
  return (
    <>
      <button type="button" className={['grp', 'epic', over && 'over'].filter(Boolean).join(' ')} data-theme={epic.key} data-key={epic.key} onClick={() => onSelect(epic)} title={`${epic.title} · open the epic`}>
        <span className="num">{number}</span>
        <span className="en">{epic.title}</span>
        <small>
          {epic.key}
          <span className={`kids${tasks.length && done === tasks.length ? ' all' : ''}`} title={`${done} of ${tasks.length} tickets done`}>{done}/{tasks.length}</span>
          <span className={late ? 'late' : undefined}>{due}{late ? ` · ${lateDays(epic, today)}d late` : ''}</span>
          <Unread n={epic.unread} />
          <span className="who" title={epic.owner || 'Unassigned'}>{initials(epic.owner)}</span>
        </small>
      </button>
      <div className={['track', 'epic', over && 'over'].filter(Boolean).join(' ')} style={cols} aria-hidden>
        {range.cols.map((c) => <i key={c} />)}
        <span className="today" style={{ left: `${todayX * 100}%` }} />
      </div>
    </>
  );
}
type OnUpdate = (t: Task, up: Update) => void;

function Timeline({ tasks, themes, epics, onMoveEpic, canPlan, canCreate, landed, onPlan, onMove, onUpdate, onSelect, onCreate, onCreateProject }: { tasks: Task[]; themes: Theme[]; epics: Task[]; onMoveEpic: OnMoveEpic; canPlan: CanPlan; canCreate: boolean; landed: string | null; onPlan: OnPlan; onMove: OnMove; onUpdate: OnUpdate; onSelect: (t: Task) => void; onCreate: () => void; onCreateProject: () => void }) {
  const copy = useCopy();
  const offersProjects = React.useContext(SourceCtx).projects;
  // Mission Control starts with done tickets hidden (Lannon, 29 Oct: "we dont want to show done
  // tickets"); LITT's own page (chrome on) starts with them shown, as LITT does.
  const { chrome } = React.useContext(HostCtx);
  const [hideDone, setHideDone] = useState(!chrome);
  // Rows grouped by project (Jira epic) when the board has any, else by theme. Your pick is kept.
  const [groupPick, setGroupPick] = useState<GroupChoice | null>(loadGroup);
  const by: GroupChoice = groupingFor(groupPick, epics);
  const pickGroup = (g: GroupChoice) => { setGroupPick(g); saveGroup(g); };
  // Moving a ticket between themes: pointer-driven so a drop anywhere inside a
  // group counts, with a line showing where it will land.
  const [dragging, setDragging] = useState<Task | null>(null);
  type Target = { theme: string; y: number; before?: string; after?: string };
  const [target, setTarget] = useState<Target | null>(null);
  const gridRef = React.useRef<HTMLDivElement>(null);
  const lifted = React.useRef<{ task: Task; x0: number; y0: number; live: boolean } | null>(null);

  // Where a drop at clientY lands: the theme, the row it goes before (or after,
  // at the end of a group), and the y of that boundary so the line sits on it.
  const locate = (clientY: number, skip: string): Target | null => {
    const grid = gridRef.current;
    if (!grid) return null;
    const gb = grid.getBoundingClientRect();
    let theme = '';
    const rows: { key: string; top: number; bottom: number; theme: string }[] = [];
    const groups: { theme: string; top: number; bottom: number; first?: string; last?: string; lastBottom: number }[] = [];
    for (const el of Array.from(grid.children) as HTMLElement[]) {
      const r = el.getBoundingClientRect();
      if (el.classList.contains('grp')) {
        theme = el.dataset.theme ?? '';
        groups.push({ theme, top: r.top, bottom: r.bottom, lastBottom: r.bottom });
        continue;
      }
      if (el.classList.contains('empty') || (el.classList.contains('track') && el.classList.contains('epic'))) { groups[groups.length - 1].lastBottom = r.bottom; continue; }
      if (el.classList.contains('sess-line')) { groups[groups.length - 1].lastBottom = r.bottom; continue; } // MC: belongs to the row above
      if (el.classList.contains('lbl')) {
        const key = el.dataset.key ?? '';
        const g = groups[groups.length - 1];
        if (key !== skip) { g.first ??= key; g.last = key; }
        g.lastBottom = r.bottom;
        rows.push({ key, top: r.top, bottom: r.bottom, theme });
      }
    }
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i];
      const end = i + 1 < groups.length ? groups[i + 1].top : gb.bottom;
      if (clientY < g.top || clientY >= end) continue;
      if (clientY < g.bottom) return { theme: g.theme, y: g.bottom - gb.top, before: g.first }; // on the header: top of group
      const inGroup = rows.filter((r) => r.theme === g.theme && r.key !== skip);
      for (const r of inGroup) {
        if (clientY < r.top + (r.bottom - r.top) / 2) return { theme: g.theme, y: r.top - gb.top, before: r.key };
      }
      return { theme: g.theme, y: g.lastBottom - gb.top, after: g.last };
    }
    return null;
  };

  const liftStart = (t: Task, e: React.PointerEvent) => {
    if (e.button !== 0) return;
    lifted.current = { task: t, x0: e.clientX, y0: e.clientY, live: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const liftMove = (e: React.PointerEvent) => {
    const l = lifted.current;
    if (!l) return;
    if (!l.live) {
      if (Math.hypot(e.clientX - l.x0, e.clientY - l.y0) < 6) return;
      l.live = true;
      setDragging(l.task);
    }
    setTarget(locate(e.clientY, l.task.key));
  };
  const liftEnd = () => {
    const l = lifted.current;
    lifted.current = null;
    if (!l) return false;
    if (l.live && target) {
      if (by === 'epic') onMoveEpic(l.task, { epic: target.theme, before: target.before, after: target.after });
      else onMove(l.task, { theme: target.theme, before: target.before, after: target.after });
    }
    setDragging(null);
    setTarget(null);
    return l.live;
  };
  const today = todayUTC();
  const [scale, setScale] = useState<Scale>(loadScale);
  useEffect(() => saveScale(scale), [scale]);
  const range = useMemo(() => windowFor(tasks, today, scale), [tasks, today, scale]);
  const shown = useMemo(() => tasks.filter((t) => onTimeline(t, range) && !(hideDone && t.statusCategory === 'done')), [tasks, range, hideDone]);
  // One shape for both groupings: a header (a theme, or a project with its own dates) and its rows.
  const groups = useMemo(() => by === 'epic'
    ? groupByEpic(shown.filter((t) => !t.isEpic), epics).map((g, i) => ({ id: g.epic?.key ?? '', number: g.epic ? i + 1 : 0, name: g.epic?.title ?? 'No project', summary: g.epic ? '' : 'Tickets with no epic in Jira. Drag one onto a project to put it there.', epic: g.epic, tasks: g.tasks, done: g.done }))
    : groupByTheme(shown, themes).map((g) => ({ id: g.theme.id, number: g.number, name: g.theme.name, summary: g.theme.summary, epic: null as Task | null, tasks: g.tasks, done: g.done })),
  [by, shown, themes, epics]);
  const minCol = scale === 'day' ? 30 : 72;
  const cols = { gridTemplateColumns: `repeat(${range.cols.length}, minmax(${minCol}px, 1fr))` };
  // The now line marks the end of today, so a bar ending today sits fully to its left.
  const todayX = (addDays(today, 1) - range.from) / (range.to - range.from);

  return (
    <>
      <section className="page-heading">
        <div>
          <div className="eyebrow"><span>PROJECTS</span><Icon name="chevron" size={13} /><b>{copy.eyebrow}</b></div>
          <h1>Project timeline</h1>
          <p>{copy.blurb}</p>
        </div>
        <div className="heading-actions">
          {canCreate && offersProjects && <button className="secondary-button" onClick={onCreateProject}><Icon name="plus" size={17} /> New project</button>}
          {canCreate && <button className="primary-button" onClick={onCreate}><Icon name="plus" size={17} /> New ticket</button>}
        </div>
      </section>

      <Metrics tasks={tasks} today={today} />

      <section className="timeline-card">
        <div className="timeline-toolbar">
          <div>
            <h2>Timeline</h2>
            <ul className="legend" aria-label="How to read the bars">
              <li><i className="sw todo" />Not started{canPlan.end ? ', drag to plan' : ''}</li>
              <li><i className="sw started" />In progress</li>
              <li><i className="sw done" />Done</li>
              <li><i className="sw late" />Late</li>
              <li><i className="sw now" />Today</li>
              <li><i className="sw sess" />Work sessions</li>
            </ul>
          </div>
          <div className="toolbar-actions">
            <SessionsControl />
            {epics.length > 0 && (
              <div className="segmented" role="radiogroup" aria-label="Group rows by">
                {(['epic', 'theme'] as const).map((g) => (
                  <button key={g} role="radio" aria-checked={by === g} className={by === g ? 'selected' : ''} onClick={() => pickGroup(g)}>
                    {g === 'epic' ? 'Projects' : 'Themes'}
                  </button>
                ))}
              </div>
            )}
            <label className="checkbox-label">
              <input type="checkbox" checked={hideDone} onChange={(e) => setHideDone(e.target.checked)} />
              Hide completed
            </label>
            <div className="segmented" role="radiogroup" aria-label="Timeline scale">
              {(['day', 'week'] as const).map((sc) => (
                <button key={sc} role="radio" aria-checked={scale === sc} className={scale === sc ? 'selected' : ''} onClick={() => setScale(sc)}>
                  {sc === 'day' ? 'Days' : 'Weeks'}
                </button>
              ))}
            </div>
          </div>
        </div>

      <div className={`gantt${dragging ? ' moving' : ''}`} role="region" aria-label="Timeline">
        <div className={`g scale-${scale}`} ref={gridRef} style={{ position: 'relative' }}>
          {dragging && target && (
            <div className="dropline" style={{ top: target.y }} aria-hidden>
              <span>{dragging.key} → {groups.find((g) => g.id === target.theme)?.name ?? (by === 'epic' ? 'No project' : 'General')}</span>
            </div>
          )}
          <div className="hd">{by === 'epic' ? 'Project' : 'Workstream'}</div>
          <div className="hd weeks" style={cols}>
            {range.cols.map((c, i) => {
              const l = colLabel(c, i, range, today);
              return (
                <span key={c} className={[l.now && 'now', scale === 'day' && isWeekend(c) && 'wknd'].filter(Boolean).join(' ') || undefined}>
                  <b>{l.top || '\u00a0'}</b>
                  {l.sub && <small>{l.sub}</small>}
                </span>
              );
            })}
          </div>
          {groups.map((g) => (
            <React.Fragment key={g.id || 'unthemed'}>
              {g.epic ? (
                <EpicHead epic={g.epic} number={g.number} tasks={g.tasks} done={g.done} range={range} cols={cols} today={today} todayX={todayX}
                  over={!!dragging && target?.theme === g.id} onSelect={onSelect} />
              ) : (
                <div className={['grp', dragging && target?.theme === g.id && 'over'].filter(Boolean).join(' ')} data-theme={g.id} title={g.summary}>
                  {g.number ? <span className="num">{g.number}</span> : null}
                  {g.name}
                  <span className="sum">{g.summary}</span>
                </div>
              )}
              {g.tasks.length === 0 && <div className="empty">{dragging ? 'Drop here' : by === 'epic' ? 'No tickets in this project yet. Drag one in.' : 'No tickets in Jira yet'}</div>}
              {g.tasks.map((t) => (
                <React.Fragment key={t.key}>
                <Row task={t} range={range} cols={cols} today={today} todayX={todayX} canPlan={canPlan} onPlan={onPlan} onUpdate={onUpdate} onSelect={onSelect}
                  dragging={dragging?.key === t.key} landed={landed === t.key} lift={{ start: liftStart, move: liftMove, end: liftEnd }} />
                <SessionLine task={t} onSelect={onSelect} />
                </React.Fragment>
              ))}
            </React.Fragment>
          ))}
        </div>
      </div>

      </section>

    </>
  );
}

type Draft = { start: string; end: string };
type Grab = { kind: Drag | 'new'; x0: number; width: number; left: number; from: Draft; moved: boolean };

type Lift = { start: (t: Task, e: React.PointerEvent) => void; move: (e: React.PointerEvent) => void; end: () => boolean };

function Row({ task, range, cols, today, todayX, canPlan, onPlan, onUpdate, onSelect, dragging, landed, lift }: { task: Task; range: Range; cols: React.CSSProperties; today: number; todayX: number; canPlan: CanPlan; onPlan: OnPlan; onUpdate: OnUpdate; onSelect: (t: Task) => void; dragging: boolean; landed: boolean; lift: Lift }) {
  const dragged = React.useRef(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const grab = React.useRef<Grab | null>(null);
  const editable = canPlan.end && task.statusCategory !== 'done';
  const done = task.statusCategory === 'done' && canPlan.end;
  const lockStart = !canPlan.start;
  const shown = draft ? { ...task, planStart: lockStart ? task.planStart : draft.start, planEnd: draft.end } : task;
  const { actual, plan } = spansFor(shown, range, today);
  const planDates = draft ?? (plan && { start: plan.start, end: plan.end });
  const label = labelFor(task, planDates?.end, today);
  const late = lateDays(task, today, planDates?.end) > 0;
  const day = range.scale === 'day';
  const at = (sp: { left: number; width: number }) => ({ left: `calc(${sp.left * 100}% + 3px)`, width: `calc(${sp.width * 100}% - 6px)` });

  // A finished bar stays where it is. Its only handle is the right end: pull it
  // past the now line and the ticket goes back to In Progress with that due
  // date. Dragging it anywhere that still ends before today changes nothing.
  const reopenGrab = React.useRef<{ x0: number; width: number; moved: boolean; from: Draft } | null>(null);
  const [stretchSpan, setStretchSpan] = useState<Draft | null>(null);
  const reopenBegin = (e: React.PointerEvent) => {
    if (!done || e.button !== 0) return;
    e.stopPropagation();
    const box = (e.currentTarget as HTMLElement).closest('.track')!.getBoundingClientRect();
    reopenGrab.current = { x0: e.clientX, width: box.width, moved: false, from: { start: task.actualStart || task.actualEnd || task.end, end: task.actualEnd || task.end } };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const reopenMove = (e: React.PointerEvent) => {
    const g = reopenGrab.current;
    if (!g) return;
    if (Math.abs(e.clientX - g.x0) > 3) g.moved = true;
    if (!g.moved) return;
    const end = Math.max(parseDay(g.from.end), addDays(parseDay(g.from.end), daysFor(e.clientX - g.x0, g.width, range)));
    setStretchSpan({ start: g.from.start, end: iso(end) });
  };
  const reopenEnd = () => {
    const g = reopenGrab.current;
    reopenGrab.current = null;
    if (!g) return;
    const d = stretchSpan;
    setStretchSpan(null);
    if (!g.moved || !d) return;
    if (parseDay(d.end) > today) onUpdate(task, { status: 'inprogress', start: canPlan.start ? d.start : undefined, end: d.end });
  };

  // Where the span lands against the now line sets the status; the dates always save.
  const land = (d: Draft) => {
    const to = statusFor(d.start, d.end, today);
    if (to === task.statusCategory) onPlan(task, d.start, d.end);
    else onUpdate(task, { status: to, start: canPlan.start ? d.start : undefined, end: d.end });
  };

  const begin = (kind: Grab['kind'], e: React.PointerEvent) => {
    if (!editable || e.button !== 0) return;
    const track = (e.currentTarget as HTMLElement).closest('.track') as HTMLElement;
    const box = track.getBoundingClientRect();
    let from: Draft;
    if (kind === 'new') {
      const d = iso(dayAt(e.clientX - box.left, box.width, range));
      from = { start: lockStart ? iso(Math.min(parseDay(task.actualStart || iso(today)), parseDay(d))) : d, end: d };
      setDraft(from);
    } else if (planDates) from = planDates;
    else return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    grab.current = { kind, x0: e.clientX, width: box.width, left: box.left, from, moved: kind === 'new' };
  };
  const move = (e: React.PointerEvent) => {
    const g = grab.current;
    if (!g) return;
    if (Math.abs(e.clientX - g.x0) > 3) g.moved = true;
    if (g.kind === 'new') {
      const a = parseDay(g.from.end), b = dayAt(e.clientX - g.left, g.width, range);
      setDraft(lockStart ? { start: iso(Math.min(parseDay(g.from.start), b)), end: iso(Math.max(parseDay(g.from.start), b)) } : { start: iso(Math.min(a, b)), end: iso(Math.max(a, b)) });
      return;
    }
    setDraft(dragPlan(g.from.start, g.from.end, g.kind, daysFor(e.clientX - g.x0, g.width, range), lockStart));
  };
  const end = () => {
    const g = grab.current;
    grab.current = null;
    if (!g) return;
    if (!g.moved) {
      setDraft(null);
      onSelect(task);
      return;
    }
    const d = draft ?? g.from;
    setDraft(null);
    const changed = d.end !== task.planEnd || (!lockStart && d.start !== task.planStart);
    if (!changed) return;
    land(d);
  };
  // MC: a late bar's red fill hides the plan's own end handle under it, so a late row gets
  // a visible grip at the end of the fill. Drag it out to pick the new due date (it starts
  // from today, since that's where the fill ends); a plain click gives one more week.
  const extendBegin = (e: React.PointerEvent) => {
    if (!editable || !planDates || e.button !== 0) return;
    e.stopPropagation();
    const box = (e.currentTarget as HTMLElement).closest('.track')!.getBoundingClientRect();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    grab.current = { kind: 'end', x0: e.clientX, width: box.width, left: box.left, from: { start: planDates.start, end: iso(today) }, moved: false };
  };
  const extendEnd = () => {
    const g = grab.current;
    if (!g || g.moved) return end();
    grab.current = null;
    setDraft(null);
    if (planDates) onPlan(task, planDates.start, iso(addDays(today, 7)));
  };
  const nudge = (e: React.KeyboardEvent) => {
    if (!editable || !planDates || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault();
    const n = (e.key === 'ArrowLeft' ? -1 : 1) * (day ? 1 : 7);
    const d = dragPlan(planDates.start, planDates.end, e.shiftKey && !lockStart ? 'move' : 'end', n, lockStart);
    onPlan(task, d.start, d.end);
  };
  const handlers = { onPointerMove: move, onPointerUp: end, onPointerCancel: () => { grab.current = null; setDraft(null); } };
  // The caption trails whichever bar reaches furthest right: the fill overruns the plan when work is late.
  const reach = (sp?: { span: { left: number; width: number } }) => (sp ? sp.span.left + sp.span.width : -1);
  const tail = reach(plan) >= reach(actual) ? plan ?? actual : actual ?? plan;
  const dayPx = (sp: { width: number }) => sp.width * (range.to - range.from) / 86_400_000;
  // One rule for finished work: the green bar says done, and the date is on hover. Text inside
  // some done bars and beside others (by bar width) read as noise.
  const doneBar = !!actual?.done && !plan;
  // A milestone diamond drawn on the bar would sit on its words, so the label leaves the bar for
  // the caption beside it, and the hover carries it too (ENTAPPS-503).
  const onBar = (sp: { left: number; width: number }) => (task.milestones ?? []).some((m) => {
    const x = milestoneX(m.date, range);
    return x !== null && x >= sp.left && x <= sp.left + sp.width;
  });
  const inside = !plan && actual && !doneBar && dayPx(actual.span) >= (day ? 6 : 21) && !onBar(actual.span);

  return (
    <>
      <button className={['lbl', dragging && 'lifting', landed && 'landed'].filter(Boolean).join(' ')} data-key={task.key} title={`${task.title} · ${task.owner || 'Unassigned'}`}
        onClick={() => { if (!dragged.current) onSelect(task); dragged.current = false; }}
        onPointerDown={(e) => lift.start(task, e)} onPointerMove={lift.move}
        onPointerUp={() => { dragged.current = lift.end(); }} onPointerCancel={lift.end}>
        <span className="grip" aria-hidden>⋮⋮</span>
        <span className="t">{task.title}</span>
        <small>
          {task.key}
          {task.children > 0 && (
            <span className={`kids${task.childrenDone === task.children ? ' all' : ''}`} title={`${task.childrenDone} of ${task.children} sub-tasks done`}>
              {task.childrenDone}/{task.children}
            </span>
          )}
          <Unread n={task.unread} />
          <span className="who" title={task.owner || 'Unassigned'} aria-label={task.owner || 'Unassigned'}>{initials(task.owner)}</span>
        </small>
      </button>
      <div className={['track', editable && 'editable', landed && 'landed'].filter(Boolean).join(' ')} data-key={task.key} style={cols} onPointerDown={plan ? undefined : (e) => begin('new', e)} {...handlers}>
        {range.cols.map((c) => (
          <i key={c} className={[(!day || new Date(c).getUTCDay() === 1) && 'wk', day && isWeekend(c) && 'wknd', !day && c <= today && today < c + 7 * 86_400_000 && 'now'].filter(Boolean).join(' ') || undefined} />
        ))}
        <span className="today" style={{ left: `${todayX * 100}%` }} aria-hidden />
        {actual && (
          <button className={['actual', actual.done ? 'done' : 'inprog', late && 'late', plan && 'under', actual.open && 'arrow', actual.span.clipLeft && 'clip-l', done && 'reopenable', stretchSpan && 'stretching'].filter(Boolean).join(' ')}
            style={at(actual.span)} data-key={task.key} onClick={() => onSelect(task)}
            title={done ? `${label} · pull the right end past today to reopen` : label}
            aria-label={`${task.key}: worked ${fmtDay(parseDay(task.actualStart))} to ${actual.done ? fmtDay(parseDay(task.actualEnd)) : 'today'}${done ? '. Pull the right end past today to reopen.' : ''}`}>
            {inside ? label : ''}
            {done && <span className="h r" onPointerDown={reopenBegin} onPointerMove={reopenMove} onPointerUp={reopenEnd}
              onPointerCancel={() => { reopenGrab.current = null; setStretchSpan(null); }} onClick={(e) => e.stopPropagation()} aria-hidden />}
          </button>
        )}
        {stretchSpan && (
          <>
            <div className="plan ghost" aria-hidden style={at(barSpan(stretchSpan, range))} />
            <span className="after live" style={{ left: `calc(${(barSpan(stretchSpan, range).left + barSpan(stretchSpan, range).width) * 100}% + 12px)` }}>
              {fmtDay(parseDay(stretchSpan.start))} – {fmtDay(parseDay(stretchSpan.end))}{parseDay(stretchSpan.end) > today ? ' · reopens, in progress' : ' · still done'}
            </span>
          </>
        )}
        {plan && (
          <div className={['plan', task.statusCategory === 'inprogress' ? 'started' : 'todo', editable && 'editable', late && 'late', draft && 'dragging', !plan.startSaved && 'soft-start', plan.span.clipLeft && 'clip-l', plan.span.clipRight && 'clip-r'].filter(Boolean).join(' ')}
            style={at(plan.span)} role={editable ? 'slider' : undefined} tabIndex={editable ? 0 : -1}
            aria-label={`${task.key} planned ${plan.startSaved ? fmtDay(parseDay(plan.start)) + ' to ' : 'due '}${fmtDay(parseDay(plan.end))}${editable ? '. Arrow keys move the end date.' : ''}`}
            aria-valuetext={plan.end} onKeyDown={nudge} onPointerDown={(e) => begin(lockStart ? 'end' : 'move', e)} {...handlers}>
            {editable && !lockStart && <span className="h l" onPointerDown={(e) => begin('start', e)} />}
            {editable && <span className="h r" onPointerDown={(e) => begin('end', e)} />}
          </div>
        )}
        {late && editable && plan && !draft && (() => {
          const reach = actual ? actual.span.left + actual.span.width : plan.span.left + plan.span.width;
          return (
            <button type="button" className="extend" style={{ left: `calc(${reach * 100}% - 4px)` }} aria-label={`${task.key} is late. Drag to set a new due date, or click for one more week`}
              title="Late · drag to set a new due date, or click for one more week" onPointerDown={extendBegin} onPointerMove={move} onPointerUp={extendEnd}
              onPointerCancel={() => { grab.current = null; setDraft(null); }} onClick={(e) => e.stopPropagation()}>
              <span aria-hidden>⇥</span>
            </button>
          );
        })()}
        {!actual && !plan && (
          <span className={`mark ${task.statusCategory === 'inprogress' ? 'inprog' : 'todo'}`} style={{ left: `calc(${todayX * 100}% - 11px)` }} aria-hidden />
        )}
        {(task.milestones ?? []).map((m) => <MilestoneMark key={m.key} m={m} range={range} today={today} onOpen={() => onSelect(task)} />)}
        {(draft || (!inside && !doneBar)) && !stretchSpan && (
          <span className={['after', draft && 'live', late && !draft && 'late', !draft && !late && tail && 'quiet'].filter(Boolean).join(' ')} style={{ left: tail ? `calc(${(tail.span.left + tail.span.width) * 100}% + ${late && editable && plan && !draft ? 30 : 12}px)` : `calc(${todayX * 100}% + 14px)` }}>
            {draft ? `${lockStart ? 'Due ' : fmtDay(parseDay(draft.start)) + ' – '}${fmtDay(parseDay(draft.end))}${(() => { const to = statusFor(draft.start, draft.end, today); return to !== task.statusCategory ? ` · ${to === 'done' ? 'done' : to === 'todo' ? 'not started' : 'in progress'}` : ''; })()}` : label}
            {!draft && !plan && editable && <em> · drag to plan</em>}
          </span>
        )}
      </div>
    </>
  );
}

const COLUMNS: { key: StatusCategory; label: string }[] = [
  { key: 'todo', label: 'Not started' },
  { key: 'inprogress', label: 'In progress' },
  { key: 'done', label: 'Done' },
];

function Kanban({ tasks, themes, onSelect }: { tasks: Task[]; themes: Theme[]; onSelect: (t: Task) => void }) {
  const themeName = (id: string) => themes.find((th) => th.id === id)?.name ?? 'General';
  return (
    <>
      <section className="intro">
        <h2>Board</h2>
        <Counts tasks={tasks} />
      </section>
      <section className="board" aria-label="Board">
        {COLUMNS.map((c) => {
          const col = tasks.filter((t) => t.statusCategory === c.key);
          return (
            <div key={c.key} className="col">
              <div className="hd">{c.label} · {col.length}</div>
              {col.map((t) => (
                <button key={t.key} className="card" data-key={t.key} onClick={() => onSelect(t)}>
                  <span className="p">{themeName(t.theme)}</span>
                  <span className="t">{t.title}</span>
                  <small>
                    {[t.key, firstName(t.owner), t.statusCategory === 'done' ? `done ${fmtDay(parseDay(t.end))}` : t.scheduled ? `due ${fmtDay(parseDay(t.end))}` : '']
                      .filter(Boolean).join(' · ')}
                    <Unread n={t.unread} />
                  </small>
                </button>
              ))}
            </div>
          );
        })}
      </section>
    </>
  );
}

const PRIORITIES: { v: CreateRequest['priority']; label: string }[] = [
  { v: '', label: 'Not set' }, { v: 'P1', label: 'P1 · urgent' }, { v: 'P2', label: 'P2 · high' }, { v: 'P3', label: 'P3 · normal' }, { v: 'P4', label: 'P4 · low' },
];

function NewTicket({ themes, epics, people, canPlan, onCreate, onClose }: { themes: Theme[]; epics: Task[]; people: Board['people']; canPlan: Board['canPlan']; onCreate: (r: CreateRequest) => Promise<void>; onClose: () => void }) {
  const copy = useCopy(); const themed = themes.some((t) => t.id);
  const [form, setForm] = useState<CreateRequest>({ title: '', description: '', theme: themes[0]?.id ?? '', epic: '', priority: '', owner: '', start: '', end: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = <K extends keyof CreateRequest>(k: K) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value as CreateRequest[K] }));
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.title.trim()) return setError('Give it a title.');
    if (form.start && !form.end) return setError('A start date needs an end date.');
    if (form.start && form.end && form.end < form.start) return setError('The end date is before the start.');
    setBusy(true);
    setError('');
    try {
      await onCreate({ ...form, title: form.title.trim(), start: canPlan.start ? form.start : '' });
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <>
      <div className="scrim" onClick={busy ? undefined : onClose} aria-hidden />
      <aside className="detail" role="dialog" aria-label="New ticket">
        <button className="close" onClick={onClose} aria-label="Close" disabled={busy}>×</button>
        <div className="head">
          <div className="eyebrow"><span className="key">New ticket</span></div>
          <h2>{copy.newHeading}</h2>
          <p className="foot">{copy.newBlurb}</p>
        </div>
        <form className="new-form body" onSubmit={submit}>
          <label>Title<input value={form.title} onChange={set('title')} maxLength={250} autoFocus required placeholder="What needs doing, in one line" /></label>
          <label>Details<textarea value={form.description} onChange={set('description')} rows={4} placeholder={copy.detailsHint} /></label>
          {epics.length > 0 ? <label>Project
            <select value={form.epic} onChange={set('epic')}>
              <option value="">No project</option>
              {epics.filter((e) => e.statusCategory !== 'done').map((e) => <option key={e.key} value={e.key}>{e.title}</option>)}
            </select>
          </label> : themed && <label>Theme
            <select value={form.theme} onChange={set('theme')}>
              {themes.filter((t) => t.id).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>}
          <div className="two">
            <label>Priority
              <select value={form.priority} onChange={set('priority')}>{PRIORITIES.map((p) => <option key={p.v} value={p.v}>{p.label}</option>)}</select>
            </label>
            <label>Owner
              <select value={form.owner} onChange={set('owner')}>
                <option value="">Unassigned</option>
                {people.map((p) => <option key={p.name} value={p.name}>{p.display}</option>)}
              </select>
            </label>
          </div>
          <div className="two">
            {canPlan.start && <label>Start<input type="date" value={form.start} onChange={set('start')} /></label>}
            <label>Due<input type="date" value={form.end} onChange={set('end')} min={form.start || undefined} /></label>
          </div>
          {error && <p className="fix" role="alert">{error}</p>}
          <div className="actions">
            <button type="button" onClick={onClose} disabled={busy}>Cancel</button>
            <button type="submit" className="primary" disabled={busy}>{busy ? 'Creating in Jira…' : 'Create ticket'}</button>
          </div>
        </form>
      </aside>
    </>
  );
}

/** A new project: files a Jira epic on the Feature Req board, which becomes its own group. */
function NewProject({ canPlan, onCreate, onClose }: { canPlan: Board['canPlan']; onCreate: (r: ProjectRequest) => Promise<void>; onClose: () => void }) {
  const [form, setForm] = useState<ProjectRequest>({ title: '', description: '', start: '', end: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = <K extends keyof ProjectRequest>(k: K) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.title.trim()) return setError('Give it a name.');
    if (form.start && !form.end) return setError('A start date needs an end date.');
    if (form.start && form.end && form.end < form.start) return setError('The end date is before the start.');
    setBusy(true);
    setError('');
    try {
      await onCreate({ ...form, title: form.title.trim(), start: canPlan.start ? form.start : '' });
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <>
      <div className="scrim" onClick={busy ? undefined : onClose} aria-hidden />
      <aside className="detail" role="dialog" aria-label="New project">
        <button className="close" onClick={onClose} aria-label="Close" disabled={busy}>×</button>
        <div className="head">
          <div className="eyebrow"><span className="key">New project</span></div>
          <h2>Start a Legal project</h2>
          <p className="foot">Creates a Jira epic on the Feature Req board. It shows here as its own project; put tickets in it from New ticket, or drag them onto it.</p>
        </div>
        <form className="new-form body" onSubmit={submit}>
          <label>Name<input value={form.title} onChange={set('title')} maxLength={240} autoFocus required placeholder="One owned piece of work with an end date" /></label>
          <label>Details<textarea value={form.description} onChange={set('description')} rows={4} placeholder="The goal, who it's for, and the milestones you expect" /></label>
          <div className="two">
            {canPlan.start && <label>Target start<input type="date" value={form.start} onChange={set('start')} /></label>}
            <label>Target end<input type="date" value={form.end} onChange={set('end')} min={form.start || undefined} /></label>
          </div>
          {error && <p className="fix" role="alert">{error}</p>}
          <div className="actions">
            <button type="button" onClick={onClose} disabled={busy}>Cancel</button>
            <button type="submit" className="primary" disabled={busy}>{busy ? 'Creating in Jira…' : 'Create project'}</button>
          </div>
        </form>
      </aside>
    </>
  );
}

const STATUS: { v: StatusCategory; label: string }[] = [
  { v: 'todo', label: 'Not started' }, { v: 'inprogress', label: 'In progress' }, { v: 'done', label: 'Done' },
];

type Tab = 'overview' | 'requirements' | 'files' | 'comments' | 'sessions';
const TABS: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'Overview' }, { id: 'requirements', label: 'Requirements' }, { id: 'files', label: 'Files' }, { id: 'comments', label: 'Comments' }, { id: 'sessions', label: 'Sessions' },
];
const tabMemory = new Map<string, Tab>(); // last tab per ticket, for this page load

function Detail({ task, themes, epics, onMoveEpic, canPlan, people: boardPeople, onPlan, onMove, onUpdate, onOpenChild, onRemove, onRead, onChanged, deleting, onClose }: { task: Task; themes: Theme[]; epics: Task[]; onMoveEpic: OnMoveEpic; canPlan: CanPlan; people: Person[]; onPlan: OnPlan; onMove: OnMove; onUpdate: OnUpdate; onOpenChild: (c: Child) => void; onRemove: (t: Task) => void; onRead: (t: Task, through: string) => void; onChanged: () => void; deleting: boolean; onClose: () => void }) {
  const host = React.useContext(HostCtx);
  const copy = useCopy(); const themed = themes.some((th) => th.id);
  const confirmDelete = () => {
    const n = task.children ? ` and its ${task.children} sub-task${task.children === 1 ? '' : 's'}` : '';
    if (window.confirm(`Delete ${task.key}${n} from Jira?\n\n“${task.title}”\n\nThis removes the ticket, its files and comments from Jira. It can't be undone.`)) onRemove(task);
  };
  const editable = canPlan.end && task.statusCategory !== 'done';
  const [tab, setTabState] = useState<Tab>(() => tabMemory.get(task.key) ?? 'overview');
  const setTab = (t: Tab) => { tabMemory.set(task.key, t); setTabState(t); };
  const [start, setStart] = useState(task.planStart || task.actualStart || '');
  const [end, setEnd] = useState(task.planEnd);
  const [people, setPeople] = useState<Person[]>(boardPeople);
  const [me, setMe] = useState('');
  useEffect(() => { fetchMe().then(setMe).catch(() => undefined); }, []);
  const kids = useChildren(task.key, onChanged);
  const [commentCount, setCommentCount] = useState<number | null>(null);
  useEffect(() => { setStart(task.planStart || task.actualStart || ''); setEnd(task.planEnd); }, [task.planStart, task.planEnd, task.actualStart]);
  useEffect(() => { fetchPeople().then(setPeople).catch(() => undefined); }, []);
  useEffect(() => { fetchComments(task.key).then((c) => setCommentCount(c.length)).catch(() => undefined); }, [task.key]);
  const commit = () => {
    if (!end) return;
    const s = canPlan.start && start ? start : (task.planStart || task.actualStart || (end < iso(todayUTC()) ? end : iso(todayUTC())));
    if (end !== task.planEnd || (canPlan.start && s !== task.planStart)) onPlan(task, s > end ? end : s, end);
  };
  const stateLabel = STATUS.find((x) => x.v === task.statusCategory)?.label ?? task.status;
  const startWork = () => onUpdate(task, { status: 'inprogress', ...(end ? { end, ...(canPlan.start && start ? { start } : null) } : null) });
  // Done today: the bar snaps to the now line and any planned tail is dropped; the old due date stays in Jira's history.
  const markDone = () => {
    const t0 = iso(todayUTC()); const s0 = task.planStart || task.actualStart || t0;
    onUpdate(task, { status: 'done', start: canPlan.start ? (s0 > t0 ? t0 : s0) : undefined, end: t0, plannedEnd: task.planEnd || undefined });
  };
  // Back to To Do keeps the plan; it only clears the work-began date Jira derives from the transition.
  const backToTodo = () => onUpdate(task, { status: 'todo', ...(task.planEnd ? { end: task.planEnd, ...(canPlan.start && task.planStart ? { start: task.planStart } : null) } : null) });
  // Reopen from the panel: in progress again, with a week to finish unless the plan already ran past today.
  const reopen = () => {
    const t0 = iso(todayUTC());
    const e = task.planEnd && task.planEnd > t0 ? task.planEnd : iso(addDays(todayUTC(), 7));
    onUpdate(task, { status: 'inprogress', end: e, ...(canPlan.start ? { start: task.planStart || task.actualStart || t0 } : null) });
  };
  const daysEarly = task.planEnd && task.planEnd > iso(todayUTC()) ? Math.round((parseDay(task.planEnd) - todayUTC()) / 86_400_000) : 0;
  const d = kids.data;
  const mySessions = useSessions().byKey[task.key] ?? [];
  const count = (n: number | null | undefined) => (n == null ? '' : ` · ${n}`);
  const tabLabel = (t: Tab): React.ReactNode => {
    if (t === 'requirements') return d ? `Requirements · ${d.met}/${d.total}` : 'Requirements';
    if (t === 'files') return `Files${count(d?.files.length)}`;
    if (t === 'comments') return <>Comments{count(commentCount)}<Unread n={task.unread} /></>;
    if (t === 'sessions') return `Sessions${count(mySessions.length)}`;
    return 'Overview';
  };
  const onTabKey = (e: React.KeyboardEvent) => {
    const i = TABS.findIndex((t) => t.id === tab);
    if (e.key === 'ArrowRight') setTab(TABS[(i + 1) % TABS.length].id);
    if (e.key === 'ArrowLeft') setTab(TABS[(i + TABS.length - 1) % TABS.length].id);
  };

  return (
    <>
      <div className="scrim" onClick={onClose} aria-hidden />
      <aside className="detail" role="dialog" aria-label={task.key}>
        <button className="close" onClick={onClose} aria-label="Close">×</button>
        <div className="head">
          <div className="eyebrow">
            <span className="key">{task.key}</span>
            <span className={`pill ${stateOf(task)}`}>{stateLabel}</span>
            <button className="delete-btn" onClick={confirmDelete} disabled={deleting} aria-label={`Delete ${task.key} from Jira`}>
              {deleting ? 'Deleting…' : 'Delete'}
            </button>
          </div>
          <h2>{task.title}</h2>
          <div className="tabs-bar" role="tablist" aria-label="Ticket sections" onKeyDown={onTabKey}>
            {TABS.map((t) => (
              <button key={t.id} role="tab" aria-selected={tab === t.id} tabIndex={tab === t.id ? 0 : -1} onClick={() => setTab(t.id)}>
                {tabLabel(t.id)}
                {t.id === 'requirements' && d && d.total > 0 && d.met === d.total && <span className="tick" aria-label="all met">✓</span>}
              </button>
            ))}
          </div>
        </div>

        {tab === 'overview' && (
          <div className="body" role="tabpanel">
            <section className="sec">
              <h3>Work</h3>
              <div className="work">
                <label>Status
                  <select className="inline" value={task.statusCategory} aria-label="Status" onChange={(e) => {
                    const to = e.target.value as StatusCategory;
                    if (to === 'done') markDone(); else onUpdate(task, { status: to });
                  }}>
                    {STATUS.map((x) => <option key={x.v} value={x.v}>{x.label}</option>)}
                  </select>
                </label>
                <label>Owner
                  <PersonPicker value={task.owner} people={people === boardPeople ? [] : people} suggested={boardPeople} me={me} ariaLabel="Owner" onPick={(p) => onUpdate(task, { owner: p?.name ?? '', ownerDisplay: p?.display ?? '' })} />
                </label>
              </div>
              {editable ? (
                <div className="dates">
                  <label>{canPlan.start ? 'Start' : 'Started'}
                    <input type="date" value={start} onChange={(e) => setStart(e.target.value)} onBlur={commit} disabled={!canPlan.start} max={end || undefined} />
                  </label>
                  <label>Due
                    <input type="date" value={end} onChange={(e) => setEnd(e.target.value)} onBlur={commit} min={canPlan.start && start ? start : undefined} />
                  </label>
                </div>
              ) : (
                <dl>
                  <dt>Planned</dt>
                  <dd>{task.planEnd ? <>{task.planStart ? `${fmtDay(parseDay(task.planStart))} – ` : 'due '}{fmtDay(parseDay(task.planEnd))}</> : 'Not planned'}</dd>
                </dl>
              )}
              {task.statusCategory === 'todo' && (
                <button className="primary wide" onClick={startWork}>
                  Start work{task.owner ? '' : ' (unassigned)'}{end ? ` · due ${fmtDay(parseDay(end))}` : ''}
                </button>
              )}
              {task.statusCategory === 'inprogress' && (
                <div className="state-actions">
                  <button className="primary wide done" onClick={markDone}>
                    <Icon name="check" size={16} /> Mark done{daysEarly > 0 ? ` · ${daysEarly} day${daysEarly === 1 ? '' : 's'} early` : ''}
                  </button>
                  <button className="primary wide todo" onClick={backToTodo} title="Puts the ticket back to To Do in Jira; its planned dates are kept">
                    Back to not started
                  </button>
                </div>
              )}
              {task.statusCategory === 'done' && (
                <button className="primary wide" onClick={reopen} title="Back to In Progress in Jira, due a week from today">
                  Reopen
                </button>
              )}
              <dl style={{ marginTop: 10 }}>
                <dt>Worked</dt>
                <dd>{task.actualStart ? <>{fmtDay(parseDay(task.actualStart))} – {task.actualEnd ? fmtDay(parseDay(task.actualEnd)) : 'today'} <small>· from Jira status history</small></> : 'Not started'}</dd>
              </dl>
            </section>

            <section className="sec">
              <h3>{copy.waitingOn}</h3>
              {!d && <p className="foot">Loading from Jira…</p>}
              {d && d.total === 0 && <p className="foot">No requirements yet. <button className="link" onClick={() => setTab('requirements')}>Add what this task is waiting on</button></p>}
              {d && d.total > 0 && (
                <div className="req-summary">
                  <div className="meter" aria-hidden><span style={{ width: `${(d.met / d.total) * 100}%` }} /></div>
                  <p>
                    <b>{d.met} of {d.total}</b> requirement{d.total === 1 ? '' : 's'} met
                    {d.met === d.total ? <span className="pill done" style={{ marginLeft: 8 }}>All met</span> : null}
                    {' · '}<button className="link" onClick={() => setTab('requirements')}>See the list</button>
                  </p>
                </div>
              )}
            </section>

            <section className="sec">
              <h3>Details</h3>
              <dl>
                {(epics.length > 0 || task.epic) && !task.isEpic && <><dt>Project</dt>
                <dd>
                  <select className="inline" value={task.epic} onChange={(e) => onMoveEpic(task, { epic: e.target.value })} aria-label="Move to project">
                    <option value="">Not in a project</option>
                    {epics.map((ep) => <option key={ep.key} value={ep.key}>{ep.title} · {ep.key}</option>)}
                  </select>
                </dd></>}
                {themed && <><dt>Theme</dt>
                <dd>
                  <select className="inline" value={task.theme} onChange={(e) => onMove(task, { theme: e.target.value })} aria-label="Move to theme">
                    {themes.filter((th) => th.id).map((th) => <option key={th.id} value={th.id}>{th.name}</option>)}
                  </select>
                </dd></>}
                <dt>Priority</dt><dd>{task.priority ? <>{task.priority} <small>· Jira: {task.jiraPriority}</small></> : 'Not set'}</dd>
                <dt>Requested by</dt><dd>{task.requester || '—'}</dd>
                <dt>Jira status</dt><dd>{task.status}</dd>
              </dl>
            </section>
            {task.missing?.length ? (
              <p className="fix">To place this properly on the timeline, set in Jira: <b>{task.missing.join(', ')}</b>.</p>
            ) : null}
            {host.onOpen && <button type="button" className="map-open" onClick={() => host.onOpen!(task)} title="Double-click a ticket to go straight there">Open its sub-task map →</button>}
            <a className="jira" href={task.url} target="_blank" rel="noreferrer">Open in Jira ↗</a>
          </div>
        )}

        {tab === 'requirements' && (
          <div className="body" role="tabpanel">
            <Requirements task={task} kids={kids} suggested={boardPeople} onOpen={onOpenChild} />
          </div>
        )}

        {tab === 'files' && (
          <div className="body" role="tabpanel">
            <Files task={task} kids={kids} />
          </div>
        )}

        {tab === 'comments' && (
          <div className="body" role="tabpanel">
            <Comments key={task.key} taskKey={task.key} onCount={setCommentCount} onRead={(through) => onRead(task, through)} />
          </div>
        )}

        {tab === 'sessions' && (
          <div className="body" role="tabpanel">
            <Sessions task={task} subtasks={kids.data?.children ?? []} />
          </div>
        )}
      </aside>
    </>
  );
}

const COMMENT_POLL_MS = 30_000;

/** The newest comment's time, or now for an empty thread, as the "read through" mark. */
function newest(list: Comment[]): string {
  let max = '';
  for (const c of list) if (c.created > max) max = c.created;
  return max || new Date().toISOString();
}

function when(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return sameDay ? `Today ${time}` : `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })} ${time}`;
}

/**
 * Who said it. Every comment from the Gantt reaches Jira under the token's account, so the thread
 * would show "Lannon Khau" on words Christen said. Clicking the name or its bubble opens
 * this: the team first, then anyone in the company by name. Picking someone stores them
 * on the Jira comment (a property beside it; the text is never changed) for everyone.
 */
function SpeakerPicker({ value, team, me, onPick, onClose }: { value: Speaker | null; team: Person[]; me: string; onPick: (p: Person | null) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [found, setFound] = useState<Person[] | null>(null);
  const [hi, setHi] = useState(0);
  const boxRef = React.useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDoc = (e: MouseEvent) => { if (!boxRef.current?.contains(e.target as Node)) onClose(); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); onClose(); } };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey, true);
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey, true); };
  }, [onClose]);
  // Anyone in Jira, once two letters are typed: for someone who isn't on the team yet.
  useEffect(() => {
    const t = q.trim();
    setFound(null); // the last query's people are gone the moment the query changes
    if (t.length < 2) return;
    let alive = true;
    const id = window.setTimeout(() => { searchPeople(t).then((p) => alive && setFound(p)).catch(() => alive && setFound([])); }, 200);
    return () => { alive = false; window.clearTimeout(id); };
  }, [q]);
  const norm = (x: string) => x.toLowerCase();
  const onTeam = q.trim() ? team.filter((p) => norm(p.display).includes(norm(q)) || norm(p.name).includes(norm(q))) : team;
  const teamNames = new Set(team.map((p) => p.name));
  const others = (found ?? []).filter((p) => !teamNames.has(p.name));
  const list = [...onTeam.slice(0, q.trim() ? 6 : 12), ...others.slice(0, 6)];
  const pick = (p: Person | null) => { onPick(p); onClose(); };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(h + 1, list.length - 1)); }
    if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
    if (e.key === 'Enter') { e.preventDefault(); if (list[hi]) pick(list[hi]); }
  };
  const row = (p: Person, i: number) => (
    <li key={p.name} role="option" aria-selected={p.name === value?.name} className={i === hi ? 'hi' : ''} onMouseEnter={() => setHi(i)} onMouseDown={(e) => { e.preventDefault(); pick(p); }}>
      <span className="who">{initials(p.display)}</span>{p.display}{p.name === me ? <small> · me</small> : null}
    </li>
  );
  return (
    <div className="pop speaker-pop" ref={boxRef} role="listbox" aria-label="Who said this">
      <p className="speaker-why">Who said this? Comments from the Gantt post to Jira under one account; pick the person whose words they are.</p>
      <input autoFocus value={q} onChange={(e) => { setQ(e.target.value); setHi(0); }} onKeyDown={onKey} placeholder="Type a name… anyone at Hadrian" aria-label="Search people" />
      {onTeam.length > 0 && <><div className="grp-label">Team</div><ul>{onTeam.slice(0, q.trim() ? 6 : 12).map((p, i) => row(p, i))}</ul></>}
      {q.trim().length >= 2 && (
        <>
          <div className="grp-label">Everyone else at Hadrian</div>
          <ul>
            {found === null && <li className="empty">Searching Jira…</li>}
            {found !== null && others.length === 0 && <li className="empty">No one else matches “{q.trim()}”</li>}
            {others.slice(0, 6).map((p, i) => row(p, onTeam.slice(0, 6).length + i))}
          </ul>
        </>
      )}
      {q.trim().length < 2 && <p className="speaker-new">Someone new? Type two letters of their name to find anyone at Hadrian. Admins on the Gantt can add them here; they don't need to be on the team.</p>}
      {value && <button type="button" className="unassign" onMouseDown={(e) => { e.preventDefault(); pick(null); }} onClick={() => pick(null)}>Back to the account that posted it</button>}
    </div>
  );
}

/** The reactions on offer, in picker order, each with the word a screen reader and a hover say. */
const EMOJI: { emoji: string; label: string }[] = [
  { emoji: '👍', label: 'Like' }, { emoji: '👀', label: 'Looking' }, { emoji: '✅', label: 'Done' }, { emoji: '🎉', label: 'Celebrate' },
  { emoji: '❤️', label: 'Love' }, { emoji: '🙏', label: 'Thanks' }, { emoji: '😂', label: 'Funny' }, { emoji: '🤔', label: 'Thinking' },
  { emoji: '👏', label: 'Nice work' }, { emoji: '🔥', label: 'Great' }, { emoji: '⚠️', label: 'Heads up' }, { emoji: '❓', label: 'Question' },
];
const emojiLabel = (e: string) => EMOJI.find((x) => x.emoji === e)?.label ?? e;

/** Who reacted, for the hover: "Lannon Khau and Christoph Bathon reacted with Like". */
function reactedBy(r: Reaction, me: string): string {
  const names = r.by.map((b) => (b.name === me ? 'You' : b.display));
  const list = names.length <= 2 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return `${list} reacted with ${emojiLabel(r.emoji)}`;
}

/**
 * Emoji reactions under a comment, like Slack's: a chip per emoji with how many
 * chose it, highlighted when one of them is you; click a chip to add or take back
 * yours. The smiley opens the full set. Saved on the Jira comment, so everyone sees them.
 */
function Reactions({ c, me, meDisplay, onReact }: { c: Comment; me: string; meDisplay: string; onReact: (emoji: string) => void }) {
  const [open, setOpen] = useState(false);
  const boxRef = React.useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => { if (!boxRef.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); setOpen(false); } };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey, true);
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey, true); };
  }, [open]);
  const mine = (r: Reaction) => r.by.some((b) => b.name === me);
  const list = c.reactions ?? [];
  return (
    <div className={`reactions${list.length ? ' has' : ''}`} ref={boxRef}>
      {list.map((r) => (
        <button key={r.emoji} type="button" className={`reaction${mine(r) ? ' mine' : ''}`} onClick={() => onReact(r.emoji)}
          title={reactedBy(r, me)} aria-label={`${emojiLabel(r.emoji)}, ${r.by.length}. ${reactedBy(r, me)}. ${mine(r) ? 'Click to remove yours' : 'Click to add yours'}`} aria-pressed={mine(r)}>
          <span className="e" aria-hidden>{r.emoji}</span><span className="n">{r.by.length}</span>
        </button>
      ))}
      <button type="button" className="react-add" onClick={() => setOpen((o) => !o)} title="Add a reaction" aria-label="Add a reaction" aria-expanded={open}>
        <span aria-hidden>☺</span><span className="plus" aria-hidden>+</span>
      </button>
      {open && (
        <div className="react-pop" role="menu" aria-label={`React as ${meDisplay || 'you'}`}>
          {EMOJI.map((o) => {
            const on = list.some((r) => r.emoji === o.emoji && mine(r));
            return (
              <button key={o.emoji} type="button" role="menuitemcheckbox" aria-checked={on} className={on ? 'on' : ''} title={o.label} aria-label={o.label}
                onClick={() => { onReact(o.emoji); setOpen(false); }}>{o.emoji}</button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** The ticket's Jira comment thread, live: reads from Jira, writes back to it. */
function Comments({ taskKey, onCount, onRead }: { taskKey: string; onCount?: (n: number) => void; onRead?: (through: string) => void }) {
  const [list, setList] = useState<Comment[] | null>(null);
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const endRef = React.useRef<HTMLDivElement>(null);
  const [team, setTeam] = useState<Person[]>([]);
  const [me, setMe] = useState('');
  const [picking, setPicking] = useState<string | null>(null); // comment id whose speaker is being chosen, or 'new'
  const [as, setAs] = useState<Speaker | null>(null); // who the next comment is from, when not the posting account
  useEffect(() => { fetchPeople().then(setTeam).catch(() => undefined); fetchMe().then(setMe).catch(() => undefined); }, []);
  const meDisplay = team.find((p) => p.name === me)?.display ?? me;
  const toggleReaction = async (c: Comment, emoji: string) => {
    const prev = list;
    // Show it at once; Jira's answer replaces it.
    setList((l) => l && l.map((x) => {
      if (x.id !== c.id) return x;
      const rs = (x.reactions ?? []).map((r) => ({ ...r, by: [...r.by] }));
      const r = rs.find((y) => y.emoji === emoji);
      if (!r) rs.push({ emoji, by: [{ name: me, display: meDisplay }] });
      else if (r.by.some((b) => b.name === me)) r.by = r.by.filter((b) => b.name !== me);
      else r.by.push({ name: me, display: meDisplay });
      return { ...x, reactions: rs.filter((y) => y.by.length).sort((a, b) => EMOJI.findIndex((e) => e.emoji === a.emoji) - EMOJI.findIndex((e) => e.emoji === b.emoji)) };
    }));
    try {
      const fresh = await react(taskKey, c.id, emoji);
      setList((l) => l && l.map((x) => (x.id === c.id ? fresh : x)));
    } catch (err) { setList(prev); setError(`Couldn't save the reaction: ${(err as Error).message}`); }
  };
  const choose = async (c: Comment, p: Person | null) => {
    const prev = list;
    // Show it at once; Jira's answer replaces it.
    setList((l) => l && l.map((x) => (x.id === c.id ? (p ? { ...x, author: p.display, postedBy: x.postedBy ?? x.author, speaker: { name: p.name, display: p.display } } : { ...x, author: x.postedBy ?? x.author, postedBy: undefined, speaker: undefined }) : x)));
    try {
      const fresh = await setSpeaker(taskKey, c.id, p && { name: p.name, display: p.display });
      setList((l) => l && l.map((x) => (x.id === c.id ? fresh : x)));
      setError('');
    } catch (err) { setList(prev); setError(`Couldn't change who said it: ${(err as Error).message}`); }
  };


  useEffect(() => {
    let alive = true;
    const load = () =>
      fetchComments(taskKey)
        .then((c) => {
          if (!alive) return;
          setList(c); setError(''); onCount?.(c.length);
          onRead?.(newest(c)); // seen: everything on screen, through the newest comment's time
        })
        .catch((e: Error) => alive && setError(e.message));
    load();
    const id = window.setInterval(load, COMMENT_POLL_MS);
    return () => { alive = false; window.clearInterval(id); };
  }, [taskKey]);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true);
    try {
      const c = await addComment(taskKey, text.trim(), as);
      setList((l) => { const next = [...(l ?? []), c]; onCount?.(next.length); onRead?.(newest(next)); return next; });
      setText('');
      // Posted, but the name didn't stick: say so, so it can be fixed from the comment's name.
      setError(as && !c.speaker ? `Posted, but not as ${as.display}: click the name on the comment to set who said it.` : '');
      requestAnimationFrame(() => endRef.current?.scrollIntoView({ block: 'nearest' }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const onKey = (e: React.KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') send(e);
  };

  return (
    <section className="sec comments">
      <h3>Comments{list ? ` · ${list.length}` : ''} <small>synced with Jira</small></h3>
      {list === null && !error && <p className="foot">Loading from Jira…</p>}
      {list?.length === 0 && <p className="foot">No comments yet. Anything you write here goes on the Jira ticket.</p>}
      <ol className="thread">
        {list?.map((c) => (
          <li key={c.id}>
            <button type="button" className={`who speaker${c.postedBy ? ' set' : ''}`} onClick={() => setPicking(picking === c.id ? null : c.id)}
              title={c.postedBy ? `${c.author} · posted from ${c.postedBy}'s account. Click to change who said it.` : 'Click to change who said it'} aria-label={`Who said this: ${c.author}. Change`}>
              {initials(c.author)}
            </button>
            <div className="msg">
              <div className="meta">
                <button type="button" className="author" onClick={() => setPicking(picking === c.id ? null : c.id)} title="Click to change who said it">{c.author}<span className="caret" aria-hidden>▾</span></button>
                <span>{when(c.created)}{c.edited ? ' · edited' : ''}</span>
                {c.postedBy && <small className="posted-by">posted by {c.postedBy}</small>}
              </div>
              {picking === c.id && (
                <SpeakerPicker value={c.speaker ?? null} team={team} me={me} onPick={(p) => void choose(c, p)} onClose={() => setPicking(null)} />
              )}
              <div className="rich" dangerouslySetInnerHTML={{ __html: sanitize(c.html) }} />
              <Reactions c={c} me={me} meDisplay={meDisplay} onReact={(e) => void toggleReaction(c, e)} />
            </div>
          </li>
        ))}
        <div ref={endRef} />
      </ol>
      <form className="reply" onSubmit={send}>
        <textarea value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey} rows={3} placeholder="Add a comment… it posts to Jira" disabled={busy} />
        {error && <p className="fix" role="alert">{error}</p>}
        <div className="actions">
          <div className="as">
            <button type="button" className="as-chip" onClick={() => setPicking(picking === 'new' ? null : 'new')} title="Whose words is this comment? Pick someone if it isn't yours">
              From <b>{as ? as.display : 'me'}</b><span className="caret" aria-hidden>▾</span>
            </button>
            {picking === 'new' && <SpeakerPicker value={as} team={team} me={me} onPick={(p) => setAs(p && { name: p.name, display: p.display })} onClose={() => setPicking(null)} />}
            <small>⌘↵ to post</small>
          </div>
          <button type="submit" className="primary" disabled={busy || !text.trim()}>{busy ? 'Posting…' : as ? `Comment as ${as.display.split(' ')[0]}` : 'Comment'}</button>
        </div>
      </form>
    </section>
  );
}

/**
 * Who owns it: a search box over everyone assignable, with the people already on
 * the board first and "me" pinned to the top. Shows the current owner as a chip.
 */
function PersonPicker({ value, people, suggested, me, onPick, compact, ariaLabel }: {
  value: string; people: Person[]; suggested: Person[]; me: string; onPick: (p: Person | null) => void; compact?: boolean; ariaLabel: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [hi, setHi] = useState(0);
  const boxRef = React.useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => { if (!boxRef.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); setOpen(false); } };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey, true);
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey, true); };
  }, [open]);
  const norm = (s: string) => s.toLowerCase();
  const mePerson = people.find((p) => p.name === me);
  const team = people.length ? people : suggested; // the team list, falling back to names seen on the board while it loads
  const pool = q.trim()
    ? team.filter((p) => norm(p.display).includes(norm(q)) || norm(p.name).includes(norm(q)))
    : [...(mePerson ? [mePerson] : []), ...team.filter((p) => p.name !== me)];
  const seen = new Set<string>();
  const list = pool.filter((p) => !seen.has(p.name) && seen.add(p.name)).slice(0, q.trim() ? 8 : 12);
  const pick = (p: Person | null) => { onPick(p); setOpen(false); setQ(''); };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(h + 1, list.length - 1)); }
    if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
    if (e.key === 'Enter') { e.preventDefault(); if (list[hi]) pick(list[hi]); }
    if (e.key === 'Escape') setOpen(false);
  };
  return (
    <div className={`person${compact ? ' compact' : ''}`} ref={boxRef}>
      <button type="button" className={`chip${value ? '' : ' none'}`} onClick={() => { setOpen((o) => !o); setHi(0); }} aria-label={ariaLabel} aria-expanded={open} title={value || 'Unassigned'}>
        {compact ? (value ? initials(value) : '+') : <><span className="who">{value ? initials(value) : '–'}</span>{value || 'Unassigned'}<span className="caret">▾</span></>}
      </button>
      {open && (
        <div className="pop" role="listbox">
          <input autoFocus value={q} onChange={(e) => { setQ(e.target.value); setHi(0); }} onKeyDown={onKey} placeholder="Type a name…" aria-label="Search people" />
          {!q && <div className="grp-label">EntApps team{people.length === 0 ? ' · loading' : ''}</div>}
          <ul>
            {list.map((p, i) => (
              <li key={p.name} role="option" aria-selected={p.display === value} className={i === hi ? 'hi' : ''} onMouseEnter={() => setHi(i)} onMouseDown={(e) => { e.preventDefault(); pick(p); }}>
                <span className="who">{initials(p.display)}</span>{p.display}{p.name === me ? <small> · me</small> : null}
              </li>
            ))}
            {q && list.length === 0 && <li className="empty">No one matches “{q}”</li>}
          </ul>
          {value && <button type="button" className="unassign" onMouseDown={(e) => { e.preventDefault(); pick(null); }}>Unassign</button>}
        </div>
      )}
    </div>
  );
}

const fmtSize = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);

/**
 * Sub-tasks and files, straight from Jira, shared by the Requirements and
 * Files tabs so one load serves both. Requirements (sub-tasks labelled
 * `requirement`) are what Legal must provide before the ticket can land; the
 * rest are build steps.
 */
/** onChanged is called after any edit that can move a diamond on the parent's row: a date, a
 *  done/undone, a rename or a delete of a sub-task. The board reloads so the row agrees. */
function useChildren(taskKey: string, onChanged?: () => void) {
  const [data, setData] = useState<DetailData | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const load = React.useCallback(() => fetchDetail(taskKey).then((d) => { setData(d); setError(''); }).catch((e: Error) => setError(e.message)), [taskKey]);
  useEffect(() => { setData(null); load(); }, [load]);
  const empty: DetailData = { children: [], files: [], met: 0, total: 0 };

  const add = async (title: string, requirement: boolean) => {
    setBusy('add');
    try {
      const c = await addChild(taskKey, title, requirement);
      // Jira has created it (we hold its key), so it's in the list from here on.
      // The re-read merges so a lagging search index can't drop it again.
      setData((d) => { const b = d ?? empty; return { ...b, children: [...b.children, c].sort((a, z) => Number(z.requirement) - Number(a.requirement)), total: b.total + (c.requirement ? 1 : 0) }; });
      void fetchDetail(taskKey).then((fresh) => setData((d) => {
        if (!d) return fresh;
        const missing = d.children.filter((x) => !fresh.children.some((y) => y.key === x.key));
        return missing.length ? { ...fresh, children: [...fresh.children, ...missing].sort((a, z) => Number(z.requirement) - Number(a.requirement)), total: fresh.total + missing.filter((x) => x.requirement).length, met: fresh.met + missing.filter((x) => x.requirement && x.statusCategory === 'done').length } : fresh;
      })).catch(() => undefined);
    } catch (err) { setError((err as Error).message); throw err; } finally { setBusy(null); }
  };
  const toggle = async (c: Child) => {
    const to: StatusCategory = c.statusCategory === 'done' ? 'todo' : 'done';
    const prev = data;
    setBusy(c.key);
    setData((d) => d && { ...d, children: d.children.map((x) => (x.key === c.key ? { ...x, statusCategory: to, status: to === 'done' ? 'Done' : 'To Do' } : x)), met: d.met + (c.requirement ? (to === 'done' ? 1 : -1) : 0) });
    try { await updateTask(c.key, { status: to }); if (c.date) onChanged?.(); } catch (err) { setData(prev); setError(`Couldn't update ${c.key}: ${(err as Error).message}`); } finally { setBusy(null); }
  };
  const flip = async (c: Child) => {
    const to = !c.requirement;
    const prev = data;
    setBusy(c.key);
    setData((d) => d && { ...d, children: d.children.map((x) => (x.key === c.key ? { ...x, requirement: to } : x)), total: d.total + (to ? 1 : -1), met: d.met + (c.statusCategory === 'done' ? (to ? 1 : -1) : 0) });
    try { await editChild(c.key, { requirement: to }); } catch (err) { setData(prev); setError((err as Error).message); } finally { setBusy(null); }
  };
  const rename = async (c: Child, title: string) => {
    const t = title.trim();
    if (!t || t === c.title) return;
    const prev = data;
    setData((d) => d && { ...d, children: d.children.map((x) => (x.key === c.key ? { ...x, title: t } : x)) });
    try { await editChild(c.key, { title: t }); if (c.date) onChanged?.(); } catch (err) { setData(prev); setError((err as Error).message); }
  };
  const reassign = async (c: Child, owner: string, display: string) => {
    const prev = data;
    setData((d) => d && { ...d, children: d.children.map((x) => (x.key === c.key ? { ...x, owner: display } : x)) });
    try { await editChild(c.key, { owner }); } catch (err) { setData(prev); setError((err as Error).message); }
  };
  // A date makes the sub-task a milestone on the parent's row; clearing it takes it off.
  const schedule = async (c: Child, date: string) => {
    if (date === c.date) return;
    const prev = data;
    setBusy(c.key);
    setData((d) => d && { ...d, children: d.children.map((x) => (x.key === c.key ? { ...x, date } : x)) });
    try { await editChild(c.key, { date }); onChanged?.(); } catch (err) { setData(prev); setError((err as Error).message); } finally { setBusy(null); }
  };
  const remove = async (c: Child) => {
    const prev = data;
    setData((d) => d && { ...d, children: d.children.filter((x) => x.key !== c.key), total: d.total - (c.requirement ? 1 : 0), met: d.met - (c.requirement && c.statusCategory === 'done' ? 1 : 0) });
    try { await deleteChild(c.key); if (c.date) onChanged?.(); } catch (err) { setData(prev); setError((err as Error).message); }
  };
  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy('upload');
    try {
      for (const f of Array.from(files)) {
        const rec = await uploadFile(taskKey, f);
        setData((d) => { const b = d ?? empty; return { ...b, files: [rec, ...b.files] }; });
      }
      setError('');
    } catch (err) { setError((err as Error).message); } finally { setBusy(null); }
  };
  return { data, error, busy, add, toggle, flip, rename, reassign, schedule, remove, upload, parentKey: taskKey, clearError: () => setError('') };
}
type Kids = ReturnType<typeof useChildren>;

/** The ⋯ menu on a row: opens on click, closes on outside click, Esc, or picking an item. */
function RowMenu({ label, items }: { label: string; items: { text: string; danger?: boolean; onPick: () => void }[] }) {
  const [open, setOpen] = useState(false);
  const ref = React.useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); setOpen(false); } };
    document.addEventListener('pointerdown', onDoc);
    document.addEventListener('keydown', onKey, true); // capture: runs before the panel's own Esc handler
    return () => { document.removeEventListener('pointerdown', onDoc); document.removeEventListener('keydown', onKey, true); };
  }, [open]);
  return (
    <div className={`menu${open ? ' open' : ''}`} ref={ref}>
      <button type="button" className="more" aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>⋯</button>
      {open && (
        <div role="menu">
          {items.map((it) => (
            <button key={it.text} type="button" role="menuitem" className={it.danger ? 'danger' : ''} onClick={() => { setOpen(false); it.onPick(); }}>{it.text}</button>
          ))}
        </div>
      )}
    </div>
  );
}

/** One requirement or sub-task row. Click the text to edit it in place. */
function ChildRow({ c, kids, people, suggested, me, onOpen }: { c: Child; kids: Kids; people: Person[]; suggested: Person[]; me: string; onOpen: (c: Child) => void }) {
  const [editing, setEditing] = useState(false);
  const meDisplay = people.find((p) => p.name === me)?.display ?? me;
  const [draft, setDraft] = useState(c.title);
  const save = () => { setEditing(false); void kids.rename(c, draft); };
  return (
    <li className={c.statusCategory === 'done' ? 'done' : ''}>
      <input type="checkbox" checked={c.statusCategory === 'done'} disabled={kids.busy === c.key} onChange={() => kids.toggle(c)} aria-label={`${c.title} done`} />
      {editing ? (
        <textarea className="edit" value={draft} autoFocus rows={2} onChange={(e) => setDraft(e.target.value)} onBlur={save}
          onFocus={(e) => e.currentTarget.select()}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); save(); } if (e.key === 'Escape') { setDraft(c.title); setEditing(false); } }} maxLength={250} aria-label="Edit name" />
      ) : (
        <button className="t" onClick={() => { setDraft(c.title); setEditing(true); }} title="Click to edit">{c.title}</button>
      )}
      <SubtaskSessions parent={kids.parentKey} child={c.key} />
      {c.files > 0 && <span className="clip" title={`${c.files} file${c.files === 1 ? '' : 's'}`}>📎{c.files > 1 ? c.files : ''}</span>}
      <input type="date" className={`when${c.date ? ' set' : ''}`} value={c.date} onChange={(e) => kids.schedule(c, e.target.value)} disabled={kids.busy === c.key}
        aria-label={`Milestone date for ${c.key}`} title={c.date ? `Milestone ${fmtDay(parseDay(c.date))} · drawn on the row; clear to remove` : 'Set a date to make this a milestone on the row'} />
      <PersonPicker compact value={c.owner} people={people} suggested={suggested} me={me} ariaLabel={`Owner of ${c.key}`} onPick={(p) => kids.reassign(c, p?.name ?? '', p?.display ?? '')} />
      <RowMenu label={`More for ${c.key}`} items={[
        { text: c.requirement ? 'Make it a sub-task' : 'Make it a requirement', onPick: () => kids.flip(c) },
        ...(people.some((p) => p.name === me) && c.owner !== meDisplay ? [{ text: 'Assign to me', onPick: () => kids.reassign(c, me, meDisplay) }] : []),
        { text: `Open ${c.key} in Jira`, onPick: () => onOpen(c) },
        { text: 'Delete', danger: true, onPick: () => { if (window.confirm(`Delete ${c.key} “${c.title}” from Jira? This can't be undone.`)) kids.remove(c); } },
      ]} />
    </li>
  );
}

function Requirements({ task, kids, suggested, onOpen }: { task: Task; kids: Kids; suggested: Person[]; onOpen: (c: Child) => void }) {
  const copy = useCopy();
  const [title, setTitle] = useState('');
  const [people, setPeople] = useState<Person[]>([]);
  const [me, setMe] = useState('');
  useEffect(() => { fetchPeople().then(setPeople).catch(() => undefined); fetchMe().then(setMe).catch(() => undefined); }, []);
  const [kind, setKind] = useState<'requirement' | 'subtask'>('requirement');
  const d = kids.data;
  const reqs = d?.children.filter((c) => c.requirement) ?? [];
  const steps = d?.children.filter((c) => !c.requirement) ?? [];
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || kids.busy) return;
    try { await kids.add(title.trim(), kind === 'requirement'); setTitle(''); } catch { /* shown by the hook */ }
  };
  const list = (items: Child[]) => <ul className="kids-list">{items.map((c) => <ChildRow key={c.key} c={c} kids={kids} people={people} suggested={suggested} me={me} onOpen={onOpen} />)}</ul>;
  return (
    <>
      <section className="sec">
        <h3>Requirements{d ? ` · ${d.met}/${d.total}` : ''}{d && d.total > 0 && d.met === d.total && <span className="pill done" style={{ marginLeft: 8 }}>All met</span>}</h3>
        <p className="foot" style={{ marginTop: 0 }}>{copy.reqHint}</p>
        {!d && !kids.error && <p className="foot">Loading from Jira…</p>}
        {d && reqs.length === 0 && <p className="foot">None yet.</p>}
        {reqs.length > 0 && list(reqs)}
      </section>
      <section className="sec">
        <h3>Sub-tasks{d ? ` · ${steps.filter((c) => c.statusCategory === 'done').length}/${steps.length}` : ''}</h3>
        <p className="foot" style={{ marginTop: 0 }}>Build steps for EntApps.</p>
        {d && steps.length === 0 && <p className="foot">None yet.</p>}
        {steps.length > 0 && list(steps)}
      </section>
      {task.statusCategory !== 'done' && (
        <form className="add-kid" onSubmit={add}>
          <div className="kind" role="radiogroup" aria-label="Kind">
            {(['requirement', 'subtask'] as const).map((k) => (
              <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)}>
                {k === 'requirement' ? 'Requirement' : 'Sub-task'}
              </button>
            ))}
            <span className="hint-inline">{kind === 'requirement' ? copy.reqShort : 'A build step for EntApps'}</span>
          </div>
          <textarea value={title} onChange={(e) => setTitle(e.target.value)} rows={2} maxLength={250} disabled={kids.busy === 'add'}
            placeholder={kind === 'requirement' ? copy.reqExample : 'e.g. Add a Go Back button at every stop, keeping earlier answers'}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (title.trim()) (e.currentTarget.form as HTMLFormElement).requestSubmit(); } }} />
          <div className="actions">
            <small>{title.length ? `${title.length}/250 · ` : ''}Enter to add, Shift+Enter for a new line</small>
            <button type="submit" className="primary" disabled={!title.trim() || kids.busy === 'add'}>{kids.busy === 'add' ? 'Adding…' : `Add ${kind === 'requirement' ? 'requirement' : 'sub-task'}`}</button>
          </div>
        </form>
      )}
      {kids.error && <p className="fix" role="alert">{kids.error}</p>}
    </>
  );
}

/** One attachment: name, meta, and a reader that opens in place when the file type allows it. */
function FileRow({ file: f, open, onToggle }: { file: FileRec; open: boolean; onToggle: () => void }) {
  const kind = previewKind(f.name, f.mime);
  const readable = kind !== 'none';
  return (
    <li className={open ? 'open' : undefined}>
      <div className="file-line">
        {readable ? (
          <button type="button" className="file-name" onClick={onToggle} aria-expanded={open}>
            <span className={`caret${open ? ' down' : ''}`} aria-hidden>›</span>{f.name}
          </button>
        ) : (
          <span className="file-name static">{f.name}</span>
        )}
        <a className="dl" href={f.download} title="Download" aria-label={`Download ${f.name}`}><Icon name="download" size={14} /></a>
      </div>
      <small>{fmtSize(f.size)} · {f.by.split(' ')[0]} · {when(f.created)}{!readable && ' · download to read'}</small>
      {open && <FilePreview file={f} kind={kind} />}
    </li>
  );
}

/** The file's contents, rendered for its type. PDFs and images embed; Word and text are fetched and shown as HTML. */
function FilePreview({ file: f, kind }: { file: FileRec; kind: PreviewKind }) {
  const [html, setHtml] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const [full, setFull] = useState(false);
  useEffect(() => {
    if (kind !== 'docx' && kind !== 'text') return;
    let live = true;
    setHtml(null); setErr('');
    const load = kind === 'docx' ? docxHtml(f.download) : textBody(f.download).then((t) => `<pre>${t.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!)}</pre>`);
    load.then((h) => { if (live) setHtml(h); }).catch((e: Error) => { if (live) setErr(e.message); });
    return () => { live = false; };
  }, [f.download, kind]);
  useEffect(() => {
    if (!full) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setFull(false); } };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [full]);
  const body = (() => {
    if (kind === 'pdf') return <iframe className="pdf" src={viewUrl(f.download)} title={f.name} />;
    if (kind === 'image') return <img src={viewUrl(f.download)} alt={f.name} />;
    if (err) return <p className="fix" role="alert">Couldn't open this file: {err}</p>;
    if (html === null) return <p className="foot">Opening…</p>;
    return <div className="doc rich" dangerouslySetInnerHTML={{ __html: html }} />;
  })();
  return (
    <div className={`preview${full ? ' full' : ''}`} role={full ? 'dialog' : undefined} aria-label={full ? f.name : undefined}>
      <div className="preview-bar">
        <span className="pname">{f.name}</span>
        <button type="button" className="link" onClick={() => setFull(!full)}>{full ? 'Back to panel' : 'Expand'}</button>
        <a className="link" href={f.download}>Download</a>
      </div>
      <div className="preview-body">{body}</div>
    </div>
  );
}

function Files({ task, kids }: { task: Task; kids: Kids }) {
  const [over, setOver] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);
  const d = kids.data;
  return (
    <section className="sec">
      <h3>Files{d ? ` · ${d.files.length}` : ''}</h3>
      <p className="foot" style={{ marginTop: 0 }}>Attachments on {task.key} in Jira.</p>
      {!d && !kids.error && <p className="foot">Loading from Jira…</p>}
      {d && d.files.length === 0 && <p className="foot">No files yet.</p>}
      {d && d.files.length > 0 && (
        <ul className="files">
          {d.files.map((f) => <FileRow key={f.id} file={f} open={openId === f.id} onToggle={() => setOpenId(openId === f.id ? null : f.id)} />)}
        </ul>
      )}
      <div className={`drop${over ? ' over' : ''}${kids.busy === 'upload' ? ' busy' : ''}`}
        onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); kids.upload(e.dataTransfer.files); }}
        onClick={() => fileRef.current?.click()} role="button" tabIndex={0}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && fileRef.current?.click()}>
        {kids.busy === 'upload' ? 'Uploading to Jira…' : 'Drop a file here or click to choose · attaches to the Jira ticket'}
        <input ref={fileRef} type="file" multiple hidden onChange={(e) => { kids.upload(e.target.files); e.target.value = ''; }} />
      </div>
      {kids.error && <p className="fix" role="alert">{kids.error}</p>}
    </section>
  );
}

// ── MC: terminal sessions ─────────────────────────────────────────────────────

/** "Start fresh": count sessions from a date. Nothing is deleted; "show earlier" brings history back. */
function SessionsControl() {
  const { since, all, setAll, setSince } = useSessions();
  const today = iso(todayUTC());
  return (
    <div className="sess-ctl" role="group" aria-label="Terminal sessions">
      {since
        ? <span title="Sessions before this date are kept in Mission Control, just not counted here">Sessions since {fmtDay(parseDay(since))}</span>
        : <span>All sessions</span>}
      {since
        ? <button type="button" className="link" onClick={() => setAll(!all)}>{all ? 'hide earlier' : 'show earlier'}</button>
        : <button type="button" className="link" onClick={() => setSince(today)} title="Count sessions from today; earlier ones stay in Mission Control">start fresh today</button>}
      {since && <button type="button" className="link" onClick={() => { setSince(null); setAll(false); }}>reset</button>}
    </div>
  );
}

type Piece = { key: string; title: string; sessions: Session[]; min: number; live: boolean };
/** A ticket's sessions grouped by what they were for: each sub-task, then the ticket itself. */
function piecesOf(list: Session[], subtasks: { key: string; title: string }[]): Piece[] {
  const by = new Map<string, Piece>();
  for (const s of list) {
    const k = s.subtask ?? '';
    const p = by.get(k) ?? { key: k, title: k ? subtasks.find((c) => c.key === k)?.title ?? k : 'The ticket itself', sessions: [], min: 0, live: false };
    p.sessions.push(s); p.min += s.activeMin; p.live ||= s.running; by.set(k, p);
  }
  return [...by.values()].sort((a, b) => (a.key === '' ? 1 : b.key === '' ? -1 : a.key.localeCompare(b.key, undefined, { numeric: true })));
}

/**
 * The line under a Jira row: what was worked on and for how long. One chip per
 * sub-task (or the ticket itself), never a mark per session, so it stays readable
 * however many sessions there are. Nothing shows until a session exists.
 */
function SessionLine({ task, onSelect }: { task: Task; onSelect: (t: Task) => void }) {
  const list = useSessions().byKey[task.key] ?? [];
  if (!list.length) return null;
  const pieces = piecesOf(list, []);
  const total = list.reduce((a, s) => a + s.activeMin, 0);
  return (
    <div className="sess-line" onClick={() => { tabMemory.set(task.key, 'sessions'); onSelect(task); }} role="button" tabIndex={0} title="Open the sessions on this ticket"
      onKeyDown={(e) => { if (e.key === 'Enter') { tabMemory.set(task.key, 'sessions'); onSelect(task); } }}>
      <span className="sess-sum">▶ {list.length} session{list.length === 1 ? '' : 's'} · {fmtMin(total)}</span>
      {pieces.map((p) => (
        <span key={p.key || 'ticket'} className={`sess-chip${p.live ? ' live' : ''}`}>
          {p.live && <i aria-label="live" />}{p.key || 'ticket'} <b>{p.sessions.length}× · {fmtMin(p.min)}</b>
        </span>
      ))}
    </div>
  );
}

/** The panel tab: sessions grouped by what they were for, newest first inside each. */
function Sessions({ task, subtasks }: { task: Task; subtasks: Child[] }) {
  const { byKey, since, all } = useSessions();
  const list = byKey[task.key] ?? [];
  const total = list.reduce((a, s) => a + s.activeMin, 0);
  const pieces = piecesOf(list, subtasks);
  const day = (iso: string) => new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' });
  return (
    <section className="sec sessions">
      <h3>Work sessions{list.length ? ` · ${list.length} · ${fmtMin(total)}` : ''}</h3>
      <p className="foot" style={{ marginTop: 0 }}>Terminal sessions on {task.key}{since && !all ? ` since ${fmtDay(parseDay(since))}` : ''}, grouped by sub-task. Time counts only while you were working.</p>
      {list.length === 0 && (
        <div className="sess-empty">
          <p>No sessions yet. In a terminal, start one on a sub-task:</p>
          {subtasks.filter((c) => c.statusCategory !== 'done').slice(0, 3).map((c) => <code key={c.key}>ops start {c.key}<span> {c.title}</span></code>)}
          <p>or on the ticket itself: <code>ops start {task.key}</code></p>
        </div>
      )}
      {pieces.map((p) => (
        <div key={p.key || 'ticket'} className="sess-group">
          <div className="sess-group-h"><b>{p.key || 'Ticket'}</b> {p.key ? p.title : 'no sub-task picked'}<span>{p.sessions.length}× · {fmtMin(p.min)}</span></div>
          <ol className="sess-list">
            {[...p.sessions].reverse().map((s) => (
              <li key={s.segmentId} className={s.running ? 'live' : ''}>
                <a href={sessionUrl(s)} className="sess-label">{s.label}</a>
                <span className="sess-when">{day(s.start)} · {fmtMin(s.activeMin)}{s.running ? ' · live now' : ''}</span>
                <small>{s.repo ?? 'no repo'}{s.branch ? ` · ${s.branch}` : ''} · MC {s.ticketId}</small>
              </li>
            ))}
          </ol>
        </div>
      ))}
    </section>
  );
}

/** On a requirement or sub-task row: how much work went into it. */
function SubtaskSessions({ parent, child }: { parent: string; child: string }) {
  const list = (useSessions().byKey[parent] ?? []).filter((s) => s.subtask === child);
  if (!list.length) return null;
  return <span className={`sess-badge${list.some((s) => s.running) ? ' live' : ''}`} title={`${list.length} session${list.length === 1 ? '' : 's'} on ${child}`}>▶ {list.length} · {fmtMin(list.reduce((a, s) => a + s.activeMin, 0))}</span>;
}
