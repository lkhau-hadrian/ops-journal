// ops northstar: an epic's north star.
import fs from "node:fs";
import path from "node:path";
import { writeJson } from "../../lib/atomic.ts";
import { listTickets } from "../../lib/store.ts";
import { log, readCrew, saveCrew } from "../../lib/crew.ts";
import * as plan from "../../lib/plan-cli.ts";
import { planKeyOf } from "../../lib/plan.ts";
import { planIo } from "../seats.ts";
import { type Args, str, out, die, JIRA_KEY, GH_EPIC, leadHome, currentSessionRole } from "../shared.ts";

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
  // ops northstar draft|propose|approve|refuse|show|check <EPIC> (gh#326, docs/task-lead-workshop.md §1.3): an epic's
  // system design, kept beside its roadmap. The PM proposes it; only Lannon approves, pinned to the version
  // he saw. A gh#N epic's north star is the master blueprint: shown here, changed by a fold.
  async northstar(a) {
    const sub = a._.shift(), usage = "usage: ops northstar draft|propose|approve|refuse|show|check <EPIC> [--repo <path> [--sha <ref>] [--dept <id>] [--force]] [--file <draft>] [--dry] [--from \"<KEY> r<n>, S<n>\"] [--version <n>] [--because \"<his words>\"]";
    if (sub === "approve" && (process.env.OPS_SEAT || process.env.OPS_WORKER || currentSessionRole())) die("approving a north star is Lannon's word, from the app or his own terminal: the PM proposes it and never approves its own");
    const epic = planKeyOf(a._[0] ?? die(usage));
    if (!JIRA_KEY.test(epic) && !GH_EPIC.test(epic)) die(`${epic} isn't a Jira key or a Mission Control epic (gh#N)`);
    if (GH_EPIC.test(epic) && sub === "check") die("Mission Control's north star is the blueprint: ops blueprint check");
    if (GH_EPIC.test(epic) && sub !== "show") die((await import("../../lib/northstar.ts")).MC_POINTER);
    const n = await import("../../lib/northstar-cli.ts"), store = await import("../../lib/roadmap-store.ts");
    const version = () => { const v = Number(str(a.version) ?? NaN); return Number.isInteger(v) && v > 0 ? v : die(`say which version: --version <n> (ops northstar show ${epic})`); };
    try {
      const io = await n.liveNorthStarIo(epic, { repo: leadHome() });
      switch (sub) {
        case "draft": {
          // gh#381: a first north star from the repo's import graph, read only at a sha; written to the draft, never the north star.
          const repo = str(a.repo) ?? die(`say which repo: ops northstar draft ${epic} --repo <path> [--sha <ref>]`);
          const file = store.northStarDraftFile(epic);
          if (fs.existsSync(file) && a.force !== true) die(`${file} is already there (the PM may have corrected it): read it, then --force to draw it again`);
          const { readDraft } = await import("../../lib/northstar-draft.ts"), t0 = Date.now();
          let d;
          try { d = readDraft(repo, { epic, dept: str(a.dept) ?? io.dept?.() ?? undefined, ref: str(a.sha) }); } catch (e) { return die(`can't read ${repo}${str(a.sha) ? ` at ${str(a.sha)}` : ""}: ${(e as Error).message.split("\n")[0]}`); }
          fs.mkdirSync(path.dirname(file), { recursive: true });
          writeJson(file, d);
          return out({ ok: true, epic, file, read_from: d.read_from, ref: d.drafted.ref, ms: Date.now() - t0, parts: d.design.parts.map((p) => `${p.id} (${p.files.length})`), links: d.design.links.length, outside: d.outside.map((o) => o.label), containers: d.containers.map((c) => c.id), todo: d.drafted.todo, ...(d.dept ? {} : { dept: "unknown: add \"dept\" to the draft, or --dept" }), note: `A first draft from the imports, not the north star. Correct the parts, their words and links, then ops northstar propose ${epic} (--dry to check it first).` });
        }
        case "propose": {
          const file = str(a.file) ?? store.northStarDraftFile(epic);
          let raw: unknown;
          try { raw = JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { return die(`can't read the draft ${file}: ${(e as Error).message}`); }
          const x = n.propose(epic, raw, io, str(a.from), { dry: a.dry === true });
          if (a.dry === true) return out({ ok: true, dry: true, epic, file, version: x.northStar.version, parts: x.northStar.design.parts.length, links: x.northStar.design.links.length, outside: x.northStar.outside.length, warnings: x.warnings.map((w) => w.text), what: x.northStar.history.at(-1)?.what, note: `The draft passes: proposing it would make v${x.northStar.version}. Nothing was saved.` });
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
        case "check": return out(n.check(epic, io, str(a.repo)));
        case "show": {
          const x = n.show(epic, io);
          return a.json === true ? out(x) : console.log(x.text);
        }
        default: die(usage);
      }
    } catch (e) { if (e instanceof n.Refused) die(e.message); throw e; }
  },
} satisfies Record<string, (a: Args) => void>;
