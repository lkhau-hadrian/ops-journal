// ops agent: the crew (workers, reviewers) and the two-seat loop's steps.
import path from "node:path";
import fs from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { OPS_HOME, getTicket, listProjects, listTickets, now, runningSegments, runningTickets } from "../../lib/store.ts";
import { findTranscript, transcriptFrom, transcriptTurns } from "../../lib/harvest.ts";
import { openSurfaces } from "../../lib/surface.ts";
import type { Ticket } from "../../lib/types.ts";
import { jiraGet } from "../../lib/jira.ts";
import { askClaude, extractJson } from "../../lib/claude.ts";
import { publishReport, updateReport, validateReport, type ReportInput } from "../../lib/report.ts";
import { addPing, markSeenWhere } from "../../lib/pings.ts";
import { MAX_WORKERS, addWorker, buildingOnTop, find, findWorker, handOnRefusal, holder, isActive, isDone, log, readCrew, resumeRefusal, saveCrew, set, type Crew, type Worker } from "../../lib/crew.ts";
import { approved as isApproved, current as loopCurrent, find as loopFind, fromWorkers, render as renderLoop, type Item, type Loop, type SeatRole } from "../../lib/build-loop.ts";
import * as loop from "../../lib/loop-cli.ts";
import { parseScore, sheetVerdict } from "../../lib/criteria.ts";
import { baseOnMain, ensureWorktree, prState, pushLeased, repoSlug, resetToMain } from "../../lib/loop-git.ts";
import { leanPush } from "../../lib/lean-push.ts";
import { parkedOn } from "../../lib/lean-read.ts";
import { commitPrAssets, loopPrText } from "../../lib/loop-pr.ts";
import { answerText, askBody, choiceOf, optionLabel } from "../../lib/ask.ts";
import { addDecision } from "../../lib/decisions.ts";
import * as plan from "../../lib/plan-cli.ts";
import * as checks from "../../lib/plan-check.ts";
import { readEvidence, evidenceText, type Evidence } from "../../lib/check-evidence.ts";
import { defaultStart, shoot, shotEvidence } from "../../lib/check-shot.ts";
import { readPlanFile } from "../../lib/plan-store.ts";
import { stepOf as planStepOf, stepView } from "../../lib/plan-run.ts";
import { deskIo, releaseDesk, settleBuilder } from "../../lib/plan-desk.ts";
import { prHold, restackDue } from "../../lib/plan-stack.ts";
import { prWaitHold } from "../../lib/pr-wait.ts";
import { workerBrief, reviewerBrief } from "../briefs.ts";
import { nudgeManager, closeAgentWindow, launchEnv, seatScript, spawnClaude, typeInto, notDelivered, loopCwd, seatEnv, loopIo, scheduleSteps, restackSteps, drainDesk, openPrOfBranch } from "../seats.ts";
import { type Args, arr, str, out, die, JIRA_KEY, resolveJira, deptOf, git, opsBinPath, askOf, askNote, subtasksOfKey, planEpic } from "../shared.ts";
import { planKeyOf } from "../../lib/plan.ts";
import { SeatTaken } from "../../lib/seat-panes.ts";

/** The worker's own session, so a ping can open how it did the work. */
function workerSession(w: Worker): { ticketId: string; segmentId: string } | undefined {
  for (const t of listTickets()) { const s = [...t.segments].reverse().find((x) => x.worker_id === w.id); if (s) return { ticketId: t.id, segmentId: s.id }; }
  return undefined;
}
const reportUrl = (dir: string) => `/api/report/${path.basename(path.dirname(dir))}/${path.basename(dir)}/index.html`;
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);

/** The manager's verdict on approved work: ready to merge or not, and the evidence. */
function managerVerdict(key: string, w: Worker, r: Worker): Worker["verdict"] {
  let commits = "", stat = "";
  try { commits = git(w.worktree, "log", "--oneline", `${w.base}..HEAD`); stat = git(w.worktree, "diff", "--stat", `${w.base}...HEAD`); } catch {}
  const prompt = [
    `You are the manager agent for Jira ticket ${key}. A worker finished sub-task ${w.subtask} and a reviewer approved it. Decide whether it's ready for Lannon to merge.`,
    `Worker's summary: ${w.summary ?? ""}`, `Worker's tests: ${w.tests ?? ""}`, `Reviewer's notes: ${r.notes ?? ""}`,
    `Commits:\n${commits || "(none)"}`, `Files changed:\n${stat || "(none)"}`,
    `Answer with JSON only: {"ready": true|false, "why": "<one plain sentence>", "evidence": ["<short fact>", ...]}`,
    "Ready only if there are commits, tests were actually run with a result, and the reviewer checked them. Evidence = facts from above, not opinions.",
  ].join("\n");
  const ans = extractJson(askClaude(prompt, 120_000) ?? "");
  if (!ans) return { ready: !!commits, why: "The task lead couldn't be reached; this is the reviewer's approval alone.", evidence: [commits ? `${commits.split("\n").length} commit(s)` : "no commits", r.notes ?? ""].filter(Boolean) };
  return { ready: ans.ready === true, why: String(ans.why ?? "").slice(0, 300), evidence: (Array.isArray(ans.evidence) ? ans.evidence : []).map(String).slice(0, 6) };
}

function mustCrew(ref: string): { key: string; crew: Crew; w: Worker } {
  const byId = findWorker(ref);
  if (byId) return { key: byId.crew.key, crew: byId.crew, w: byId.worker };
  die(`no agent ${ref}`);
  throw 0;
}

/**
 * A worker by name or id on one ticket's crew. Names repeat across tickets (every crew has
 * an Agent 1), so resume and hand --on look in one crew: --key, else the ticket this
 * window was launched on, else the only crew with that name.
 */
function crewWorker(ref: string, key?: string): { key: string; crew: Crew; w: Worker } {
  const byId = findWorker(ref);
  if (byId && (!key || byId.crew.key === key)) return { key: byId.crew.key, crew: byId.crew, w: byId.worker };
  const dir = path.join(OPS_HOME, "crew");
  const keys = key ? [key] : fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)) : [];
  const hits = keys.map((k) => readCrew(k)).flatMap((c) => { const w = c.workers.find((x) => x.id === ref || x.name.toLowerCase() === ref.trim().toLowerCase()); return w ? [{ key: c.key, crew: c, w }] : []; });
  if (hits.length === 1) return hits[0];
  if (hits.length > 1) die(`${ref} is on ${hits.map((h) => h.key).join(", ")}: say which with --key <JIRA-KEY>`);
  die(`no agent ${ref}${key ? ` on ${key}` : ""}`);
  throw 0;
}

/** Where a worker's window opens: its worktree, or the project's folder inside it. */
function workerCwd(t: Ticket, w: Worker): string {
  const projRepo = t.project_id ? listProjects().find((p) => p.id === t.project_id)?.repo : null;
  const sub = projRepo && fs.existsSync(projRepo) ? path.relative(git(projRepo, "rev-parse", "--show-toplevel"), projRepo) : "";
  return sub && !sub.startsWith("..") && fs.existsSync(path.join(w.worktree, sub)) ? path.join(w.worktree, sub) : w.worktree;
}

/** The worktree must still be there and on the worker's branch; returns its HEAD. */
function worktreeHead(w: Worker): string {
  if (!fs.existsSync(w.worktree)) die(`${w.name}'s worktree ${w.worktree} is gone. Recreate it with: git -C ${w.repo} worktree add ${w.worktree} ${w.branch}`);
  let on = "";
  try { on = git(w.worktree, "rev-parse", "--abbrev-ref", "HEAD"); } catch {}
  if (on !== w.branch) die(`${w.worktree} is on ${on || "no branch"}, not ${w.name}'s ${w.branch}. Check it out there first: git -C ${w.worktree} switch ${w.branch}`);
  return git(w.worktree, "rev-parse", "HEAD");
}

/** What a reopened worker already did, then its new instructions. Goes after its usual brief. */
function resumeNote(w: Worker, instructions: string, who: string): string {
  let commits = "";
  try { commits = git(w.worktree, "log", "--oneline", `${w.base}..HEAD`); } catch {}
  const me = `${opsBinPath()} agent`;
  return [
    "",
    `You're back on ${w.subtask}, reopened by ${who}. Same worktree, same branch: your earlier work is all there.`,
    `What you said you did last time: ${w.summary ?? "(no summary)"}`,
    `Your commits so far (git log ${w.base.slice(0, 10)}..HEAD):`,
    commits || "(none)",
    "",
    "Your new instructions, as given:",
    instructions,
    "",
    `New work means a new review. When it's done, tested and committed, write a fresh report and run the same done command: ${me} done ${w.id} --report ~/.ops/drafts/${w.id}/report.json`,
  ].join("\n");
}

/**
 * A check's evidence file (gh#290): its entries, screenshots resolved from the file's folder and kept
 * under ~/.ops/drafts/<KEY>/checks/<C1>/ (the check's worktree moves on); none when --evidence wasn't given.
 */
function checkEvidence(key: string, id: string, flag: unknown): Evidence[] {
  if (flag === undefined) return [];
  const file = path.resolve(str(flag) ?? die("--evidence needs its file: --evidence evidence.json"));
  const raw = (() => { try { return JSON.parse(fs.readFileSync(file, "utf8")) as unknown; } catch (e) { return die(`can't read ${file}: ${(e as Error).message}`); } })();
  const dir = path.dirname(file), keep = path.join(OPS_HOME, "drafts", key, "checks", id);
  const abs = (s: unknown) => (typeof s === "string" ? path.resolve(dir, s) : s);
  const list = (Array.isArray(raw) ? raw : (raw as { evidence?: unknown })?.evidence) as unknown;
  const entries = Array.isArray(list) ? list.map((e) => (e && typeof e === "object" ? { ...e, screenshot: abs((e as Evidence).screenshot), shots: Array.isArray((e as Evidence).shots) ? (e as Evidence).shots!.map(abs) : (e as Evidence).shots } : e)) : raw;
  const r = readEvidence(entries, (f) => fs.existsSync(f));
  if (r.problems.length) die(`the evidence in ${file} isn't ready:\n- ${r.problems.join("\n- ")}`);
  const kept = (f: string) => {
    if (f.startsWith(keep + path.sep)) return f;
    fs.mkdirSync(keep, { recursive: true });
    const to = path.join(keep, `${Date.now().toString(36)}-${path.basename(f)}`);
    fs.copyFileSync(f, to);
    return to;
  };
  return r.evidence.map((e) => ({ ...e, ...(e.screenshot ? { screenshot: kept(e.screenshot) } : {}), ...(e.shots ? { shots: e.shots.map(kept) } : {}) }));
}

/** After a step's command (plan-desk.ts): a held Reviewer wake is noted; an approved step's Builder window closes, unless its PR is open on GitHub (recorded, gh#443); the desk lets go of a step no longer in review. */
function settleStep(t: Ticket, key: string, c: plan.Planned, step: string, held: boolean) {
  const l = c.plan.steps![step], i = l.items[0];
  if (held) log(c, `${i.key} waits in line for the Reviewer, which is on ${c.plan.desk?.on}.`, null, i.key);
  settleBuilder(c, step, () => openPrOfBranch(l.worktree, l.branch), (s) => closeAgentWindow(s));
  // The desk's step had its verdict here: its Reviewer window closes; drainDesk (after the save) wakes the next.
  if (c.plan.desk?.on === step && !(i.state === "in review" && !isApproved(i))) releaseDesk(c, step, { close: (s) => closeAgentWindow(s) });
}

/** The branch reset for the CLI's own ways of freeing the branch (a closed item): the same rule the watcher runs. */
const loopReset = (l: Loop, key: string) => (sub: string, merged: boolean) => resetToMain(l.worktree, key, sub, merged, loopCurrent(l)?.key ?? null);

/** The ticket's loop, made on first use from the project's repo: one branch and one worktree for the ticket. */
function loopFor(t: Ticket, key: string, crew: Crew, dry: boolean): Loop {
  if (crew.loop) return crew.loop;
  const projRepo = t.project_id ? listProjects().find((p) => p.id === t.project_id)?.repo : null;
  const repo = projRepo && fs.existsSync(projRepo) ? projRepo : die(`ticket ${t.id}'s project has no repo to make a worktree from`);
  const top = git(repo, "rev-parse", "--show-toplevel");
  if (dry) return fromWorkers(key, crew.workers, { repo: top, worktree: `${process.env.HOME}/repos/${path.basename(top)}-${key.toLowerCase()}`, base: "(made on first hand)" });
  const wt = (() => { try { return ensureWorktree(top, key); } catch (e) { return die((e as Error).message); } })();
  const l = fromWorkers(key, crew.workers, { repo: top, worktree: wt.worktree, base: wt.base });
  crew.loop = l;
  log(crew, `The ticket's build loop started: branch ${l.branch}, worktree ${l.worktree}${crew.workers.length ? `; ${crew.workers.length} earlier agent record${crew.workers.length === 1 ? "" : "s"} read as the seats' history` : ""}.`);
  return l;
}

/** Why a ticket can't move to the loop yet: an old agent still holds work on its own branch. */
function oldPathHolds(crew: Crew): string | null {
  const live = crew.workers.filter((w) => w.role === "worker" && ["working", "needs-you", "review", "changes", "approved"].includes(w.state));
  return live.length ? `${live.map((w) => `${w.name} (${w.subtask}, ${w.state})`).join(", ")} still ${live.length === 1 ? "holds" : "hold"} work on the old per-agent path; finish or stop ${live.length === 1 ? "it" : "them"} first` : null;
}

export const cmds = {
  // ops agent — the crew. Every step writes a line to the ticket's crew log.
  //   ops agent hand <SUB-TASK>                       you: give a sub-task to a worker agent
  //   ops agent hand <SUB-TASK> --on <agent>          you: …on that worker's unmerged branch and worktree
  //   ops agent resume <agent> "<instructions>"       you: reopen a worker on its own branch for a follow-on
  //   ops agent tell <agent|SUB-TASK> "<message>"     you: type a message into its window (to an open question,
  //                                                   one word picks its option; --question <id> answers only that one)
  //   ops agent stop <agent>                          you: stop it (its branch stays)
  //   ops agent merge <agent>                         you: merge its branch into the ticket's branch
  //   ops agent ask  <agent> "<question>" --options "a | b" --recommend a --because "…" --default a [--by 2h|3:40pm] [--must-ask] [--changes "…"]
  //                                                   a worker: stopped to ask you (ask.ts: refused without options or a default)
  //   ops agent done <agent> --summary … --tests …    a worker: finished; a reviewer is assigned
  //   ops agent review <agent> approve|changes --notes …   a reviewer: its verdict
  //   ops agent list <JIRA-KEY>                       the crew and its log
  //   ops agent triage <SUB-TASK> <rewrite|rerun|split|false-alarm|escalate> --cause <cause> --why "…"
  //                                                   the task lead: its call on a stuck, blocked or twice-sent-back item
  agent(a) {
    const sub = a._.shift();
    // ops agent push [<SUB-TASK>] (gh#509): the Builder's committed work goes up when Mission Control refused its hand-in;
    // only the worktree is read, and the next heartbeat adopts the PR. The push runs here, never as the seat's own git push.
    if (sub === "push") {
      const cwd = process.cwd(), ref = (a._[0] ?? process.env.OPS_LAUNCH_SUB ?? "").toUpperCase() || null;
      const slug = repoSlug(cwd);
      const r = (() => { try { return leanPush(ref, {
        git: (...args) => git(cwd, ...args),
        push: (branch) => pushLeased(cwd, branch, []),
        openOf: (branch) => openPrOfBranch(cwd, branch),
        openPr: (branch, title, body) => {
          if (!slug) throw new Error(`can't tell which GitHub repo ${cwd} pushes to`);
          const url = execFileSync("gh", ["pr", "create", "--repo", slug, "--base", "main", "--head", branch, "--title", title, "--body", body], { encoding: "utf8", timeout: 120_000, stdio: ["ignore", "pipe", "pipe"] }).trim().split("\n").at(-1)!;
          return { number: Number(url.match(/\/pull\/(\d+)/)?.[1] ?? 0), url };
        },
        parked: (branch) => parkedOn(branch),
      }); } catch (e) { if (e instanceof loop.Refused) die(e.message); throw e; } })();
      return out({ ok: true, ...r, note: `${r.already ? "Pushed to its open PR" : "Pushed, and its PR is open"}: ${r.pr.url}. The next heartbeat adopts it on Mission Control's side; CodeRabbit and the PM review and merge. Stay in this window for what GitHub sends back.` });
    }
    // ── the two-seat loop ──────────────────────────────────────────────────────
    // A ticket on the loop (its crew file has one) takes every command here; the per-agent
    // path below is untouched for tickets whose old agents still hold work.
    {
      const sel = (ref: string | undefined): { t: Ticket; key: string; crew: Crew; subtask: string | null } | null => {
        if (!ref) return null;
        const up = ref.toUpperCase();
        if (!JIRA_KEY.test(up)) return null;
        const j = resolveJira(up);
        if (!j) return null;
        // A ticket that is itself a sub-task plans on its own key (ENTAPPS-831, gh#408): its steps' seats are there, not on its parent's.
        const own = j.jira_subtask ? readCrew(up) : null;
        if (own && plan.onPlan(own)) return { t: j.t, key: up, crew: own, subtask: up };
        const c = readCrew(j.jira_key);
        // A sub-task its epic's master plan builds (gh#460): its step and seats are on the epic's crew, not its own ticket's (ENTAPPS-763 under ENTAPPS-292, 1 Dec).
        // An item closed as handed over (ENTAPPS-749) or merged already (ENTAPPS-1089: 737's S1 merged, the master's S1 builds its follow-up, 1 Dec) isn't held: the Builder hands in on the plan whose step is live.
        const live = (i: { state: string }) => i.state !== "closed" && i.state !== "merged";
        const holds = (x: Crew) => Object.values(x.plan?.steps ?? {}).some((l) => l.items.some((i) => i.key.toUpperCase() === up && live(i))) || !!x.loop?.items.some((i) => i.key.toUpperCase() === up && live(i));
        if (j.jira_subtask && !holds(c)) {
          const ep = planEpic(j.jira_key), m = ep ? readCrew(planKeyOf(ep)) : null;
          if (m?.master && holds(m)) return { t: resolveJira(m.key)?.t ?? j.t, key: m.key, crew: m, subtask: up };
        }
        return { t: j.t, key: j.jira_key, crew: c, subtask: j.jira_subtask ?? null };
      };
      const byLead = { lead: a.by === "manager" || a.by === "task-lead", because: str(a.because)?.trim() };
      const run = <T,>(fn: () => T): T => { try { return fn(); } catch (e) { if (e instanceof loop.Refused || e instanceof SeatTaken || (e as Error).constructor?.name === "Refused") die((e as Error).message); throw e; } };
      // ops agent loop <KEY> [--dry]: put the ticket on the loop (its one branch and worktree), or show it.
      if (sub === "loop") {
        const x = sel(a._[0]) ?? die("usage: ops agent loop <JIRA-KEY> [--dry]");
        if (plan.onPlan(x.crew)) die(`${x.key} is on a plan: its steps run as loops of their own once Lannon approves it (ops plan show ${x.key})`);
        const hold = x.crew.loop ? null : oldPathHolds(x.crew);
        if (hold) die(hold);
        const l = loopFor(x.t, x.key, x.crew, a.dry === true);
        if (a.dry !== true) saveCrew(x.crew);
        console.error(renderLoop(l));
        return out({ ok: true, dry: a.dry === true, key: x.key, loop: l });
      }
      // ops agent shoot <KEY> <C1> --criterion <n> --url <path> [--start "<cmd {port}>"] [--into evidence.json] (gh#290):
      // a check starts the app from its worktree, screenshots the page, and keeps the console as that criterion's evidence.
      if (sub === "shoot") {
        const x = sel(a._[0]) ?? die('usage: ops agent shoot <JIRA-KEY> <C1> --criterion <n> --url <path> [--start "<command with {port}>"] [--into evidence.json]');
        const id = (a._[1] ?? die("which check? C1, C2, …")).toUpperCase();
        const n = Number(str(a.criterion) ?? die("which criterion does it show? --criterion 1"));
        if (!Number.isInteger(n) || n < 1) die("--criterion is a number, 1 for the first");
        const route = str(a.url) ?? die("which page? --url /path");
        const cwd = (readCrew(x.key) as Partial<plan.Planned>).plan?.checks?.[id]?.seat.worktree ?? process.cwd();
        const start = str(a.start) ?? defaultStart(cwd) ?? die(`say how the app starts: --start "<command>", with {port} where its port goes (${cwd} isn't a Next app)`);
        if (!str(a.start) && !fs.existsSync(path.join(cwd, "node_modules", ".bin", "next"))) die(`${cwd} has no packages: run npm ci there first`);
        const into = str(a.into) ? path.resolve(str(a.into)!) : null;
        const shots = path.join(OPS_HOME, "drafts", x.key, "checks", id);
        const command = `ops agent shoot ${x.key} ${id} --criterion ${n} --url ${route}${str(a.start) ? ` --start "${str(a.start)}"` : ""}`;
        void shoot({ cwd, start, route, out: shots, name: `c${n}-${route.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "root"}-${Date.now().toString(36)}` }).then((r) => {
          const ev = shotEvidence(n, command, r);
          if (into) {
            let list: unknown[] = []; try { const raw = JSON.parse(fs.readFileSync(into, "utf8")); if (Array.isArray(raw)) list = raw; } catch {}
            fs.writeFileSync(into, JSON.stringify([...list, ev], null, 2) + "\n");
          }
          if (r.console.length) console.error(`ops: the console shows ${r.console.length} error${r.console.length === 1 ? "" : "s"} on ${ev.url}: that's a fail for criterion ${n}\n${r.console.map((l) => `  ${l}`).join("\n")}`);
          out({ ok: true, key: x.key, check: id, ...(into ? { into } : {}), evidence: ev });
        }, (e: Error) => die(`couldn't shoot ${route}: ${e.message.slice(0, 300)}`));
        return;
      }
      // ops agent check <KEY> <C1> pass|fail|rerun|false-alarm --notes "…" --evidence <evidence.json> (gh#193 193-6): a check's word on its
      // step's approved head, from its own window; or the task lead's triage of a stuck one (rerun, false-alarm). A pass or a
      // fail carries evidence per criterion, the command and its output or a screenshot, or it's refused (gh#290).
      if (sub === "check") {
        const x = sel(a._[0]) ?? die('usage: ops agent check <JIRA-KEY> <C1> pass|fail|rerun|false-alarm --notes "…" --evidence <evidence.json>');
        const id = (a._[1] ?? die("which check? C1, C2, …")).toUpperCase(), v = a._[2] as checks.Verdict;
        if (!["pass", "fail", "rerun", "false-alarm"].includes(v)) die("say pass, fail, rerun or false-alarm");
        const seat = process.env.OPS_SEAT ?? "";
        if ((v === "pass" || v === "fail") && seat && seat !== checks.checkSeatId(x.key, id)) die(`only ${id}'s own window says pass or fail on it`);
        if ((v === "rerun" || v === "false-alarm") && seat) die("only the task lead (or Lannon) triages a check");
        const p = readPlanFile(x.key) ?? die(`${x.key} has no plan`);
        if (!plan.onPlan(x.crew)) die(`${x.key} isn't on a plan`);
        const evidence = v === "pass" || v === "fail" ? checkEvidence(x.key, id, a.evidence) : [];
        const r = run(() => checks.checkVerdict(x.crew as plan.Planned, p, id, v, str(a.notes) ?? "", { close: (s) => closeAgentWindow(s) }, evidence));
        saveCrew(x.crew);
        // A fail: the step's Builder hears it now, with the check's notes, in its own window (the loop's wake).
        if (v === "fail") {
          const ch = checks.checkOf(p, id)!, after = ch.after && ch.after !== "end" ? ch.after : null, c2 = readCrew(x.key) as plan.Planned;
          if (after && c2.plan.steps?.[after]) { const sv = stepView(c2, after); try { loop.wake(sv, "builder", sv.loop.items[0], loopIo(x.t, x.key, sv.loop), `${id}, the ${ch.word} after ${after}, failed your step: ${str(a.notes) ?? ""}\nIts evidence:\n${evidenceText(evidence)}\nFix it and run done again; ${id} looks again at your next approved head.`); saveCrew(c2); } catch (e) { console.error(`ops: ${after}'s Builder couldn't be woken: ${(e as Error).message.slice(0, 160)}; the heartbeat tries again`); } }
        }
        // A pass may start what waits on the step; a rerun starts the check again: the scheduler, at once.
        if (v === "pass" || v === "rerun") { try { scheduleSteps(x.t, x.key); } catch (e) { console.error(`ops: the scheduler couldn't run: ${(e as Error).message.slice(0, 200)}; the heartbeat tries again`); } }
        return out({ ok: true, key: x.key, check: id, state: r.state, head: r.head.slice(0, 7), note: v === "pass" ? "Passed: what waits on its step may start." : v === "fail" ? "Failed: the step went back to its Builder; this check runs again on its next approved head." : v === "rerun" ? "It starts again on the step's approved head." : "Its quiet clock restarts." });
      }
      const x = sel(a._[0]);
      // The bar (gh#174): a big ticket that hasn't started begins with a Planner; a planned one is handed nothing by hand.
      if (x && sub === "hand" && x.subtask) {
        const why = plan.handGate(x.crew, x.subtask, readPlanFile(x.key), x.crew.loop || x.crew.plan ? null : subtasksOfKey(x.key));
        if (why) die(why);
      }
      // A planned ticket's sub-task (gh#174): the same commands, on that step's own loop (plan-run.ts stepView).
      const planStep = x && x.subtask && plan.onPlan(x.crew) && !x.crew.loop ? (() => {
        const p = readPlanFile(x.key), started = x.crew.plan?.steps ?? {};
        // Its own key is on every step: the one at work now, else the first.
        const at = x.subtask === x.key ? p?.steps.find((s) => s.subtask === x.key && started[s.id] && loopCurrent(started[s.id])) : null;
        const st = at ?? planStepOf(p, x.subtask!);
        return st && started[st.id] ? st.id : null;
      })() : null;
      if (x && x.subtask && plan.onPlan(x.crew) && !x.crew.loop && !planStep && sub !== "hand") die(`${x.subtask} isn't a step that has started on ${x.key}'s plan: ops plan show ${x.key}`);
      if (x && (x.crew.loop || planStep || (sub === "hand" && !str(a.on) && !oldPathHolds(x.crew)))) {
        const dry = a.dry === true;
        const view = planStep ? stepView(x.crew as plan.Planned, planStep) : null;
        const l = view ? view.loop : loopFor(x.t, x.key, x.crew, dry);
        const c = (view ?? x.crew) as Crew & { loop: Loop };
        // A step's Reviewer goes through the desk (plan-desk.ts): one Reviewer window for the whole plan, the rest in line.
        const desk = planStep ? deskIo(x.crew as plan.Planned, planStep, loopIo(x.t, x.key, l)) : null;
        const io = desk ? desk.io : loopIo(x.t, x.key, l);
        const subtask = x.subtask ?? die(`${x.key} is a ticket, not a sub-task: name the sub-task`);
        // After a step's command: a wake held in line is put back; a verdict (or the item leaving review)
        // frees the desk for the next in line; an approved step's Builder window closes (its slot frees,
        // its conversation kept); then the scheduler looks, since that may let another step start.
        const save = () => {
          if (dry) return;
          if (planStep) settleStep(x.t, x.key, x.crew as plan.Planned, planStep, desk!.queued());
          saveCrew(x.crew);
          if (planStep) { drainDesk(x.t, x.key); scheduleSteps(x.t, x.key); }
        };
        switch (sub) {
          case "hand": {
            if (dry) return out({ ok: true, dry: true, key: x.key, subtask, loop: renderLoop(l), would: loopCurrent(l) ? `queue behind ${loopCurrent(l)!.key}` : "start the builder now" });
            const r = run(() => loop.hand(c, subtask, byLead, io));
            save();
            if (r.warning) console.error(`ops: warning: ${r.warning}`);
            return out({ ok: true, key: x.key, item: r.item, started: r.started, builder: l.seats.builder.surface, ...(r.warning ? { warning: r.warning } : {}) });
          }
          case "ask": {
            const q = askOf(a, a._.slice(1).join(" "), "the Builder", `ops agent ask ${subtask}`);
            run(() => loop.ask(c, subtask, q, io)); save();
            return out({ ok: true, waiting: true, question: q.id, note: askNote(q) });
          }
          case "done": {
            const file = str(a.report) ?? die('done needs your report: --report <path to report.json> (see "Your report" in your brief)');
            // A stacked step whose base moved (§4.4): moved onto the new base first, while the worktree is clean; a conflict is the Builder's to resolve.
            if (planStep && !dry && restackDue((x.crew as plan.Planned).plan.stacks?.[planStep], (x.crew as plan.Planned).plan.steps ?? {})) {
              let dirtyNow = ""; try { dirtyNow = git(l.worktree, "status", "--porcelain", "--untracked-files=all"); } catch {}
              if (dirtyNow) die(`uncommitted changes in the worktree:\n${dirtyNow}\ncommit them (or drop them), then run done again`);
              const mv = restackSteps(x.t, x.key, planStep)[0];
              const st = (readCrew(x.key) as plan.Planned).plan.stacks?.[planStep];
              if (mv && mv.did !== "moved" && mv.did !== "carried") die(`${planStep} has to be moved onto what it's built on first, and that didn't go through: ${mv.why}. Rebase it yourself, then run done again:  git -C ${l.worktree} rebase --onto ${st?.base ?? "<new base>"} ${l.base} ${l.branch}  (resolve, git rebase --continue)`);
              // Moved and saved: done runs again from the top on the new base (once: the stack is current now).
              if (mv && process.env.OPS_RESTACKED !== "1") {
                const again = spawnSync("node", ["--no-warnings", path.join(import.meta.dirname, "../ops.ts"), "agent", ...process.argv.slice(3)], { stdio: "inherit", env: { ...process.env, OPS_RESTACKED: "1" } });
                process.exit(again.status ?? 1);
              }
            }
            const input = (() => { try { return JSON.parse(fs.readFileSync(path.resolve(file), "utf8")) as ReportInput; } catch (e) { return die(`can't read ${file}: ${(e as Error).message}`); } })();
            const problems = validateReport(input, path.dirname(path.resolve(file)));
            if (problems.length) die(`your report isn't ready:\n- ${problems.join("\n- ")}`);
            const nothingToDo = input.outcome === "already-done" || input.outcome === "blocked";
            let commitList: { sha: string; subject: string }[] = [], diffstat = "";
            try {
              const raw = git(l.worktree, "log", "--format=%H%x09%s", `${l.base}..HEAD`);
              commitList = raw ? raw.split("\n").map((ln) => { const [sha, ...rest] = ln.split("\t"); return { sha, subject: rest.join("\t") }; }) : [];
              diffstat = git(l.worktree, "diff", "--shortstat", `${l.base}...HEAD`);
            } catch {}
            if (!nothingToDo && !commitList.length) die("nothing committed on the branch yet: commit your work, then run done again (if the sub-task was already done, say outcome \"already-done\")");
            let dirty = ""; try { dirty = git(l.worktree, "status", "--porcelain"); } catch {}
            if (dirty) die(`uncommitted changes in the worktree:\n${dirty}\ncommit them (or drop them), then run done again`);
            const sj = jiraGet<{ fields: { summary: string } }>(`/issue/${subtask}`, { fields: "summary" });
            const dir = publishReport(input, { key: x.key, subtask, subtaskTitle: sj?.fields.summary ?? subtask, agent: "Builder", branch: l.branch, commits: commitList, diffstat, at: now() }, path.dirname(path.resolve(file)), `${subtask.toLowerCase()}-${Date.now().toString(36)}`);
            const checks = (input.checks ?? []).map((ch) => `${ch.name}: ${ch.result}`).join("; ");
            const r = run(() => loop.done(c, subtask, { summary: input.summary, tests: checks, report: dir, outcome: input.outcome }, io, loopReset(l, x.key)));
            save();
            return out(r.closed
              ? { ok: true, closed: true, report: `${dir}/index.html`, note: "Thanks. Your report is on the sub-task." }
              : input.outcome === "blocked" ? { ok: true, blocked: true, report: `${dir}/index.html`, note: "The task lead triages it first. Wait here: its call (a rerun, a rewrite, or Lannon's answer) arrives in this window." }
              : { ok: true, in_review: true, report: `${dir}/index.html`, note: "The Reviewer is looking. Wait here: if it sends notes, they arrive in this window." });
          }
          case "review": {
            const verdict = a._[1] === "approve" ? "approve" : a._[1] === "changes" ? "changes" : die("say approve or changes");
            const notes = (str(a.notes) ?? "").slice(0, 1200);
            // One --criterion per line of the sheet: "AC-1 pass: <evidence>".
            const scores = arr(a.criterion).map((ln) => parseScore(ln) ?? die(`can't read --criterion "${ln}": write it as "AC-1 pass: <evidence>" (pass, fail or n/a)`));
            const i = run(() => loop.review(c, subtask, verdict, notes, io, scores));
            const sheet = scores.length ? `\n\nCriteria (${sheetVerdict(scores)}): ${scores.map((x) => `${x.id} ${x.verdict}: ${x.note}`).join("; ")}` : "";
            if (i.report) updateReport(i.report, { review: { by: "Reviewer", verdict, notes: `${notes}${sheet}` } });
            save();
            return out(verdict === "approve"
              ? { ok: true, approved: true, note: i.state === "pr-open" ? `Approved, and the fix is pushed to PR #${i.pr?.number}. ${io.autoPr ? "The PM merges" : "Lannon merges"}. This window stays for the next round or item.`
                : i.pushRefused ? `Approved, but the fix couldn't be pushed to its open PR: ${i.pushRefused.why}. The task lead has been told. This window stays for the next round or item.`
                : io.autoPr ? "Approved. Mission Control opens the PR on the next heartbeat (the PM merges this repo). This window stays for the next round or item."
                : "Approved. The task lead opens the PR on Lannon's word. This window stays for the next round or item." }
              : { ok: true, sent_back: true, note: "Sent back. Stay here: when the Builder resubmits, the next round comes to you." });
          }
          case "merge": {
            if (a.local === true) die("the loop opens pull requests only; a local merge isn't on this path");
            const i = loopFind(l, subtask) ?? die(`${subtask} isn't in the loop`);
            if (dry) { const b = baseOnMain(l.worktree, l.base); return out({ ok: true, dry: true, pr: true, branch: l.branch, repo: repoSlug(l.worktree), base_on_main: b.ok, state: i.state }); }
            // A stacked step's PR opens against main once what it's built on has merged (§4.4; prBaseRefusal still checks the branch itself).
            if (planStep) { const ps = planStepOf(readPlanFile(x.key), subtask); const hold = (ps ? prHold(ps, (x.crew as plan.Planned).plan.steps ?? {}) : null) ?? (ps ? prWaitHold(x.crew, ps.id, prState) : null); if (hold) die(hold); }
            commitPrAssets(l, i);
            const r = run(() => loop.merge(c, subtask, { ...byLead, ...(str(a["names-ok"]) ? { namesOk: str(a["names-ok"]) } : {}) }, loopPrText(l, i), io));
            save();
            return out({ ok: true, already: r.already ?? false, pr: r.pr, branch: l.branch, note: "The branch and worktree stay until GitHub reports the merge; fixes land on the same PR." });
          }
          case "close": {
            const r = run(() => loop.close(c, subtask, byLead, io, loopReset(l, x.key))); save();
            return out({ ok: true, closed: r.item.key, next: r.next?.key ?? null });
          }
          case "tell": {
            const role = (a._[1] === "reviewer" ? "reviewer" : "builder") as SeatRole;
            const text = a._.slice(2).join(" ").trim() || die(`usage: ops agent tell ${subtask} <builder|reviewer> "<message>"`);
            // --question <id>: an answer to that question only (the app's option buttons); refused once it's settled.
            if (str(a.question) && loopCurrent(l)?.ask?.id !== str(a.question)) die("that question is already settled (answered, or it went with its default): see ops decisions " + x.key);
            const r = run(() => loop.tell(c, role, text, io)); save();
            return out({ ok: true, seat: role, sent: r.typed });
          }
          case "wake": {
            const role = (a._[1] === "reviewer" ? "reviewer" : "builder") as SeatRole;
            const i = loopFind(l, subtask) ?? die(`${subtask} isn't in the loop`);
            const note = a._.slice(2).join(" ").trim() || undefined;
            if (dry) {
              // What wake would do, without a window: the open one is told, else its conversation resumes, else a fresh one starts with the brief.
              const seat = l.seats[role], cwd = loopCwd(x.t, l), title = `${x.t.id} · ${x.key} · ${role} · ${i.key}`;
              const open = io.alive(seat.surface), back = !open && !!seat.session && !!transcriptFrom(cwd, seat.session);
              const command = open ? null : seatScript(cwd, title, launchEnv(x.t.id, seatEnv(x.key, l, role)), back ? { session: seat.session! } : { brief: "<its brief, written on wake>" });
              return out({ ok: true, dry: true, seat: role, item: i.key, would: open ? `tell its open window (${seat.surface})` : back ? "resume its conversation" : "open a new window with its brief", cwd, disallowed_tools: loop.SEAT_DENY, command });
            }
            const seat = l.seats[role], had = seat.history.length;
            const surface = run(() => loop.wake(c, role, i, io, note));
            // A window that exits within 30 s, or one this command's settle closes again, is a failed wake, never ok (gh#443).
            const failed = loop.wakeFailed(c, role, i, surface, seat.history.length > had, io);
            save();
            if (failed) return out({ ok: false, seat: role, surface, why: `the wake failed: ${failed}` });
            if (surface && seat.surface !== surface) return out({ ok: false, seat: role, surface, why: role === "builder"
              ? `closed again as idle approved: the Reviewer approved ${i.key} and its branch has no open PR, so its Builder's slot was freed in the same command. Open the PR (ops agent merge ${subtask}), or send it back for a change`
              : `closed again in the same command: the Reviewer desk let go of ${i.key}` });
            return out({ ok: true, seat: role, surface });
          }
          case "triage": {
            // ops agent triage <SUB-TASK> <rewrite|rerun|split|false-alarm|escalate> --cause <cause> --why "<one line>" (triage.ts, gh#172)
            const outcome = a._[1] ?? die(`usage: ops agent triage ${subtask} <rewrite|rerun|split|false-alarm|escalate> --cause <budget|environment|sub-task|research|model|outside> --why "<one line>"`);
            const input = { outcome, cause: str(a.cause), why: str(a.why), note: str(a.note), wording: str(a.wording), criteria: arr(a.criterion), into: arr(a.into), ok: str(a.ok) };
            const q = outcome === "escalate" && str(a.question) ? askOf(a, str(a.question)!, "the task lead", `ops agent triage ${subtask} escalate --question`) : undefined;
            const r = run(() => loop.triage(c, subtask, input, io, { ask: q, reset: loopReset(l, x.key) })); save();
            return out(r.held
              ? { ok: true, held: true, files: r.held, note: `Held: ${r.held.length} uncommitted file${r.held.length === 1 ? "" : "s"} would go. Lannon has the question on Needs you; once he says yes, run this again with --ok "<his words>".` }
              : { ok: true, outcome: r.outcome, item: r.item.key, state: r.item.state, ...(r.next !== undefined ? { next: r.next?.key ?? null } : {}), ...(q ? { question: q.id } : {}) });
          }
          case "list": return out({ key: x.key, loop: l, picture: renderLoop(l) });
          default: die(`unknown: ops agent ${sub} on the loop. commands: loop, hand, ask, done, review, merge, close, tell, wake, triage, list`);
        }
      }
    }
    if (sub === "hand") {
      const ref = (a._[0] ?? die("usage: ops agent hand <SUB-TASK> [--on <agent>] [--by task-lead --because \"<Lannon's words>\"] [--dry]")).toUpperCase();
      // Who asked: Lannon from the map, or the task lead on his word in its chat (quoted).
      const byManager = a.by === "task-lead" || a.by === "manager";
      const because = str(a.because)?.trim();
      if (byManager && !because) die('the task lead hands out work only on Lannon\'s word: pass --because "<what he said>"');

      const j = resolveJira(ref) ?? die(`${ref} isn't a Jira sub-task`);
      if (!j.jira_subtask) die(`${ref} is a ticket, not a sub-task: hand an agent one sub-task`);
      const t = j.t, key = j.jira_key, subtask = j.jira_subtask!;
      const crew = readCrew(key);
      const busy = holder(crew, subtask);
      if (busy) die(`${busy.name} already holds ${subtask} (${busy.state})`);
      const working = crew.workers.filter((w) => w.role === "worker" && ["working", "needs-you", "changes"].includes(w.state));
      if (working.length >= MAX_WORKERS) die(`${working.length} agents are already working on ${key}; the limit is ${MAX_WORKERS}. Wait for one to finish or stop one.`);
      if (str(a.on)) {
        // --on <agent>: the next sub-task builds on that worker's unmerged branch, in its
        // worktree. A new worker takes it, starting the review diff at the branch's HEAD;
        // the old worker keeps its state, and its merge waits for this one (onTopOf).
        const on = crewWorker(str(a.on)!, key);
        const alive = !!on.w.surface && openSurfaces().has(on.w.surface);
        const why = handOnRefusal(crew, on.w, on.key, key, alive);
        if (why) die(why);
        const head = worktreeHead(on.w);
        if (a.dry === true) return out({ ok: true, dry: true, key, subtask, on: on.w.name, repo: on.w.repo, branch: on.w.branch, worktree: on.w.worktree, base: head });
        // Two Claudes in one checkout would fight: an approved worker's idle window goes.
        if (alive) closeAgentWindow(on.w.surface);
        const w = addWorker(crew, { role: "worker", subtask, ticketId: t.id, state: "working", branch: on.w.branch, worktree: on.w.worktree, repo: on.w.repo, base: head, surface: null, onTopOf: on.w.id });
        log(crew, `${byManager ? `The task lead handed ${subtask} to ${w.name}, on Lannon's word ("${because!.slice(0, 120)}")` : `Lannon handed ${subtask} to ${w.name}`} on ${on.w.name}'s branch ${on.w.branch}, building on its ${on.w.subtask} work. ${on.w.name}'s merge waits for ${w.name}.`, w);
        saveCrew(crew);
        const surface = spawnClaude(t, workerCwd(t, w), workerBrief(t, key, w) + `\n\nYou build on ${on.w.name}'s ${on.w.subtask} work, already on this branch and not merged yet. Leave it as it is unless your sub-task needs it changed.`, `${t.id} · ${w.name} · ${subtask}`, { OPS_LAUNCH_JIRA: key, OPS_LAUNCH_SUB: subtask, OPS_WORKER: w.id });
        const c2 = readCrew(key); const w2 = c2.workers.find((x) => x.id === w.id)!;
        set(w2, { surface }); saveCrew(c2);
        return out({ ok: true, key, worker: w2 });
      }
      const projRepo = t.project_id ? listProjects().find((p) => p.id === t.project_id)?.repo : null;
      const repo = projRepo && fs.existsSync(projRepo) ? projRepo : die(`ticket ${t.id}'s project has no repo to make a worktree from`);
      const top = git(repo, "rev-parse", "--show-toplevel");
      // Start from the latest main on GitHub, not whatever this checkout has: a worker on a
      // stale base reviews and merges badly. Falls back to local HEAD when offline.
      let baseBranch = "origin/main", base = "";
      try { git(top, "fetch", "--quiet", "origin", "main"); base = git(top, "rev-parse", "origin/main"); }
      catch { baseBranch = git(top, "rev-parse", "--abbrev-ref", "HEAD"); base = git(top, "rev-parse", "HEAD"); }
      const n = crew.workers.length + 1;
      const branch = `agent/${subtask.toLowerCase()}-${slug(t.title).slice(0, 24)}-${n}`;
      // Next to the repo's other worktrees (~/repos/<repo>-…), named for the sub-task and agent.
      const worktree = path.join(process.env.HOME!, "repos", `${path.basename(top)}-${subtask.toLowerCase()}-agent${n}`);
      if (fs.existsSync(worktree)) die(`${worktree} already exists; remove it or stop the agent that made it`);
      const sub_ = path.relative(top, repo); // the project may be a folder inside the repo
      if (a.dry === true) return out({ ok: true, dry: true, key, subtask, repo: top, base_branch: baseBranch, base, branch, worktree });
      git(top, "worktree", "add", "-b", branch, worktree, base);
      const w = addWorker(crew, { role: "worker", subtask, ticketId: t.id, state: "working", branch, worktree, repo: top, base, surface: null });
      log(crew, `${byManager ? `The task lead handed ${subtask} to ${w.name}, on Lannon's word ("${because!.slice(0, 120)}")` : `Lannon handed ${subtask} to ${w.name}`}. It works on its own copy of the code, branch ${branch}, from ${baseBranch}.`, w);
      saveCrew(crew);
      const cwd = sub_ ? path.join(worktree, sub_) : worktree;
      const surface = spawnClaude(t, cwd, workerBrief(t, key, w), `${t.id} · ${w.name} · ${subtask}`, { OPS_LAUNCH_JIRA: key, OPS_LAUNCH_SUB: subtask, OPS_WORKER: w.id });
      const c2 = readCrew(key); const w2 = c2.workers.find((x) => x.id === w.id)!;
      set(w2, { surface }); saveCrew(c2);
      return out({ ok: true, key, worker: w2 });
    }
    if (sub === "resume") {
      // Reopen a worker on its own branch and worktree with new instructions: a follow-on to
      // the same sub-task (a rename, a rebase). Same id, name, history and report.
      const usage = 'usage: ops agent resume <agent> "<instructions>" [--key <JIRA-KEY>] [--by task-lead --because "<Lannon\'s words>"] [--dry]';
      const ref = a._.shift() ?? die(usage);
      const instructions = a._.join(" ").trim() || die(usage);
      const byManager = a.by === "task-lead" || a.by === "manager";
      const because = str(a.because)?.trim();
      if (byManager && !because) die('the task lead reopens an agent only on Lannon\'s word: pass --because "<what he said>"');
      const { key, crew, w } = crewWorker(ref, (str(a.key) ?? process.env.OPS_LAUNCH_JIRA)?.toUpperCase() || undefined);
      const why = resumeRefusal(crew, w);
      if (why) die(why);
      const head = worktreeHead(w);
      const alive = !!w.surface && openSurfaces().has(w.surface);
      const t = getTicket(w.ticketId) ?? die(`ticket ${w.ticketId} is gone`);
      if (a.dry === true) return out({ ok: true, dry: true, key, agent: w.name, subtask: w.subtask, state: w.state, branch: w.branch, worktree: w.worktree, base: w.base, head, window: alive ? `open (${w.surface}): the instructions are typed into it` : "closed: a new one opens" });
      const who = byManager ? `the task lead, on Lannon's word ("${because!.slice(0, 120)}")` : "Lannon";
      const note = resumeNote(w, instructions, byManager ? "the task lead, on Lannon's word" : "Lannon");
      // Its window still open (an approved worker idles in it): type into that conversation.
      // Otherwise a new window with its brief and what it did. State changes only once it's in.
      let surface = w.surface;
      if (alive) { if (!typeInto(w.surface!, note.trim(), "ops agent resume")) die(`not delivered to ${w.name}: ${notDelivered(w.surface!)}`); }
      else surface = spawnClaude(t, workerCwd(t, w), workerBrief(t, key, w) + "\n" + note, `${t.id} · ${w.name} · ${w.subtask}`, { OPS_LAUNCH_JIRA: key, OPS_LAUNCH_SUB: w.subtask, OPS_WORKER: w.id });
      const c2 = readCrew(key); const w2 = c2.workers.find((x) => x.id === w.id)!;
      // New work means a new review: the old verdict and any open reviewer go.
      for (const x of c2.workers.filter((x) => x.role === "reviewer" && x.for === w2.id && !isDone(x))) { set(x, { state: "finished" }); closeAgentWindow(x.surface); }
      if (w2.state === "needs-you") markSeenWhere({ key, subtask: w2.subtask, kind: "question" });
      set(w2, { state: "working", verdict: undefined, question: undefined, surface });
      log(c2, `${who[0].toUpperCase()}${who.slice(1)} reopened ${w2.name} on ${w2.subtask}, on its branch ${w2.branch}: "${instructions.slice(0, 120)}"`, w2);
      saveCrew(c2);
      return out({ ok: true, key, worker: w2, typed_into_open_window: alive });
    }
    if (sub === "list") {
      const key = (a._[0] ?? die("usage: ops agent list <JIRA-KEY>")).toUpperCase();
      return out(readCrew(key));
    }
    const ref = a._.shift() ?? die(`usage: ops agent ${sub ?? "<command>"} <agent> …`);
    const { key, crew, w } = (() => {
      const hit = findWorker(ref);
      if (hit) return { key: hit.crew.key, crew: hit.crew, w: hit.worker };
      // by name or sub-task: look through every crew
      for (const f of fs.existsSync(path.join(OPS_HOME, "crew")) ? fs.readdirSync(path.join(OPS_HOME, "crew")) : []) {
        const c = readCrew(f.replace(/\.json$/, "")); const x = find(c, ref);
        if (x) return { key: c.key, crew: c, w: x };
      }
      return mustCrew(ref);
    })();
    const text = a._.join(" ").trim();
    switch (sub) {
      case "tell": {
        if (!text) die("usage: ops agent tell <agent> \"<message>\"");
        if (str(a.question) && (w.state !== "needs-you" || w.ask?.id !== str(a.question))) die(`that question is already settled (answered, or it went with its default): see ops decisions ${key}`);
        if (!w.surface || !openSurfaces().has(w.surface)) die(`${w.name}'s window is closed`);
        // An answer to its open question: one word picks the option and is typed in full (ask.ts).
        const q = w.state === "needs-you" ? w.ask : undefined;
        const choice = q ? choiceOf(text, q.options) : null;
        const typed = q && choice !== null ? answerText(q, choice) : text;
        if (!typeInto(w.surface!, typed, "ops agent tell")) die(`not delivered to ${w.name}: ${notDelivered(w.surface!)}`);
        if (q) addDecision({ key, subtask: w.subtask, id: q.id, question: q.question, options: q.options, recommend: q.recommend, because: q.because, choice, answer: choice !== null ? optionLabel(q, choice) : text.slice(0, 400), by: "Lannon", from: q.from, ...(q.changes ? { changes: q.changes } : {}) });
        if (w.state === "needs-you") {
          set(w, { state: "working", question: undefined, ask: undefined });
          markSeenWhere({ key, subtask: w.subtask, kind: "question" }); // answered: the bell stops counting it
        }
        log(crew, `Lannon told ${w.name}: "${typed.slice(0, 200)}"`, w);
        saveCrew(crew);
        return out({ ok: true, worker: w.name, sent: typed });
      }
      case "ask": {
        const q = askOf(a, text, w.name, `ops agent ask ${w.id}`);
        set(w, { state: "needs-you", question: q.question, ask: q });
        log(crew, `${w.name} needs you: "${q.question.slice(0, 200)}"`, w);
        saveCrew(crew);
        addPing({ kind: "question", key, dept: deptOf(w.ticketId), subtask: w.subtask, title: `${w.name} needs you on ${w.subtask}`, body: askBody(q).slice(0, 900), conversation: workerSession(w) });
        return out({ ok: true, waiting: true, question: q.id, note: askNote(q) });
      }
      case "done": {
        if (w.role !== "worker") die("only a worker says done; a reviewer uses review");
        // Done means a delivery report: what changed, why, how it was proved, screenshots.
        const file = str(a.report) ?? die('done needs your report: --report <path to report.json> (see "Your report" in your brief)');
        const input = (() => { try { return JSON.parse(fs.readFileSync(path.resolve(file), "utf8")) as ReportInput; } catch (e) { return die(`can't read ${file}: ${(e as Error).message}`); } })();
        const problems = validateReport(input, path.dirname(path.resolve(file)));
        if (problems.length) die(`your report isn't ready:\n- ${problems.join("\n- ")}`);
        let commitList: { sha: string; subject: string }[] = [], diffstat = "";
        try {
          const raw = git(w.worktree, "log", "--format=%H%x09%s", `${w.base}..HEAD`);
          commitList = raw ? raw.split("\n").map((l) => { const [sha, ...rest] = l.split("\t"); return { sha, subject: rest.join("\t") }; }) : [];
          diffstat = git(w.worktree, "diff", "--shortstat", `${w.base}...HEAD`);
        } catch {}
        const nothingToDo = input.outcome === "already-done" || input.outcome === "blocked";
        if (!nothingToDo && !commitList.length) die("nothing committed on your branch yet: commit your work, then run done again (if the sub-task was already done, say outcome \"already-done\")");
        let dirty = "";
        try { dirty = git(w.worktree, "status", "--porcelain"); } catch {}
        if (dirty) die(`uncommitted changes in your worktree:\n${dirty}\ncommit them (or drop them), then run done again`);
        const sub = jiraGet<{ fields: { summary: string } }>(`/issue/${w.subtask}`, { fields: "summary" });
        // The worker's own conversation goes in the report: how it got there, not just where.
        const sess = workerSession(w);
        const segOf = sess ? getTicket(sess.ticketId)?.segments.find((g) => g.id === sess.segmentId) : undefined;
        const ref = segOf?.session_ref ?? (segOf?.session_id ? findTranscript(segOf.session_id) : null);
        const turns = ref && fs.existsSync(ref) ? transcriptTurns(ref, segOf!.started_at, null).filter((u) => u.text.trim() && !u.text.startsWith("You're starting a session from Mission Control") && !u.text.startsWith("Mission Control was updated")).map((u) => ({ role: u.role === "user" ? "you" as const : "agent" as const, text: u.text.replace(/\s+\n/g, "\n").slice(0, 1500), ts: u.ts })) : [];
        const dept = deptOf(w.ticketId);
        const dir = publishReport(input, { key, subtask: w.subtask, subtaskTitle: sub?.fields.summary ?? w.subtask, agent: w.name, branch: w.branch, commits: commitList, diffstat, at: now(),
          ...(turns.length ? { conversation: { turns: turns.slice(-30), link: dept && sess ? `/t/${dept}/${key}?sub=${w.subtask}` : undefined } } : {}) }, path.dirname(path.resolve(file)), `${w.id}-${Date.now().toString(36)}`);
        const checks = (input.checks ?? []).map((c) => `${c.name}: ${c.result}`).join("; ");
        set(w, { summary: input.summary.slice(0, 600), tests: checks.slice(0, 400), question: undefined, report: dir });
        if (nothingToDo) {
          // Nothing to review or merge: the report is the record, and the agent is free.
          set(w, { state: "closed" });
          log(crew, `${w.name} closed ${w.subtask}: ${input.outcome === "already-done" ? "it was already done" : "it's blocked"}. ${input.summary.slice(0, 200)} Report is on the sub-task.`, w);
          saveCrew(crew);
          closeAgentWindow(w.surface);
          // --force: the agent's own checks leave ignored build output (node_modules, dist),
          // which a plain remove refuses. Its branch held nothing beyond main, so it goes too.
          try { git(w.repo, "worktree", "remove", "--force", w.worktree); } catch {}
          try { git(w.repo, "branch", "-D", w.branch); } catch {}
          addPing({ kind: input.outcome === "blocked" ? "stuck" : "complete", key, dept: deptOf(w.ticketId), subtask: w.subtask, title: `${w.subtask} ${input.outcome === "blocked" ? "is blocked" : "complete"} · report ready`, body: input.summary.slice(0, 400), report: reportUrl(dir), conversation: workerSession(w) });
          nudgeManager(key, `${w.name} closed ${w.subtask} (${input.outcome}). Its report: ${dir}/index.html.`, w.subtask, `${w.name} · worker`);
          return out({ ok: true, closed: true, report: `${dir}/index.html`, note: "Thanks. Your report is on the sub-task. This window will close." });
        }
        set(w, { state: "review" });
        log(crew, `${w.name} finished ${w.subtask}: ${input.summary.slice(0, 200)}${checks ? ` · checks: ${checks.slice(0, 160)}` : ""} · ${commitList.length} commit${commitList.length === 1 ? "" : "s"} · report ready`, w);
        // The manager assigns a reviewer. A second round goes back to the same reviewer when its
        // window is still open (it knows what it asked for); otherwise a fresh one starts. Either
        // way there's one reviewer per sub-task at a time.
        const t = getTicket(w.ticketId) ?? die(`ticket ${w.ticketId} is gone`);
        const open = openSurfaces();
        const prior = [...crew.workers].reverse().find((x) => x.role === "reviewer" && x.for === w.id && x.surface && open.has(x.surface));
        if (prior) {
          set(prior, { state: "working", notes: undefined });
          log(crew, `${w.name} resubmitted ${w.subtask}; back to ${prior.name} for a second look.`, prior);
          saveCrew(crew);
          typeInto(prior.surface!, `${w.name} fixed your notes and resubmitted. Its report: ${dir}/index.html. Check the new commits (git -C ${w.worktree} log --oneline ${w.base}..HEAD) against what you asked for, re-run the checks, then give your verdict again with the same review command.`);
          return out({ ok: true, review_by: prior.name, report: `${dir}/index.html`, note: "Back with the same reviewer. Wait here: if it sends notes, they arrive in this window." });
        }
        for (const x of crew.workers.filter((x) => x.role === "reviewer" && x.for === w.id && !isDone(x))) set(x, { state: "finished" }); // one reviewer at a time
        const r = addWorker(crew, { role: "reviewer", subtask: w.subtask, ticketId: w.ticketId, for: w.id, state: "working", branch: w.branch, worktree: w.worktree, repo: w.repo, base: w.base, surface: null });
        log(crew, `The task lead assigned ${r.name} to review ${w.name}'s work on ${w.subtask}.`, r);
        saveCrew(crew);
        // The reviewer opens where the worker works (the project folder inside its worktree).
        const cwd = process.cwd().startsWith(w.worktree) ? process.cwd() : w.worktree;
        const surface = spawnClaude(t, cwd, reviewerBrief(key, w, r), `${t.id} · ${r.name} · reviews ${w.subtask}`, { OPS_LAUNCH_JIRA: key, OPS_LAUNCH_SUB: w.subtask, OPS_WORKER: r.id });
        const c2 = readCrew(key); set(c2.workers.find((x) => x.id === r.id)!, { surface }); saveCrew(c2);
        return out({ ok: true, review_by: r.name, report: `${dir}/index.html`, note: "A reviewer agent is looking. Wait here: if it sends notes, they arrive in this window." });
      }
      case "review": {
        if (w.role !== "reviewer") die("only a reviewer gives a review verdict");
        const verdict = a._[0] === "approve" || text.startsWith("approve") ? "approve" : a._[0] === "changes" || text.startsWith("changes") ? "changes" : die("say approve or changes");
        const notes = (str(a.notes) ?? "").slice(0, 1200);
        if (!notes) die("give your reasons: --notes \"…\"");
        const worker = crew.workers.find((x) => x.id === w.for) ?? die("the worker you review is gone");
        set(w, { state: "finished", notes });
        if (verdict === "changes") {
          set(worker, { state: "changes" });
          if (worker.report) updateReport(worker.report, { review: { by: w.name, verdict: "changes", notes } });
          const backs = crew.log.filter((e) => e.worker === worker.id && / sent .* work back/.test(e.text)).length + 1;
          if (backs >= 2) addPing({ kind: "stuck", key, dept: deptOf(worker.ticketId), subtask: worker.subtask, title: `${worker.subtask} sent back ${backs} times`, body: notes.slice(0, 400), conversation: workerSession(worker) });
          log(crew, `${w.name} sent ${worker.name}'s work back: ${notes.slice(0, 240)}`, worker);
          saveCrew(crew);
          if (worker.surface) typeInto(worker.surface, `Review from ${w.name}: changes needed. ${notes} — Fix these, commit, then run the done command again.`);
          // This reviewer waits, window open, for the second round; the sweep closes it if none comes.
          return out({ ok: true, sent_back: true, note: "Sent back. Stay here: when it resubmits, the second round comes to you." });
        }
        log(crew, `${w.name} approved ${worker.name}'s work: ${notes.slice(0, 240)}`, worker);
        saveCrew(crew);
        const v = managerVerdict(key, worker, w);
        const c2 = readCrew(key); const wk = c2.workers.find((x) => x.id === worker.id)!;
        set(wk, { state: "approved", verdict: v });
        if (wk.report) updateReport(wk.report, { review: { by: w.name, verdict: "approve", notes }, manager: v });
        log(c2, `Task lead's verdict on ${wk.subtask}: ${v!.ready ? "ready to merge" : "not ready"}. ${v!.why}${v!.evidence.length ? ` Evidence: ${v!.evidence.join("; ")}.` : ""}`, wk);
        saveCrew(c2);
        closeAgentWindow(w.surface); // approved: this reviewer is done
        return out({ ok: true, approved: true, verdict: v, note: "Approved. Thanks: this window closes in a few seconds." });
      }
      case "stop": {
        if (!isActive(w)) die(`${w.name} is already ${w.state}`);
        closeAgentWindow(w.surface);
        for (const x of crew.workers.filter((x) => x.for === w.id && !isDone(x))) { set(x, { state: "finished" }); closeAgentWindow(x.surface); } // its reviewer too
        set(w, { state: "stopped" });
        log(crew, `Lannon stopped ${w.name}. Its branch ${w.branch} stays, with whatever it committed.`, w);
        saveCrew(crew);
        return out({ ok: true, stopped: w.name, branch: w.branch });
      }
      case "merge": {
        // Finish an approved worker. Two ways, Lannon picks:
        //   --pr (default): push the agent's branch and open a pull request, its report's
        //        screenshots committed for the description. Nothing local changes.
        //   --local: merge into the repo's checked-out branch, if nothing else works there.
        // The task lead runs it only on his word (--by task-lead --because "<his words>").
        if (w.role !== "worker") die("merge a worker's branch, not a reviewer's");
        if (w.state !== "approved") die(`${w.name} is ${w.state}; merge after the review approves it`);
        const later = buildingOnTop(crew, w);
        if (later) die(`${later.name} is building ${later.subtask} on ${w.name}'s branch (${later.state}); merging now would ship its unfinished work. Merge ${later.name} when it's approved: that carries ${w.name}'s work too.`);
        const byManager = a.by === "task-lead" || a.by === "manager";
        const because = str(a.because)?.trim();
        if (byManager && !because) die('the task lead merges only on Lannon\'s word: pass --because "<what he said>"');
        const who = byManager ? `The task lead, on Lannon's word ("${because!.slice(0, 80)}"),` : "Lannon";
        const finish = (how: string, extra: Record<string, unknown>) => {
          for (const x of crew.workers.filter((x) => x.id === w.id || x.for === w.id)) { if (x.role === "reviewer" && !isDone(x)) set(x, { state: "finished" }); closeAgentWindow(x.surface); }
          set(w, { state: "merged" });
          log(crew, `${who} ${how}. ${w.name} is free for the next sub-task.`, w);
          // Work it was handed on top of (hand --on) ships in the same branch.
          for (let x = crew.workers.find((y) => y.id === w.onTopOf); x; x = crew.workers.find((y) => y.id === x!.onTopOf)) {
            if (x.state !== "approved") continue;
            set(x, { state: "merged", ...(w.pr ? { pr: w.pr } : {}) });
            log(crew, `${x.name}'s ${x.subtask} went in with it, on the same branch.`, x);
          }
          addPing({ kind: "complete", key, dept: deptOf(w.ticketId), subtask: w.subtask, title: `${w.subtask} complete · ${extra.pr ? `PR #${(extra.pr as { number: number }).number} open` : "merged"}`, body: w.summary?.slice(0, 400), report: w.report ? reportUrl(w.report) : undefined, conversation: workerSession(w) });
          nudgeManager(key, `${w.name}'s ${w.subtask}: ${how}${w.report ? `; its report: ${w.report}/index.html` : ""}.`, w.subtask, `${w.name} · worker`);
          saveCrew(crew);
          return out({ ok: true, ...extra });
        };
        if (a.local !== true) {
          // A pull request. The screenshots go on the branch so the description can show them.
          if (w.pr) return out({ ok: true, already: true, pr: w.pr });
          const repoSlug = (() => { try { return git(w.repo, "remote", "get-url", "origin").replace(/^.*github\.com[:/]/, "").replace(/\.git$/, ""); } catch { return ""; } })();
          if (!repoSlug) die(`can't tell which GitHub repo ${w.repo} pushes to`);
          if (a.dry === true) return out({ ok: true, dry: true, pr: true, branch: w.branch, repo: repoSlug });
          const input = w.report ? (JSON.parse(fs.readFileSync(path.join(w.report, "report.json"), "utf8")) as { input: ReportInput }).input : null;
          const assets = path.join(w.worktree, "docs", "pr-assets", w.subtask.toLowerCase());
          const shots = input ? [...(input.before_after ?? []).flatMap((p) => [{ ...p.before, kind: "before" }, { ...p.after, kind: "after" }]), ...(input.shots ?? []).map((x) => ({ ...x, kind: "shot" }))] : [];
          if (shots.length && fs.existsSync(w.worktree)) {
            fs.mkdirSync(assets, { recursive: true });
            for (const x of shots) { const src = path.join(w.report!, path.basename(x.file)); if (fs.existsSync(src)) fs.copyFileSync(src, path.join(assets, path.basename(x.file))); }
            try { git(w.worktree, "add", assets); git(w.worktree, "commit", "-q", "-m", `[${w.subtask}] docs: before/after screenshots for the PR\n\nCo-Authored-By: Claude Opus 5.5 (1M context) <noreply@anthropic.com>`); } catch {}
          }
          try { execFileSync("git", ["-C", w.worktree, "push", "-u", "origin", w.branch], { stdio: "ignore", timeout: 120_000 }); } catch (e) { die(`couldn't push ${w.branch}: ${(e as Error).message}`); }
          const sha = git(w.worktree, "rev-parse", "HEAD");
          const img = (f: string) => `![](https://github.com/${repoSlug}/blob/${sha}/docs/pr-assets/${w.subtask.toLowerCase()}/${path.basename(f)}?raw=true)`;
          const pairs = (input?.before_after ?? []).map((p) => `| ${img(p.before.file)} | ${img(p.after.file)} |\n| ${p.before.caption} | ${p.after.caption} |`).join("\n");
          const body = [
            "## What", "", input?.summary ?? w.summary ?? "", "",
            ...(input?.why ? [input.why, ""] : []),
            ...(input?.changes?.length ? ["## Changes", "", ...input.changes.map((c) => `- ${c.where ? `\`${c.where}\`: ` : ""}${c.what}`), ""] : []),
            ...(pairs ? ["## Before and after", "", "| Before | After |", "|---|---|", pairs, ""] : []),
            ...((input?.shots ?? []).length ? ["## Screenshots", "", ...input!.shots!.map((x) => `${img(x.file)}\n${x.caption}\n`)] : []),
            ...(input?.checks?.length ? ["## Tests", "", ...input.checks.map((c) => `- ${c.passed ? "✓" : "✗"} ${c.name}: ${c.result}`), "", `Reviewed by a second agent${w.verdict ? `; manager's verdict: ${w.verdict.ready ? "ready" : "not ready"}, ${w.verdict.why}` : ""}.`, ""] : []),
            ...(input?.notes?.length ? ["## Not in this PR / notes", "", ...input.notes.map((n) => `- ${n}`), ""] : []),
            "🤖 Generated with [Claude Code](https://claude.com/claude-code)",
          ].join("\n");
          const bodyFile = path.join(OPS_HOME, "briefs", `pr-${w.id}.md`);
          fs.mkdirSync(path.dirname(bodyFile), { recursive: true });
          fs.writeFileSync(bodyFile, body);
          const title = `[${w.subtask}] ${(input?.title ?? w.summary ?? w.subtask).replace(/\s+/g, " ").slice(0, 90)}`;
          let url = "";
          try { url = execFileSync("gh", ["pr", "create", "--repo", repoSlug, "--base", "main", "--head", w.branch, "--title", title, "--body-file", bodyFile], { encoding: "utf8", timeout: 120_000 }).trim().split("\n").at(-1)!; }
          catch (e) { die(`pushed ${w.branch}, but gh pr create failed: ${((e as { stderr?: string }).stderr ?? String(e)).slice(-300)}`); }
          const number = Number(url.match(/\/pull\/(\d+)/)?.[1] ?? 0);
          set(w, { pr: { number, url } });
          try { git(w.repo, "worktree", "remove", "--force", w.worktree); } catch {} // the branch is on GitHub now
          return finish(`opened PR #${number} for ${w.subtask} (${url})`, { pr: { number, url }, branch: w.branch });
        }
        // Local merge into the checked-out branch. Refuse if anything else is working there.
        const into = git(w.repo, "rev-parse", "--abbrev-ref", "HEAD");
        const dirty = git(w.repo, "status", "--porcelain", "--untracked-files=no");
        if (dirty) die(`${w.repo} has uncommitted changes (another session's work, maybe): open a PR instead, or commit them first`);
        const busy = runningTickets().flatMap((t) => runningSegments(t)).filter((g) => g.cwd?.startsWith(w.repo) && !g.worker_id && g.role !== "manager");
        if (busy.length) die(`a session is working in ${w.repo} (${busy.map((g) => g.id).join(", ")}): open a PR instead, or wait for it`);
        if (a.dry === true) return out({ ok: true, dry: true, merge: w.branch, into, repo: w.repo });
        try { git(w.repo, "merge", "--no-ff", "--no-edit", w.branch); } catch (e) {
          try { git(w.repo, "merge", "--abort"); } catch {}
          die(`merge conflict merging ${w.branch} into ${into}: nothing changed. ${(e as { stderr?: string }).stderr ?? ""}`);
        }
        try { git(w.repo, "worktree", "remove", "--force", w.worktree); } catch {} // merged, so only build output is lost
        return finish(`merged ${w.name}'s ${w.subtask} work into ${into}, not pushed`, { merged: w.branch, into, pushed: false });
      }
    }
    die(`unknown: ops agent ${sub}. commands: hand, resume, tell, stop, merge, ask, done, review, list (and on the loop: loop, close, wake)`);
  },
} satisfies Record<string, (a: Args) => void>;
