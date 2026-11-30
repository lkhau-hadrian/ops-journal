// CodeRabbit's recurring findings on a repo's merged PRs, as a short checklist (gh#398): `ops coderabbit learn <repo>`
// writes ~/.ops/coderabbit/<slug>.md and .json; the heartbeat relearns after a merge; Builder and Reviewer briefs carry it.
// gh reads only (GET). Grouping is a fixed catalog matched on CodeRabbit's titles: no model, and no CodeRabbit words reach a brief. Server only.
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { readJson, writeFileAtomic, writeJson } from "./atomic.ts";
import { OPS_HOME } from "./store.ts";
import type { Criterion } from "./criteria.ts";

export const BOT = "coderabbitai[bot]";
export const DIR = path.join(OPS_HOME, "coderabbit");
/** A rule recurs once it's on this many PRs; the checklist keeps this many rules and cites this many PRs a rule. */
export const MIN_PRS = 2, MAX_RULES = 8, CITE = 3;

export type Finding = { pr: number; title: string; category: string | null; severity: string | null; text: string; path: string | null };
export type Rule = { id: string; text: string; findings: number; prs: number[] };
export type Learned = {
  repo: string; at: string; merged: number; newest: string | null; first: number | null; last: number | null;
  findings: number; unmatched: number; rules: Rule[];
  /** Each merged PR's findings from its review bodies (outside-diff ones), kept so a relearn reads only new PRs. */
  reviewed: Record<string, Finding[]>;
};
/** Every item of a GET across its pages (or the first page only). */
export type Gh = (route: string, opts?: { paginate?: boolean }) => Promise<unknown[]>;

type Theme = { id: string; text: string; title: RegExp; body?: RegExp; path?: RegExp };
// Matched in this order, title first, then the finding's first paragraph; ids are stable, so a relearn keeps a Reviewer's CR-n.
export const THEMES: Theme[] = [
  { id: "CR-1", text: "Keep every guard, check and test assertion unless the PR says why it goes.", title: /removes-control|^restore\b/i },
  { id: "CR-2", text: "Tests wait on the event, never a sleep, and assert the exact result.", title: /^$/, path: /(_test\.go|\.test\.tsx?|\.spec\.tsx?|\/e2e\/|__tests__)/ },
  { id: "CR-3", text: "Fenced code blocks name their language.", title: /\bfence|language (identifier|for)/i },
  { id: "CR-4", text: "Never log or return document text, tokens or personal data.", title: /sensitive data|information disclosure|\bleak|\bexpos|\blogs?\b|secret|credential/i },
  { id: "CR-5", text: "Secure defaults: no stub auth, loopback binds, pinned keys, least privilege.", title: /security misconfiguration|stub auth|loopback|host key|unauthenticated|privilege/i },
  { id: "CR-6", text: "Check the caller's role and ownership on every read and write.", title: /authoriz|permission|non-admin|do not own|unowned|act-as|viewers? of|hide .* from|offered to/i },
  { id: "CR-17", text: "Escape or parameterize what a user or file puts in SQL, HTML, CSV or a shell.", title: /injection|csrf|xss|ssrf|escap|sanitiz|neutraliz|formula/i },
  { id: "CR-7", text: "Cap the size and count of anything a client or file controls.", title: /denial of service|\bcap\b|\bbound(ed)?\b|unbounded|\blimit\b|too large|length/i },
  { id: "CR-8", text: "Claims, retries and dedupe are atomic in the store: no check-then-act.", title: /atomic|\brace\b|serializ|concurren|mutex|\block(s|ed)?\b|idempoten|overlapping|only one|in-flight|duplicate|\blease\b|two workers/i },
  { id: "CR-9", text: "A late async response never overwrites newer state; drop superseded ones.", title: /stale|\blate\b|newer|supersed|overwrit|out of order|has ended|abort|\bawait|\bwait for|pending|mid-flight/i },
  { id: "CR-10", text: "Never swallow an error: check it, surface it, fail closed.", title: /swallow|silent|ignor|fail closed|error|failed|failure|partial|readiness|recover/i },
  { id: "CR-11", text: "An edit, restore or rerun keeps stored data it didn't mean to change.", title: /preserv|retain|\blost\b|\blose\b|\bdrops?\b|removed by|clears? .*(mark|stored)|\bkeep\b.*\b(stored|existing|records?|marks?|data|answers?|edits?|documents?|messages?)\b/i },
  { id: "CR-12", text: "Validate external input strictly (shape, type, range) and reject the rest.", title: /validat|reject|strict|guard|malformed|out-of-range|not an object|explicit|blank|empty|normaliz|require/i },
  { id: "CR-13", text: "Every control works by keyboard, with visible focus, a label and contrast.", title: /keyboard|focus|aria|label|contrast|screen reader|tab order|radio|announce/i },
  { id: "CR-14", text: "Reset per-record UI state when the record, form or person changes.", title: /reset|clear|start over|selection|remount|history|\bback\b/i },
  { id: "CR-15", text: "Run lint, audit and CI locally before review; never mute their failures.", title: /\blint|\bci\b|audit|workflow/i },
  { id: "CR-16", text: "Docs, comments and examples say what the code does now.", title: /\bdoc(s|ument|string)?\b|readme|\badr\b|describ|overstate|comment|example|clarif|explain|architecture/i, path: /\.md$/ },
];

const strip = (s: string) => s.replace(/<!--[\s\S]*?-->/g, "").replace(/<picture>[\s\S]*?<\/picture>/g, "").replace(/<img[^>]*>/g, "").replace(/^\s*>\s?/gm, "");
const clean = (s: string) => s.replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, "").replace(/\s+/g, " ").trim();
const SEV = /^(Critical|Major|Minor|Trivial|Nitpick)$/i;
// "**Major** · **Security & Privacy** · **Quick win**", or "_🔒 Security & Privacy_ | _🟠 Major_ | _⚡ Quick win_".
const MARK = /^\*\*\s*(Critical|Major|Minor|Trivial|Nitpick)\s*\*\*\s*·\s*\*\*([^*]+)\*\*.*$|^_([^_\n]+)_\s*\|\s*_([^_\n]+)_.*$/gm;

/** The findings in one CodeRabbit body: an inline comment holds one, a review body one per outside-diff item. */
export function findingsIn(body: string, pr: number, file: string | null): Finding[] {
  const s = strip(body), out: Finding[] = [];
  const marks = [...s.matchAll(MARK)];
  for (const [n, m] of marks.entries()) {
    const parts = m[1] ? [m[1], m[2]] : [m[3], m[4]].map(clean);
    const severity = parts.find((p) => SEV.test(p.trim()))?.trim() ?? null;
    const category = parts.find((p) => !SEV.test(p.trim()) && !/potential issue|refactor suggestion/i.test(p))?.trim() ?? null;
    const rest = s.slice(m.index! + m[0].length, marks[n + 1]?.index ?? s.length);
    const t = rest.match(/^\s*\*\*([^*\n]{4,240})\*\*\s*$/m);
    if (!t) continue;
    const text = clean(rest.slice(t.index! + t[0].length).replace(/<[^>]+>/g, " ").split(/\n\s*\n/).find((p) => p.trim()) ?? "").slice(0, 400);
    // An outside-diff item names its file just above its marker: `backend/x.go:904`.
    const at = file ?? s.slice(marks[n - 1]?.index ?? 0, m.index).match(/`([\w./-]+\.\w+):\d/g)?.at(-1)?.slice(1).replace(/:\d+$/, "") ?? null;
    out.push({ pr, title: clean(t[1]), category, severity, text, path: at });
  }
  // An older comment with a bold title and no marker line.
  if (!marks.length && file) { const t = s.match(/^\s*\*\*([^*\n]{8,240})\*\*\s*$/m); if (t) out.push({ pr, title: clean(t[1]), category: null, severity: null, text: "", path: file }); }
  return out;
}

/** The theme a finding falls under, or null: its title first, then its file, then its first paragraph. */
export function themeOf(f: Finding): Theme | null {
  return THEMES.find((t) => t.title.test(f.title)) ?? THEMES.find((t) => t.path && f.path && t.path.test(f.path))
    ?? (f.text ? THEMES.find((t) => t.title.test(f.text.split(/(?<=\.)\s/)[0])) : undefined) ?? null;
}

/** The findings grouped into rules: those on MIN_PRS PRs or more, most PRs first, each citing its newest PRs. */
export function group(findings: Finding[]): { rules: Rule[]; unmatched: number } {
  const by = new Map<string, Finding[]>();
  let unmatched = 0;
  for (const f of findings) { const t = themeOf(f); if (!t) { unmatched++; continue; } by.set(t.id, [...(by.get(t.id) ?? []), f]); }
  const rules = THEMES.filter((t) => by.has(t.id)).map((t) => {
    const fs_ = by.get(t.id)!;
    return { id: t.id, text: t.text, findings: fs_.length, prs: [...new Set(fs_.map((f) => f.pr))].sort((a, b) => b - a) };
  }).filter((r) => r.prs.length >= MIN_PRS).sort((a, b) => b.prs.length - a.prs.length || b.findings - a.findings).slice(0, MAX_RULES);
  return { rules, unmatched };
}

export const slugFile = (repo: string) => repo.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const fileOf = (repo: string, ext: "md" | "json", dir = DIR) => path.join(dir, `${slugFile(repo)}.${ext}`);
const load = (file: string): Learned | null => { try { return readJson<Learned>(file); } catch { return null; } };
const cite = (r: Rule) => r.prs.slice(0, CITE).map((n) => `#${n}`).join(", ");

/** The checklist page: one line a rule, its counts and the PRs it came from. */
export function render(l: Learned): string {
  const span = l.first && l.last ? ` (#${l.first} to #${l.last})` : "";
  return [
    `# CodeRabbit checklist · ${l.repo}`, "",
    `Learned ${l.at.slice(0, 10)} from CodeRabbit's findings on ${l.merged} merged PRs${span}: ${l.findings} findings, ${l.findings - l.unmatched} under a rule below, ${l.unmatched} one-off.`,
    `Each rule recurs on ${MIN_PRS} PRs or more, most PRs first. The Builder works to it; the Reviewer marks every line before approving.`, "",
    ...(l.rules.length ? l.rules.map((r) => `- [ ] ${r.id} ${r.text} (${r.findings} findings on ${r.prs.length} PRs: ${cite(r)})`) : ["- (no finding recurs yet)"]),
    "",
  ].join("\n");
}

/** The repo's learned checklist, or null before its first learn. */
export function readChecklist(repo: string, dir = DIR): Learned | null {
  return repo ? load(fileOf(repo, "json", dir)) : null;
}

/** The checklist a Reviewer's brief carried, stamped on its item: the repo, the learn it came from, and the CR lines its approve must mark. */
export type Stamp = { repo: string; version: string; criteria: Criterion[] };
/** The stamp for a brief carrying this checklist; none when there's no checklist to carry. */
export const stampOf = (l: Learned | null): Stamp | undefined =>
  l?.rules.length ? { repo: l.repo, version: l.at, criteria: l.rules.map((r) => ({ id: r.id, kind: "cr", text: r.text })) } : undefined;
/** The rules as brief lines: "- CR-8: … (12 findings, #211, #203, #158)". */
export const checklistLines = (l: Learned | null): string[] => (l?.rules ?? []).map((r) => `- ${r.id}: ${r.text} (${r.findings} findings, ${cite(r)})`);

type Pr = { number: number; merged_at: string | null };
type Comment = { user?: { login?: string } | null; in_reply_to_id?: number; pull_request_url?: string; path?: string | null; body?: string };

/** Reads the repo's merged PRs and CodeRabbit's findings on them, groups them, writes the .md and .json. Review bodies only for PRs not read before. */
export async function learn(repo: string, gh: Gh, o: { now?: string; dir?: string; limit?: number; pool?: number } = {}): Promise<Learned> {
  const dir = o.dir ?? DIR, limit = o.limit ?? 200, at = o.now ?? new Date().toISOString();
  const before = readChecklist(repo, dir);
  const merged = ((await gh(`repos/${repo}/pulls?state=closed&per_page=100`)) as Pr[]).filter((p) => p.merged_at)
    .sort((a, b) => b.merged_at!.localeCompare(a.merged_at!)).slice(0, limit);
  const nums = new Set(merged.map((p) => p.number));
  const inline = ((await gh(`repos/${repo}/pulls/comments?per_page=100`)) as Comment[])
    .filter((c) => c.user?.login === BOT && !c.in_reply_to_id && c.body)
    .flatMap((c) => { const n = Number(c.pull_request_url?.split("/").pop()); return nums.has(n) ? findingsIn(c.body!, n, c.path ?? null) : []; });
  const reviewed: Learned["reviewed"] = {};
  const todo = merged.filter((p) => { const k = String(p.number), had = before?.reviewed[k]; if (had) reviewed[k] = had; return !had; });
  // A few PRs' reviews at a time: the first learn on a repo reads every merged PR once.
  for (let i = 0; i < todo.length; i += o.pool ?? 6) {
    await Promise.all(todo.slice(i, i + (o.pool ?? 6)).map(async (p) => {
      const rs = (await gh(`repos/${repo}/pulls/${p.number}/reviews?per_page=100`)) as Comment[];
      reviewed[String(p.number)] = rs.filter((r) => r.user?.login === BOT && r.body).flatMap((r) => findingsIn(r.body!, p.number, null));
    }));
  }
  // A finding re-raised in a later review ("Duplicate comments") counts once.
  const seen = new Set<string>();
  const all = [...inline, ...Object.values(reviewed).flat()].filter((f) => { const k = `${f.pr}\0${f.title.toLowerCase()}`; return !seen.has(k) && (seen.add(k), true); });
  const { rules, unmatched } = group(all);
  const ns = merged.map((p) => p.number);
  const l: Learned = {
    repo, at, merged: merged.length, newest: merged[0]?.merged_at ?? null, first: ns.length ? Math.min(...ns) : null, last: ns.length ? Math.max(...ns) : null,
    findings: all.length, unmatched, rules, reviewed,
  };
  writeJson(fileOf(repo, "json", dir), l);
  writeFileAtomic(fileOf(repo, "md", dir), render(l));
  return l;
}

/** The heartbeat's look (one GET a learned repo): a PR merged since its last learn, and it learns again. */
export async function beatCodeRabbit(gh: Gh, o: { dir?: string; now?: string } = {}): Promise<string[]> {
  const dir = o.dir ?? DIR, lines: string[] = [];
  if (!fs.existsSync(dir)) return lines;
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".json"))) {
    const l = load(path.join(dir, f));
    if (!l?.repo) continue;
    try {
      const recent = (await gh(`repos/${l.repo}/pulls?state=closed&sort=updated&direction=desc&per_page=20`, { paginate: false })) as Pr[];
      const fresh = recent.filter((p) => p.merged_at && (!l.newest || p.merged_at > l.newest)).map((p) => p.number);
      if (!fresh.length) continue;
      const n = await learn(l.repo, gh, { dir, now: o.now });
      lines.push(`${l.repo}: relearned after ${fresh.map((x) => `#${x}`).join(", ")} merged, ${n.rules.length} rules`);
    } catch (e) { lines.push(`${l.repo}: couldn't relearn (${(e as Error).message.slice(0, 160)})`); }
  }
  return lines;
}

/** The real gh: GET only, each item one JSON line. */
export const ghGet: Gh = (route, opts = {}) => new Promise((resolve, reject) => {
  execFile("gh", ["api", "--method", "GET", ...(opts.paginate === false ? [] : ["--paginate"]), route, "--jq", ".[] | tojson"], { encoding: "utf8", maxBuffer: 256 << 20, timeout: 300_000 }, (e, out, err) => {
    if (e) return reject(new Error(`gh api ${route}: ${(err || e.message).trim().slice(-300)}`));
    resolve(out.split("\n").filter(Boolean).map((x) => JSON.parse(x) as unknown));
  });
});
