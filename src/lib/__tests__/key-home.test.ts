// gh#408: a Jira key's department and project come from the board row that holds it, up through Jira's
// parent; never its prefix (ENTAPPS-) or a project's Jira binding. The one-time remap moves only what the
// old rule filed under EntApps. And no new prefix lookup creeps back into the code.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { homeOf, remapPlan, rowDept, type KeyIssue } from "../key-home.ts";
import type { Project, Ticket } from "../types.ts";

const issues: Record<string, KeyIssue> = {
  "ENTAPPS-831": { summary: "V2 · Dev tool: view as each Okta group", labels: [], parent: "ENTAPPS-744" },
  "ENTAPPS-744": { summary: "V2 · Legal View and Employee View", labels: [], parent: null },
  "ENTAPPS-900": { summary: "Seed data", labels: [], parent: "ENTAPPS-901" },
  "ENTAPPS-901": { summary: "[People Ops] - Manager PTO", labels: [], parent: null },
  "ENTAPPS-24": { summary: "test", labels: [], parent: null },
};
const io = (rows: { key: string; dept: string; isEpic?: boolean }[]) => ({ dept: rowDept(rows), issue: (k: string) => issues[k] ?? null });

test("AC-1: a sub-task maps through its parent's board row to Legal, though neither title names a department", () => {
  const h = homeOf("ENTAPPS-831", io([{ key: "ENTAPPS-744", dept: "legal" }]));
  assert.deepEqual(h, { dept: "legal", project: "legal", via: "parent", through: ["ENTAPPS-831", "ENTAPPS-744"] });
  assert.equal(homeOf("entapps-744", io([{ key: "ENTAPPS-744", dept: "legal" }])).via, "board", "a board row itself, any case");
});

test("with no board to read, the nearest title tag up the chain says; a key that names none is EntApps' own work", () => {
  assert.deepEqual(homeOf("ENTAPPS-900", io([])), { dept: "people-ops", project: "people ops", via: "tag", through: ["ENTAPPS-900", "ENTAPPS-901"] });
  assert.equal(homeOf("ENTAPPS-24", io([])).via, "default");
  assert.equal(homeOf("ENTAPPS-404", io([])).project, "entapps", "Jira can't read it: the default, still not from its prefix");
});

test("a ticket row wins over an epic another board lists beside its own tickets", () => {
  const d = rowDept([{ key: "ENTAPPS-292", dept: "people-ops", isEpic: true }, { key: "ENTAPPS-292", dept: "legal" }]);
  assert.equal(d("ENTAPPS-292"), "legal");
});

const P = (id: string, name: string): Project => ({ id, name, color: "#000", created_at: "", agreements: [], glossary: [] });
const T = (id: string, project_id: string, aliases: string[], status: Ticket["status"] = "open") => ({ id, project_id, aliases, status, title: `ticket ${id}` }) as Ticket;

test("AC-2: the remap moves only what the old rule filed under EntApps, and leaves a department with no project", () => {
  const projects = [P("p_e", "entapps"), P("p_l", "legal"), P("p_i", "infra")];
  const home = (k: string) => homeOf(k, io([{ key: "ENTAPPS-744", dept: "legal" }, { key: "ENTAPPS-746", dept: "legal" }, { key: "ENTAPPS-267", dept: "govslack" }, { key: "ENTAPPS-317", dept: "legal" }]));
  const r = remapPlan([
    T("291", "p_e", ["ENTAPPS-746"]), T("293", "p_e", ["ENTAPPS-744"]),
    T("205", "p_i", ["ENTAPPS-317"]), // moved by hand: stays
    T("107", "p_e", ["ENTAPPS-24"]), // EntApps' own: stays
    T("195", "p_e", ["ENTAPPS-267"]), // GovSlack, no project yet
    T("150", "p_e", ["ENTAPPS-746"], "closed"),
  ], projects, home);
  assert.deepEqual(r.move.map((m) => [m.id, m.key, m.from, m.to]), [["291", "ENTAPPS-746", "entapps", "legal"], ["293", "ENTAPPS-744", "entapps", "legal"]]);
  assert.deepEqual(r.stay.map((s) => [s.id, s.dept]), [["195", "govslack"]]);
  assert.match(r.stay[0].why, /has no Mission Control project yet/);
});

// The guard: a Jira key's prefix, or a project's Jira binding, never decides where a key belongs again.
// Each pattern is a way the old rule could come back; key-home.ts is where the rule lives.
const PREFIX = [
  /\b\w*(?:key|Key|KEY|alias|jira|Jira)\w*\s*\.\s*split\(\s*["'`]-["'`]\s*\)\s*(?:\[\s*0\s*\]|\.shift\(\)|\.at\(\s*0\s*\))/,
  /jira\??\.project\s*===?|===?\s*[\w.?]*jira\??\.project\b/,
  /startsWith\([^)]*jira\??\.project/,
  /(?:key|Key|KEY)\w*\.(?:slice|substring)\(\s*0\s*,\s*[\w.]*indexOf\(\s*["'`]-["'`]/,
  /\.match\(\s*\/\^\(\[A-Z\]/,
];
const ROOT = path.join(import.meta.dirname, "../../..");
const sources = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const f = path.join(dir, e.name);
  if (e.isDirectory()) return e.name === "node_modules" || e.name === "__tests__" || e.name.startsWith(".") ? [] : sources(f);
  return /\.tsx?$/.test(e.name) ? [f] : [];
});

test("no code maps a Jira key to a project, department or repo by its prefix (gh#408): key-home.ts is the one rule", () => {
  const hits = [path.join(ROOT, "src"), path.join(ROOT, "v2/src")].flatMap(sources).flatMap((f) => fs.readFileSync(f, "utf8").split("\n").flatMap((line, i) =>
    PREFIX.some((re) => re.test(line)) ? [`${path.relative(ROOT, f)}:${i + 1}: ${line.trim().slice(0, 120)}`] : []));
  assert.deepEqual(hits, [], "a prefix lookup: place the key with key-home.ts homeOf instead");
});

test("the guard catches the shapes it's for", () => {
  for (const line of [`const project = key.split("-")[0];`, `projects.find((p) => p.jira?.project === prefix)`, `key.startsWith(p.jira.project + "-")`, `const pre = key.slice(0, key.indexOf("-"))`, `const m = key.match(/^([A-Z]+)-/)`])
    assert.ok(PREFIX.some((re) => re.test(line)), line);
  assert.ok(!PREFIX.some((re) => re.test(`const wid = id.split("-")[0];`)), "a report id isn't a key");
});
