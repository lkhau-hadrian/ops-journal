// `ops roadmap`'s rules (gh#195, docs/pm-workshop.md §4): the PM proposes an epic's roadmap and
// changes it on Lannon's words; only Lannon approves, and Approve is the one moment Jira is written:
// each open ticket's Target start and Target end (or the Planned line), never Due date, once.
//
//   propose  the PM's draft, with Jira's Blocks links, ticketEstimate and layoutRoadmap filling what it
//            leaves out, through checkRoadmap; saved as r<n+1>, proposed
//   change   his words: the status goes to changes, and one decision-log line keyed on the epic
//   approve  his word on exactly the revision he saw; then the writes, each recorded in `jira`
//   write    what the approved revision still owes Jira, after a write that failed
//   show     the roadmap, what moved against the last approved revision, and what Jira has; its rows
//            under their phases when it has any (gh#450)
//
// Every command also records newly done tickets (keepDone). The world is passed in (RoadmapIo), so
// the tests run with no Jira and no files; liveRoadmapIo is the real one. A Mission Control epic
// (gh#N, gh#317) reads its board from GitHub and is never written: its dates stay in ~/.ops.
import type { Decision } from "./decisions.ts";
import { ticketEstimate, ticketPool, type TicketRow } from "./plan-time.ts";
import { isIssueKey, issueOf, planKeyOf, type Finding } from "./plan.ts";
import { blueprintFindings } from "./plan-cli.ts";
import type { Known } from "./blueprint.ts";
import { planParts, type Parts } from "./floor.ts";
import { checkRoadmap, diffRoadmap, isDay, keepDone, layoutRoadmap, phaseLabel, phasesOf, workdays, type BoardTicket, type Day, type DraftRow, type Kept, type Phase, type Roadmap, type RoadmapRow, type RowEstimate } from "./roadmap.ts";

export class Refused extends Error {}
const refuse = (why: string): never => { throw new Refused(why); };

/** A ticket under the epic as the board has it (a Task fits). */
export type EpicTicket = BoardTicket & { title: string; planStart: string; planEnd: string; blockedBy?: string[]; children: number; url?: string };
/** The epic's corner of its department's board. */
export type EpicBoard = { dept: string; deptName: string; epic: { key: string; title: string; planStart: string; planEnd: string; url?: string }; tickets: EpicTicket[]; pool: TicketRow[] };

export type RoadmapIo = {
  now: () => string;
  /** The current revision, one kept revision, and saving (roadmap-store.ts). */
  read: () => Roadmap | null;
  /** The master blueprint's parts and placed files, for a Mission Control epic's blueprint change (gh#261). */
  blueprint?: () => Known | null;
  revision: (n: number) => Roadmap | null;
  save: (r: Roadmap) => void;
  kept: () => Kept;
  keep: (k: Kept) => void;
  /** The epic's board; `dept` when it's known, else every department is looked in. Throws Refused when no board has the epic. */
  board: (dept?: string) => Promise<EpicBoard>;
  /** A ticket's north-star parts (floor.ts partsOf), for the floor (gh#397); null, or none at all: every part, so tickets lie end to end. */
  parts?: (key: string) => Parts;
  /** The date rule for one ticket (plan-time.ts ticketEstimate, with its plan when it has one). */
  estimate: (t: EpicTicket, b: EpicBoard) => RowEstimate;
  /** The one write: service(dept).setPlan(key, p, { due: false }). None for a gh#N epic: GitHub isn't written. */
  setPlan?: (dept: string, key: string, p: { start: Day; end: Day }) => Promise<{ line?: true }>;
  decide: (d: Omit<Decision, "ts">) => void;
  /** One message to the epic's project manager, through its inbox (its doorbell rings on the next beat). */
  tellPm?: (text: string, key: string) => void;
};

const errorsOf = (f: Finding[]) => f.filter((x) => x.level === "error").map((x) => `- ${x.text}`).join("\n");
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
/** Today as Lannon's calendar has it (Pacific), the layout's "today". */
const todayOf = (at: string): Day => new Date(Date.parse(at)).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });

/** Which tracker an epic's board is read from: GitHub for a Mission Control epic (gh#N), else Jira. */
export type BoardReaders = { jira: (dept?: string) => Promise<EpicBoard>; github: (n: number) => Promise<EpicBoard> };
export const readBoard = (epic: string, dept: string | undefined, r: BoardReaders) => { const n = issueOf(epic); return n === null ? r.jira(dept) : r.github(n); };
/** Where an approved roadmap's dates go, in words: Jira's fields, or for a gh#N epic, nowhere but ~/.ops. */
const writtenTo = (epic: string, w: Written) => (isIssueKey(epic) ? "The dates stay in Mission Control (~/.ops); GitHub isn't written"
  : `Jira: ${w.wrote.length} ticket${w.wrote.length === 1 ? "" : "s"} written (Target start and Target end; Due date left alone)${w.failed.length ? `, ${w.failed.length} failed (${w.failed.map((f) => f.key).join(", ")}): run ops roadmap write ${epic} to write the rest` : ""}`);

/** The last approved revision: what Jira has, and the base the ghosts are drawn from (§5.2). */
const lastApproved = (r: Roadmap | null, io: Pick<RoadmapIo, "revision">) => (r?.approved ? io.revision(r.approved.revision) : null);

/** Records newly done tickets, and marks reopened ones (§6.1); writes only when something changed. */
function look(r: Roadmap | null, b: EpicBoard, io: RoadmapIo): Kept {
  const k = keepDone(io.kept(), b.tickets, lastApproved(r, io)?.rows ?? null, io.now());
  if (k.changed) io.keep(k.kept);
  return k.kept;
}

/** A draft's rows as the layout takes them: only the fields a row has, with Jira's Blocks links and the date rule where it says nothing. */
function draftRows(raw: unknown[], b: EpicBoard, io: RoadmapIo): DraftRow[] {
  const by = new Map(b.tickets.map((t) => [t.key, t]));
  return raw.map((x, n) => {
    const ok = isObj(x) && typeof x.key === "string" && (x.after === undefined || (Array.isArray(x.after) && x.after.every((a) => typeof a === "string")))
      && (x.start === undefined || isDay(x.start)) && (x.end === undefined || isDay(x.end)) && (x.est === undefined || isObj(x.est));
    if (!ok) refuse(`row ${n + 1} of the draft isn't { key, why, after?, start?, end?, set?, est?, phase? }`);
    const r = x as Record<string, unknown>, t = by.get(r.key as string);
    return {
      key: planKeyOf(r.key as string),
      after: (r.after as string[] | undefined) ?? (t?.blockedBy ?? []).filter((k) => by.has(k)),
      why: typeof r.why === "string" ? r.why : "",
      ...(r.est ? { est: r.est as RowEstimate } : t ? { est: io.estimate(t, b) } : {}),
      ...(r.set === "pm" ? { set: "pm" as const } : r.set !== undefined ? { set: r.set as "pm" } : {}),
      ...(r.start ? { start: r.start as Day } : {}), ...(r.end ? { end: r.end as Day } : {}),
      ...(r.phase !== undefined ? { phase: r.phase as Phase } : {}), // checkRoadmap says when it isn't { id, name }
    };
  });
}

/** `ops roadmap propose <EPIC> --file <draft>` (the PM): no Jira write; the red dot until he approves. */
export async function propose(epic: string, raw: unknown, io: RoadmapIo): Promise<{ roadmap: Roadmap; warnings: Finding[] }> {
  const at = io.now(), cur = io.read();
  if (cur?.status === "approved") refuse(`${epic}'s roadmap r${cur.revision} is approved: a change comes first (ops roadmap change ${epic} --because "<his words>")`);
  if (!isObj(raw) || !Array.isArray(raw.rows)) refuse(`the draft has no rows list: ops roadmap show ${epic} prints one to start from`);
  const d = raw as Record<string, unknown>, b = await io.board(cur?.dept);
  const w = isObj(d.window) ? { start: (d.window.start ?? null) as Day | null, due: (d.window.due ?? null) as Day | null, from: d.window.from === "jira" ? "jira" as const : "lannon" as const, ...(typeof d.window.words === "string" ? { words: d.window.words } : {}) }
    : cur?.window ?? { start: b.epic.planStart || null, due: b.epic.planEnd || null, from: "jira" as const };
  const wip = (d.wip ?? cur?.wip ?? 2) as Roadmap["wip"];
  const rows = draftRows(d.rows as unknown[], b, io);
  const next: Roadmap = {
    epic, dept: b.dept, revision: (cur?.revision ?? 0) + 1, status: "proposed", written: at,
    summary: typeof d.summary === "string" ? d.summary : cur?.summary ?? "", window: w, wip,
    rows: [1, 2, 3].includes(wip) && (w.start === null || isDay(w.start)) ? layoutRoadmap(rows, { today: todayOf(at), wip, window: w, tickets: b.tickets, parts: io.parts }) : (rows as Roadmap["rows"]),
    dropped: (d.dropped ?? cur?.dropped ?? []) as Roadmap["dropped"], approved: cur?.approved ?? null, changes: cur?.changes ?? [], ...(cur?.jira ? { jira: cur.jira } : {}),
  };
  if (d.blueprint !== undefined) next.blueprint = d.blueprint as Roadmap["blueprint"];
  const findings = [...checkRoadmap(next, { tickets: b.tickets, parts: io.parts ?? (() => null) }), ...blueprintFindings(epic, d.blueprint, io)];
  if (findings.some((f) => f.level === "error")) refuse(`the roadmap is refused:\n${errorsOf(findings)}`);
  const warnings = findings.filter((f) => f.level === "warn");
  io.save({ ...next, ...(warnings.length ? { warnings } : {}) });
  look(next, b, io);
  return { roadmap: next, warnings };
}

/** `ops roadmap change <EPIC> --because "<his words>"` (the PM, on his words): no Jira write; the PM redraws and proposes. */
export function change(epic: string, because: string | undefined, io: RoadmapIo, by: "pm" | "lannon" = "pm"): Roadmap {
  const words = because?.trim() || refuse(`say his words: ops roadmap change ${epic} --because "<his words>"`);
  const at = io.now(), cur = io.read() ?? refuse(`${epic} has no roadmap yet: propose one first`);
  const next: Roadmap = { ...cur, status: "changes", changes: [...cur.changes, { at, revision: cur.revision, note: words.slice(0, 1200), because: words.slice(0, 1200) }] };
  io.save(next);
  io.decide({ key: epic, id: `roadmap-change:${epic}:${at}`, question: `Change ${epic}'s roadmap (r${cur.revision})`, options: [], recommend: null, choice: null, answer: words, by: "Lannon", from: by === "lannon" ? "Lannon, in the PM's Workshop" : "pm" });
  // His button in the PM's Workshop (195-4): the PM hears it and redraws; when the PM ran it on his words, it already knows.
  if (by === "lannon") io.tellPm?.(`[From Lannon · the PM's Workshop] He sent ${epic}'s roadmap r${cur.revision} back with a change: "${words}". It's in the decision log. Redraw your draft (~/.ops/drafts/${epic}/roadmap.json), then ops roadmap propose ${epic}; r${cur.revision + 1} replaces r${cur.revision} in the Workshop. ${isIssueKey(epic) ? "GitHub is never written; the dates stay in ~/.ops." : "Nothing is written to Jira until he approves."}`, `roadmap-change:${epic}:r${cur.revision}:${at}`);
  return next;
}

export type Written = { wrote: string[]; skipped: { key: string; why: "done" | "written" | "unchanged" }[]; failed: { key: string; why: string }[] };

/** The writes an approved revision owes Jira: one setPlan per open row Jira doesn't have yet, each recorded at once. */
async function owe(r: Roadmap, b: EpicBoard, io: RoadmapIo): Promise<Written> {
  const by = new Map(b.tickets.map((t) => [t.key, t])), out: Written = { wrote: [], skipped: [], failed: [] }, setPlan = io.setPlan;
  if (!setPlan) return out;
  for (const row of r.rows) {
    const t = by.get(row.key), rec = r.jira?.[row.key];
    if (!t || t.statusCategory === "done") { out.skipped.push({ key: row.key, why: "done" }); continue; }
    if (rec && rec.start === row.start && rec.end === row.end) { out.skipped.push({ key: row.key, why: "written" }); continue; }
    if (t.planStart === row.start && t.planEnd === row.end) { out.skipped.push({ key: row.key, why: "unchanged" }); continue; }
    try {
      const res = await setPlan(r.dept, row.key, { start: row.start, end: row.end });
      r.jira = { ...r.jira, [row.key]: { start: row.start, end: row.end, revision: r.revision, at: io.now(), how: res.line ? "line" : "fields" } };
      io.save(r);
      out.wrote.push(row.key);
    } catch (e) { out.failed.push({ key: row.key, why: (e as Error).message.slice(0, 200) }); }
  }
  return out;
}

/**
 * `ops roadmap approve <EPIC> --revision <n>` (Lannon only; ops.ts refuses a seat, a worker or a PM):
 * his word on exactly the revision he saw, checked again against today's board, then the writes.
 * Approving the revision already approved only writes what it still owes.
 */
export async function approve(epic: string, revision: number, words: string, io: RoadmapIo): Promise<{ roadmap: Roadmap } & Written> {
  const at = io.now(), cur = io.read() ?? refuse(`${epic} has no roadmap yet`);
  if (revision !== cur.revision) refuse(`r${revision} isn't the roadmap on the map: r${cur.revision} is. Look at r${cur.revision}, then approve that one`);
  const b = await io.board(cur.dept);
  let next = cur;
  if (cur.status !== "approved") {
    if (cur.status !== "proposed") refuse(`${epic}'s roadmap is ${cur.status === "changes" ? `back with the PM (r${cur.revision} has a change)` : "still being drawn"}: approve it once it's proposed`);
    // Checked again: tickets may have been added, moved or started in Jira since it was proposed.
    const why = errorsOf(checkRoadmap(cur, { tickets: b.tickets }));
    if (why) refuse(`r${cur.revision} no longer passes the check:\n${why}`);
    next = { ...cur, status: "approved", approved: { at, revision: cur.revision, words: words.trim().slice(0, 400) } };
    io.save(next);
  }
  const w = await owe(next, b, io);
  if (cur.status !== "approved") io.tellPm?.(`[From Mission Control · not Lannon] Lannon approved ${epic}'s roadmap r${cur.revision}. ${writtenTo(epic, w)}. Kicking off tickets stays his word.`, `roadmap-approved:${epic}:r${cur.revision}`);
  look(next, b, io);
  return { roadmap: next, ...w };
}

/** `ops roadmap write <EPIC>`: what the approved revision still owes Jira; it decides nothing new. */
export async function write(epic: string, io: RoadmapIo): Promise<{ roadmap: Roadmap } & Written> {
  const cur = io.read() ?? refuse(`${epic} has no roadmap yet`);
  if (cur.status !== "approved") refuse(`${epic}'s roadmap r${cur.revision} is ${cur.status}, not approved: only an approved revision is written to Jira`);
  const b = await io.board(cur.dept), w = await owe(cur, b, io);
  look(cur, b, io);
  return { roadmap: cur, ...w };
}

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fmt = (d: Day | null | undefined) => { if (!d) return "—"; const t = new Date(`${d}T00:00:00Z`); return `${t.getUTCDate()} ${MON[t.getUTCMonth()]}`; };
const days = (n: number) => `${n > 0 ? "+" : ""}${n} d`;

/** `ops roadmap show <EPIC>`: the roadmap in words, or with none yet, a seed draft for the PM to fill in. */
export async function show(epic: string, io: RoadmapIo) {
  const cur = io.read(), b = await io.board(cur?.dept), kept = look(cur, b, io);
  const by = new Map(b.tickets.map((t) => [t.key, t]));
  if (!cur) {
    const open = b.tickets.filter((t) => t.statusCategory !== "done");
    const seed = { summary: "", wip: 2, rows: open.map((t) => ({ key: t.key, title: t.title, after: (t.blockedBy ?? []).filter((k) => by.has(k)), why: "", est: io.estimate(t, b) })), dropped: [] };
    return { epic, roadmap: null, seed, note: `No roadmap yet. Save the seed as the draft, write each row's why (set start and end, with "set": "pm", only where you must; a "phase": { "id": "A", "name": "…" } groups rows, A first), then: ops roadmap propose ${epic} --file <draft>. ${open.length} open ticket${open.length === 1 ? "" : "s"} under ${epic}; ${Object.keys(kept).length} done kept.` };
  }
  const base = lastApproved(cur, io), diff = base && base.revision !== cur.revision ? diffRoadmap(base, cur) : null;
  const rowLine = (r: RoadmapRow) => {
    const t = by.get(r.key), j = cur.jira?.[r.key];
    const jira = !t ? "not on the board" : isIssueKey(epic) ? (t.statusCategory === "done" ? "closed on GitHub" : "open on GitHub") : t.planStart === r.start && t.planEnd === r.end ? "Jira has it" : `Jira has ${fmt(t.planStart)} – ${fmt(t.planEnd)}`;
    return `  ${r.key}  ${fmt(r.start)} – ${fmt(r.end)}${r.after.length ? `  after ${r.after.join(", ")}` : ""}${r.locked ? `  · in progress since ${fmt(r.locked)}` : ""}  · ${jira}${j ? ` (written r${j.revision}${j.how === "line" ? ", Planned line" : ""})` : ""}`;
  };
  // With phases (gh#450), each phase's head and span, its rows under it; with none, the rows as they always were.
  const bands = phasesOf(cur.rows);
  const lines = [
    `${epic} · ${b.epic.title} · roadmap r${cur.revision} · ${cur.status}${cur.approved ? ` · last approved r${cur.approved.revision}` : ""} · wip ${cur.wip} · due ${fmt(cur.window.due)}${cur.window.from === "lannon" ? " (his)" : ""}`,
    ...(cur.absorbed ? [`r${cur.revision} absorbs a jump (gh#422): ${cur.absorbed.key} went ahead of ${cur.absorbed.ahead.join(", ") || "nothing"} on his word ("${cur.absorbed.words.slice(0, 160)}"); order only, no date moved`] : []),
    ...(cur.jump && cur.status === "proposed" ? [`r${cur.revision} is a jump's (${cur.jump}): it moves dates, so it waits on his Approve`] : []),
    ...(diff ? [`what moved since r${base!.revision}: ${[...diff.moved.map((m) => `${m.key} ${m.startDays ? `start ${days(m.startDays)} · ` : ""}end ${days(m.endDays)}`), ...diff.added.map((k) => `${k} added`), ...diff.dropped.map((x) => `${x.key} dropped ("${x.because}")`), ...(diff.window ? [`due ${fmt(diff.window.from)} → ${fmt(diff.window.to)}`] : [])].join("; ") || "nothing"}`] : []),
    ...(bands.length ? bands.flatMap((p) => [`  ${phaseLabel(p.phase)}  ${fmt(p.start)} – ${fmt(p.end)}${p.start && p.end ? ` · ${workdays(p.start, p.end)} working day${workdays(p.start, p.end) === 1 ? "" : "s"}` : ""} · ${p.rows.length} ticket${p.rows.length === 1 ? "" : "s"}`, ...p.rows.map((x) => `  ${rowLine(x)}`)])
      : cur.rows.map(rowLine)),
    ...(cur.dropped.length ? [`dropped: ${cur.dropped.map((x) => `${x.key} ("${x.because}")`).join("; ")}`] : []),
    `done kept: ${Object.keys(kept).length}`,
    ...(cur.warnings ?? []).map((w) => `warning ${w.rule}: ${w.text}`),
  ];
  return { epic, roadmap: cur, diff, kept, text: lines.join("\n") };
}

/** The real world: the store, the tracker's own Jira service (its board, its setPlan), the pool and the decision log;
 *  for a gh#N epic, GitHub's issue and sub-issues from `repo` (Mission Control's checkout) and no write. Server only. */
export async function liveRoadmapIo(epic: string, o: { repo?: string } = {}): Promise<RoadmapIo> {
  const store = await import("./roadmap-store.ts");
  const { service, departmentsOnBoard } = await import("./pm/service.ts");
  const { addDecision } = await import("./decisions.ts");
  const { readPlanFile } = await import("./plan-store.ts");
  const { readPool } = await import("./pool-read.ts");
  const { readCrew } = await import("./crew.ts");
  const { firstDone } = await import("./scoreboard.ts");
  const { actualOf } = await import("./plan-time.ts");
  const { DEPARTMENTS } = await import("./departments.ts");
  const inbox = await import("./inbox.ts");
  const gh = await import("./gh-issues.ts");
  const { mcEpicBoard } = await import("../../v2/src/lib/mc-epics.ts");
  const { listTickets } = await import("./store.ts");
  const { knownBlueprint } = await import("./blueprint-read.ts");
  const svc = (dept: string) => service(dept) ?? refuse("Jira isn't configured: write your PAT to ~/.ops/jira.token");
  const now = () => new Date().toISOString();
  return {
    now,
    read: () => store.readRoadmapFile(epic),
    blueprint: () => knownBlueprint(),
    revision: (n) => store.readRoadmapRevision(epic, n),
    save: (r) => store.saveRoadmap(r),
    kept: () => store.readKept(epic),
    keep: (k) => store.saveKept(epic, k),
    board: (dept) => readBoard(epic, dept, {
      jira: async (dept) => {
        const depts = dept ? [{ id: dept, name: dept }] : await departmentsOnBoard();
        for (const d of depts) {
          const b = await svc(d.id).board();
          const e = b.epics.find((x) => x.key === epic) ?? b.tasks.find((x) => x.key === epic && x.isEpic);
          if (!e) continue;
          const name = DEPARTMENTS.find((x) => x.id === d.id)?.name ?? d.name;
          return { dept: d.id, deptName: name, epic: { key: e.key, title: e.title, planStart: e.planStart, planEnd: e.planEnd, url: e.url }, tickets: b.tasks.filter((t) => t.epic === epic && !t.isEpic), pool: ticketPool(b.tasks, d.id) };
        }
        return refuse(`${epic} isn't an epic on ${dept ? `the ${dept} board` : "any department's board"}`);
      },
      github: async (n) => {
        const raw = await gh.readMcEpic<Parameters<typeof mcEpicBoard>[0]>(n, o.repo) ?? refuse(`${epic} isn't an issue on Mission Control's repo`);
        if (!raw.subIssues.nodes.length) refuse(`${epic} has no sub-issues: it isn't an epic`);
        // When each sub-issue was first worked on: the earliest session on its ticket (alias gh#N), as the Director's Workshop reads it.
        const started = new Map<number, string>();
        for (const t of listTickets()) for (const a of t.aliases) {
          const k = issueOf(a), first = t.segments.map((g) => g.started_at).sort()[0];
          if (k && first && (!started.has(k) || first < started.get(k)!)) started.set(k, first);
        }
        return mcEpicBoard(raw, started);
      },
    }),
    parts: (key) => planParts(readPlanFile(key)),
    estimate: (t, b) => {
      const plan = readPlanFile(t.key), planned = plan && plan.revision > 0 && (plan.status === "proposed" || plan.status === "approved") ? plan : undefined;
      const c = planned ? readCrew(t.key) : null, actual: Record<string, ReturnType<typeof actualOf>> = {};
      for (const [id, l] of Object.entries(c?.plan?.steps ?? {})) { const i = l.items[0]; if (i) actual[id] = actualOf(i, firstDone(c!.log, i.key)); }
      return ticketEstimate({ plan: planned, actual, subtasks: t.children, epic, dept: b.dept, deptName: b.deptName, start: t.statusCategory === "inprogress" ? t.actualStart || null : null },
        { steps: planned ? readPool() : [], tickets: b.pool }, { now: now(), repo: null });
    },
    ...(isIssueKey(epic) ? {} : { setPlan: (dept: string, key: string, p: { start: Day; end: Day }) => svc(dept).setPlan(key, p, { due: false }) }),
    decide: (d) => { addDecision(d); },
    tellPm: (text, key) => { const seat = inbox.seatOf({ role: "pm", scope: epic }); if (seat) inbox.post(seat, { kind: "roadmap", key, from: "the PM's Workshop", text }); },
  };
}
