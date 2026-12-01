// The CTO's inbox: everything that needs Lannon, as one short queue with the action on each
// line. Four sources, already on disk, read together and ranked:
//   - an agent asking him something (crew: state needs-you, with its question)
//   - approved work waiting for his merge call (crew: state approved)
//   - a seat that ended its turn on a question for him (its transcript; agents-live's ask)
//   - a seat stopped at a choice menu in its own window (the heartbeat's read of its pane, gh#412)
//   - a seat stopped on a permission prompt, and the D1 allow-list proposal (the heartbeat's read of its pane, gh#417)
//   - a merge, whoever made it: a sub-task's prepared Done once its checks passed, or a failed check as a flag (gh#416)
//   - a jump held because it would step on a running ticket: his three buttons (gh#422, jump.ts)
//   - a seat that can't go on by itself (agents-live's stuck)
//   - an open PR main moved under, rebased cleanly, waiting on his Push (follow-main.ts, gh#415)
//   - a report's "needs Lannon" lines, from managers up (the chain's reports)
//   - a defect: a stop for him that wasn't a real decision, logged and filed on GitHub (gh#461)
// Idle agents don't appear: the inbox is decisions, not a list of who's running.
// Server only.
import { liveAgents } from "@/lib/agents-live";
import { listReports, readReport } from "@/lib/chain";
import { readCrew, type Worker } from "@/lib/crew";
import { current } from "@/lib/build-loop";
import type { Ask } from "@/lib/ask";
import { readPlanFile } from "@/lib/plan-store";
import { issueOf } from "@/lib/plan";
import { rowId } from "@/lib/approve-id";
import { openIssues } from "@/lib/gh-issues";
import { OPS_HOME } from "@/lib/store";
import { openUndelivered, settleUndelivered, undeliveredTitle } from "@/lib/undelivered";
import { openUnsent, unsentTitle } from "@/lib/unsent";
import { choiceLine, ordered, settleChoices, type ChoiceOption } from "@/lib/choice";
import { alwaysPattern, permissionLine, settlePermissions, type Answer } from "@/lib/permission";
import { D1, readAllowList, rolePlural } from "@/lib/allow-list";
import { heldJumps, jumpRow, type JumpPick } from "@/lib/jump";
import { letter } from "@/lib/ask";
import { askedRow } from "@/lib/follow-main";
import { mergeRows, readMerges, type Answer as MergeAnswer } from "@/lib/merge-watch";
import { doneReportOf } from "@/lib/report";
import { defectLine, readDefects } from "@/lib/defects";
import fs from "node:fs";
import path from "node:path";

export type Action =
  | { do: "merge"; label: string; agent: string }            // open the PR for approved work
  | { do: "merge-local"; label: string; agent: string }
  | { do: "tell"; label: string; agent: string }             // answer the agent in words
  | { do: "talk"; label: string; ticketId: string; segmentId: string } // open its chat
  | { do: "resume"; label: string; ticketId: string; segmentId: string } // reopen a closed window
  | { do: "answer-prompt"; label: string; ticketId: string; segmentId: string } // press the keys a startup prompt wants
  | { do: "report"; label: string; url: string }
  | { do: "jira"; label: string; url: string }
  | { do: "resend"; label: string; id: string }               // type an undelivered message again
  | { do: "dismiss"; label: string; id: string }              // drop an undelivered line
  | { do: "send-unsent"; label: string; id: string }          // submit what's sitting in a window's box
  | { do: "dismiss-unsent"; label: string; id: string }       // leave it, and stop showing it
  | { do: "plan-approve"; label: string; revision: number }   // approve this revision of the ticket's plan (gh#174)
  | { do: "plan-change"; label: string }                      // send the plan back to its Planner with a note
  | { do: "plan-open"; label: string; url: string }           // the plan's row on /approve (gh#404)
  | { do: "choose"; label: string; id: string; n: number }    // press this option in the seat's choice menu (gh#412)
  | { do: "permit"; label: string; id: string; answer: Answer } // answer a seat's permission prompt in its window (gh#417)
  | { do: "allow-list"; label: string; choice: number }       // Lannon's D1 answer: the allow-list for agents' own jobs
  | { do: "rebase"; label: string; push: boolean; to: string } // push the clean rebase to its PR, or leave it (gh#415)
  | { do: "pr-open"; label: string; url: string }             // the PR on GitHub, in a new tab
  | { do: "after-merge"; label: string; id: string; answer: MergeAnswer; key?: string }  // a merge's row: Done, Not yet, Check again (gh#416)
  | { do: "jump"; label: string; id: string; pick: JumpPick }; // his pick on a held jump: side by side, pause, or cancel (gh#422)

export type Item = {
  id: string;
  rank: number; // lower first
  kind: "question" | "approve" | "plan" | "stuck" | "decision" | "undelivered" | "unsent" | "choice" | "permission" | "rebase" | "merged" | "flag" | "jump" | "defect";
  who: string; // "Agent 1", "ENTAPPS-197 task lead", "VP"
  seat: string; // the flow map's seat id, to light it up
  key: string | null; // the Jira ticket
  ticket: string | null; // the ticket's plain title, so a line never relies on a number
  subtask: string | null;
  dept: string | null;
  title: string; // one plain line: what they need
  detail: string; // the question or the report line, in their words
  since: string; // ISO: when it started waiting
  actions: Action[];
  group?: string; // lines from one report share a group; the panel shows the report's headline once
  ask?: Ask; // a question with its options: the panel shows them as buttons (POST /api/answer)
  planner?: boolean; // the question is the Planner's: its buttons answer the Planner (gh#174)
  steps?: { id: string; title: string; subtask: string | null; depends_on: string[] }[]; // a plan waiting on approval: its step graph, drawn in the line
  choice?: { options: ChoiceOption[]; sent: number | null }; // a menu in a seat's window: its options, the recommended first, each a "choose" action
};


/** How long an ended defect stays on Needs you. */
const DEFECT_SHOWN_MS = 2 * 3_600_000;

/** Department of a ticket, from the manager report's children or the Gantt boards' dept map. */
export function readInbox(deptOf: (key: string) => string | null, at = Date.now(), titleOf: (key: string) => string | null = () => null, subTitleOf: (key: string) => string | null = () => null, agents = liveAgents(at)): Item[] {
  // A sub-task in a sentence: its title, with the key in brackets.
  const sub = (key: string) => { const t = subTitleOf(key); return t ? `${t.length > 70 ? `${t.slice(0, 68)}…` : t} (${key})` : key; };
  const items: Item[] = [];
  const agentOf = (key: string, w: Worker) => agents.find((a) => a.parent === key && a.name === w.name && a.scope === w.subtask);

  // 1 + 2: the crews.
  const dir = path.join(OPS_HOME, "crew");
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => x.endsWith(".json")) : []) {
    const c = readCrew(f.slice(0, -5));
    for (const w of c.workers) {
      const a = agentOf(c.key, w);
      const dept = deptOf(c.key);
      const base = { seat: `agent:${w.id}`, key: c.key, ticket: titleOf(c.key), subtask: w.subtask, dept, who: w.name };
      const talk: Action[] = a ? [{ do: "talk", label: "Open its chat", ticketId: a.ticketId, segmentId: a.id }] : [];
      if (w.state === "needs-you") {
        // A question the agent asked days ago and has since moved past (its window is live
        // and it last spoke after asking) is stale; say so instead of showing it as new.
        const stale = at - Date.parse(w.updated) > 86_400_000;
        items.push({ ...base, id: `q:${w.id}`, rank: stale ? 25 : 10, kind: "question", title: stale ? `${w.name} asked about ${sub(w.subtask)} ${Math.round((at - Date.parse(w.updated)) / 86_400_000)} days ago and is still marked as waiting` : `${w.name} has a question on ${sub(w.subtask)}`, detail: w.question ?? a?.ask ?? "", since: w.updated,
          actions: [{ do: "tell", label: w.ask ? "Answer in words" : "Answer", agent: w.id }, ...talk, ...(w.report ? [{ do: "report", label: "Its report", url: `/api/report/${w.subtask}/${path.basename(w.report)}/index.html` } as Action] : [])], ...(w.ask ? { ask: w.ask } : {}) });
      } else if (w.state === "approved" && w.role === "worker") {
        items.push({ ...base, id: `m:${w.id}`, rank: 20, kind: "approve", title: `Approved and ready to go in: ${sub(w.subtask)}`, detail: w.verdict?.why ?? w.summary ?? "", since: w.updated,
          actions: [{ do: "merge", label: "Open a pull request", agent: w.id }, { do: "merge-local", label: "Merge locally", agent: w.id }, ...(w.report ? [{ do: "report", label: "Its report", url: `/api/report/${w.subtask}/${path.basename(w.report)}/index.html` } as Action] : []), ...talk] });
      }
    }
    // A big ticket's plan (gh#174): its Planner's open question, and the plan waiting on his approval. Neither ever defaults to an approval.
    if (c.plan && !c.plan.skipped) {
      // One of Mission Control's own issues (gh#220): its title from GitHub, and its plan opens on the map beside its leaf (it has no ticket page).
      const n = issueOf(c.key);
      const dept = n === null ? deptOf(c.key) : "mc";
      const p = readPlanFile(c.key);
      const base = { who: "Planner", seat: `seat:${c.key}:planner`, key: c.key, ticket: n === null ? titleOf(c.key) : openIssues(at).issues.find((i) => i.number === n)?.title ?? `#${n}`, subtask: null, dept };
      if (c.plan.ask) items.push({ ...base, id: `pq:${c.key}:${c.plan.ask.id}`, rank: 10, kind: "question", title: `The Planner has a question on the plan`, detail: c.plan.ask.question, since: c.plan.ask.asked, actions: [], ask: c.plan.ask, planner: true });
      if (p?.status === "proposed") {
        const ready = p.steps.filter((x) => !x.depends_on.length).length;
        items.push({ ...base, id: `pa:${c.key}:r${p.revision}`, rank: 12, kind: "plan", title: `The plan waits on your approval: r${p.revision}, ${p.steps.length} step${p.steps.length === 1 ? "" : "s"}, ${n === null ? `${ready} can start at once` : "one at a time"}${p.warnings?.length ? ` · ${p.warnings.length} warning${p.warnings.length === 1 ? "" : "s"}` : ""}`,
          detail: p.summary, since: p.written, steps: p.steps.map((x) => ({ id: x.id, title: x.title, subtask: x.subtask, depends_on: x.depends_on })),
          actions: [{ do: "plan-open", label: "Open the plan", url: `/approve#${rowId("plan", c.key, `r${p.revision}`)}` }, { do: "plan-approve", label: `Approve r${p.revision}`, revision: p.revision }, { do: "plan-change", label: "Change…" }] });
      }
    }
    // The Builder's question on the item on the branch (the build loop, ask.ts), or the task lead's from a triage it escalated (gh#172).
    const cur = c.loop ? current(c.loop) : undefined;
    if (cur?.question) {
      const dept = deptOf(c.key), lead = cur.ask?.from === "the task lead";
      items.push({ id: `lq:${c.key}:${cur.key}`, rank: 10, kind: "question", who: lead ? "Task lead" : "Builder", seat: lead ? `mgr:${c.key}` : `seat:${c.key}:builder`, key: c.key, ticket: titleOf(c.key), subtask: cur.key, dept,
        title: `The ${lead ? "task lead" : "Builder"} has a question on ${sub(cur.key)}`, detail: cur.question, since: cur.asked ?? cur.updated, actions: [], ...(cur.ask ? { ask: cur.ask } : {}) });
    }
    // Main moved under an open PR and it rebases cleanly (gh#415): with D2 off for its repo, it waits on his Push. The ticket's loop and each step's.
    for (const [step, l] of [...(c.loop ? [[null, c.loop] as const] : []), ...Object.entries(c.plan?.steps ?? {})]) for (const i of l.items) {
      const f = i.follow;
      if (f?.state !== "asked" || !f.to || !i.pr || i.pr.merged || i.state !== "pr-open") continue;
      const { title, detail } = askedRow({ pr: i.pr.number, sub: sub(i.key), f });
      items.push({ id: `rb:${c.key}:${i.key}:${f.to.slice(0, 7)}`, rank: 9, kind: "rebase", who: "Mission Control", seat: step ? `seat:${c.key}:${step}:builder` : `seat:${c.key}:builder`, key: c.key, ticket: titleOf(c.key), subtask: i.key, dept: deptOf(c.key),
        title, detail, since: f.at, actions: [{ do: "rebase", label: "Push the rebase", push: true, to: f.to }, { do: "rebase", label: "Leave it", push: false, to: f.to }, { do: "pr-open", label: `PR #${i.pr.number}`, url: i.pr.url }] });
    }
  }

  // 0: messages typed into a window that didn't go (the input box still held them). First: they
  // were someone's words to a seat, and nothing else will notice they never arrived.
  settleUndelivered();
  for (const u of openUndelivered()) {
    items.push({ id: `u:${u.id}`, rank: 3, kind: "undelivered", who: u.seat, seat: "", key: null, ticket: null, subtask: null, dept: null,
      title: undeliveredTitle(u), detail: `Sent by ${u.via}${u.tries > 1 ? ` · tried ${u.tries} times` : ""}`, since: u.ts,
      actions: [{ do: "resend", label: "Send", id: u.id }, ...(u.chat ? [{ do: "talk", label: "Open its chat", ticketId: u.chat.ticketId, segmentId: u.chat.segmentId } as Action] : []), { do: "dismiss", label: "Dismiss", id: u.id }] });
  }

  // 0b: text sitting in a window's input box that never went (the heartbeat's scan).
  for (const u of openUnsent()) {
    items.push({ id: `n:${u.id}`, rank: 4, kind: "unsent", who: u.title || "a window", seat: "", key: null, ticket: null, subtask: null, dept: null,
      title: unsentTitle(u), detail: "Sitting in its input box, not sent. If it's your own unfinished typing, Dismiss.", since: u.since,
      actions: [{ do: "send-unsent", label: "Send", id: u.id }, { do: "dismiss-unsent", label: "Dismiss", id: u.id }] });
  }

  // 0c: a seat stopped at a choice menu in its own window (gh#412). Its pane is read again here, so
  // a menu answered anywhere clears at once. A click presses that one option there, never a default.
  for (const c of settleChoices()) {
    const { title, detail } = choiceLine(c);
    const opts = ordered(c);
    items.push({ id: `c:${c.id}`, rank: 8, kind: "choice", who: c.title, seat: c.seat ?? "", key: c.key, ticket: c.key ? titleOf(c.key) : null, subtask: null, dept: c.key ? deptOf(c.key) : null,
      title, detail, since: c.since, choice: { options: opts, sent: c.sent?.n ?? null },
      actions: c.multi ? [] : opts.map((o) => ({ do: "choose", label: `${o.n}. ${o.label}`, id: c.id, n: o.n }) as Action) });
  }
  // 0d: a seat stopped on a permission prompt (gh#417). Its pane is read again here, so a prompt
  // answered anywhere clears at once. A click presses that answer there; nothing is pressed for him.
  const perms = settlePermissions(), allow = readAllowList();
  for (const p of perms) {
    const { title, detail } = permissionLine(p, allow);
    const always = p.role && alwaysPattern(p.command) ? [{ do: "permit", label: `Always for ${rolePlural(p.role)}`, id: p.id, answer: "always" } as Action] : [];
    items.push({ id: `p:${p.id}`, rank: 6, kind: "permission", who: p.title, seat: p.seat ?? "", key: p.key, ticket: p.key ? titleOf(p.key) : null, subtask: null, dept: p.key ? deptOf(p.key) : null, title, detail, since: p.since,
      actions: [{ do: "permit", label: "Allow once", id: p.id, answer: "once" }, ...always, { do: "permit", label: "No", id: p.id, answer: "no" }] });
  }
  // 0e: a jump he started onto parts a running ticket holds (gh#422): one row per jump, nothing started until he picks.
  for (const j of heldJumps()) {
    const r = jumpRow(j);
    items.push({ id: `j:${j.id}`, rank: 7, kind: "jump", who: j.who, seat: `mgr:${j.key}`, key: j.key, ticket: titleOf(j.key), subtask: null, dept: deptOf(j.key), title: r.title, detail: r.detail, since: j.at,
      actions: r.actions.map((a) => ({ do: "jump", label: a.label, id: j.id, pick: a.pick }) as Action) });
  }
  // D1 (gh#417): the proposed allow-list for agents' own jobs, until he answers. Nothing on it is allowed before then.
  if (!allow.d1) items.push({ id: "d1:allow-list", rank: 28, kind: "permission", who: "Mission Control", seat: "", key: null, ticket: null, subtask: null, dept: null,
    title: `D1: ${D1.question}`, detail: `${D1.options.map((o, i) => `(${letter(i)}) ${o.label}${i === D1.recommend ? " (recommended)" : ""}`).join(" · ")}. ${D1.because} Nothing is allowed until you answer, and none of it is applied to seats yet.`, since: D1.proposed,
    actions: D1.options.map((o, i) => ({ do: "allow-list", label: `(${letter(i)}) ${o.short}`, choice: i }) as Action) });

  // 0e: after a merge, whoever made it (gh#416): a sub-task's Done prepared once Build & Push and the pods
  // checked out (D3: only his click moves it), or a failed check as a flag, which never offers a Done.
  for (const r of mergeRows(readMerges().merges, (sub) => !!doneReportOf(sub).done)) {
    items.push({ id: r.id, rank: r.rank, kind: r.kind, who: "Mission Control", seat: "", key: r.key, ticket: r.key ? titleOf(r.key) : null, subtask: r.subtask, dept: r.dept ?? (r.key ? deptOf(r.key) : null), title: r.title, detail: r.detail, since: r.since,
      actions: r.buttons.map((b) => ({ do: "after-merge", label: b.label, id: r.merge, answer: b.answer, ...(b.key ? { key: b.key } : {}) }) as Action) });
  }

  // 3 + 4: live seats that ended on a question, or are stuck.
  for (const a of agents) {
    if (!a.live) continue;
    const seat = a.kind === "vp" ? "vp" : a.kind === "director" ? `dir:${a.scope}` : a.kind === "pm" ? `proj:${a.scope}` : a.kind === "manager" ? `mgr:${a.scope}` : null;
    if (!seat) continue; // agents' questions come through the crew above
    const key = a.kind === "manager" ? a.scope : null;
    const who = a.name;
    const dept = a.kind === "director" ? a.scope : key ? deptOf(key) : a.kind === "pm" ? deptOf(a.scope) : null;
    const ticket = key ? titleOf(key) : null;
    if (a.stuck === "Waiting for a permission answer" && perms.some((p) => p.title === a.name)) continue; // its permission row above says it, with the buttons
    if (a.stuck) items.push({ id: `s:${a.id}`, rank: 5, kind: "stuck", who, seat, key, ticket, subtask: null, dept, title: `${who}: ${a.stuck}`, detail: a.prompt ? "Its window is stopped at a startup question and hasn't started yet." : a.lastSaid, since: a.lastAt ?? a.started,
      actions: [...(a.prompt?.answer ? [{ do: "answer-prompt", label: "Answer the prompt", ticketId: a.ticketId, segmentId: a.id } as Action] : []), { do: "talk", label: "Open its chat", ticketId: a.ticketId, segmentId: a.id }, { do: "resume", label: "Reopen its window", ticketId: a.ticketId, segmentId: a.id }] });
    else if (a.ask && !(a.kind === "vp" && /^(status|needs you|i filed)/i.test(a.ask))) items.push({ id: `a:${a.id}`, rank: 15, kind: "question", who, seat, key, ticket, subtask: null, dept, title: `${who} is asking you`, detail: a.ask, since: a.lastAt ?? a.started,
      actions: [{ do: "talk", label: "Answer in its chat", ticketId: a.ticketId, segmentId: a.id }] });
  }

  // 0f: defects (gh#461): each stop for him that wasn't a real decision, while it waits and two hours after. No buttons: its root is filed on GitHub.
  for (const d of readDefects()) {
    if (d.ended && at - Date.parse(d.ended) > DEFECT_SHOWN_MS) continue;
    const { title, detail } = defectLine(d, new Date(at).toISOString());
    items.push({ id: `df:${d.id}`, rank: 40, kind: "defect", who: d.title, seat: d.seat ?? "", key: d.key, ticket: d.key ? titleOf(d.key) : null, subtask: null, dept: d.key ? deptOf(d.key) : null, title, detail, since: d.since, actions: [] });
  }

  // 5: "needs Lannon" from the reports, manager level (the directors' and VP's lines repeat them).
  for (const r of listReports("manager")) {
    if (r.health === "done" || !r.needsLannon.length) continue;
    if (at - Date.parse(r.at) > 3 * 86_400_000) continue; // a report older than three days is history, not a decision
    const dept = deptOf(r.scope);
    const seat = `mgr:${r.scope}`;
    const mgr = agents.find((a) => a.kind === "manager" && a.scope === r.scope);
    r.needsLannon.slice(0, 2).forEach((line, i) => items.push({ id: `r:${r.scope}:${i}`, rank: 30, kind: "decision", who: "Task lead", seat, key: r.scope, ticket: titleOf(r.scope), subtask: null, dept, title: line.replace(/\s+/g, " ").slice(0, 160), detail: i === 0 ? r.headline : "", since: r.at, group: `r:${r.scope}`,
      actions: mgr ? [{ do: "talk", label: "Talk to the task lead", ticketId: mgr.ticketId, segmentId: mgr.id }] : [] }));
  }
  // The VP's own lines, when it has any the managers didn't say.
  const vp = readReport("vp", "all");
  const said = new Set(items.filter((i) => i.kind === "decision").map((i) => i.title.toLowerCase().slice(0, 40)));
  for (const [i, line] of (vp?.needsLannon ?? []).entries()) {
    if (said.has(line.toLowerCase().slice(0, 40))) continue;
    const a = agents.find((x) => x.kind === "vp" && x.live);
    items.push({ id: `vp:${i}`, rank: 35, kind: "decision", who: "VP", seat: "vp", key: null, ticket: null, subtask: null, dept: null, title: line.replace(/\s+/g, " ").slice(0, 160), detail: "", since: vp!.at, group: "vp", actions: a ? [{ do: "talk", label: "Talk to the VP", ticketId: a.ticketId, segmentId: a.id }] : [] });
  }

  return items.sort((x, y) => x.rank - y.rank || x.since.localeCompare(y.since));
}

export { deptName } from "./depts";
