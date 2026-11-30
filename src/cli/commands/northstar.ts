// ops northstar: an epic's north star.
import fs from "node:fs";
import { listTickets } from "../../lib/store.ts";
import { log, readCrew, saveCrew } from "../../lib/crew.ts";
import * as plan from "../../lib/plan-cli.ts";
import { planKeyOf } from "../../lib/plan.ts";
import { planIo } from "../seats.ts";
import { type Args, str, out, die, JIRA_KEY, GH_EPIC, leadHome } from "../shared.ts";

/** Lannon refused a north-star version (gh#327): each plan that asked for it (its `from`, "<KEY> r<n>, S<n>") has its asks marked refused and its Planner told. */
function northRefusedPlans(epic: string, version: number, words: string, from: string[]): string[] {
  const told: string[] = [];
  for (const k of new Set(from.map((f) => planKeyOf(f.split(/[\s,]/)[0])))) {
    const t = listTickets().find((x) => x.status === "open" && x.aliases.some((y) => planKeyOf(y) === k)), c = readCrew(k);
    if (!t || !plan.onPlan(c)) continue;
    try { if (plan.northRefused(c, epic, version, words, planIo(t, k, c)).length) told.push(k); }
    catch (e) { log(c, `${k}'s Planner couldn't be told the north star was refused: ${(e as Error).message.slice(0, 200)}`); }
    saveCrew(c);
  }
  return told;
}

export const cmds = {
  // ops northstar propose|approve|refuse|show <EPIC> (gh#326, docs/task-lead-workshop.md §1.3): an epic's
  // system design, kept beside its roadmap. The PM proposes it; only Lannon approves, pinned to the version
  // he saw. A gh#N epic's north star is the master blueprint: shown here, changed by a fold.
  async northstar(a) {
    const sub = a._.shift(), usage = "usage: ops northstar propose|approve|refuse|show <EPIC> [--file <draft>] [--from \"<KEY> r<n>, S<n>\"] [--version <n>] [--because \"<his words>\"]";
    if (sub === "approve" && (process.env.OPS_SEAT || process.env.OPS_WORKER || process.env.OPS_ROLE)) die("approving a north star is Lannon's word, from the app or his own terminal: the PM proposes it and never approves its own");
    const epic = planKeyOf(a._[0] ?? die(usage));
    if (!JIRA_KEY.test(epic) && !GH_EPIC.test(epic)) die(`${epic} isn't a Jira key or a Mission Control epic (gh#N)`);
    if (GH_EPIC.test(epic) && sub !== "show") die((await import("../../lib/northstar.ts")).MC_POINTER);
    const n = await import("../../lib/northstar-cli.ts"), store = await import("../../lib/roadmap-store.ts");
    const version = () => { const v = Number(str(a.version) ?? NaN); return Number.isInteger(v) && v > 0 ? v : die(`say which version: --version <n> (ops northstar show ${epic})`); };
    try {
      const io = await n.liveNorthStarIo(epic, { repo: leadHome() });
      switch (sub) {
        case "propose": {
          const file = str(a.file) ?? store.northStarDraftFile(epic);
          let raw: unknown;
          try { raw = JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { return die(`can't read the draft ${file}: ${(e as Error).message}`); }
          const x = n.propose(epic, raw, io, str(a.from));
          return out({ ok: true, epic, version: x.northStar.version, status: x.northStar.status, parts: x.northStar.design.parts.length, warnings: x.warnings.map((w) => w.text), note: `v${x.northStar.version} is proposed and waits on Lannon's word; plans keep ${x.base ? `v${x.base.version}` : "no north star"} until he approves. Tell him in one line.` });
        }
        case "approve": {
          const v = version(), x = n.approve(epic, v, str(a.because)?.trim() || `Lannon approved north star v${v}`, io);
          return out({ ok: true, epic, approved: x.northStar.version, ...(x.already ? { note: `v${v} was already approved` } : { note: "One line is in the decision log; the version before stays on disk." }) });
        }
        case "refuse": {
          const v = version(), asked = io.read()?.from ?? [];
          const x = n.refuseVersion(epic, v, str(a.because), io, a.by === "lannon" ? "lannon" : "pm");
          // The plans that asked for it (gh#327): their asks are marked refused and each Planner is told to redraw.
          const told = northRefusedPlans(epic, v, str(a.because)!.trim(), asked);
          return out({ ok: true, epic, version: x.version, status: x.status, ...(told.length ? { planners: told } : {}), note: `The proposal is dropped and its line kept in the history; ${x.status === "approved" ? `v${x.version} stays the north star` : "there is no approved north star yet"}.${told.length ? ` ${told.join(", ")}'s Planner${told.length === 1 ? " was" : "s were"} told to redraw.` : ""}` });
        }
        case "show": {
          const x = n.show(epic, io);
          return a.json === true ? out(x) : console.log(x.text);
        }
        default: die(usage);
      }
    } catch (e) { if (e instanceof n.Refused) die(e.message); throw e; }
  },
} satisfies Record<string, (a: Args) => void>;
