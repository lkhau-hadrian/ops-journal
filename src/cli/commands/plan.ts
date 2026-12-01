// ops auto|plan|hot|architecture: a big ticket's plan and its auto mode, the hot-file board, the architecture check.
import path from "node:path";
import fs from "node:fs";
import { listProjects, listTickets, now } from "../../lib/store.ts";
import { current as loopCurrent, stepBranch } from "../../lib/build-loop.ts";
import { ensureWorktree, mergeBase } from "../../lib/loop-git.ts";
import { addPing } from "../../lib/pings.ts";
import { log, readCrew, saveCrew, type Crew } from "../../lib/crew.ts";
import type { Ticket } from "../../lib/types.ts";
import { addDecision } from "../../lib/decisions.ts";
import * as plan from "../../lib/plan-cli.ts";
import { BIG_AT, isIssueKey, issueOf, planKeyOf } from "../../lib/plan.ts";
import { draftFile, readPlanFile, savePlan } from "../../lib/plan-store.ts";
import { contextRefusal } from "../../lib/ticket-context.ts";
import { boardFiles, grant as grantHot, holdsOf, mcPlans, mcRebaseHolds, readBoard } from "../../lib/hot-files.ts";
import { Refused as IssueRefused, stepDone } from "../../lib/plan-issue.ts";
import { scheduleIssue, planIo, scheduleSteps, restackSteps, drainDesk, loopCwd } from "../seats.ts";
import { carryTranscript, findTranscript, projectDirOf } from "../../lib/harvest.ts";
import { type Args, str, out, die, git, JIRA_KEY, resolveJira, MC_SCOPE, roleWord, currentSessionRole, leadHome, askOf, askNote, subtasksOfKey, planEpic } from "../shared.ts";
import { readRoadmapFile } from "../../lib/roadmap-store.ts";
import { SeatTaken } from "../../lib/seat-panes.ts";

/** Approve's Jira step (gh#328, plan-cli writeDates): each open sub-task's Target dates from its change set, never Due date. An issue's plan has none. */
async function writePlanDates(key: string): Promise<plan.DatesWritten | { error: string }> {
  if (isIssueKey(key)) return { wrote: [], skipped: [], failed: [] };
  const { deckForWrite, setSubtaskDates } = await import("../../lib/plan-deck-read.ts");
  const c = readCrew(key);
  let dept = "";
  try {
    const w = await plan.writeDates(c, { read: () => readPlanFile(key), save: savePlan, now,
      deck: async (p) => { const d = await deckForWrite(key, p, now()); if (d) dept = d.dept; return d; },
      setDates: (sub, p) => setSubtaskDates(dept, sub, p) });
    saveCrew(c);
    return w;
  } catch (e) { if (e instanceof plan.Refused) return { error: e.message }; throw e; }
}
/** What the Jira step did, in one line for the answer. */
const datesWords = (key: string, w: plan.DatesWritten | { error: string }) => "error" in w ? `Jira's sub-task dates weren't written: ${w.error}`
  : !w.wrote.length && !w.failed.length ? "Jira's sub-tasks already have these Target dates; nothing written."
  : `Jira: ${w.wrote.length} of ${w.wrote.length + w.failed.length} sub-task${w.wrote.length + w.failed.length === 1 ? "" : "s"} given their change set's Target start and end${w.failed.length ? `; ops plan write ${key} writes the rest` : ""}. Due dates left alone.`;

/** Revision n of a plan approved on his word (the map's button, or ops floor approve): its steps started, then the deck's dates on Jira. */
export async function approvePlan(t: Ticket | null, key: string, c: Crew, n: number, because: string, io: () => plan.PlanIo): Promise<Record<string, unknown>> {
  if (!plan.onPlan(c)) throw new plan.Refused(`${key} isn't on a plan`);
  const r = plan.approve(c, n, { lead: false, because }, io()); saveCrew(c);
  // An issue's steps aren't started by the Jira scheduler (gh#191): the issue's own runner takes them.
  if (isIssueKey(key)) { const s = scheduleIssue(t!, issueOf(key)!); return { ok: true, key, approved: r.revision, steps: r.steps.length, ...s, note: s.started ? `Approved. ${s.started}'s Builder starts on ${s.branch}, from origin/main; the steps after it start one at a time, each once the one before has merged.` : `Approved, but no step could start: ${s.why ?? "see ops plan show"}` }; }
  const s = scheduleSteps(t!, key);
  // Then the deck's dates on Jira (gh#328): each open sub-task's Target start and end, never Due date.
  const w = await writePlanDates(key);
  return { ok: true, key, approved: r.revision, steps: r.steps.length, started: s.started, jira: w, note: `${s.started.length ? `Approved. ${s.started.join(", ")} started; the rest start one at a time as what they wait on merges. Each step's PR opens and merges on your word.` : "Approved. Nothing could start yet: ops plan show for why."} ${datesWords(key, w)}` };
}

export const cmds = {
  // ops auto <KEY> on|off --because "<his words>" (gh#193 193-7): auto mode's switch, per ticket. On, a
  // proposed plan with no error is approved for him at once (gh#345, plan-cli.ts autoApprove), and
  // an approved plan runs without stopping for him: what §8.1 holds goes to the Workshop's list instead of
  // Needs you. It never merges, never holds a must-ask, a PR to merge or a seat only he can unstick;
  // never on a Mission Control issue. Each switch is a line in the decision log.
  async auto(a) {
    const usage = 'usage: ops auto <JIRA-KEY> on|off --because "<his words>"';
    const key = planKeyOf(a._[0] ?? die(usage)), v = a._[1];
    if (v !== "on" && v !== "off") die(usage);
    const because = str(a.because)?.trim() || die('only on Lannon\'s word: pass --because "<what he said>"');
    if (process.env.OPS_SEAT || process.env.OPS_WORKER) die("a seat can't switch auto mode: Lannon from the Workshop, or the task lead or project manager on his word");
    const { autoAllowed } = await import("../../lib/auto.ts");
    if (!autoAllowed(key)) die(`${key} is a Mission Control issue: auto mode is never on for one (Lannon reviews every one of their diffs himself)`);
    if (!JIRA_KEY.test(key)) die(`${key} isn't a Jira key`);
    const sender = currentSessionRole(), at = now(), on = v === "on";
    const by = sender ? `${roleWord(sender) ?? sender}, on Lannon's word` : "Lannon";
    const c = readCrew(key);
    c.auto = { on, at, by, words: because.slice(0, 400) };
    log(c, `${by} switched auto mode ${v} for ${key}: "${because.slice(0, 160)}". ${on ? "A plan proposed with no error is approved for him at once, its warnings said in his bell, and it runs without stopping for him; a plan with an error or a sub-task left out, a must-ask, a PR to merge and a seat only he can unstick still reach him, and merging stays his." : "Every ping reaches him again, as before."}`);
    saveCrew(c);
    addDecision({ key, id: `auto:${at}`, question: `Auto mode on ${key}`, options: ["on", "off"], recommend: null, because, choice: on ? 0 : 1, answer: on ? "(a) on" : "(b) off", by: "Lannon", from: by, changes: on ? "a proposed plan with no error and no sub-task left out is approved for him; pings §8.1 holds go to the Workshop, not Needs you" : "plans wait on his approval, and every ping reaches Needs you again" });
    return out({ ok: true, key, auto: c.auto, note: on ? "Auto mode is on: the next plan proposed with no error and no sub-task left out is approved for you (any warnings come to your bell as an FYI), and it runs to PRs ready without stopping for you, except a must-ask question, a PR to merge, or a seat only you can unstick. Merging stays yours." : "Auto mode is off: plans wait on your approval, and every ping reaches you again." });
  },
  // ops plan — a big ticket's plan (gh#174, docs/plans-on-the-map.md). Lannon's commands take --because
  // (from the app, or the task lead with --by task-lead quoting him); the Planner's are propose and ask.
  //   ops plan start <KEY> --because "…"           a Planner opens; nothing is built until he approves
  //   ops plan show <KEY> [--json]                   the plan, its status, and what the check said
  //   ops plan propose <KEY> --file <draft.json>     the Planner: checked, refused with every reason, or saved as r+1
  //   ops plan ask <KEY> "<question>" --options …    the Planner: one question for Lannon, with a default (#171)
  //   ops plan tell <KEY> "<words>" [--question id]  Lannon's answer or words, typed into the Planner's window
  //   ops plan change <KEY> "<note>"                 Lannon: back to the Planner with his note; r+1 replaces it
  //   ops plan approve <KEY> --revision <n> --because "…"   Lannon: that revision, exactly; nothing builds yet
  //   ops plan skip <KEY> --because "…"              Lannon: no plan, today's loop
  //   ops plan wake <KEY>                            the Planner's window again (its own conversation)
  //   ops plan next <KEY>                            the scheduler: start the steps that may start now (the heartbeat runs it too)
  //   ops plan write <KEY>                           Jira's sub-tasks: the Target dates an approved revision still owes, never Due date
  //   ops plan move <KEY> <S1> [--worktree <path>|--from <ref>] [--dry]   a started step to its project's repo, seats and conversation kept (gh#408)
  plan(a) {
    const sub = a._.shift();
    const usage = "usage: ops plan start|show|propose|ask|tell|change|approve|skip|wake|next|park|unpark|hold|release|focus|write <JIRA-KEY|gh#N> …";
    const key = planKeyOf(a._[0] ?? process.env.OPS_LAUNCH_JIRA ?? die(usage));
    // One of Mission Control's own GitHub issues (gh#191): its ticket is found by its gh#N alias, never in Jira.
    const issue = isIssueKey(key);
    if (!JIRA_KEY.test(key) && !issue) die(`${key} isn't a Jira key or gh#<issue>`);
    const found = listTickets().filter((x) => x.status === "open" && x.aliases.some((y) => planKeyOf(y) === key)).sort((p, q) => q.id.localeCompare(p.id))[0];
    const t = found ?? (issue ? null : resolveJira(key)?.t ?? die(`no Mission Control ticket for ${key}`));
    const c = readCrew(key);
    // The plan's world, made when a command needs it: an issue with no ticket can still be shown.
    let made: plan.PlanIo | null = null;
    const io = () => (made ??= planIo(t ?? die(`${key} has no Mission Control ticket yet: start it from its leaf on the map`), key, c));
    const b = { lead: a.by === "manager" || a.by === "task-lead", because: str(a.because)?.trim() };
    const run = <T,>(fn: () => T): T => { try { return fn(); } catch (e) { if (e instanceof plan.Refused || e instanceof SeatTaken) die((e as Error).message); throw e; } };
    const planned = () => (plan.onPlan(c) ? c : die(`${key} isn't on a plan${c.plan?.skipped ? " (it was skipped: it runs on the build loop)" : `: ops plan start ${key}`}`));
    // Lannon's switches: no Builder, Reviewer or Planner window may approve, change or skip its own plan.
    const lannons = () => { if (process.env.OPS_SEAT || process.env.OPS_WORKER) die(`only Lannon (from the app, or the task lead on his word) can ${sub} a plan; a seat can't`); };
    switch (sub) {
      case "start": {
        lannons();
        const subs = issue ? null : subtasksOfKey(key);
        if (a.dry === true) return out({ ok: true, dry: true, key, open_subtasks: subs?.filter((x) => x.open).length ?? null, big: (subs?.filter((x) => x.open).length ?? 0) >= BIG_AT, would: c.plan && !c.plan.skipped ? "wake the Planner" : "start a Planner" });
        const r = run(() => plan.start(c, b, io())); saveCrew(c);
        return out({ ok: true, key, plan: r.plan.status, revision: r.plan.revision, planner: r.surface, worktree: c.plan!.planner!.worktree, note: "The Planner is reading. Its plan shows on the map once it proposes it; nothing is built until you approve." });
      }
      case "show": {
        const p = readPlanFile(key);
        if (a.json === true) return out({ key, plan: p, crew: c.plan ?? null });
        console.log(plan.render(p, c));
        return;
      }
      case "propose": {
        const file = str(a.file) ?? draftFile(key);
        const raw = (() => { try { return JSON.parse(fs.readFileSync(path.resolve(file.replace(/^~(?=\/)/, process.env.HOME!)), "utf8")) as unknown; } catch (e) { return die(`can't read the draft ${file}: ${(e as Error).message}`); } })();
        const p = planned();
        const r = run(() => plan.propose(p, raw, io())); saveCrew(c);
        // Proposed without its context file (gh#291): said now, since no step's Builder starts until it's there.
        const noContext = contextRefusal(key);
        // Auto mode approved it on his switch (gh#345): its steps start as on his own approve. Merging stays his.
        if (r.auto && "approved" in r.auto) {
          process.on("SIGHUP", () => {}); // this is the Planner's window, closed below: finish first
          const s = scheduleSteps(t!, key);
          const after = readCrew(key);
          if (plan.onPlan(after)) { plan.retirePlanner(after, r.plan.revision, io()); saveCrew(after); }
          return void writePlanDates(key).then((w) => out({ ok: true, key, revision: r.plan.revision, status: r.plan.status, approved_by: "auto", steps: r.plan.steps.length, started: s.started, jira: w, warnings: noContext ? [noContext] : [], note: `Auto mode approved r${r.plan.revision} on Lannon's switch${s.started.length ? `: ${s.started.join(", ")} started` : ""}. ${datesWords(key, w)} End your turn with one line saying so; each step's PR still merges only on his word.` }));
        }
        return out({ ok: true, key, revision: r.plan.revision, status: r.plan.status, steps: r.plan.steps.length, warnings: [...r.warnings.map((w) => w.text), ...(noContext ? [noContext] : [])], ...(r.auto && "waits" in r.auto ? { auto_waits: r.auto.waits } : {}), note: `r${r.plan.revision} is on the map and in Lannon's Needs you. End your turn with one line saying so; nothing is built until he approves.` });
      }
      case "ask": {
        const p = planned();
        const q = askOf(a, a._.slice(1).join(" "), "the Planner", `ops plan ask ${key}`);
        run(() => plan.ask(p, q, io())); saveCrew(c);
        return out({ ok: true, waiting: true, question: q.id, note: askNote(q) });
      }
      case "tell": {
        const p = planned();
        const text = a._.slice(1).join(" ").trim() || die(`usage: ops plan tell ${key} "<words>" [--question <id>]`);
        const r = run(() => plan.tell(p, text, io(), str(a.question))); saveCrew(c);
        return out({ ok: true, sent: r.typed });
      }
      case "change": {
        lannons();
        const p = planned();
        const note = a._.slice(1).join(" ").trim() || str(a.note) || die(`usage: ops plan change ${key} "<what to change>"`);
        const r = run(() => plan.change(p, note, b, io())); saveCrew(c);
        return out({ ok: true, key, status: r.status, revision: r.revision, note: "The Planner has your note and redraws; the next revision replaces this one on the map." });
      }
      // ops plan edit <KEY> --revision <n> --edits '<json>' [--note "…"] --because "…" (gh#193 193-5): his own
      // edits to the proposed revision (checks, the cap, dependencies), through the check, saved as r+1.
      case "edit": {
        lannons();
        const p = planned();
        const raw = str(a.edits) ?? die(`usage: ops plan edit ${key} --revision <n> --edits '[{"op":"cap","cap":2}]' [--note "…"] --because "…"`);
        const edits = (() => { try { const j = JSON.parse(raw.startsWith("[") ? raw : fs.readFileSync(raw, "utf8")) as unknown; return Array.isArray(j) ? (j as plan.EditList) : die("--edits is a JSON list of edits"); } catch (e) { return die(`can't read --edits: ${(e as Error).message}`); } })();
        const n = Number(a.revision);
        if (!Number.isInteger(n) || n < 1) die("--revision <n>: the revision on the map he edited");
        const r = run(() => plan.edit(p, n, edits, str(a.note) ?? "", b, io())); saveCrew(c);
        return out({ ok: true, key, revision: r.plan.revision, status: r.plan.status, warnings: r.warnings.map((w) => w.text), note: `r${r.plan.revision} is on the map with his edits; it waits on his approval.` });
      }
      case "approve": {
        lannons();
        if (b.lead || currentSessionRole()) die("approving a plan is Lannon's button on the map; the task lead never approves one");
        planned();
        const n = Number(str(a.revision) ?? NaN);
        if (!Number.isInteger(n) || n < 1) die(`say which revision you approve: --revision <n> (the one on the map; ops plan show ${key})`);
        return void approvePlan(t, key, c, n, b.because ?? "", io).then(out, (e: unknown) => { if (e instanceof plan.Refused || e instanceof SeatTaken) die((e as Error).message); throw e; });
      }
      // ops plan write <KEY> (gh#328): what the approved revision still owes Jira's sub-tasks, as ops roadmap write does.
      case "write": {
        if (issue) die(`${key} is a Mission Control issue: its steps have no Jira sub-tasks to write`);
        return void writePlanDates(key).then((w) => { if ("error" in w) die(w.error); out({ ok: true, key, jira: w, note: datesWords(key, w) }); });
      }
      case "move": {
        // A step started in the wrong repo (its ticket was filed under the wrong project, gh#408) moves to a worktree in its
        // project's repo. One its Builder already made is adopted, never a second: --worktree names it, else any worktree there
        // on the step's branch; only with neither is one made (from --from, else main). Its item, seats, windows and
        // conversations stay as they are; the old worktree goes once no window is in it. Work in the old repo can't move.
        // Each seat's conversation is copied into the new cwd's ~/.claude/projects folder, so claude --resume there finds it (gh#443).
        lannons();
        if (issue) die(`${key} is a Mission Control issue: its steps run in this repo`);
        const p = planned(), id = (a._[1] ?? die(`usage: ops plan move ${key} <S1> [--from <ref>] [--dry]`)).toUpperCase();
        const l = p.plan.steps?.[id] ?? die(`${id} hasn't started on ${key}'s plan: it starts in its project's repo by itself`);
        const repo = (t?.project_id ? listProjects().find((x) => x.id === t.project_id)?.repo : null) ?? die(`ticket ${t?.id}'s project has no repo to move to`);
        if (!fs.existsSync(repo)) die(`${repo} isn't on this machine`);
        const top = git(repo, "rev-parse", "--show-toplevel"), was = (() => { try { return git(l.worktree, "rev-parse", "--show-toplevel"); } catch { return l.repo; } })();
        if (was === top || l.repo === top) die(`${id} already works in ${top}`);
        // Its work so far: commits on its branch and changed files, in the old repo. Another repo can't take them.
        const commits = (() => { try { return git(l.worktree, "log", "--oneline", `${l.base}..HEAD`); } catch { return ""; } })();
        const dirty = (() => { try { return git(l.worktree, "status", "--porcelain"); } catch { return ""; } })();
        if (commits || dirty) die(`${id} has work in ${l.worktree} (${commits ? `${commits.split("\n").length} commit(s)` : ""}${commits && dirty ? ", " : ""}${dirty ? `${dirty.split("\n").length} changed file(s)` : ""}): it can't move to another repo. Carry it over by hand, then move`);
        const from = str(a.from) ? (() => { try { return git(top, "rev-parse", "--verify", `${str(a.from)}^{commit}`); } catch { return die(`${top} has no ${str(a.from)}: git fetch there first`); } })() : undefined;
        // The worktrees already in the project's repo, with their branches: a step that moved itself is one of them.
        const trees = git(top, "worktree", "list", "--porcelain").split("\n\n").map((b) => ({ path: b.match(/^worktree (.+)$/m)?.[1] ?? "", branch: b.match(/^branch refs\/heads\/(.+)$/m)?.[1] ?? "" })).filter((x) => x.path);
        const real = (f: string) => { try { return fs.realpathSync(f); } catch { return f; } };
        const named = str(a.worktree) ? path.resolve(str(a.worktree)!.replace(/^~(?=\/)/, process.env.HOME!)) : null;
        const own = named ? trees.find((x) => real(x.path) === real(named)) ?? die(`${named} isn't a worktree of ${top}`) : trees.find((x) => x.branch === stepBranch(key, id));
        if (own && !own.branch) die(`${own.path} is on no branch: check out the step's branch there first`);
        const open = new Set([l.seats.builder.surface, l.seats.reviewer.surface].filter(Boolean));
        const sessions = [l.seats.builder, l.seats.reviewer].flatMap((s) => (s.session ? [{ role: s.role, session: s.session }] : []));
        if (a.dry === true) return out({ ok: true, dry: true, key, step: id, from: l.worktree, to_repo: top, ...(own ? { would_adopt: own.path, branch: own.branch } : { would_make: true, from_ref: from ?? "origin/main" }), item: loopCurrent(l)?.key ?? null,
          would_carry: sessions.map((s) => ({ ...s, from: findTranscript(s.session), to_dir: own ? projectDirOf(loopCwd(t!, { ...l, worktree: own.path })) : "the new worktree's project folder" })) });
        const wt = own ? { worktree: own.path, branch: own.branch, base: from ?? mergeBase(own.path), made: false } : ensureWorktree(top, key, id, from);
        const old = { repo: l.repo, worktree: l.worktree, branch: l.branch };
        Object.assign(l, { repo: top, worktree: wt.worktree, branch: wt.branch, base: wt.base });
        for (const seat of [l.seats.builder, l.seats.reviewer]) Object.assign(seat, { repo: top, worktree: wt.worktree, branch: wt.branch });
        // Its seats' conversations, copied where a resume from the new cwd looks; the old copies stay.
        const cwd = loopCwd(t!, l);
        const carried = sessions.map((s) => {
          try { const r = carryTranscript(s.session, cwd); return { ...s, ...(r === "there" ? { there: true } : r ? { from: r.from, to: r.to } : { missing: true }) }; }
          catch (e) { return { ...s, failed: (e as Error).message.slice(0, 160) }; }
        });
        const carriedWords = carried.map((s) => ` Its ${s.role}'s conversation (${s.session.slice(0, 8)}) ${"to" in s ? `was copied to ${path.dirname(s.to!)}` : "there" in s ? "was already reachable there" : "missing" in s ? "has no transcript on this machine: its next wake opens fresh" : `couldn't be copied (${s.failed}): its next wake opens fresh`}.`).join("");
        // The old worktree goes now only when no seat's window could be sitting in it.
        let dropped = false;
        if (!open.size) { try { git(old.repo, "worktree", "remove", old.worktree); git(old.repo, "branch", "-D", old.branch); dropped = true; } catch { /* left for by hand */ } }
        log(p, `${id} of ${key}'s plan moved from ${old.worktree} to ${wt.worktree} (${wt.made ? "made" : "already there, adopted"}, ${wt.branch} at ${wt.base.slice(0, 7)}), its project's repo. Its item, seats and conversations are kept.${carriedWords}${dropped ? " The old worktree is gone." : ""}`, null, loopCurrent(l)?.key);
        saveCrew(c);
        return out({ ok: true, key, step: id, worktree: wt.worktree, branch: wt.branch, base: wt.base, adopted: !wt.made, item: loopCurrent(l)?.key ?? null, carried,
          old_worktree: dropped ? null : old.worktree, ...(dropped ? {} : { remove_later: `git -C ${old.repo} worktree remove ${old.worktree} && git -C ${old.repo} branch -D ${old.branch}` }),
          note: `${id} works in ${wt.worktree} now. Its Builder's window is still where it was: tell it to work there from now on (ops agent tell <its sub-task> builder "…").` });
      }
      case "next": {
        if (issue) return out({ ok: true, key, ...scheduleIssue(t!, issueOf(key)!) }); // its own runner, one step at a time (gh#221)
        // By hand or from the heartbeat: stacked steps whose base moved are restacked, the Reviewer moves on, then what may start starts.
        const moved = restackSteps(t!, key);
        drainDesk(t!, key);
        const r = scheduleSteps(t!, key);
        return out({ ok: true, key, restacked: moved, started: r.started, ready: r.ready });
      }
      case "step": {
        // ops plan step gh#N S1 done --summary "…": an issue's step Builder says its step is built (gh#221).
        const id = (a._[1] ?? "").toUpperCase(), verb = a._[2];
        if (!issue || verb !== "done" || !/^S[1-9]\d*$/.test(id)) die(`usage: ops plan step gh#<N> <S1> done --summary "<what you built>"`);
        const p = planned();
        run(() => { try { return stepDone(p, id, str(a.summary) ?? ""); } catch (e) { if (e instanceof IssueRefused) die(e.message); throw e; } });
        saveCrew(c);
        addPing({ kind: "complete", key, dept: "mc", subtask: id, title: `${key} ${id} is ready for your review`, body: str(a.summary) });
        return out({ ok: true, key, step: id, note: `${id} is ready for Lannon's review on the map. Tell him in a few lines, with each criterion and what shows it met; the next step starts once its PR merges.` });
      }
      case "skip": {
        lannons();
        run(() => plan.skip(c, b, io())); saveCrew(c);
        return out({ ok: true, key, skipped: true, note: `${key} runs on the build loop as today: ops agent hand <SUB-TASK>.` });
      }
      // ops plan park|unpark <KEY> --because "<his words>" (gh#436): one ticket per project; a parked one starts no step.
      // ops plan hold|release <KEY> <step> --until <owner/repo>#<n> --because "<his words>" (1 Dec): the step's PR waits on that one.
      case "hold":
      case "release": {
        lannons();
        const words = b.because || die(`only on Lannon's word: ops plan ${sub} ${key} <step> … --because "<what he said>"`);
        const p = planned(), id = (a._[1] ?? "").toUpperCase();
        if (!p.plan.steps?.[id] && !readPlanFile(key)?.steps.some((s) => s.id === id)) die(`${key} has no step ${id || "(none given)"}`);
        const role = currentSessionRole(), by = role ? `${roleWord(role) ?? role}, on Lannon's word` : "Lannon";
        if (sub === "hold") {
          const pr = str(a.until) ?? die(`which PR? --until <owner/repo>#<n> or <owner/repo>:<branch>`);
          if (!/^[\w.-]+\/[\w.-]+(#\d+|:[\w./-]+)$/.test(pr)) die(`--until is <owner/repo>#<n> (Hadrian-MTV/litt#220) or <owner/repo>:<branch> (Hadrian-MTV/litt:agent/entapps-1066-followup-2)`);
          (p.plan.prWaits ??= {})[id] = { pr, because: words, by, at: now() };
          log(p, `${id}'s PR waits on ${pr} (${by}: "${words}"). Nobody opens it until that merges; it lifts by itself then.`);
        } else if (p.plan.prWaits?.[id]) { delete p.plan.prWaits[id]; log(p, `${id}'s PR hold is lifted (${by}: "${words}").`); }
        saveCrew(c);
        return out({ ok: true, key, step: id, held: sub === "hold", until: p.plan.prWaits?.[id]?.pr ?? null });
      }
      // ops plan focus <KEY> (--phase B[,D] | --steps S1,S3) | --clear --because "<his words>" (1 Dec, "B first"): only those steps start.
      case "focus": {
        lannons();
        const words = b.because || die(`only on Lannon's word: ops plan focus ${key} --phase <id> --because "<what he said>"`);
        const p = planned(), pf = readPlanFile(key) ?? die(`${key} has no plan`);
        const role = currentSessionRole(), by = role ? `${roleWord(role) ?? role}, on Lannon's word` : "Lannon";
        if (a.clear === true) { delete p.plan.focus; log(p, `${key}'s focus is cleared (${by}: "${words}"): every due step starts again.`); saveCrew(c); return out({ ok: true, key, focus: null }); }
        let steps: string[] = [], phases: string[] | undefined;
        if (str(a.steps)) steps = str(a.steps)!.split(",").map((x) => x.trim().toUpperCase()).filter(Boolean);
        else if (str(a.phase)) {
          phases = str(a.phase)!.split(",").map((x) => x.trim().toUpperCase()).filter(Boolean);
          // A step is in a phase by its sub-tasks' tickets on the epic's roadmap (a master plan's sub-tasks name their ticket).
          const m = p.master, map = readRoadmapFile(m?.epic ?? planEpic(key) ?? key);
          const phaseOf = new Map((map?.rows ?? []).map((r) => [r.key.toUpperCase(), r.phase?.id?.toUpperCase() ?? null]));
          const parentOf = new Map((m?.subtasks ?? []).map((s) => [s.key.toUpperCase(), s.parent.toUpperCase()]));
          steps = pf.steps.filter((s) => [s.subtask, ...(s.subtasks ?? [])].filter((x): x is string => !!x).some((k) => phases!.includes(phaseOf.get(parentOf.get(k.toUpperCase()) ?? key.toUpperCase()) ?? ""))).map((s) => s.id);
          if (!steps.length) die(`no step of ${key}'s plan is in phase ${phases.join(", ")} on ${m?.epic ?? key}'s roadmap`);
        } else die(`which steps? --phase <id>[,<id>] or --steps S1,S3, or --clear`);
        const bad = steps.filter((id) => !pf.steps.some((s) => s.id === id));
        if (bad.length) die(`${key}'s plan has no ${bad.join(", ")}`);
        p.plan.focus = { steps, ...(phases ? { phases } : {}), because: words, by, at: now() };
        log(p, `${key}'s plan focuses on ${phases ? `phase ${phases.join(", ")} (${steps.join(", ")})` : steps.join(", ")} (${by}: "${words}"): only those start; running steps finish; the rest wait.`);
        saveCrew(c);
        return out({ ok: true, key, focus: steps, ...(phases ? { phases } : {}), note: `Only ${steps.join(", ")} start from now; steps already running finish. ops plan focus ${key} --clear lifts it.` });
      }
      case "park":
      case "unpark": {
        lannons();
        const words = b.because || die(`only on Lannon's word: ops plan ${sub} ${key} --because "<what he said>"`);
        const p = planned(), role = currentSessionRole(), by = role ? `${roleWord(role) ?? role}, on Lannon's word` : "Lannon";
        if (sub === "park") { p.plan.parked = { at: now(), because: words, by }; log(p, `${key} is parked (${by}: "${words}"). No step starts until it's un-parked; the ones running finish.`); }
        else if (p.plan.parked) { delete p.plan.parked; log(p, `${key} is un-parked (${by}: "${words}"). Its due steps start on the next beat.`); }
        saveCrew(c);
        return out({ ok: true, key, parked: sub === "park", running: Object.keys(p.plan.steps ?? {}), note: sub === "park" ? `${key} starts no new step until ops plan unpark ${key} or its next kick-off.` : `${key}'s due steps start on the next beat (or ops plan next ${key}).` });
      }
      case "wake": {
        const p = planned();
        const s = run(() => plan.wakePlanner(p, io(), a._.slice(1).join(" ").trim() || undefined)); saveCrew(c);
        return out({ ok: true, key, planner: s });
      }
      default: die(usage);
    }
  },
  // ops roadmap propose|change|approve|write|show <EPIC> (gh#195, docs/pm-workshop.md §4): an epic's roadmap.
  // The PM proposes it and changes it on his words; only Lannon approves, and Approve writes each open
  // ticket's target dates to Jira once, leaving Due date alone (roadmap-cli.ts). A gh#N epic (gh#317)
  // reads GitHub and is never written: its dates stay in ~/.ops.
  // ops hot [grant <file> <KEY> <step> --because "<the Director's words>"] (gh#259): the hot-file board.
  // Which ticket holds flow-map.tsx, ops.ts and docs-reader.tsx now, which steps wait on them and why,
  // and the Director's word letting one through anyway (a PM's, a task lead's or a Builder's isn't).
  hot(a) {
    if (a._[0] === "grant") {
      const [, file, rawKey, step] = a._;
      if (!file || !rawKey || !step) die('usage: ops hot grant <file> <KEY> <step> --because "<why both may build on it at once>"');
      const role = process.env.OPS_ROLE, seat = process.env.OPS_SEAT || process.env.OPS_WORKER;
      if (seat || (role && role !== "director" && role !== "vp")) die("letting a step build on a held hot file is the Director's word (or Lannon's): a project manager, task lead or Builder asks the Director");
      const key = planKeyOf(rawKey);
      try {
        const g = grantHot({ file, key, step: step.toUpperCase(), because: str(a.because) ?? "", by: role ? `${role}.${process.env.OPS_CHAIN_SCOPE || MC_SCOPE}` : "lannon" });
        return out({ ok: true, ...g, note: `${key} ${g.step} may start on ${path.basename(g.file)} now: it does on the next beat, or ops plan next ${key}` });
      } catch (e) { return die((e as Error).message); }
    }
    const holds = [...holdsOf(mcPlans(leadHome())), ...mcRebaseHolds(leadHome())], b = readBoard();
    return out({ files: boardFiles().map((f) => ({ file: f, heldBy: holds.filter((h) => h.file === f).map((h) => ({ key: h.key, step: h.step, since: h.since })) })), waits: b.waits, grants: b.grants });
  },
  // ops architecture <KEY|gh#N> [--send] [--epic <EPIC>] [--json] (gh#358): what a finished plan's code did to
  // the architecture, from git and gh. --send saves it for the completion report, tells the epic's PM and drafts
  // the north star's next version where a part changed shape; the north star itself waits on Lannon's approve.
  async architecture(a) {
    const key = planKeyOf(a._[0] ?? die("usage: ops architecture <JIRA-KEY|gh#N> [--send] [--epic <EPIC>] [--json]"));
    if (!JIRA_KEY.test(key) && !isIssueKey(key)) die(`${key} isn't a Jira key or gh#<issue>`);
    const ar = await import("../../lib/architecture-read.ts"), { archLine, archText } = await import("../../lib/architecture.ts");
    try {
      const r = ar.runArchitecture(key, await ar.liveArchIo(leadHome()), { send: a.send === true, ...(str(a.epic) ? { epic: planKeyOf(str(a.epic)!) } : {}) });
      if (a.json === true) return out({ ok: true, ...r });
      if (a.send !== true) return console.log(archText(r.report, { draft: r.draft, blueprint: r.blueprint }));
      out({ ok: true, key, line: archLine(r.report), pm: r.pm, told: r.told, draft: r.draft?.path ?? null, report: ar.architectureFile(key) });
    } catch (e) { if (e instanceof ar.Failed && a.send === true) die(`${e.message}. Recorded as failed: the heartbeat won't ask again`); if (e instanceof ar.Refused) die(e.message); throw e; }
  },
} satisfies Record<string, (a: Args) => void>;
