// A sub-task's step contract (Trailboss's, #80): its acceptance criteria and its do-not-touch
// list, read from two headings in the Jira sub-task's description (wiki markup) or a GitHub
// issue's body (markdown), and the Reviewer's scoring sheet against them (Trailboss's judge):
//
//   JR-3  one line per criterion: pass, fail or n/a, with a note naming the hunk, file or test run
//   JR-4  the verdict is fail iff any criterion is fail: an approve is refused while one is
//   JR-2  the commit reviewed is kept; a commit after it makes the verdict stale
//
// Do-not-touch is also a fact: the changed files against the listed paths, no model needed.
// A criterion only Lannon can check is n/a for the Reviewer and listed for him.
// Client-safe: no node imports. The workspace draws the sheet from these types.

export type Criterion = { id: string; kind: "ac" | "dnt" | "cr"; text: string; paths?: string[] };
/** What was read from the sub-task, and when. `criteria` empty means read, and no headings found. */
export type Contract = { from: string; at: string; criteria: Criterion[]; noCriteria?: boolean };
export type Score = { id: string; verdict: "pass" | "fail" | "n/a"; note: string };
/** A do-not-touch criterion the diff touches, and the files that touch it. */
export type Touch = { id: string; files: string[] };

const HEADS: [RegExp, Criterion["kind"]][] = [[/^acceptance criteria$/, "ac"], [/^do[- ]not[- ]touch$/, "dnt"]];

/** The words of a heading line, or null if the line isn't one. Wiki `h2.`, markdown `##`, or a line that's all bold. */
function heading(line: string, wiki: boolean): string | null {
  const s = line.trim();
  // In wiki markup a leading # is a numbered list, not a heading.
  const m = s.match(/^h[1-6]\.\s+(.+)$/) ?? (wiki ? null : s.match(/^#{1,6}\s+(.+)$/)) ?? s.match(/^\*{1,2}([^*]+)\*{1,2}:?$/);
  return m ? m[1].replace(/[*_:]+/g, " ").trim().toLowerCase().replace(/\s+/g, " ") : null;
}

/** The paths a do-not-touch line names: code spans (`x` or Jira's {{x}}) or bare tokens with a slash. */
export function pathsIn(text: string): string[] {
  const spans = [...text.matchAll(/`([^`\s]+)`|\{\{([^}\s]+)\}\}/g)].map((m) => m[1] ?? m[2]);
  const bare = [...text.replace(/`[^`]*`|\{\{[^}]*\}\}/g, " ").matchAll(/(?:^|\s)([\w.@[\]-]+\/[\w./*@[\]-]+)/g)].map((m) => m[1]);
  return [...new Set([...spans, ...bare].map((p) => p.replace(/[.,;:)]+$/, "")).filter((p) => p.includes("/") || /\.\w{1,5}$/.test(p)))];
}

/** Reads the two headings out of a description. Each bullet (or plain line) under one is a criterion. */
export function parseContract(description: string | null | undefined, from: string, at: string): Contract {
  const text = description ?? "";
  const wiki = /^h[1-6]\.\s/m.test(text);
  const criteria: Criterion[] = [];
  let kind: Criterion["kind"] | null = null, sawAc = false;
  for (const line of text.split(/\r?\n/)) {
    const h = heading(line, wiki);
    if (h !== null) { kind = HEADS.find(([re]) => re.test(h))?.[1] ?? null; if (kind === "ac") sawAc = true; continue; }
    if (!kind || !line.trim()) continue;
    const bullet = line.match(/^\s*(?:[-*+#]+|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.+)$/);
    const words = (bullet?.[1] ?? line).trim().replace(/\{\{([^}]+)\}\}/g, "`$1`");
    const last = criteria.at(-1);
    if (!bullet && last && last.kind === kind) { last.text = `${last.text} ${words}`.slice(0, 400); continue; }
    const n = criteria.filter((c) => c.kind === kind).length + 1;
    criteria.push({ id: `${kind === "ac" ? "AC" : "DNT"}-${n}`, kind, text: words.slice(0, 400) });
  }
  for (const c of criteria) if (c.kind === "dnt") { const p = pathsIn(c.text); if (p.length) c.paths = p; }
  return { from, at, criteria, ...(sawAc && criteria.some((c) => c.kind === "ac") ? {} : { noCriteria: true }) };
}

/** Whether a changed file falls under a listed path: the file itself, a folder (prefix), or a `*` glob. */
export function under(file: string, p: string): boolean {
  if (p.includes("*")) return new RegExp(`^${p.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*\*/g, "\0").replace(/\*/g, "[^/]*").replace(/\0/g, ".*")}$`).test(file);
  const d = p.replace(/\/$/, "");
  return file === d || file.startsWith(`${d}/`);
}

/** The do-not-touch criteria the changed files touch. */
export function touched(files: string[], criteria: Criterion[]): Touch[] {
  return criteria.filter((c) => c.kind === "dnt" && c.paths?.length)
    .map((c) => ({ id: c.id, files: files.filter((f) => c.paths!.some((p) => under(f, p))) }))
    .filter((t) => t.files.length);
}

/** One `--criterion` line: "AC-1 pass: what decided it". */
export function parseScore(line: string): Score | null {
  const m = line.trim().match(/^([A-Za-z]+-\d+)\s*[:,]?\s+(pass|fail|n\/a|na)\b\s*[:—–-]?\s*(.*)$/i);
  if (!m) return null;
  const v = m[2].toLowerCase();
  return { id: m[1].toUpperCase(), verdict: v === "na" ? "n/a" : (v as Score["verdict"]), note: m[3].trim().slice(0, 400) };
}

/**
 * Why a sheet can't stand, or null. On an approve every criterion needs its line (JR-3) and none
 * may fail (JR-4); a sent-back sheet may be partial. Every line names its evidence; a pass on a
 * touched do-not-touch names the file it read.
 */
export function sheetRefusal(criteria: Criterion[], scores: Score[], approve: boolean, touch: Touch[] = []): string | null {
  const ids = new Set(criteria.map((c) => c.id));
  const unknown = scores.filter((s) => !ids.has(s.id)).map((s) => s.id);
  if (unknown.length) return `no criterion ${unknown.join(", ")} on this sub-task (it has ${[...ids].join(", ") || "none"})`;
  const twice = scores.filter((s, n) => scores.findIndex((x) => x.id === s.id) !== n).map((s) => s.id);
  if (twice.length) return `${[...new Set(twice)].join(", ")} scored twice: one line per criterion`;
  const bare = scores.filter((s) => !s.note).map((s) => s.id);
  if (bare.length) return `${bare.join(", ")} has no evidence: name the diff hunk, file or test run that decides it (or, for n/a, why, e.g. "Lannon checks: …")`;
  for (const t of touch) {
    const s = scores.find((x) => x.id === t.id);
    if (s?.verdict === "pass" && !t.files.some((f) => s.note.includes(f) || s.note.includes(f.split("/").pop()!))) return `${t.id} is do-not-touch and the diff touches ${t.files.join(", ")}: a pass names the file and why the change is still allowed`;
  }
  if (!approve) return null;
  const missing = criteria.filter((c) => !scores.some((s) => s.id === c.id)).map((c) => c.id);
  if (missing.length) return `score every criterion before approving: missing ${missing.join(", ")} (--criterion "<ID> pass|fail|n/a: <evidence>")`;
  const failed = scores.filter((s) => s.verdict === "fail").map((s) => s.id);
  if (failed.length) return `${failed.join(", ")} failed: the item can't be approved while a criterion fails. Send it back with changes`;
  return null;
}

/** The sheet's verdict (JR-4): fail iff any line fails; null when there's no sheet. */
export const sheetVerdict = (scores: Score[] | undefined): "pass" | "fail" | null => (!scores?.length ? null : scores.some((s) => s.verdict === "fail") ? "fail" : "pass");

/** The criteria as brief lines. */
export const listCriteria = (cs: Criterion[]) => cs.map((c) => `- ${c.id}: ${c.text}`);
