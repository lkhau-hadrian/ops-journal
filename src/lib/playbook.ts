// The playbook: standing rules Lannon gives once and every agent follows from then on.
// "Always check for a commit before counting a To Do sub-task as open." "Anything with
// Albert comes to me, not an agent." One file, ~/.ops/playbook.json, machine-local like the
// rest of ~/.ops: rules name people and habits, so they stay out of the repo.
//
// A rule applies everywhere ("all") or to one Mission Control project (legal, people ops…).
// Every brief the app writes (managers, your own sessions, workers, reviewers, and later
// the director) carries the rules for its project, so a correction reaches every agent.
// Server only.
import fs from "node:fs";
import path from "node:path";
import { writeJson } from "./atomic.ts";
import { OPS_HOME, newId, now } from "./store.ts";

export type Rule = {
  id: string;
  rule: string; // the rule itself, one plain sentence
  why?: string; // what happened that made it a rule
  scope: string; // "all", or a project name
  added: string;
  from?: string; // where it came from: a Jira key, a ticket, or "you"
};

const FILE = path.join(OPS_HOME, "playbook.json");

export function readPlaybook(file = FILE): Rule[] {
  try { return JSON.parse(fs.readFileSync(file, "utf8")) as Rule[]; } catch { return []; }
}
function save(rules: Rule[], file = FILE) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeJson(file, rules);
}

const norm = (s: string) => s.trim().toLowerCase();

export function addRule(r: { rule: string; why?: string; scope?: string; from?: string }, file = FILE): Rule {
  const text = r.rule.trim().replace(/\s+/g, " ");
  if (!text) throw new Error("a rule needs words");
  const scope = norm(r.scope ?? "all") || "all";
  const rules = readPlaybook(file);
  // The same rule twice is one rule: keep the first, it has the history.
  const dup = rules.find((x) => norm(x.rule) === norm(text) && x.scope === scope);
  if (dup) return dup;
  const n: Rule = { id: newId("r_"), rule: text, ...(r.why?.trim() ? { why: r.why.trim() } : null), scope, added: now(), ...(r.from ? { from: r.from } : null) };
  save([...rules, n], file);
  return n;
}

export function removeRule(id: string, file = FILE): Rule | null {
  const rules = readPlaybook(file);
  const hit = rules.find((x) => x.id === id) ?? null;
  if (hit) save(rules.filter((x) => x.id !== id), file);
  return hit;
}

/** The rules an agent on this project follows: everyone's first, then the project's own. */
export function rulesFor(project: string | null, rules = readPlaybook()): Rule[] {
  const p = project ? norm(project) : null;
  return [...rules.filter((r) => r.scope === "all"), ...rules.filter((r) => p !== null && r.scope === p)];
}

/** The playbook as it goes into a brief. Empty string when there are no rules. */
export function renderPlaybook(project: string | null, rules = readPlaybook()): string {
  const mine = rulesFor(project, rules);
  if (!mine.length) return "";
  return [
    "Lannon's playbook (standing rules; follow every one, they override your own habits):",
    ...mine.map((r) => `- ${r.rule}${r.why ? ` (why: ${r.why})` : ""}${r.scope !== "all" ? ` [${r.scope}]` : ""}`),
  ].join("\n");
}
