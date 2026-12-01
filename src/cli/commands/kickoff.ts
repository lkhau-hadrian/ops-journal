// ops kickoff: a ticket's or an epic's kick-off.
import { execFile } from "node:child_process";
import { listProjects, listTickets, now } from "../../lib/store.ts";
import { isActive, log, readCrew, saveCrew } from "../../lib/crew.ts";
import * as plan from "../../lib/plan-cli.ts";
import { isIssueKey, planKeyOf } from "../../lib/plan.ts";
import { readPlanFile } from "../../lib/plan-store.ts";
import { becomes, becomesTable, loopPart } from "../../lib/kickoff-loop.ts";
import { liveLead, masterOver, masterRefusal, planIo, startLead } from "../seats.ts";
import type { Kickoff } from "../../lib/kickoff.ts";
import type { Master } from "../../lib/kickoff-epic.ts";
import type { Roadmap } from "../../lib/roadmap.ts";
import { jumpGate, jumpOut, startedJump } from "../jumps.ts";
import { Refused as JumpRefused, readJumps } from "../../lib/jump.ts";
import { type Args, str, out, die, JIRA_KEY, resolveJira, DEPT_NAMES, currentSessionRole, currentChainScope, type BoardRow, boardCache, BOARD_URL, rowsOfBoard, cachedBoard, boardRows, allRows, boardUp } from "../shared.ts";

/** The board row for a key and its department (gh#320): cached boards first, the rest read at once, done as
 *  soon as the first department (in board order, as deptOfKey) that has it and every one before it have answered. */
async function boardRowOf(key: string): Promise<{ row: (BoardRow & { dept: string }) | null; answered: number }> {
  const depts = Object.keys(DEPT_NAMES);
  for (const d of depts) if (!boardCache.has(d)) cachedBoard(d);
  const stop = new AbortController();
  const found = () => { const i = depts.findIndex((d) => !boardCache.has(d) || boardCache.get(d)!.some((r) => r.key === key)); return i < 0 ? null : boardCache.has(depts[i]) ? depts[i] : undefined; };
  const reads = depts.filter((d) => !boardCache.has(d)).map((d) => new Promise<void>((done) => {
    execFile("curl", ["-sS", "-m", "60", `${BOARD_URL}/api/pm/${d}/board`], { encoding: "utf8", maxBuffer: 64 << 20, signal: stop.signal }, (e, out) => {
      if (!stop.signal.aborted) { try { boardCache.set(d, e ? [] : rowsOfBoard(out)); } catch { boardCache.set(d, []); } }
      done();
    });
  }));
  let dept = found();
  if (dept === undefined) await new Promise<void>((done) => { for (const r of reads) void r.then(() => { if (found() !== undefined) done(); }); });
  stop.abort();
  dept = found();
  const answered = depts.filter((d) => boardCache.get(d)?.length).length;
  const rows = dept ? boardCache.get(dept)!.filter((r) => r.key === key) : [];
  const row = rows.find((r) => !r.isEpic) ?? rows[0];
  return { row: row && dept ? { ...row, dept } : null, answered };
}

// ── the kick-off (gh#193 193-4; an epic's, gh#347) ───────────────────────────

/** Why one kick-off refused: `ops kickoff <KEY>` dies with it, an epic's kick-off lists it and goes on. */
class KickRefused extends Error {}
const no = (m: string): never => { throw new KickRefused(m); };

/** `ops kickoff <KEY>`'s whole act on one ticket: its result, or a KickRefused with why. */
async function kickoffKey(key: string, because: string, a: Args, o: { lead?: false; master?: { parts: Pick<Kickoff, "ticket" | "subtasks" | "pm">; epic: string } } = {}): Promise<Record<string, unknown>> {
  if (!JIRA_KEY.test(key)) no(isIssueKey(key) ? `${key} is an issue: it plans with ops launch ${key} --plan` : `${key} isn't a Jira key`);
  if (process.env.OPS_SEAT || process.env.OPS_WORKER) no("a seat can't kick off a plan: the project manager, the task lead, or Lannon from the Workshop");
  const sender = currentSessionRole();
  if (sender === "manager" && process.env.OPS_LAUNCH_JIRA && planKeyOf(process.env.OPS_LAUNCH_JIRA) !== key) no(`you're ${process.env.OPS_LAUNCH_JIRA}'s task lead: a task lead only kicks off its own ticket`);
  const by = a.by === "pm" || a.by === "task-lead" || a.by === "workshop" ? a.by : sender === "pm" ? "pm" : sender === "manager" ? "task-lead" : "workshop";
  const [{ readKickoffParts, SOURCES, SlowSource }, { assemble }, store] = await Promise.all([import("../../lib/kickoff-read.ts"), import("../../lib/kickoff.ts"), import("../../lib/plan-store.ts")]);
  // Where it sits, read beside Jira and gh (gh#320); --timings says each source's time, --progress the same as JSON lines for the Workshop.
  // A master plan's kick-off (gh#460) brings its parts, read over its phases' tickets: no board row, no second read.
  const board = o.master ? Promise.resolve({ row: { epic: o.master.epic, isEpic: false } as BoardRow & { dept: string }, answered: 1 }) : boardRowOf(key);
  const where = async () => { const { row } = await board; return { dept: row?.dept ?? null, epic: row && !row.isEpic ? row.epic || null : null }; };
  if (a.progress === true) console.error(JSON.stringify({ sources: SOURCES }));
  const onTime = (t: { label: string; ms: number; late?: true }) => console.error(a.progress === true ? JSON.stringify({ progress: t }) : `${t.label.padEnd(30)} ${String(t.ms).padStart(6)} ms${t.late ? "  (too slow)" : ""}`);
  const parts = o.master?.parts ?? await readKickoffParts(key, where, undefined, { onTime: a.timings === true || a.progress === true ? onTime : undefined, slow: process.env.OPS_KICKOFF_SLOW || undefined })
    .catch((e: unknown) => no(e instanceof SlowSource ? `${e.message}: the kick-off can't be read without it` : String(e)));
  const { epic } = await where(), { answered } = await board;
  const m = masterOver(key, epic);
  if (m) no(masterRefusal(key, m)); // under its epic's master plan (gh#460): no Planner or lead of its own
  if (sender === "pm" && epic !== currentChainScope()) no(!answered ? `can't check which project ${key} is in: Mission Control's board on :3010 isn't answering` : `${key} is ${epic ? `in ${epic}` : "in no project"}, not in ${currentChainScope()}: a project manager only kicks off its own project's tickets`);
  // A ticket on the build loop (gh#331): the loop's part, always in the preview; kicked off only with --from-loop.
  const c0 = readCrew(key), fromLoop = a["from-loop"] === true, dry = a.dry === true || a["dry-run"] === true;
  if (fromLoop && !c0.loop) no(`${key} isn't on the build loop: kick it off without --from-loop`);
  if (!dry && c0.loop && !fromLoop && !c0.plan?.fromLoop) no(`${key} is on the build loop (${c0.loop.branch}): it keeps running as it is. To move it onto a plan, kick it off from the loop: ops kickoff ${key} --from-loop --because "<his words>"`);
  if (fromLoop && c0.workers.some(isActive)) no(`${key} still has agents working on the old path: finish or stop them first`);
  const loopOf = c0.loop && (dry || fromLoop) ? loopPart(c0.loop, c0.log, parts.subtasks) : undefined;
  // Out of the roadmap's order, it's a jump (gh#422): held when it would step on a running ticket, else started and absorbed after.
  // His click (the map's and Workshop's Kick off) is his word already; from a chat it needs --jump.
  const gate = o.lead === false || o.master ? null : (() => { try { return jumpGate(key, epic, by, because, { explicit: a.jump === true || by === "workshop", subtasks: parts.subtasks.map((s) => s.key), dry }); } catch (e) { if (e instanceof JumpRefused) no(e.message); throw e; } })();
  if (gate?.at === "held" && !dry) return { ok: true, key, held: true, jump: jumpOut(gate.jump), note: `Nothing started: ${gate.jump.conflict?.why.join("; ")}. It's one row on his Needs you (Run side by side / Pause / Cancel), and its PM has it.` };
  const k = assemble({ key, at: now(), by, words: because, ...parts, ...(loopOf ? { loop: loopOf } : {}) });
  const rows = loopOf ? becomes(loopOf, parts.subtasks) : undefined;
  if (dry) {
    if (rows && a.progress !== true) console.error(`What each of ${key}'s sub-tasks becomes on a plan${fromLoop ? "" : " (kick off with --from-loop)"}:\n${becomesTable(rows)}`);
    const jump = gate?.at === "held" ? { would: "be held: one Needs you row, nothing starts until he picks", ...jumpOut(gate.jump) } : gate?.at === "go" ? { would: "be a jump the PM absorbs", ahead: gate.draft?.ahead ?? gate.jump?.ahead ?? [] } : undefined;
    return { ok: true, dry: true, key, file: store.kickoffFile(key), payload: k, ...(jump ? { jump } : {}), ...(rows ? { becomes: rows, fromLoop: true } : {}), open: c0.plan?.planner ? "the Planner already drawing hears it" : c0.loop ? "a Planner opens beside the loop, which keeps running" : "a Planner opens", lead: by === "task-lead" || liveLead(key) ? "the task lead already open hears it" : "its task lead starts with it, and checks in with its project manager" };
  }
  const t = listTickets().filter((x) => x.status === "open" && x.aliases.some((y) => planKeyOf(y) === key)).sort((p, q) => q.id.localeCompare(p.id))[0] ?? resolveJira(key)?.t ?? no(`no Mission Control ticket for ${key}`);
  // Its task lead first (gh#400), when none is open: the floor's start, with the PM's context just read, so the
  // kick-off below reaches it like a lead already open. What would refuse the kick-off is asked before it opens.
  let lead: Awaited<ReturnType<typeof startLead>> | null = null;
  if (o.lead !== false && by !== "task-lead" && !liveLead(key)) {
    const p0 = store.readPlanFile(key);
    if (p0?.status === "approved") no(`${key}'s plan r${p0.revision} is running: send a Change instead (ops plan change ${key} "<note>")`);
    if (!c0.plan?.planner && c0.workers.some(isActive)) no(`${key} still has agents working on the old path: finish or stop them first`);
    lead = await startLead(t, key, by === "pm" ? "pm" : "workshop", because, { parts, epic });
  }
  const c = readCrew(key);
  if (c.plan?.parked) { delete c.plan.parked; log(c, `${key} is un-parked by its kick-off ("${because}").`); } // a kick-off un-parks (gh#436)
  const io: plan.KickoffIo = { ...planIo(t, key, c), readKickoff: () => store.readKickoffFile(key), saveKickoff: store.saveKickoffFile, file: store.kickoffFile(key) };
  const r = (() => { try { return plan.kickoff(c, { lead: by !== "workshop", because }, k, io); } catch (e) { if (e instanceof plan.Refused) no(e.message); throw e; } })();
  saveCrew(c);
  const jumped = gate?.at === "go" ? await startedJump(gate).catch((e: unknown) => ({ error: `the jump started but wasn't absorbed: ${(e as Error).message.slice(0, 300)}` })) : null;
  return { ok: true, key, hash: k.hash, ...(jumped ? { jump: "error" in jumped ? jumped : jumpOut(jumped) } : gate?.at === "none" && a.jump === true ? { jump: { not: gate.why } } : {}), file: store.kickoffFile(key), ...r, ...(lead ? { lead: { ...lead, brief: undefined } } : {}), note: r.started ? "The Planner is reading, with the project manager's context. Its plan shows on the map once it proposes; nothing is built until Lannon approves." : "A Planner is already drawing this ticket: it has his words now. No second Planner opened." };
}

/** `ops kickoff --epic <EPIC> --because "<his words>" [--dry|--stop]` (gh#347, gh#397): the PM's seat or Lannon's terminal; never a task lead's or a seat's. */
async function kickoffEpicCmd(a: Args) {
  const epic = planKeyOf(str(a.epic) ?? die('usage: ops kickoff --epic <EPIC> --because "<his words>" [--dry|--stop]'));
  if (isIssueKey(epic)) die(`${epic} is a Mission Control epic: its issues plan with ops launch gh#N --plan, not a kick-off`);
  if (!JIRA_KEY.test(epic)) die(`${epic} isn't a Jira key`);
  const because = str(a.because)?.trim() || die('only on Lannon\'s word: pass --because "<what he said>"');
  if (process.env.OPS_SEAT || process.env.OPS_WORKER) die("a seat can't kick off a plan: the project manager, or Lannon from his terminal");
  const sender = currentSessionRole();
  if (sender === "manager") die("a task lead only kicks off its own ticket: ops kickoff <its KEY>");
  if (sender === "pm" && epic !== currentChainScope()) die(`you're ${currentChainScope()}'s project manager: a project manager only kicks off its own project's tickets`);
  const [{ kickoffEpic }, { readRoadmapFile }, parts] = await Promise.all([import("../../lib/kickoff-epic.ts"), import("../../lib/roadmap-store.ts"), import("../../lib/hot-parts.ts")]);
  if (a.stop === true) return out({ ok: true, epic, stopped: parts.dropFloorWord(epic), note: `The beat no longer starts ${epic}'s next ticket; what's in flight carries on.` });
  const map = readRoadmapFile(epic);
  const rows = (map?.dept && DEPT_NAMES[map.dept] ? boardRows(map.dept) : allRows()).filter((r) => r.epic === epic && !r.isEpic);
  if (!rows.length) die(!boardUp() ? `can't read ${epic}'s tickets: Mission Control's board on :3010 isn't answering` : `${epic} has no tickets on any department's board`);
  const by = a.by === "pm" || a.by === "task-lead" || a.by === "workshop" ? a.by : sender === "pm" ? "pm" : "workshop";
  if (a.master === true) return kickoffMasterCmd(a, epic, because, by, rows, map);
  const leads = new Set(listTickets().flatMap((t) => t.segments).filter((g) => g.role === "manager" && g.jira_key).map((g) => planKeyOf(g.jira_key!)));
  // The repo's hot-part board: other projects' planned tickets there, by the first of the epic's tickets with a repo.
  const own = new Set(rows.map((r) => planKeyOf(r.key))), w = { tickets: listTickets(), projects: listProjects() };
  let repo: string | null = null;
  for (const k of own) if ((repo = parts.repoOf(k, w))) break;
  const r = await kickoffEpic(epic, { dry: a.dry === true }, {
    rows: () => rows, roadmap: () => map, crew: readCrew, plan: readPlanFile, hasLead: (k) => leads.has(k),
    holds: () => parts.repoHolds(repo, own), jumps: () => readJumps(epic),
    kick: (k) => kickoffKey(k, because, a, { lead: false }), // its tickets each have a task lead already (hasLead)
  });
  // His word is kept: the beat starts the next ticket when the one before it merges (gh#397), until ops kickoff --epic <EPIC> --stop.
  if (!r.dry && a.beat !== true) parts.keepFloorWord({ epic, because, by, at: now() });
  const said = r.started.length ? (r.dry ? "Nothing started: these would." : "Each started ticket has a Planner drawing (or, with its plan approved, starts its change sets on the beat); nothing is built until Lannon approves its plan.") : r.dry ? "Nothing would start now." : "Nothing started.";
  out({ ok: true, ...r, note: `${said}${r.next.length ? ` ${r.next.length} next: each starts on the beat once the ticket it's after merges.` : ""}` });
}

/** `ops kickoff --epic <EPIC> --master [--phases B,D] --because "<his words>" [--dry]` (gh#460): one task lead and one Planner on the
 *  epic's own key over every open sub-task of the phases' tickets not yet started on their own plans (no --phases: every phase with open, unparked work). The scope is kept
 *  on the epic's crew, so the floor holds those tickets under it, the Planner's check takes their sub-tasks, and the beat runs the plan. */
async function kickoffMasterCmd(a: Args, epic: string, because: string, by: Kickoff["by"], rows: BoardRow[], map: Roadmap | null) {
  const { finishingWord, masterScope, masterPhases, onOwnPlan } = await import("../../lib/kickoff-epic.ts");
  const want = str(a.phases)?.split(",").map((x) => x.trim()).filter(Boolean);
  const got = masterScope({ rows: () => rows, roadmap: () => map, crew: readCrew, plan: readPlanFile }, want);
  const s = typeof got === "string" ? die(got) : got;
  const { READERS, readKickoffParts, SlowSource } = await import("../../lib/kickoff-read.ts");
  // Each ticket's sub-tasks at once, with their criteria; the payload is the epic's, carrying them all.
  // One already started on its ticket's own plan finishes there (its park holds only new starts); the master takes every one not yet started.
  const subs = (await Promise.all(s.tickets.map(async (k) => { const on = onOwnPlan(readCrew(k)); return (await READERS.subtasks(k)).map((x) => ({ ...x, parent: k, ...(x.open && on[x.key.toUpperCase()] ? { on: on[x.key.toUpperCase()] } : {}) })); }))).flat();
  const open = subs.filter((x) => x.open && !x.on), finishing = subs.filter((x) => x.on).map((x) => `${x.key} (${x.parent}): ${finishingWord(x.on!)}`);
  if (!open.length) die(`${s.tickets.join(", ")} have no open sub-task not yet started${subs.length ? "" : " (or Jira didn't answer)"}: nothing for a master plan to build${finishing.length ? `; ${finishing.join("; ")}` : ""}`);
  const parts = await readKickoffParts(epic, { dept: map!.dept, epic }, { ...READERS, subtasks: () => open }).catch((e: unknown) => die(e instanceof SlowSource ? `${e.message}: the kick-off can't be read without it` : String(e)));
  const m: Master = { epic, phases: s.phases, tickets: s.tickets, subtasks: subs.map(({ key, parent, title, status, open, on }) => ({ key, parent, title, status, open, ...(on ? { on } : {}) })), left: s.left, at: now(), by, because };
  const scope = { phases: m.phases, tickets: m.tickets, subtasks: open.length, left: m.left, ...(finishing.length ? { finishing } : {}) };
  if (a.dry === true || a["dry-run"] === true) return out({ ok: true, dry: true, epic, master: scope, would: `one task lead and one Planner on ${epic} over ${masterPhases(m)}: ${open.length} open sub-task${open.length === 1 ? "" : "s"} of ${m.tickets.join(", ")}` });
  // The scope first: the Planner's brief and its check read it; put back as it was if the kick-off refuses.
  const c = readCrew(epic), was = c.master;
  c.master = m;
  log(c, `${epic}'s master plan over ${masterPhases(m)} (${m.tickets.join(", ")}: ${open.length} open sub-tasks not yet started), on Lannon's word ("${because.slice(0, 200)}"). Those tickets open no lead of their own while it runs.${finishing.length ? ` Finishing on their own plans: ${finishing.join("; ")}.` : ""}${m.left.length ? ` Left out: ${m.left.map((x) => `${x.key} ${x.why}`).join("; ")}.` : ""}`);
  saveCrew(c);
  const r = await kickoffKey(epic, because, a, { master: { parts, epic } }).catch((e: unknown) => {
    const back = readCrew(epic);
    if (was) back.master = was; else delete back.master;
    saveCrew(back);
    return die(e instanceof KickRefused ? e.message : String(e));
  });
  // His word is kept, as an epic's kick-off's: once the master plan has merged, the beat starts what's after it.
  const { keepFloorWord } = await import("../../lib/hot-parts.ts");
  keepFloorWord({ epic, because, by, at: now() });
  out({ ...r, master: scope, note: `${r.note} One task lead and one Planner own ${masterPhases(m)}: ${m.tickets.join(", ")} open no lead of their own. Approved once, its change sets run to the end; the first waits only on what's in flight that it meets.` });
}

export const cmds = {
  // ops kickoff <KEY> --because "<his words>" [--by pm|task-lead|workshop] [--dry] (gh#193 193-4): the one
  // trigger. The PM runs it when Lannon says "let's work on <KEY>"; the Workshop's Kick off runs it
  // with --by workshop. The payload is read from the PM's own records (kickoff-read.ts), saved as
  // ~/.ops/plans/<KEY>.kickoff.json, and one Planner opens with it; a second kick-off reaches the
  // Planner already drawing. A project manager only its own epic's tickets, as ops tell; a task lead
  // only its own; never a seat. --dry prints the payload and opens nothing (the Workshop's preview).
  // --timings prints each source's time on stderr, --progress the same as JSON lines (gh#320).
  // --epic <EPIC> (gh#347, gh#397): the epic's next ticket in roadmap order, kicked off as above; two at once only on disjoint
  // north-star parts (kickoff-epic.ts, floor.ts). His word is kept, so the beat starts the next when one merges; --stop ends that.
  // --jump (gh#422): out of the roadmap's order on his word; the PM absorbs it (lib/jump.ts). The Workshop's Kick off needs no flag.
  // --master [--phases B,D] (gh#460): with --epic, one task lead and one Planner on the epic's key over its phases' open sub-tasks (kickoffMasterCmd).
  // --from-loop (gh#331): a ticket on the build loop, onto a plan of its open sub-tasks; without it, one on the loop is refused.
  // Its --dry (or --dry-run) prints what each sub-task becomes (kickoff-loop.ts) and writes nothing.
  async kickoff(a) {
    if (a.epic !== undefined) return kickoffEpicCmd(a);
    const key = planKeyOf(a._[0] ?? die('usage: ops kickoff <JIRA-KEY> --because "<his words>" [--by pm|task-lead|workshop] [--jump] [--from-loop] [--dry] [--timings|--progress], or ops kickoff --epic <EPIC> [--master [--phases B,D]] --because "<his words>" [--dry|--stop]'));
    const because = str(a.because)?.trim() || die('only on Lannon\'s word: pass --because "<what he said>"');
    return kickoffKey(key, because, a).then(out, (e: unknown) => die(e instanceof KickRefused ? e.message : String(e)));
  },
} satisfies Record<string, (a: Args) => void>;
