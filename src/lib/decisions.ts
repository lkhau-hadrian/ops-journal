// The decision log (gh#171): every question a seat asked Lannon on a ticket and how it was
// settled, by him or by its default, append-only, one JSON line each in
// ~/.ops/decisions/<KEY>.jsonl. `ops decisions <KEY>` prints it, and every brief on the ticket
// carries its last lines, so no seat asks him the same thing twice. Server only.
import fs from "node:fs";
import path from "node:path";
import { choiceOf, optionLabel, parseAsk, type Ask } from "./ask.ts";
import { OPS_HOME, now } from "./store.ts";

export type Decision = {
  ts: string;
  key: string; // the Jira ticket
  subtask?: string;
  id: string; // the question's id (Ask.id); a free answer to no recorded question gets its own
  question: string;
  options: string[];
  recommend: number | null;
  because?: string;
  choice: number | null; // the option taken; null when he answered in his own words
  answer: string; // what was decided, in words: "(b) Equal height", or his reply
  by: "Lannon" | "default";
  from: string; // who asked
  changes?: string;
  words?: string; // his words as his PM carried them (ops floor, gh#419)
  floor?: string; // which ops floor action carried them
  seat?: string; // the seat they went to
};

const DIR = () => path.join(OPS_HOME, "decisions");
const file = (key: string) => path.join(DIR(), `${key.toUpperCase().replace(/[^A-Z0-9_-]/g, "_")}.jsonl`);

/** Append one line. */
export function addDecision(d: Omit<Decision, "ts"> & { ts?: string }): Decision {
  const line: Decision = { ts: d.ts ?? now(), ...d };
  fs.mkdirSync(DIR(), { recursive: true });
  fs.appendFileSync(file(d.key), JSON.stringify(line) + "\n");
  return line;
}

/** The ticket's decisions, oldest first; an unreadable line is skipped, never the rest. */
export function readDecisions(key: string): Decision[] {
  let raw = "";
  try { raw = fs.readFileSync(file(key), "utf8"); } catch { return []; }
  return raw.split("\n").filter(Boolean).flatMap((l) => { try { return [JSON.parse(l) as Decision]; } catch { return []; } });
}

/** A decision from a question and how it was settled. */
export function decisionOf(key: string, subtask: string | undefined, a: Ask, settled: { choice: number | null; answer?: string; by: Decision["by"] }, ts?: string): Omit<Decision, "ts"> & { ts?: string } {
  return { ...(ts ? { ts } : {}), key, ...(subtask ? { subtask } : {}), id: a.id, question: a.question, options: a.options, recommend: a.recommend, because: a.because, choice: settled.choice,
    answer: settled.choice !== null ? optionLabel(a, settled.choice) : (settled.answer ?? "").slice(0, 400), by: settled.by, from: a.from, ...(a.changes ? { changes: a.changes } : {}) };
}

/** One line a person reads: when, on what, the question, what was decided and by whom. */
export const decisionLine = (d: Decision) =>
  `- ${d.ts.slice(0, 10)}${d.subtask ? ` · ${d.subtask}` : ""} · "${d.question}" → ${d.answer} (${d.by === "default" ? "defaulted: no answer in time" : "Lannon"})${d.changes ? ` · changes: ${d.changes}` : ""}`;

/** The brief's section: the last `n` decisions, or nothing when there are none. */
export function decidedLines(key: string, n = 20): string[] {
  const all = readDecisions(key);
  if (!all.length) return [];
  return ["", `Already decided on this ticket (${all.length > n ? `the last ${n} of ${all.length}` : all.length === 1 ? "one decision" : `${all.length} decisions`}; \`ops decisions ${key}\` has them all). Don't ask any of these again:`, ...all.slice(-n).map(decisionLine)];
}

/**
 * `ops decide`: a question a seat asked Lannon in its own chat (the task lead's), with its options
 * and recommendation as `ops agent ask` takes them, and how it was settled: his answer (a letter,
 * a number, the option's words, or his own words), or --defaulted when its time passed. The line
 * to append, or the one-line reason it's refused.
 */
export function decideOf(key: string, x: { question: string; options?: string; recommend?: string; because?: string; answer?: string; defaulted?: boolean; subtask?: string; changes?: string; from: string }, id: string, at: string): (Omit<Decision, "ts"> & { ts: string }) | string {
  // The same record `ops agent ask` checks, without a default: the answer is already in.
  const a = parseAsk({ question: x.question, options: x.options, recommend: x.recommend, because: x.because, mustAsk: true, changes: x.changes, from: x.from }, id, at);
  if (!x.options) return 'refused: log the question as it was asked: --options "<a> | <b>" --recommend <letter> --because "<one line>" --answer <letter or his words>';
  if (typeof a === "string") return a;
  const said = x.answer?.trim();
  if (!said) return "refused: say how it was settled: --answer <letter, or his words>";
  const choice = choiceOf(said, a.options);
  if (x.defaulted && choice === null) return `refused: --defaulted means it went with one of the options: --answer <a to ${String.fromCharCode(96 + a.options.length)}>`;
  return { ...decisionOf(key, x.subtask, a, { choice, answer: said, by: x.defaulted ? "default" : "Lannon" }), ts: at };
}

/** An earlier decision on the ticket to the same question, so the seat sees it asked twice. */
export const decidedBefore = (key: string, question: string) => {
  const q = question.trim().toLowerCase();
  return readDecisions(key).filter((d) => d.question.trim().toLowerCase() === q).at(-1) ?? null;
};
