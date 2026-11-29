// The project manager, from the command line: `ops launch <EPIC> --pm --dry` opens (dry) a
// project manager's office on the epic, with the brief from agents/project-manager.md;
// `ops report pm` and `ops chain pm` take the epic. Run against a scratch ~/.ops and a
// board that can't be reached (the brief then says so instead of listing tickets).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-pm-"));
const OPS = path.join(import.meta.dirname, "..", "ops.ts");
const env = { ...process.env, OPS_HOME: HOME, OPS_BOARD_URL: "http://127.0.0.1:9", OPS_ROLE: "", OPS_CHAIN_SCOPE: "" };
const ops = (...args: string[]) => execFileSync("node", ["--no-warnings", OPS, ...args], { encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] });
const fails = (...args: string[]) => { try { ops(...args); return ""; } catch (e) { return String((e as { stderr?: string }).stderr ?? e); } };

test("ops launch <EPIC> --pm --dry: an office ticket for the epic, a brief from project-manager.md, the PM's role and scope", () => {
  const r = JSON.parse(ops("launch", "entapps-292", "--pm", "--dry")) as { ok: boolean; dry: boolean; ticket_id: string; level: string; scope: string; brief_file: string };
  assert.deepEqual([r.ok, r.dry, r.level, r.scope], [true, true, "pm", "ENTAPPS-292"]);
  const brief = fs.readFileSync(r.brief_file, "utf8");
  assert.match(brief, /^You're the project manager of ENTAPPS-292/);
  assert.match(brief, /# The project manager/);
  assert.match(brief, /ops report pm ENTAPPS-292 --json/, "its report command names its epic");
  assert.match(brief, /ops chain pm ENTAPPS-292/, "its daily read names its epic");
  assert.match(brief, /which ticket each live piece of work belongs to/, "its first standing duty");
  assert.match(brief, /kickoff --epic ENTAPPS-292 --because "<his words, quoted>"`/, "its epic's kick-off names its epic (gh#347)");
  assert.match(brief, /Your project now:/);
  assert.match(brief, /board on :3010 is down/, "with no board reachable, the brief says so instead of listing tickets");
  assert.doesNotMatch(brief, /\{epic\}|\{ops\}|\{dept\}/, "every placeholder filled");
  // The office: one ticket per epic, aliased so the app and the heartbeat find it.
  const tickets = fs.readdirSync(path.join(HOME, "tickets")).map((f) => JSON.parse(fs.readFileSync(path.join(HOME, "tickets", f), "utf8")) as { id: string; title: string; aliases: string[] });
  const office = tickets.find((t) => t.aliases.includes("chain:pm:ENTAPPS-292"))!;
  assert.equal(office.id, r.ticket_id);
  assert.equal(office.title, "Project manager · ENTAPPS-292");
  // Same again: the same office, not a second one. `ops lead pm` is the same door.
  const again = JSON.parse(ops("lead", "pm", "ENTAPPS-292", "--dry")) as { ticket_id: string };
  assert.equal(again.ticket_id, r.ticket_id);
  assert.equal(fs.readdirSync(path.join(HOME, "tickets")).length, 1);
});

test("ops launch --pm wants an epic key; ops report pm writes the epic's report; ops chain pm reads it back", () => {
  assert.match(fails("launch", "122", "--pm"), /a project is a Jira epic/);
  const rep = { health: "at-risk", headline: "320 is a day behind the 9 Nov MVP", moved: ["ENTAPPS-221: intake form round-trips"], next: ["ENTAPPS-320: My requests by Thursday"], blocked: [], needsLannon: ["ENTAPPS-319: pick the shell's default role"], due: "2026-11-09" };
  const w = JSON.parse(ops("report", "pm", "entapps-292", "--json", JSON.stringify(rep))) as { ok: boolean; saved: string };
  assert.deepEqual([w.ok, w.saved], [true, "pm ENTAPPS-292"]);
  const saved = JSON.parse(fs.readFileSync(path.join(HOME, "reports-chain", "pm", "ENTAPPS-292.json"), "utf8")) as { level: string; scope: string; by: string };
  assert.deepEqual([saved.level, saved.scope, saved.by], ["pm", "ENTAPPS-292", "agent"]);
  const picture = ops("chain", "pm", "ENTAPPS-292");
  assert.match(picture, /## ENTAPPS-292: 0 tickets in the project/);
  assert.match(picture, /Your last report · at-risk · 320 is a day behind the 9 Nov MVP/);
  assert.match(picture, /needs Lannon: ENTAPPS-319: pick the shell's default role/);
  assert.match(fails("report", "lead", "x", "--json", "{}"), /usage: ops report <task-lead\|pm\|director\|vp>/);
  assert.match(fails("chain", "pm"), /usage: ops chain director/);
});

// ── the task lead (was "manager"): the new words, and the old ones still working ──────────
test("ops report task-lead writes the task lead's report where the old manager reports live; ops report manager still works, with a one-line note", () => {
  const rep = { health: "on-track", headline: "intake round-trips", moved: [], next: [], blocked: [], needsLannon: [] };
  const r = JSON.parse(ops("report", "task-lead", "entapps-221", "--json", JSON.stringify(rep))) as { saved: string };
  assert.equal(r.saved, "task-lead ENTAPPS-221");
  const f = path.join(HOME, "reports-chain", "manager", "ENTAPPS-221.json");
  assert.equal((JSON.parse(fs.readFileSync(f, "utf8")) as { level: string }).level, "manager", "same folder and level as every report written before the rename");
  // the old word: same report, plus the note on stderr, once
  const old = execFileSync("node", ["--no-warnings", OPS, "report", "manager", "ENTAPPS-221", "--json", JSON.stringify({ ...rep, headline: "still fine" })], { encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] });
  assert.equal((JSON.parse(old) as { saved: string }).saved, "task-lead ENTAPPS-221");
  const both = (() => { try { execFileSync("node", ["--no-warnings", OPS, "report", "manager", "ENTAPPS-221", "--json", "{}"], { encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] }); return ""; } catch (e) { return String((e as { stderr?: string }).stderr); } })();
  assert.equal(both.match(/is the old name for "ops report task-lead"/g)?.length, 1, "the note prints once per process");
  assert.match(both, /the report isn't ready/, "and the old word still validates like the new one");
  assert.match(ops("chain", "pm", "ENTAPPS-292"), /Your last report/);
});

test("the task lead's brief file is agents/task-lead.md; agents/manager.md only points to it", () => {
  const dir = path.join(import.meta.dirname, "..", "..", "..", "agents");
  const lead = fs.readFileSync(path.join(dir, "task-lead.md"), "utf8");
  assert.match(lead, /^# The task lead/);
  assert.match(lead, /\{ops\} report task-lead \{key\}/);
  assert.match(lead, /--by task-lead --because/);
  assert.match(fs.readFileSync(path.join(dir, "manager.md"), "utf8"), /now called the task lead[\s\S]*agents\/task-lead\.md/);
  for (const f of ["task-lead.md", "director.md", "vp.md", "project-manager.md"]) {
    const s = fs.readFileSync(path.join(dir, f), "utf8").replace(/project managers?(?:'s)?/gi, "").replace(/multiple managers/g, "").replace(/`--by manager` and `ops report manager`/, "");
    assert.doesNotMatch(s, /\bmanagers?\b/i, `${f} says task lead, not manager`);
  }
});
