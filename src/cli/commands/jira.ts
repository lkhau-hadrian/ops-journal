// ops jira: Jira, on Lannon's word.
import path from "node:path";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { OPS_HOME, listTickets, logEvent, now } from "../../lib/store.ts";
import { jiraConfig, jiraGet, jiraMyself } from "../../lib/jira.ts";
import { log, readCrew, saveCrew } from "../../lib/crew.ts";
import { type Args, str, out, die, deptOf, currentSessionRole, currentChainScope, BOARD_URL, epicOf, epicDept } from "../shared.ts";

export type Move = "todo" | "inprogress" | "done";
/** One of a ticket's own sub-tasks moved in Jira on Lannon's word (ops jira move, ops floor done): through the V2 app's tracker route. */
export function moveSubtask(sub: string, to: Move, because: string, who: string): { ok: true; moved: string; from: string; to: Move; parent: string } {
  type Is = { key: string; fields: { summary: string; status: { name: string; statusCategory: { key: string } }; parent?: { key: string } } };
  const is = jiraGet<Is>(`/issue/${sub}`, { fields: "summary,status,parent" });
  const parent = is.fields.parent?.key ?? die(`${sub} isn't a sub-task; the manager moves sub-tasks only`);
  // Only its own ticket: a manager for this parent must exist.
  const mgr = listTickets().some((t) => t.segments.some((g) => g.role === "manager" && g.jira_key === parent));
  if (!mgr) die(`${sub} belongs to ${parent}, which has no manager here`);
  // Done needs a report: the delivery report a worker files is "done" in this system.
  // A commit naming the sub-task isn't enough (ENTAPPS-125 had commits and wasn't done;
  // it was moved to Done on that alone on 2026-10-20, and moved back).
  if (to === "done") {
    const dir = path.join(OPS_HOME, "reports", sub);
    const reports = fs.existsSync(dir) ? fs.readdirSync(dir).filter((id) => fs.existsSync(path.join(dir, id, "report.json"))) : [];
    const good = reports.filter((id) => { try { return ["shipped", "already-done"].includes(JSON.parse(fs.readFileSync(path.join(dir, id, "report.json"), "utf8")).input.outcome); } catch { return false; } });
    if (!good.length) die(`${sub} has no report saying it's done${reports.length ? " (its report says partial or blocked)" : ""}. Tell Lannon what's missing instead of moving it; he can move it in Jira himself if he knows better.`);
  }
  const dept = deptOf(listTickets().find((x) => x.aliases.includes(parent))?.id ?? "") ?? "legal";
  const res = execFileSync("curl", ["-sS", "-m", "60", "-X", "PATCH", "-H", "Content-Type: application/json", "-w", "\n%{http_code}", "--data", JSON.stringify({ status: to }), `http://localhost:3010/api/pm/${dept}/tasks/${sub}`], { encoding: "utf8" });
  const nl = res.lastIndexOf("\n"), code = Number(res.slice(nl + 1)), body = res.slice(0, nl);
  if (code !== 200) die(`Jira didn't move ${sub} (${code}): ${body.slice(0, 200)}`);
  const was = is.fields.status.name;
  const c = readCrew(parent); log(c, `${who} moved ${sub} from ${was} to ${to === "done" ? "Done" : to === "inprogress" ? "In Progress" : "To Do"} in Jira, on Lannon's word ("${because.slice(0, 80)}")`, null, sub); saveCrew(c);
  return { ok: true, moved: sub, from: was, to, parent };
}

export const cmds = {
  jira(a) {
    // ops jira whoami  — prove the PAT works before pulling
    if (a._[0] === "whoami") { try { return out({ ok: true, ...jiraMyself(), url: jiraConfig()?.url }); } catch (e) { return die((e as Error).message); } }
    // ops jira move <SUB-TASK> <todo|inprogress|done> --because "<Lannon's words>"
    // The manager moving one of its own ticket's sub-tasks, on Lannon's word. Goes through
    // the V2 app's tracker route, so the same request moves it in Jira and clears the Gantt's
    // cache: the map and the Gantt show it on their next look.
    if (a._[0] === "move") {
      const sub = (a._[1] ?? die('usage: ops jira move <SUB-TASK> <todo|inprogress|done> --because "<Lannon\'s words>"')).toUpperCase();
      const to = (a._[2] ?? die("to what: todo, inprogress or done?")).toLowerCase().replace(/[\s-]/g, "");
      if (!["todo", "inprogress", "done"].includes(to)) die("status must be todo, inprogress or done");
      const because = str(a.because)?.trim() || die('only on Lannon\'s word: pass --because "<what he said>"');
      return out(moveSubtask(sub, to as Move, because, "The task lead"));
    }
    // ops jira order <FIRST> <THEN> --because "<Lannon's words>"
    // "then" waits on "first": a Jira Blocks link between two tickets of one project. A project
    // manager orders its own epic's tickets only, and only on Lannon's word (its plan, approved).
    if (a._[0] === "order") {
      const first = (a._[1] ?? die('usage: ops jira order <FIRST-KEY> <THEN-KEY> --because "<Lannon\'s words>"')).toUpperCase();
      const then = (a._[2] ?? die("which ticket waits on it?")).toUpperCase();
      const because = str(a.because)?.trim() || die('only on Lannon\'s word: pass --because "<what he said>"');
      const e1 = epicOf(first), e2 = epicOf(then);
      if (!e1 || e1 !== e2) die(`${first} and ${then} aren't in the same project${e1 || e2 ? ` (${first} is in ${e1 ?? "none"}, ${then} in ${e2 ?? "none"})` : ""}`);
      if (currentSessionRole() === "pm" && currentChainScope() !== e1) die(`${first} and ${then} are in ${e1}, not your project ${currentChainScope()}`);
      const dept = epicDept(e1!);
      const res = execFileSync("curl", ["-sS", "-m", "60", "-X", "POST", "-H", "Content-Type: application/json", "-w", "\n%{http_code}", "--data", JSON.stringify({ first, then }), `${BOARD_URL}/api/pm/${dept}/order`], { encoding: "utf8" });
      const nl = res.lastIndexOf("\n"), code = Number(res.slice(nl + 1)), body = res.slice(0, nl);
      if (code !== 200) die(`Jira didn't link them (${code}): ${body.slice(0, 200)}`);
      const r = JSON.parse(body) as { linked: boolean };
      logEvent({ ts: now(), type: "session.message", data: { order: { first, then }, by: currentSessionRole() ?? "lannon", because } });
      return out({ ok: true, linked: r.linked, order: `${then} waits on ${first}`, project: e1, note: r.linked ? "linked in Jira; the map shows the new order within a minute" : "already linked" });
    }
    die("usage: ops jira whoami | ops jira move <SUB-TASK> <todo|inprogress|done> --because \"…\" | ops jira order <FIRST> <THEN> --because \"…\"");
  },
} satisfies Record<string, (a: Args) => void>;
