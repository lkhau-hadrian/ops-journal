// A strict verifier (gh#290, part of gh#288): a check's pass needs evidence for each of its criteria,
// the command and what it printed, or a screenshot, because a verifier left to its word drifts to
// superficial checks. Any kind of check and any place (after a step, before one, at the end): the
// gate reads only the check's own criteria. A fail needs evidence of what failed, so its Builder sees
// it. A screenshot's console (ops agent shoot, check-shot.ts) that shows an error is a fail, never a pass.
//
//   readEvidence   the evidence file's entries, or what's wrong with them
//   evidenceGate   why a pass or fail can't be recorded with this evidence, or null
//   evidenceText   the evidence in a few lines, for the Builder a fail goes back to
//   serverErrors   the error lines in an app's own log, after it said it was ready
//   panicCause     what a Turbopack panic log says caused it (the app's log only points at the file)
//   uiStep         a step that changes a screen or a route (its design parts), whose check starts the app
//
// Pure and client-safe: ops.ts reads the file and says which screenshots exist.
import type { Plan, StepId } from "./plan.ts";

/** One piece of evidence for criterion `criterion` (1-based): a command and its output, or a screenshot. */
export type Evidence = {
  criterion: number;
  command?: string;
  output?: string;
  screenshot?: string;
  /** More screenshots of the same thing (other widths, dark). */
  shots?: string[];
  url?: string;
  /** The errors the browser console and the app's log showed while it was screenshotted. */
  console?: string[];
};

const OUT_MAX = 4000;
const IMAGE = /\.(png|jpe?g|webp)$/i;
const isText = (x: unknown): x is string => typeof x === "string";

/** The evidence file's entries (a list, or { evidence: [...] }), trimmed; with every problem in it. */
export function readEvidence(raw: unknown, exists: (file: string) => boolean): { evidence: Evidence[]; problems: string[] } {
  const list = Array.isArray(raw) ? raw : raw && typeof raw === "object" && Array.isArray((raw as { evidence?: unknown }).evidence) ? (raw as { evidence: unknown[] }).evidence : null;
  if (!list) return { evidence: [], problems: ['the evidence isn\'t a list: [{ "criterion": 1, "command": "…", "output": "…" }, { "criterion": 2, "screenshot": "/abs/shot.png" }]'] };
  const evidence: Evidence[] = [], problems: string[] = [];
  list.forEach((e, n) => {
    const at = `entry ${n + 1}`;
    if (!e || typeof e !== "object") return problems.push(`${at} isn't an object`);
    const x = e as Record<string, unknown>;
    if (!Number.isInteger(x.criterion) || (x.criterion as number) < 1) return problems.push(`${at} has no criterion: say which, 1 for the first`);
    for (const f of ["command", "output", "screenshot", "url"] as const) if (x[f] !== undefined && !isText(x[f])) problems.push(`${at}'s ${f} isn't text`);
    for (const f of ["shots", "console"] as const) if (x[f] !== undefined && !(Array.isArray(x[f]) && (x[f] as unknown[]).every(isText))) problems.push(`${at}'s ${f} isn't a list of text`);
    const ev: Evidence = { criterion: x.criterion as number };
    if (isText(x.command) && x.command.trim()) ev.command = x.command.trim();
    if (isText(x.output) && x.output.trim()) ev.output = x.output.trim().slice(-OUT_MAX);
    if (isText(x.url) && x.url.trim()) ev.url = x.url.trim();
    if (Array.isArray(x.console)) ev.console = (x.console as unknown[]).filter(isText).map((s) => s.slice(0, 800)).slice(0, 40);
    for (const [f, files] of [["screenshot", isText(x.screenshot) ? [x.screenshot] : []], ["shots", Array.isArray(x.shots) ? (x.shots as unknown[]).filter(isText) : []]] as const) {
      for (const s of files) {
        if (!IMAGE.test(s)) problems.push(`${at}'s ${f} ${s} isn't a PNG, JPEG or WebP`);
        else if (!exists(s)) problems.push(`${at}'s ${f} ${s} isn't there`);
      }
    }
    if (isText(x.screenshot) && x.screenshot.trim()) ev.screenshot = x.screenshot;
    if (Array.isArray(x.shots) && x.shots.length) ev.shots = (x.shots as unknown[]).filter(isText);
    if (!ev.screenshot && !(ev.command && ev.output)) problems.push(`${at} (criterion ${ev.criterion}) shows nothing: give the command and its output, or a screenshot`);
    evidence.push(ev);
  });
  return { evidence, problems };
}

/** Why `v` can't be recorded on these criteria with this evidence, or null: a pass needs each criterion shown and no errors in a console; a fail needs what failed. */
export function evidenceGate(v: "pass" | "fail", criteria: string[], evidence: Evidence[]): string | null {
  const n = criteria.length;
  const stray = evidence.filter((e) => e.criterion > n).map((e) => e.criterion);
  if (stray.length) return `there's no criterion ${[...new Set(stray)].join(", ")}: this check has ${n}`;
  if (v === "fail") return evidence.length ? null : 'a fail needs evidence of what failed, so its Builder sees it: --evidence <evidence.json>, the command and its output, or the screenshot';
  if (!evidence.length) return `a pass needs evidence for each criterion: --evidence <evidence.json>, the command and its output, or a screenshot, for ${n === 1 ? "criterion 1" : `criteria 1–${n}`}`;
  const missing = criteria.map((_, i) => i + 1).filter((c) => !evidence.some((e) => e.criterion === c));
  if (missing.length) return `a pass needs evidence for each criterion: nothing shows ${missing.map((c) => `${c} ("${criteria[c - 1].slice(0, 80)}")`).join(", ")}`;
  const broken = evidence.find((e) => e.console?.length);
  if (broken) return `criterion ${broken.criterion}'s evidence shows errors${broken.url ? ` on ${broken.url}` : ""}: ${broken.console![0].slice(0, 200)}. That's a fail: say fail with this evidence`;
  return null;
}

/** The evidence in a few lines: each criterion's command or screenshot, and the console or output that shows it. */
export function evidenceText(evidence: Evidence[], max = 1200): string {
  const lines = evidence.map((e) => {
    const what = e.screenshot ? `${e.url ?? "screenshot"} (${e.screenshot})` : `$ ${e.command}`;
    const shown = e.console?.length ? `console: ${e.console.slice(0, 6).join(" | ")}` : e.output ? e.output.split("\n").slice(-6).join(" ⏎ ") : "";
    return `criterion ${e.criterion}: ${what}${shown ? `: ${shown}` : ""}`;
  });
  const s = lines.join("\n");
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

// ANSI colours, and the lines an app's log writes that mean something broke (Next: ⨯, FATAL, Error, a 5xx).
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;
const BROKE = /⨯|\bFATAL\b|\b(?:[A-Z][a-z]+)?Error\b|\bfailed to compile\b|Module not found|does not support external modules|\b5\d\d in \d/i;
/** The error lines in an app's log after it said it was ready, colours stripped, each once. */
export function serverErrors(log: string, max = 12): string[] {
  const lines = log.replace(ANSI, "").split("\n");
  const ready = lines.findIndex((l) => /\bready\b/i.test(l));
  const out: string[] = [];
  for (const l of lines.slice(ready + 1)) {
    // Turbopack's panic line carries a long bug-report link: what broke is in the lines after it.
    if (!BROKE.test(l) || /^\s*To help make Turbopack better/.test(l)) continue;
    const t = l.trim().replace(/^(\w+ \S+ 5\d\d) in .*/, "$1"); // a 5xx line once, whatever its timing
    if (out.includes(t)) continue;
    out.push(t.slice(0, 400));
    if (out.length >= max) break;
  }
  return out;
}

/** The panic logs an app's log points at (Turbopack writes the cause there, not to its output). */
export const panicLogs = (log: string) => [...new Set([...log.replace(ANSI, "").matchAll(/panic log has been written to (\S+?\.log)/g)].map((m) => m[1]))];
/** What a Turbopack panic log says broke: each "Failed to …" line and its "Caused by" lines, each once. */
export function panicCause(text: string, max = 6): string[] {
  const out: string[] = [], lines = text.split("\n").map((l) => l.trim());
  lines.forEach((l, n) => {
    const add = (x: string) => { if (x && !out.includes(x)) out.push(x.slice(0, 400)); };
    if (/^Failed to /.test(l)) add(l);
    if (l === "Caused by:") for (let k = n + 1; k < lines.length && lines[k].startsWith("- "); k++) add(lines[k].slice(2));
  });
  return out.slice(0, max);
}

/** A step its design marks as changing a screen or a route: its check starts the app and screenshots it. */
export const uiStep = (p: Pick<Plan, "design">, step: StepId | null | undefined) => !!step && (p.design?.parts ?? []).some((x) => (x.kind === "ui" || x.kind === "route") && x.steps?.includes(step));
