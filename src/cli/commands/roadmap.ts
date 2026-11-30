// ops roadmap: an epic's roadmap.
import fs from "node:fs";
import { planKeyOf } from "../../lib/plan.ts";
import { livePeers, peersText } from "../../lib/peers.ts";
import { type Args, str, out, die, JIRA_KEY, GH_EPIC, leadHome, currentSessionRole } from "../shared.ts";

export const cmds = {
  async roadmap(a) {
    const sub = a._.shift(), usage = "usage: ops roadmap propose|change|approve|write|show <EPIC> | all [--file <draft>] [--because \"<his words>\"] [--revision <n>]";
    // ops roadmap all (gh#259): every live roadmap, each row as it stands today, and the hot files.
    if (sub === "all") { const x = livePeers(leadHome()); return a.json === true ? out(x) : console.log(peersText(x.plans, x.holds, x.waits).join("\n")); }
    if (sub === "approve" && (process.env.OPS_SEAT || process.env.OPS_WORKER || currentSessionRole())) die("approving a roadmap is Lannon's word, from the app or his own terminal: the PM proposes it and never approves its own");
    const epic = planKeyOf(a._[0] ?? die(usage));
    if (!JIRA_KEY.test(epic) && !GH_EPIC.test(epic)) die(`${epic} isn't a Jira key or a Mission Control epic (gh#N)`);
    const r = await import("../../lib/roadmap-cli.ts"), store = await import("../../lib/roadmap-store.ts");
    try {
      const io = await r.liveRoadmapIo(epic, { repo: leadHome() }), gh = GH_EPIC.test(epic);
      const said = (x: { wrote: string[]; skipped: unknown[]; failed: { key: string; why: string }[] }) => gh ? "The dates stay in Mission Control (~/.ops); GitHub isn't written." : `Jira: ${x.wrote.length} written, ${x.skipped.length} skipped${x.failed.length ? `, ${x.failed.length} failed (${x.failed.map((f) => `${f.key}: ${f.why}`).join("; ")}): ops roadmap write ${epic} writes the rest` : ""}. Due dates are left alone.`;
      switch (sub) {
        case "propose": {
          const file = str(a.file) ?? store.roadmapDraftFile(epic);
          let raw: unknown;
          try { raw = JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { return die(`can't read the draft ${file}: ${(e as Error).message}`); }
          const x = await r.propose(epic, raw, io);
          return out({ ok: true, epic, revision: x.roadmap.revision, status: x.roadmap.status, rows: x.roadmap.rows.length, warnings: x.warnings.map((w) => w.text), note: `r${x.roadmap.revision} is proposed and waits on Lannon's approval; ${gh ? "GitHub is never written" : "nothing is written to Jira until he approves"}. Tell him in one line.` });
        }
        case "change": {
          const x = r.change(epic, str(a.because), io, a.by === "lannon" ? "lannon" : "pm");
          return out({ ok: true, epic, revision: x.revision, status: x.status, note: `His words are in the decision log. Redraw the draft, then ops roadmap propose; ${gh ? "GitHub is never written" : "nothing is written to Jira until he approves"}.` });
        }
        case "approve": {
          const n = Number(str(a.revision) ?? NaN);
          if (!Number.isInteger(n) || n < 1) die(`say which revision you approve: --revision <n> (ops roadmap show ${epic})`);
          const x = await r.approve(epic, n, str(a.because)?.trim() || `Lannon approved r${n}`, io);
          return out({ ok: x.failed.length === 0, epic, approved: x.roadmap.approved?.revision, wrote: x.wrote, skipped: x.skipped, failed: x.failed, note: said(x) });
        }
        case "write": {
          const x = await r.write(epic, io);
          return out({ ok: x.failed.length === 0, epic, revision: x.roadmap.revision, wrote: x.wrote, skipped: x.skipped, failed: x.failed, note: said(x) });
        }
        case "show": {
          const x = await r.show(epic, io);
          if (a.json === true || !("text" in x)) return out(x);
          return console.log(x.text);
        }
        default: die(usage);
      }
    } catch (e) { if (e instanceof r.Refused) die(e.message); throw e; }
  },
} satisfies Record<string, (a: Args) => void>;
