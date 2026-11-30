// ops floor (gh#419, FLOOR-16): every Needs you action as one command the project manager runs on Lannon's
// quoted words. Refused without --because; his words go in the decision log; the action is carried into its
// seat, and done is said only once that seat is seen to have acted (lib/floor-act.ts). The world is here.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { OPS_HOME, listTickets, newId, runningSegments } from "../../lib/store.ts";
import { addDecision } from "../../lib/decisions.ts";
import { readCrew } from "../../lib/crew.ts";
import { current } from "../../lib/build-loop.ts";
import * as plan from "../../lib/plan-cli.ts";
import { planKeyOf } from "../../lib/plan.ts";
import { readPlanFile } from "../../lib/plan-store.ts";
import { northStarFile, readRoadmapFile } from "../../lib/roadmap-store.ts";
import { mergeIsHis } from "../../lib/approvals.ts";
import { holding, prFacts, squashMerge } from "../../lib/review-labels.ts";
import { repoSlug } from "../../lib/loop-git.ts";
import { jiraGet } from "../../lib/jira.ts";
import { readDoc, deptIdFor } from "../../lib/docs.ts";
import { addRule, readPlaybook, removeRule } from "../../lib/playbook.ts";
import { post, ring, seatOf, seatOfSegment, windowOf } from "../../lib/inbox.ts";
import { crewSeats } from "../../lib/seat-panes.ts";
import { isMcName } from "../../lib/tmux.ts";
import { liveSurfaces, openSurfaces, pressKeys, promptOn, screenOf, typeIntoPane } from "../../lib/surface.ts";
import { dialogOn, permit, readPermissions } from "../../lib/permission.ts";
import * as floor from "../../lib/floor-act.ts";
import { choose, keysFor, menuOn, readChoices } from "../../lib/choice.ts";
import { readJson, sleepSync } from "../../lib/atomic.ts";
import { planIo } from "../seats.ts";
import { jumpById, pickJump, Refused as JumpRefused } from "../../lib/jump.ts";
import { pickIo } from "../jumps.ts";
import { approvePlan } from "./plan.ts";
import { moveSubtask } from "./jira.ts";
import { appendFrom } from "./doc.ts";
import { type Args, str, out, die, JIRA_KEY, GH_EPIC, resolveJira, planEpic, leadHome, currentChain, chainOfRecord } from "../shared.ts";

const OPS = path.join(import.meta.dirname, "..", "ops.ts");
/** Another ops command, as the app runs it for his buttons; its refusal is this one's. */
function opsChild(args: string[]): Record<string, unknown> {
  try { return JSON.parse(execFileSync("node", ["--no-warnings", OPS, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 120_000 })) as Record<string, unknown>; }
  catch (e) { return floor.refuse(String((e as { stderr?: string }).stderr ?? e).replace(/^ops: /, "").trim().slice(-400)); }
}

const crewKeys = () => { try { return fs.readdirSync(path.join(OPS_HOME, "crew")).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)); } catch { return []; } };

/** An open question by id, wherever a seat asked it: the Planner, the loop's Builder, a planned step's Builder, a worker. */
function openAsk(id: string): floor.OpenAsk | null {
  for (const k of crewKeys()) {
    const c = readCrew(k);
    const as = (seat: string, q: { question: string; options: string[] }, args: (answer: string) => string[]): floor.OpenAsk =>
      ({ key: c.key, seat, question: q.question, options: q.options, tell: (answer) => { const r = opsChild([...args(answer), "--question", id]); return `typed in and sent: "${String(r.sent ?? answer).slice(0, 160)}"`; } });
    if (c.plan?.ask?.id === id && !c.plan.skipped) return as(`${c.key}.planner`, c.plan.ask, (x) => ["plan", "tell", c.key, x]);
    const cur = c.loop ? current(c.loop) : undefined;
    if (cur?.ask?.id === id) return as(`${c.key}.builder`, cur.ask, (x) => ["agent", "tell", cur.key, "builder", x]);
    for (const [step, l] of Object.entries(c.plan?.steps ?? {})) for (const i of l.items) if (i.ask?.id === id) return as(`${c.key}.${step}.builder`, i.ask, (x) => ["agent", "tell", i.key, "builder", x]);
    for (const w of c.workers) if (w.state === "needs-you" && w.ask?.id === id) return as(w.name, w.ask, (x) => ["agent", "tell", w.id, x]);
  }
  return null;
}

/** A seat's live window by its name (ENTAPPS-831.S1.builder, pm.ENTAPPS-292) or its tmux session; the key it works on. */
function seatAt(ref: string): floor.SeatAt | null {
  const live = liveSurfaces(), want = ref.toLowerCase();
  const tm = ref.startsWith("tmux:") || ref.startsWith("wezterm:") ? ref : isMcName(ref) ? `tmux:${ref}` : null;
  for (const t of listTickets()) for (const g of runningSegments(t)) {
    const name = seatOfSegment(g);
    if (!((tm && g.surface_id === tm) || name?.toLowerCase() === want) || !g.surface_id || !live.has(g.surface_id)) continue;
    const key = g.jira_key ?? t.aliases.find((x) => JIRA_KEY.test(x)) ?? chainOfRecord(t, g)?.scope ?? null;
    return { seat: name ?? g.surface_id, surface: g.surface_id, key: key && key !== "all" ? key : null };
  }
  for (const k of crewKeys()) for (const s of crewSeats(readCrew(k))) {
    const name = seatOf({ seat: s.id }) ?? s.id;
    if (s.surface && live.has(s.surface) && (name.toLowerCase() === want || s.surface === tm)) return { seat: name, surface: s.surface, key: k };
  }
  return tm && live.has(tm) ? { seat: tm, surface: tm, key: null } : null;
}

/** The Jira key a PR carries in its title or branch, or null. */
function prKey(slug: string, n: number): string | null {
  try {
    const v = JSON.parse(execFileSync("gh", ["pr", "view", String(n), "--repo", slug, "--json", "title,headRefName"], { encoding: "utf8", timeout: 30_000, stdio: ["ignore", "pipe", "pipe"] })) as { title: string; headRefName: string };
    return `${v.title} ${v.headRefName}`.toUpperCase().match(/\b[A-Z][A-Z0-9]+-\d+\b/)?.[0] ?? null;
  } catch { return null; }
}

/** The live world: ~/.ops, the panes, gh and Jira. */
function liveWorld(a: Args): floor.World {
  const mc = repoSlug(leadHome()).toLowerCase();
  return {
    epicOf: (key) => (GH_EPIC.test(key) ? key.toLowerCase() : planEpic(key)),
    plan: {
      read: (key) => { const p = readPlanFile(key); return p ? { status: p.status, revision: p.revision } : null; },
      approve: async (key, n, words) => {
        const t = listTickets().filter((x) => x.status === "open" && x.aliases.some((y) => planKeyOf(y) === key)).sort((p, q) => q.id.localeCompare(p.id))[0] ?? resolveJira(key)?.t ?? null;
        const c = readCrew(key);
        try { const r = await approvePlan(t, key, c, n, words, () => planIo(t ?? floor.refuse(`${key} has no Mission Control ticket`), key, c)); return String(r.note ?? "approved"); }
        catch (e) { if (e instanceof plan.Refused) floor.refuse(e.message); throw e; }
      },
    },
    roadmap: {
      read: (epic) => { const r = readRoadmapFile(epic); return r ? { approved: r.approved?.revision ?? null } : null; },
      approve: async (epic, n, words) => {
        const r = await import("../../lib/roadmap-cli.ts");
        try { const x = await r.approve(epic, n, words, await r.liveRoadmapIo(epic, { repo: leadHome() })); return `approved r${n}; Jira: ${x.wrote.length} written${x.failed.length ? `, ${x.failed.length} failed (ops roadmap write ${epic})` : ""}`; }
        catch (e) { if (e instanceof r.Refused) floor.refuse(e.message); throw e; }
      },
    },
    northstar: {
      read: (epic) => { try { const s = readJson<{ status: string; version: number }>(northStarFile(epic)); return { status: s.status, version: s.version }; } catch { return null; } },
      approve: () => floor.refuse("unreachable"), // replaced below: the north star's io is async to build
    },
    ask: openAsk,
    seat: seatAt,
    screen: (s) => screenOf(s, 60),
    press: pressKeys,
    permission: {
      row: (surface) => { const d = dialogOn(screenOf(surface, 60)); return (d && readPermissions().find((x) => x.surface === surface && x.text === d.text)) || null; },
      permit: (id, answer) => permit(id, answer),
    },
    // Its Needs you row's own press when the beat filed it (FLOOR-9: re-read, one keypress, the row marked); else keysFor's keys.
    pick: (surface, m, n) => {
      const labels = (x: { options: { label: string }[] }) => x.options.map((o) => o.label).join("|");
      const row = readChoices().find((c) => c.surface === surface && c.question === m.question && labels(c) === labels(m));
      if (row) { const r = choose(row.id, n); return r.ok || floor.refuse(r.error); }
      const keys = keysFor(m, n);
      return !!keys && pressKeys(surface, keys);
    },
    pr: {
      now: (slug, n) => { const f = prFacts(slug, n); return f ? { state: f.state, head: f.head, ci: f.ci, mergeable: f.mergeable, merge: f.merge, unresolved: f.unresolved, decision: f.decision, holding: holding(f).length } : null; },
      key: prKey,
      his: (slug) => mergeIsHis().has(slug.toLowerCase()) || slug.toLowerCase() === mc,
      merge: squashMerge,
      tell: (key, text) => {
        const seat = seatOf({ role: "manager", key })!;
        post(seat, { kind: "tell", key: `floor:${key}:${newId("")}`, from: "his project manager, through ops floor", text });
        const w = windowOf(seat, openSurfaces());
        if (w) ring(seat, w, typeIntoPane, { seat, via: "ops floor" });
        return seat;
      },
    },
    jira: {
      parent: (sub) => { try { return jiraGet<{ fields: { parent?: { key: string } } }>(`/issue/${sub}`, { fields: "parent" }).fields.parent?.key ?? null; } catch { return null; } },
      status: (sub) => { try { const s = jiraGet<{ fields: { status: { name: string; statusCategory: { key: string } } } }>(`/issue/${sub}`, { fields: "status" }).fields.status; return { name: s.name, done: s.statusCategory.key === "done" }; } catch { return null; } },
      done: (sub, words) => { const r = moveSubtask(sub, "done", words, "His project manager"); return `moved from ${r.from} to Done`; },
    },
    doc: {
      append: (dept, words) => { const r = appendFrom(a, deptIdFor(dept), `${currentChain()?.role ?? "pm"}, on Lannon's word: "${words.slice(0, 120)}"`); return { doc: r.doc, section: r.section, version: r.version, title: r.title }; },
      has: (doc, section, version) => { const [d, id] = doc.split("/"); return !!readDoc(d, id)?.sections.some((s) => s.id === section && !s.deleted && s.versions.some((v) => v.n === version)); },
    },
    rules: { read: () => readPlaybook(), add: (r) => addRule(r), remove: (id) => { removeRule(id); } },
    jump: {
      read: (id) => { const j = jumpById(id); return j ? { key: j.key, epic: j.epic, state: j.state, why: j.conflict?.why ?? [] } : null; },
      pick: (id, choice, words) => { try { pickJump(id, choice, words, `${currentChain()?.role ?? "pm"} ${currentChain()?.scope ?? ""}`.trim(), pickIo()); } catch (e) { if (e instanceof JumpRefused) floor.refuse(e.message); throw e; } },
      start: (key, words) => { const r = opsChild(["kickoff", key, "--jump", "--because", words]); return String((r.jump as { said?: string } | undefined)?.said ?? r.note ?? "kicked off"); },
    },
  };
}

/** The sender, from the env or the seat record bound to this session's ticket (shared.ts currentChain); never from a flag. */
function sender(): floor.Sender | null {
  const c = currentChain();
  return c && (c.role === "pm" || c.role === "director" || c.role === "vp") ? { role: c.role, scope: c.scope ?? (c.role === "vp" ? "all" : ""), from: c.from } : null;
}

const USAGE = [
  'usage: ops floor <action> … --because "<his words, quoted>"',
  "  show <seat>                              read only: the menu or permission dialog it's stopped at",
  "  approve plan|roadmap|northstar <KEY> --revision <n>",
  "  answer <q_id> <letter|his words>        a question a seat filed",
  "  answer menu:<seat> <n>                   a menu on a seat's screen (FLOOR-9)",
  "  permit <seat> once|always|no [--dialog \"<its words>\"]   a permission dialog (FLOOR-14); no default",
  "  merge <owner/repo>#<n>                   on a repo whose merges are the PM's",
  "  done <SUB-TASK>                          to Done in Jira",
  "  append <dept> --chapter … --title … --html|--body <file>   a page into a running doc",
  '  rule ["<rule>"] [--why …] [--scope all|<project>]   a playbook rule (his words when none is given)',
  '  fold <id> <id>… --into "<rule>" [--scope …]',
  "  jump <jump id> side|pause|cancel        a held jump (FLOOR-17): his pick, no default",
].join("\n");

export const cmds = {
  async floor(a) {
    const act = a._.shift();
    const seat = !!(process.env.OPS_SEAT || process.env.OPS_WORKER);
    const w = liveWorld(a);
    // ops floor show <seat>: read only, so no words needed: the menu or dialog a seat is stopped at, word for word, to put in front of him.
    if (act === "show") {
      const at = w.seat(a._[0] ?? die("usage: ops floor show <seat>")) ?? die(`no live window for ${a._[0]}`);
      const screen = w.screen(at.surface), m = menuOn(screen), p = promptOn(screen); // promptOn: only to name a trust or login prompt
      if (m) return out({ seat: at.seat, kind: "menu", asks: [m.header, m.question].filter(Boolean).join(": "), options: m.options.map((o) => `${o.n}. ${o.label}${o.desc ? ` (${o.desc})` : ""}`), ...(m.multi ? { note: "a pick-several menu: answered in its chat" } : { answer: `ops floor answer menu:${at.seat} <n> --because "<his words>"` }) });
      const d = dialogOn(screen);
      if (d) return out({ seat: at.seat, kind: "permission", asks: d.text, tool: d.tool, ...(d.command ? { command: d.command } : {}), options: d.options.map((o) => `${o.n}. ${o.label}`), on_needs_you: readPermissions().some((x) => x.surface === at.surface && x.text === d.text), answer: `ops floor permit ${at.seat} once|always|no --because "<his words>"` });
      return out({ seat: at.seat, kind: p?.kind ?? null, note: p ? p.prompt : "not stopped at a menu or a permission dialog" });
    }
    const build = async (): Promise<floor.Step> => {
      switch (act) {
        case "approve": {
          const what = a._[0] === "plan" || a._[0] === "roadmap" || a._[0] === "northstar" ? a._[0] : die(USAGE);
          const key = planKeyOf(a._[1] ?? die(USAGE)), n = Number(str(a.revision) ?? str(a.version) ?? NaN);
          if (!JIRA_KEY.test(key) && !/^gh#\d+$/.test(key)) die(`${key} isn't a Jira key or gh#N`);
          if (what === "northstar") {
            if (GH_EPIC.test(key)) die((await import("../../lib/northstar.ts")).MC_POINTER);
            const ns = await import("../../lib/northstar-cli.ts"), io = await ns.liveNorthStarIo(key, { repo: leadHome() });
            w.northstar.approve = (epic, v, words) => { try { const x = ns.approve(epic, v, words, io); return x.already ? `v${v} was already approved` : `approved v${v}`; } catch (e) { if (e instanceof ns.Refused) floor.refuse(e.message); throw e; } };
          }
          return floor.approveStep(w, what, key, n);
        }
        case "answer": return floor.answerStep(w, a._[0] ?? die(USAGE), a._.slice(1).join(" "));
        case "permit": return floor.permitStep(w, a._[0] ?? die(USAGE), a._[1], str(a.dialog));
        case "merge": {
          const m = (a._[0] ?? die(USAGE)).match(/^(?:https:\/\/github\.com\/)?([\w.-]+\/[\w.-]+)(?:#|\/pull\/)(\d+)$/) ?? die("say the PR as <owner/repo>#<n> or its URL");
          return floor.mergeStep(w, m[1], Number(m[2]));
        }
        case "done": {
          const sub = (a._[0] ?? die(USAGE)).toUpperCase();
          if (!JIRA_KEY.test(sub)) die(`${sub} isn't a Jira key`);
          return floor.doneStep(w, sub);
        }
        case "append": return floor.appendStep(w, a._[0] ?? die("which department? e.g. legal"), sender() ?? floor.allowed(null, seat, { what: "" }));
        case "rule": return floor.ruleStep(w, a._.join(" ").trim() || undefined, str(a.why), (str(a.scope) ?? "all").toLowerCase(), sender() ?? floor.allowed(null, seat, { what: "" }));
        case "jump": return floor.jumpStep(w, a._[0] ?? die(USAGE), a._[1]);
        case "fold": return floor.foldStep(w, a._, str(a.into), str(a.scope)?.toLowerCase(), sender() ?? floor.allowed(null, seat, { what: "" }));
        default: return die(USAGE);
      }
    };
    if (!["approve", "answer", "permit", "merge", "done", "append", "rule", "fold", "jump"].includes(act ?? "")) die(USAGE);
    try {
      floor.wordsOf(a.because); // refused before anything is read or built
      const step = await build();
      const r = await floor.carryOut(step, a.because, sender(), seat, {
        log: (d) => addDecision(d), id: () => newId("f_"), wait: sleepSync,
        tries: Number(str(a.tries)) || 10, every: 1500,
      });
      out(r);
      if (!r.ok) process.exitCode = 1;
    } catch (e) { if (e instanceof floor.Refused) die(e.message); throw e; }
  },
} satisfies Record<string, (a: Args) => void>;
