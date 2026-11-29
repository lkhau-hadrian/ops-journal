// One context file per planned ticket (gh#291, 288-3): the Planner writes ~/.ops/drafts/<KEY>/context.md
// beside its plan (the files that matter, the conventions, how to run the checks, what's decided),
// and every Builder and check brief on the ticket carries it whole, so every seat starts from the
// same picture rather than its own guesses (#288: structured hand-offs, in files). A step's Builder
// isn't woken without it (plan-run.ts, plan-issue.ts: the context gate). Server only.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { draftFile } from "./plan-store.ts";

/** The headings it has, in this order, and what goes under each: what a seat needs before it writes a line. */
const PARTS: [string, string][] = [
  ["Files that matter", "the files and modules the steps touch or read, and why each matters"],
  ["Conventions", "the repo's own rules the steps must keep (names, patterns, what never to touch)"],
  ["How to run the checks", "the exact commands for the tests, the typechecks and anything else the criteria name"],
  ["What's decided", "the decisions already made (Lannon's answers, the decision log) that the steps rely on"],
];
export const CONTEXT_PARTS = PARTS.map(([h]) => h);
/** Big enough for a real ticket; past this it's a dump, not a brief. */
export const CONTEXT_MAX = 24_000;

/** Where the ticket's context is: beside its plan draft (plan-store.ts names the folder). */
export const contextFile = (key: string) => path.join(path.dirname(draftFile(key)), "context.md");
/** The same, as a seat reads it. */
export const contextShown = (key: string) => contextFile(key).replace(os.homedir(), "~");

const norm = (s: string) => s.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, " ").trim();
/** Why a context file can't go into a brief, or null when it can: there, under the limit, with each heading and something under it. */
export function contextWhy(text: string | null): string | null {
  if (text === null) return "it has no context file";
  if (Buffer.byteLength(text) > CONTEXT_MAX) return `its context file is over ${CONTEXT_MAX / 1000} KB: keep it to what a seat needs`;
  const heads = [...text.matchAll(/^#{1,3}\s+(.+?)\s*#*\s*$/gm)].map((m) => ({ h: norm(m[1]), at: m.index! + m[0].length, from: m.index! }));
  const gone: string[] = [], empty: string[] = [];
  for (const want of CONTEXT_PARTS) {
    const i = heads.findIndex((x) => x.h === norm(want));
    if (i < 0) { gone.push(want); continue; }
    if (!text.slice(heads[i].at, heads[i + 1]?.from ?? text.length).trim()) empty.push(want);
  }
  if (gone.length) return `its context file has no ${gone.map((g) => `"${g}"`).join(", ")} heading${gone.length === 1 ? "" : "s"}`;
  if (empty.length) return `its context file says nothing under ${empty.map((g) => `"${g}"`).join(", ")}`;
  return null;
}

/** The ticket's context file, as written, or null when there's none. */
export function readContext(key: string): string | null {
  try { return fs.readFileSync(contextFile(key), "utf8"); } catch { return null; }
}

/** Why no step's Builder (or check) can be briefed now, in a sentence, or null when it can. */
export function contextRefusal(key: string): string | null {
  const why = contextWhy(readContext(key));
  return why && `${key}'s Builders and checks aren't started: ${why} (${contextShown(key)}). Its Planner writes it, with the headings ${CONTEXT_PARTS.map((p) => `"${p}"`).join(", ")}; the first beat after it's there starts them.`;
}

/** The context, as every Builder and check brief carries it; throws when it can't go in (a brief without it is never sent). */
export function contextBlock(key: string): string[] {
  const text = readContext(key), why = contextWhy(text);
  if (why) throw new Error(contextRefusal(key)!);
  return [
    "",
    `The ticket's context, from its Planner (${contextShown(key)}). Every Builder and check on ${key} starts from this same page. Read it before you start. If a line in it is wrong, say so to Lannon as a question; don't quietly work around it.`,
    "----- context.md -----",
    text!.trim(),
    "----- end of context.md -----",
  ];
}

/** What the Planner's brief says about it. */
export const contextAsk = (key: string, shown = contextShown(key)): string[] => [
  `- Beside the plan, write ${shown}: the page every Builder and check on ${key} gets in its brief, so they all start from the same picture. Markdown, at most ${CONTEXT_MAX / 1000} KB, with these four headings and something real under each:`,
  ...PARTS.map(([h, what]) => `    ## ${h}: ${what}`),
  "  No step's Builder starts without it, so write it before you propose. When a Change comes, update it with the plan.",
];
