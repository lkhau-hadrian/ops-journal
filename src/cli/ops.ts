#!/usr/bin/env node
// ops — the terminal face of Mission Control. Runs on plain Node ≥ 22.6 (type
// stripping), no build step. Skills call this; the app reads the same files.
// The entry: arguments, the command table, the call. Each family is a module in commands/; helpers in shared, briefs and seats.
import fs from "node:fs";
import { type Args, die, refused } from "./shared.ts";
import { goOnWithout } from "../lib/lean.ts";
import { cmds as ticket } from "./commands/ticket.ts";
import { cmds as session } from "./commands/session.ts";
import { cmds as doc } from "./commands/doc.ts";
import { cmds as lead } from "./commands/lead.ts";
import { cmds as kickoff } from "./commands/kickoff.ts";
import { cmds as plan } from "./commands/plan.ts";
import { cmds as roadmap } from "./commands/roadmap.ts";
import { cmds as northstar } from "./commands/northstar.ts";
import { cmds as agent } from "./commands/agent.ts";
import { cmds as pr } from "./commands/pr.ts";
import { cmds as jira } from "./commands/jira.ts";
import { cmds as blueprint } from "./commands/blueprint.ts";
import { cmds as digest } from "./commands/digest.ts";
import { cmds as app } from "./commands/app.ts";
import { cmds as perf } from "./commands/perf.ts";
import { cmds as coderabbit } from "./commands/coderabbit.ts";
import { cmds as claim } from "./commands/claim.ts";
import { cmds as audit } from "./commands/audit.ts";
import { cmds as floor } from "./commands/floor.ts";
import { noteRefusal, seatFromEnv } from "../lib/defects.ts";

function parse(argv: string[]): Args {
  const a: Args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    if (x.startsWith("--")) {
      const k = x.slice(2);
      const v = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : true;
      if (k in a) a[k] = ([] as string[]).concat(a[k] as string[], v as string);
      else a[k] = v;
    } else a._.push(x);
  }
  return a;
}

// Every command, in the order an unknown one lists them.
const cmds: Record<string, (a: Args) => void> = {
  create: ticket.create, start: ticket.start, launch: session.launch, writeup: doc.writeup, score: doc.score, brief: lead.brief,
  kickoff: kickoff.kickoff, auto: plan.auto, plan: plan.plan, hot: plan.hot, roadmap: roadmap.roadmap, northstar: northstar.northstar,
  architecture: plan.architecture, decisions: lead.decisions, decide: lead.decide, report: lead.report, chain: lead.chain, lead: lead.lead,
  tell: lead.tell, ping: lead.ping, rule: lead.rule, doc: doc.doc, agent: agent.agent, open: session.open, resume: session.resume, bind: session.bind,
  inbox: session.inbox, labels: pr.labels, unsent: session.unsent, whoami: ticket.whoami, sweep: ticket.sweep, stop: ticket.stop, close: ticket.close,
  reopen: ticket.reopen, move: ticket.move, tickets: ticket.tickets, project: ticket.project, summarize: ticket.summarize, pull: ticket.pull, artifact: ticket.artifact,
  note: ticket.note, journal: ticket.journal, where: ticket.where, marks: ticket.marks, star: ticket.star, show: ticket.show, sync: ticket.sync,
  flags: ticket.flags, list: ticket.list, running: ticket.running, home: ticket.home, jira: jira.jira, imports: pr.imports,
  blueprint: blueprint.blueprint, pr: pr.pr, follow: pr.follow, perf: perf.perf, audit: audit.audit, usage: audit.usage, coderabbit: coderabbit.coderabbit, digest: digest.digest, app: app.app, claim: claim.claim, floor: floor.floor, doctor: ticket.doctor,
};

// A seat's command refused (die, exit 1) or crashed is a defect (gh#461): the command and the words it stopped with.
// An exit 1 that is a verdict (ops perf over budget, a gate that failed) isn't a refusal.
if (seatFromEnv()) {
  process.on("uncaughtExceptionMonitor", (e) => { refused.message ??= `crashed: ${e instanceof Error ? e.message : String(e)}`; });
  process.on("exit", (code) => {
    if (code !== 1 || !refused.message) return;
    try { noteRefusal(process.argv.slice(2), refused.message); } catch { /* never in the way of the exit */ }
    // A Builder's refused ops agent command says how its work goes on without it (gh#509); written at once, the process is ending.
    const go = goOnWithout(process.argv.slice(2), seatFromEnv()!, process.env.OPS_BIN || "ops");
    if (go) try { fs.writeSync(2, `ops: ${go}\n`); } catch { /* stderr gone */ }
  });
}

const a = parse(process.argv.slice(2));
const cmd = a._.shift() ?? "list";
(cmds[cmd] ?? (() => die(`unknown command "${cmd}". commands: ${Object.keys(cmds).join(", ")}`)))(a);
