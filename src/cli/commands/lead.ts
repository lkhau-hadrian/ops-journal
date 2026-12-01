// ops lead|chain|report|tell|ping|rule|brief|decisions|decide: the reporting chain and what leads say.
import path from "node:path";
import { listProjects, listTickets, logEvent, newId, now } from "../../lib/store.ts";
import { isPaneSurface, openSurfaces, typeIntoPane } from "../../lib/surface.ts";
import { keyOf, post, ring, seatOf, windowOf } from "../../lib/inbox.ts";
import { checkinAnswered, checkinOpen } from "../../lib/lead-start.ts";
import { addRule, readPlaybook, removeRule } from "../../lib/playbook.ts";
import { updatePing } from "../../lib/pings.ts";
import { validate as validateChain, writeReport, type Report } from "../../lib/chain.ts";
import { log, readCrew, saveCrew } from "../../lib/crew.ts";
import { standFromReport } from "../../lib/docs.ts";
import { addDecision, decidedBefore, decideOf, decisionLine, readDecisions } from "../../lib/decisions.ts";
import { isIssueKey, planKeyOf } from "../../lib/plan.ts";
import { subtaskOf, ticketPicture, chainPicture, outsideOf } from "../briefs.ts";
import { openLead, typeInto, notDelivered } from "../seats.ts";
import { type Args, str, out, die, JIRA_KEY, DEPT_NAMES, MC_SCOPE, GH_EPIC, leadTitle, roleWord, oldName, currentSessionRole, currentChainScope, DOCS_URL, boardUp, epicOf, planEpic, boardRows, epicTickets } from "../shared.ts";
import { hiddenBranches, shownBranches } from "../../lib/branches.ts";

/**
 * `ops tell <KEY> "<words>"` (gh#400): to a task lead's inbox, its doorbell rung when its window is
 * open. Its project manager answers its check-in once without --because; anything else is on
 * Lannon's word, and only from the lead's own PM, a director or the VP, as `ops tell <session>`.
 */
function tellLead(key: string, text: string, because: string | undefined) {
  const sender = currentSessionRole(), epic = planEpic(key);
  const mine = sender === "pm" && !!epic && epic === currentChainScope();
  if (!(sender === "vp" || sender === "director" || mine)) {
    if (sender === "pm" && !boardUp()) die(`can't check which project ${key} is in: Mission Control's board on :3010 isn't answering`);
    if (sender === "pm") die(`${key} is ${epic ? `in ${epic}` : "in no project"}, not in ${currentChainScope()}; a project manager only speaks to the task leads of its own project`);
    die("a task lead hears its project manager, its director or the VP this way; Lannon talks to it in its own chat");
  }
  const reply = mine && checkinOpen(key);
  if (!because && !reply) die('only on Lannon\'s word: pass --because "<what he said>" (a check-in is answered without it, once)');
  const seat = seatOf({ role: "manager", key })!, at = now();
  const from = sender === "pm" ? `the ${epic} project manager` : sender === "director" ? "the director" : "the VP";
  const p = post(seat, { kind: reply ? "checkin-reply" : "tell", key: `tell:${key}:${keyOf(text)}`, from: `${from}, through Mission Control`, text: `[From ${from} · via Mission Control, not Lannon]${reply ? " The answer to your check-in:" : ""} ${text}` }, at);
  const w = windowOf(seat, openSurfaces());
  if (w) ring(seat, w, typeIntoPane, { seat, via: "ops tell" });
  if (reply) checkinAnswered(key, at);
  const c = readCrew(key);
  log(c, `${from[0].toUpperCase()}${from.slice(1)} told ${key}'s task lead${reply ? " (its check-in's answer)" : ""}: "${text.slice(0, 160)}"${because ? `, on Lannon's word ("${because.slice(0, 80)}")` : ""}`);
  saveCrew(c);
  out({ ok: true, key, seat, file: p.name, fresh: p.fresh, rang: !!w, checkin_reply: reply });
}

export const cmds = {
  // ops brief <JIRA-KEY> — the whole ticket as it stands now, for the manager window (and
  // anyone else). Read-only: Jira, every session on it and what each did, the crew and its log.
  brief(a) {
    const key = (a._[0] ?? die("usage: ops brief <JIRA-KEY>")).toUpperCase();
    if (!JIRA_KEY.test(key)) die(`${key} isn't a Jira key`);
    console.log(ticketPicture(key));
  },
  // ops decisions <JIRA-KEY> [--json]: the ticket's decision log, oldest first (decisions.ts).
  decisions(a) {
    const key = planKeyOf(a._[0] ?? process.env.OPS_LAUNCH_JIRA ?? die("usage: ops decisions <JIRA-KEY|gh#N> [--json]"));
    if (!JIRA_KEY.test(key) && !isIssueKey(key)) die(`${key} isn't a Jira key or gh#<issue>`);
    const all = readDecisions(key);
    if (a.json === true) return out({ key, decisions: all });
    console.log(all.length ? [`${all.length} decision${all.length === 1 ? "" : "s"} on ${key}:`, ...all.map(decisionLine)].join("\n") : `Nothing decided on ${key} yet.`);
  },
  // ops decide <JIRA-KEY> "<question>" --options "<a> | <b>" --recommend <letter> --because "<one line>" --answer <letter or his words>
  //   [--defaulted] [--sub <SUB-TASK>] [--changes "<what it decides>"] [--from "<who asked>"]
  // A question asked in a seat's own chat (the task lead's) and how it was settled: one line in the
  // ticket's decision log, the same log `ops agent ask` answers land in (decisions.ts).
  decide(a) {
    const usage = 'usage: ops decide <JIRA-KEY> "<question>" --options "<a> | <b>" --recommend <letter> --because "<one line>" --answer <letter or his words> [--defaulted] [--sub <SUB-TASK>] [--changes "…"]';
    const key = (a._[0] ?? die(usage)).toUpperCase();
    if (!JIRA_KEY.test(key)) die(`${key} isn't a Jira key`);
    const question = a._.slice(1).join(" ").trim() || die(usage);
    const sub = str(a.sub)?.toUpperCase();
    if (sub && !JIRA_KEY.test(sub)) die(`${sub} isn't a Jira key`);
    const from = str(a.from) ?? (process.env.OPS_ROLE === "manager" || process.env.OPS_ROLE === "task-lead" ? "the task lead" : process.env.OPS_ROLE || "a session");
    const earlier = decidedBefore(key, question);
    const d = decideOf(key, { question, options: str(a.options), recommend: str(a.recommend), because: str(a.because), answer: str(a.answer), defaulted: a.defaulted === true, subtask: sub, changes: str(a.changes), from }, newId("q_"), now());
    const line = addDecision(typeof d === "string" ? die(d) : d);
    return out({ ok: true, key, decision: line, logged: decisionLine(line), ...(earlier ? { note: `This was decided before, on ${earlier.ts.slice(0, 10)}: ${earlier.answer}. Both lines stay; the newest is what holds.` } : {}) });
  },
  // ops report <task-lead|pm|director|vp> <KEY|epic|dept|all> --json '<report>' — write a status report.
  // A task lead's reports keep their folder (reports-chain/manager/), so old and new read as one.
  // ops report <dept|EPIC|"person"> [--since <YYYY-MM-DD>]   "Report on…" (#126 d): a draft to preview, no doc changes
  // ops report add <draft-id>                                 Add: the draft into its docs (a dept's or project's write-up, a new version; a person's under Meetings and notes)
  report(a) {
    const levels = ["task-lead", "manager", "pm", "director", "vp"];
    if (a._[0] === "add") {
      const id = a._[1] ?? die("usage: ops report add <draft-id> (the id ops report printed)");
      return import("../../lib/report-on.ts").then((r) => { const x = r.addReport(id); out({ ok: true, ...x, open: x.added.map((s) => `${DOCS_URL}/docs/${s.dept}/${s.doc}#s=${s.section}`) }); }).catch((e) => die((e as Error).message));
    }
    if (a._[0] && !levels.includes(a._[0]) && a.json === undefined) { // a status report always carries --json
      return import("../../lib/report-on.ts").then(async (r) => {
        const { askClaudeAsync } = await import("../../lib/claude.ts");
        const d = await r.buildReport(a._.join(" "), { since: str(a.since), ask: (p) => askClaudeAsync(p, 240000) });
        out({ ok: true, draft: d.id, title: d.title, since: d.since, preview: path.join(r.draftsRoot(), `${d.id}.html`), goesTo: d.targets.map((t) => `${t.dept}/${t.doc}`), projects: d.groups, missing: d.missing, warnings: d.warnings,
          ...(d.into ? { into: d.into } : {}),
          note: d.targets.length ? `nothing added yet: ops report add ${d.id} puts it in ${d.into ? `the write-up in ${d.targets[0].title} (${d.into === "new" ? "its first version" : "a new version"})` : d.targets.map((t) => t.title).join(", ")}` : "nothing added: no running doc to add it to" });
      }).catch((e) => die((e as Error).message));
    }
    if (a._[0] === "manager") oldName("ops report manager", "ops report task-lead");
    const level = (a._[0] === "task-lead" ? "manager" : a._[0]) as Report["level"];
    if (!["manager", "pm", "director", "vp"].includes(level)) die("usage: ops report <task-lead|pm|director|vp> <scope> --json '<report>'");
    const scope = level === "vp" ? "all" : (a._[1] ?? die("which ticket, project or department?"));
    const input = (() => { try { return JSON.parse(str(a.json) ?? "{}"); } catch (e) { return die(`not JSON: ${(e as Error).message}`); } })() as Partial<Report>;
    const problems = validateChain(input);
    if (problems.length) die(`the report isn't ready:\n- ${problems.join("\n- ")}`);
    const r: Report = { level, scope: level === "pm" && GH_EPIC.test(scope) ? scope.toLowerCase() : level === "manager" || level === "pm" ? scope.toUpperCase() : scope, at: now(), by: "agent", health: input.health!, headline: input.headline!.trim(), moved: input.moved ?? [], next: input.next ?? [], blocked: input.blocked ?? [], needsLannon: input.needsLannon ?? [], due: input.due ?? null };
    // Built outside the floor (gh#399): Mission Control names it on every PM, director and VP report, whatever the agent wrote.
    const keys = level === "pm" && !GH_EPIC.test(r.scope) ? epicTickets(r.scope).map((x) => x.key)
      : level === "director" && DEPT_NAMES[r.scope] ? boardRows(r.scope).filter((x) => !x.isEpic).map((x) => x.key)
      : level === "vp" ? shownBranches(Object.keys(DEPT_NAMES), hiddenBranches()).flatMap((d) => boardRows(d).filter((x) => !x.isEpic).map((x) => x.key)) : [];
    const outside = keys.length ? outsideOf(keys) : null;
    if (outside?.length) r.outside = outside;
    writeReport(r);
    // A director's or a project manager's report is also its running doc's "where things stand": written once, here.
    let doc: string | null = null;
    try { const m = level === "pm" || level === "director" ? standFromReport(r, leadTitle(level, r.scope)) : null; doc = m ? `${m.dept}/${m.id}` : null; } catch (e) { console.error(`ops: the report is saved, but its doc wasn't updated: ${(e as Error).message}`); }
    return out({ ok: true, saved: `${level === "manager" ? "task-lead" : level} ${r.scope}`, at: r.at, ...(doc ? { doc, open: `${DOCS_URL}/docs/${doc}` } : {}), ...(r.outside ? { outside: r.outside, note: `Mission Control added the ${r.outside.length} ticket${r.outside.length === 1 ? "" : "s"} built outside the floor to this report` } : {}) });
  },
  // ops chain <director dept|pm EPIC|task-lead KEY|vp> — what that level sees right now, the page its agent
  // reads before it writes its report (V2's "seen as", gh#427). A task lead's is its brief. Read-only.
  chain(a) {
    const level = a._[0];
    if ((level === "task-lead" || level === "manager") && a._[1] && JIRA_KEY.test(a._[1].toUpperCase())) return console.log(ticketPicture(a._[1].toUpperCase()));
    if (level === "vp") return console.log(chainPicture("vp", "all"));
    if (level === MC_SCOPE || (level === "director" && a._[1] === MC_SCOPE)) return console.log(chainPicture("director", MC_SCOPE));
    if (level === "director" && a._[1] && DEPT_NAMES[a._[1]]) return console.log(chainPicture("director", a._[1]));
    if (level === "pm" && a._[1] && GH_EPIC.test(a._[1])) return console.log(chainPicture("pm", a._[1].toLowerCase()));
    if (level === "pm" && a._[1] && JIRA_KEY.test(a._[1].toUpperCase())) return console.log(chainPicture("pm", a._[1].toUpperCase()));
    die(`usage: ops chain director <${Object.keys(DEPT_NAMES).join("|")}> | ops chain pm <EPIC|gh#N> | ops chain task-lead <KEY> | ops chain mc | ops chain vp`);
  },
  // ops lead <director dept|pm EPIC|pm gh#N|vp> [--dry] — open (or bring forward) a director's, a
  // project manager's or the VP's window. `ops launch <EPIC> --pm` is the same for a project.
  lead(a) {
    const level = a._[0], scope = a._[1];
    if (level === "vp") return openLead("vp", "all", a.dry === true);
    if (level === MC_SCOPE || (level === "director" && scope === MC_SCOPE)) return openLead("director", MC_SCOPE, a.dry === true);
    if (level === "director" && scope && DEPT_NAMES[scope]) return openLead("director", scope, a.dry === true);
    if (level === "pm" && scope && GH_EPIC.test(scope)) return openLead("pm", scope.toLowerCase(), a.dry === true); // a Mission Control epic (gh#248)
    if (level === "pm" && scope && JIRA_KEY.test(scope.toUpperCase())) return openLead("pm", scope.toUpperCase(), a.dry === true);
    die(`usage: ops lead director <${Object.keys(DEPT_NAMES).join("|")}> | ops lead pm <EPIC|gh#N> | ops lead mc | ops lead vp`);
  },
  // ops tell <session> "<message>" --because "<Lannon's words>"
  // ops tell <KEY> "<message>" (gh#400): to that ticket's task lead's inbox (tellLead); a PM's answer to its check-in needs no --because.
  // The manager passing Lannon's answer on to one of the ticket's own sessions (his, not an
  // agent's: agents have `ops agent tell`). Only on his word in the manager's chat, which
  // is recorded, and only into a session that's live in a window.
  tell(a) {
    const id = a._.shift() ?? die('usage: ops tell <session id> "<message>" --because "<Lannon\'s words>"');
    const text = a._.join(" ").trim() || die("what should it say?");
    // A task lead by its Jira key (gh#400): to its inbox, so it reads it even before its window binds.
    if (JIRA_KEY.test(id.toUpperCase())) return tellLead(id.toUpperCase(), text, str(a.because)?.trim());
    const because = str(a.because)?.trim() || die('only on Lannon\'s word: pass --because "<what he said>"');
    const t = listTickets().find((x) => x.segments.some((g) => g.id === id)) ?? die(`no session ${id}`);
    const g = t.segments.find((x) => x.id === id)!;
    if (g.role === "manager" || g.role === "pm" || g.role === "director") {
      // On Lannon's word, a level may message the ones below it: the VP anyone, a director its
      // project managers and managers, a project manager only the managers of its own epic's tickets.
      const sender = currentSessionRole();
      const tkey = g.jira_key ?? t.aliases.find((x) => JIRA_KEY.test(x)) ?? null;
      const ok = sender === "vp" || (sender === "director" && g.role !== "director")
        || (sender === "pm" && g.role === "manager" && !!tkey && planEpic(tkey) === currentChainScope());
      if (!ok) {
        if (sender === "pm" && g.role === "manager" && !boardUp()) die(`can't check which project ${tkey ?? "that ticket"} is in: Mission Control's board on :3010 isn't answering`);
        if (sender === "pm" && g.role === "manager") die(`${tkey ?? "that ticket"} is ${tkey && planEpic(tkey) ? `in ${planEpic(tkey)}` : "in no project"}, not in ${currentChainScope()}; a project manager only speaks to the task leads of its own project`);
        die(`that's a ${g.role === "manager" ? "task lead" : roleWord(g.role)}; talk to it in its own chat`);
      }
    }
    if (g.role === "vp") die("that's the VP; talk to it in its own chat");
    if (g.worker_id) die("that's an agent; use `ops agent tell`");
    const same = g.session_id ? t.segments.filter((x) => x.session_id === g.session_id) : [g];
    const win = same.filter((x) => x.ended_at === null && isPaneSurface(x.surface_id)).sort((p, q) => q.started_at.localeCompare(p.started_at))[0]?.surface_id;
    if (!win) die(`session ${id} isn't open in a window; Lannon can reopen it with "Continue this conversation"`);
    if (!typeInto(win!, text, "ops tell")) die(`not delivered to session ${id}: ${notDelivered(win!)}`);
    const key = g.jira_key ?? t.aliases.find((x) => JIRA_KEY.test(x));
    // A director's message to a manager is logged on the manager's crew but never followed:
    // following the manager's own window fed every reply it wrote back to it as a "session
    // update", an echo loop on every manager a director had spoken to (2026-10-25).
    if (key && !g.role) {
      const c = readCrew(key);
      log(c, `The task lead told ${subtaskOf(g, key) ?? "the"} session ${id}: "${text.slice(0, 160)}", on Lannon's word ("${because.slice(0, 80)}")`, null, subtaskOf(g, key) ?? undefined);
      // Follow it: the heartbeat brings its replies back to the manager.
      c.following = [...(c.following ?? []).filter((f) => f.segmentId !== id), { segmentId: id, ticketId: t.id, since: now() }];
      saveCrew(c);
    } else if (key) {
      const c = readCrew(key);
      log(c, `The ${roleWord(currentSessionRole()) ?? "director"} told the task lead: "${text.slice(0, 160)}", on Lannon's word ("${because.slice(0, 80)}")`);
      saveCrew(c);
    }
    logEvent({ ts: now(), type: "session.message", ticket_id: t.id, data: { segment_id: id, by: "manager", because } });
    return out({ ok: true, sent: text, to: id, window: win });
  },
  // ops ping <KEY> <SUB-TASK> --summary "<three lines>" [--next <SUB-TASK|none>]
  // The manager's summary on Lannon's "sub-task complete" ping in the app, with the
  // sub-task it would hand out next (the ping's "Start next" button).
  ping(a) {
    const key = (a._[0] ?? die("usage: ops ping <KEY> <SUB-TASK> --summary \"…\" [--next <SUB-TASK|none>]")).toUpperCase();
    const sub = (a._[1] ?? die("which sub-task?")).toUpperCase();
    const summary = str(a.summary) ?? die("--summary is required");
    const next = str(a.next)?.toUpperCase();
    const patch = { body: summary.slice(0, 800), ...(next && next !== "NONE" && JIRA_KEY.test(next) ? { next } : {}) };
    const p = updatePing({ key, subtask: sub, kind: "complete" }, patch) ?? updatePing({ key, subtask: sub, kind: "stuck" }, patch);
    return p ? out({ ok: true, ping: p.id }) : die(`no open ping for ${sub}; Lannon may have seen it already`);
  },
  // ops rule — Lannon's playbook: standing rules every agent's brief carries.
  //   ops rule add "<rule>" [--why "<what happened>"] [--scope all|<project>] [--from <key>]
  //   ops rule list [--scope <project>]
  //   ops rule rm <id>
  rule(a) {
    const sub = a._.shift();
    if (sub === "add") {
      const text = a._.join(" ").trim() || die('usage: ops rule add "<rule>" [--why …] [--scope all|<project>]');
      const scope = str(a.scope) ?? "all";
      if (scope !== "all" && !listProjects().some((p) => p.name.toLowerCase() === scope.toLowerCase())) die(`no project "${scope}"; use --scope all or one of: ${listProjects().map((p) => p.name).join(", ")}`);
      return out({ ok: true, rule: addRule({ rule: text, why: str(a.why), scope, from: str(a.from) }) });
    }
    if (sub === "list" || sub === undefined) {
      const scope = str(a.scope)?.toLowerCase();
      return out(readPlaybook().filter((r) => !scope || r.scope === scope || r.scope === "all"));
    }
    if (sub === "rm") {
      const r = removeRule(a._[0] ?? die("usage: ops rule rm <id>"));
      return r ? out({ ok: true, removed: r }) : die(`no rule ${a._[0]}`);
    }
    die("usage: ops rule add|list|rm");
  },
} satisfies Record<string, (a: Args) => void>;
