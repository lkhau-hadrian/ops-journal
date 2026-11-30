// The net value of a PR (gh#364): what its head adds over its base, read from git objects only, never the work tree.
//   lines         git diff --numstat, base → head
//   duplicates    a 50-token window over the PR's added lines, matched against every code file at head (jscpd's defaults)
//   dead exports  an export the PR adds that no file importing it names (imports.ts, gh#363); git grep when the graph can't be read
import { execFileSync } from "node:child_process";
import { speedLines, type Row } from "./perf.ts";

/** The import graph at a commit, in imports.ts's shape (gh#363). */
export type Graph = { files: string[]; edges: { from: string; to: string }[] };
/** The seam for imports.ts: null means no graph, and dead exports fall back to git grep. */
export type GraphOf = (repo: string, sha: string) => Graph | null;
export const noGraph: GraphOf = () => null;

export type Span = { file: string; from: number; to: number };
export type Dup = Span & { also: Span };
export type Dead = { name: string; file: string; line: number };
export type Net = { base: string; head: string; files: number; added: number; removed: number; created: number; deleted: number; dups: Dup[]; dead: Dead[]; via: "imports" | "grep" };

export const WINDOW = 50, MIN_LINES = 5;
const CODE = ["*.ts", "*.tsx", "*.js", "*.jsx", "*.mjs", "*.cjs", "*.mts", "*.cts"];
const isCode = (f: string) => /\.(?:[mc]?[jt]s|[jt]sx)$/.test(f);
const isTest = (f: string) => /(?:^|\/)(?:__tests__|e2e|fixtures)\/|\.(?:test|spec)\.[jt]sx?$/.test(f);
// Names Next.js reads from app/ files, and the middleware's: exported for the framework, imported by nothing.
const FRAMEWORK = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "metadata", "generateMetadata", "generateStaticParams", "generateViewport", "viewport", "dynamic", "dynamicParams", "revalidate", "runtime", "preferredRegion", "maxDuration", "fetchCache", "config", "middleware", "proxy", "register"]);

const git = (repo: string, args: string[], input?: string) =>
  execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", maxBuffer: 256 << 20, input, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"] });

/** Every file's text at a commit, in one `git cat-file --batch`. */
function readAt(repo: string, sha: string, files: string[]): Map<string, string> {
  const out = new Map<string, string>();
  if (!files.length) return out;
  const buf = execFileSync("git", ["-C", repo, "cat-file", "--batch"], { input: files.map((f) => `${sha}:${f}`).join("\n") + "\n", maxBuffer: 512 << 20 });
  let at = 0;
  for (const f of files) {
    const nl = buf.indexOf(10, at), head = buf.subarray(at, nl).toString();
    at = nl + 1;
    const size = Number(head.split(" ")[2]);
    if (head.endsWith("missing") || !Number.isFinite(size)) continue;
    out.set(f, buf.subarray(at, at + size).toString("utf8"));
    at += size + 1;
  }
  return out;
}

/** The PR's added lines per file, by their line number at head. */
export function addedLines(diff: string): Map<string, Map<number, string>> {
  const out = new Map<string, Map<number, string>>();
  let file: Map<number, string> | null = null, line = 0;
  for (const l of diff.split("\n")) {
    if (l.startsWith("+++ ")) { file = l === "+++ /dev/null" ? null : new Map(); if (file) out.set(l.slice(6), file); continue; }
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l);
    if (h) { line = Number(h[1]); continue; }
    if (!file || l.startsWith("--- ")) continue;
    if (l.startsWith("+")) file.set(line++, l.slice(1));
    else if (l.startsWith(" ")) line++;
  }
  return out;
}

const TOKEN = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|`(?:\\[\s\S]|[^`\\])*`|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|[A-Za-z_$][\w$]*|\d[\w.]*|\S/g;
type Tokens = { text: string[]; line: number[]; hash: number[] };
const fnv = (s: string) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193); return h | 0; };

/** Code as tokens, comments and whitespace dropped, each with the line it starts on. */
export function tokens(src: string): Tokens {
  const t: Tokens = { text: [], line: [], hash: [] };
  let line = 1, last = 0;
  for (const m of src.matchAll(TOKEN)) {
    for (let i = last; i < m.index; i++) if (src.charCodeAt(i) === 10) line++;
    const s = m[0];
    if (!s.startsWith("//") && !s.startsWith("/*")) { t.text.push(s); t.line.push(line); t.hash.push(fnv(s)); }
    for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) === 10) line++;
    last = m.index + s.length;
  }
  return t;
}

const B = 0x01000193;
/** Each window's rolling hash: windows[i] covers tokens i … i+WINDOW-1. */
function windows(t: Tokens): number[] {
  const n = t.hash.length - WINDOW + 1, out: number[] = [];
  if (n <= 0) return out;
  let top = 1;
  for (let i = 1; i < WINDOW; i++) top = Math.imul(top, B);
  let h = 0;
  for (let i = 0; i < WINDOW; i++) h = (Math.imul(h, B) + t.hash[i]) | 0;
  out.push(h);
  for (let i = 1; i < n; i++) { h = (Math.imul((h - Math.imul(t.hash[i - 1], top)) | 0, B) + t.hash[i + WINDOW - 1]) | 0; out.push(h); }
  return out;
}

const same = (a: Tokens, i: number, b: Tokens, j: number) => { for (let k = 0; k < WINDOW; k++) if (a.text[i + k] !== b.text[j + k]) return false; return true; };

/** Blocks of 50+ tokens over 5+ lines that the PR adds and the repo at head already has. Two added copies count once. */
export function duplicates(code: Map<string, string>, added: Map<string, Map<number, string>>): Dup[] {
  const files = [...code.keys()].sort(), order = new Map(files.map((f, i) => [f, i]));
  const tok = new Map(files.map((f) => [f, tokens(code.get(f)!)]));
  const win = new Map(files.map((f) => [f, windows(tok.get(f)!)]));
  // An added window is one whose every token sits on a line the PR adds.
  const fresh = new Map<string, number[]>(), wanted = new Set<number>();
  for (const [f, lines] of added) {
    const t = tok.get(f), w = win.get(f);
    if (!t || !w) continue;
    const starts: number[] = [];
    let run = 0;
    for (let i = t.line.length - 1; i >= 0; i--) { run = lines.has(t.line[i]) ? run + 1 : 0; if (run >= WINDOW && i < w.length) starts.push(i); }
    starts.reverse();
    fresh.set(f, starts);
    for (const i of starts) wanted.add(w[i]);
  }
  if (!wanted.size) return [];
  const at = new Map<number, { f: string; i: number }[]>();
  for (const f of files) win.get(f)!.forEach((h, i) => { if (wanted.has(h)) { const l = at.get(h); if (l) l.push({ f, i }); else at.set(h, [{ f, i }]); } });
  const isFresh = (f: string, i: number) => { const s = fresh.get(f); return !!s && bsearch(s, i); };
  const out: Dup[] = [];
  for (const f of [...fresh.keys()].sort()) {
    const t = tok.get(f)!, w = win.get(f)!, hits: { i: number; f: string; j: number }[] = [];
    for (const i of fresh.get(f)!) {
      const m = at.get(w[i])!.find((o) => (o.f !== f || Math.abs(o.i - i) >= WINDOW) && same(t, i, tok.get(o.f)!, o.i)
        && (!isFresh(o.f, o.i) || order.get(o.f)! < order.get(f)! || (o.f === f && o.i < i)));
      if (m) hits.push({ i, f: m.f, j: m.i });
    }
    // Overlapping windows are one block; its twin runs from the first window's match to the last's.
    for (let k = 0; k < hits.length;) {
      let e = k;
      while (e + 1 < hits.length && hits[e + 1].i <= hits[e].i + WINDOW) e++;
      const a = hits[k], z = hits[e], o = tok.get(a.f)!, oz = z.f === a.f && z.j >= a.j ? z.j : a.j;
      const d: Dup = { file: f, from: t.line[a.i], to: t.line[z.i + WINDOW - 1], also: { file: a.f, from: o.line[a.j], to: o.line[oz + WINDOW - 1] } };
      if (d.to - d.from + 1 >= MIN_LINES) out.push(d);
      k = e + 1;
    }
  }
  return out;
}
const bsearch = (s: number[], x: number) => { let lo = 0, hi = s.length - 1; while (lo <= hi) { const m = (lo + hi) >> 1; if (s[m] === x) return true; if (s[m] < x) lo = m + 1; else hi = m - 1; } return false; };

const DECL = /^export\s+(?:declare\s+)?(?:async\s+)?(?:abstract\s+)?(?:function\*?|const|let|var|class|type|interface|enum)\s+([A-Za-z_$][\w$]*)/;
/** The named exports an added line declares; default and re-exports aren't counted. */
export function exportsOf(line: string): string[] {
  const s = line.trim(), d = DECL.exec(s);
  if (d) return [d[1]];
  const list = /^export\s+(?:type\s+)?\{([^}]*)\}\s*;?\s*$/.exec(s);
  return list ? list[1].split(",").map((x) => x.trim().split(/\s+as\s+/).at(-1)!.replace(/^type\s+/, "")).filter((x) => /^[A-Za-z_$][\w$]*$/.test(x) && x !== "default") : [];
}

/** Exports the PR adds that no other file names. With a graph only the files importing it count; else any code file. */
export function deadExports(repo: string, head: string, added: Map<string, Map<number, string>>, graph: Graph | null): Dead[] {
  const fresh: Dead[] = [];
  for (const [file, lines] of added) {
    if (!isCode(file) || isTest(file)) continue;
    const app = /(?:^|\/)app\//.test(file) || /(?:^|\/)(?:middleware|proxy|instrumentation)\.[jt]s$/.test(file);
    for (const [line, text] of lines) for (const name of exportsOf(text)) if (!(app && FRAMEWORK.has(name))) fresh.push({ name, file, line });
  }
  if (!fresh.length) return [];
  const names = [...new Set(fresh.map((d) => d.name))];
  let hits = "";
  try { hits = git(repo, ["grep", "-I", "-w", "-o", "-F", ...names.flatMap((n) => ["-e", n]), head, "--", ...CODE]); }
  catch (e) { if ((e as { status?: number }).status !== 1) throw e; }
  const where = new Map<string, Set<string>>();
  for (const l of hits.split("\n")) {
    if (!l.startsWith(`${head}:`)) continue;
    const rest = l.slice(head.length + 1), c = rest.lastIndexOf(":"), name = rest.slice(c + 1), file = rest.slice(0, c);
    (where.get(name) ?? where.set(name, new Set()).get(name)!).add(file);
  }
  const importers = new Map<string, Set<string>>();
  for (const e of graph?.edges ?? []) (importers.get(e.to) ?? importers.set(e.to, new Set()).get(e.to)!).add(e.from);
  return fresh.filter((d) => ![...(where.get(d.name) ?? [])].some((f) => f !== d.file && (!graph || importers.get(d.file)?.has(f))))
    .sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
}

/** The net value of head over base: base is where head left its base branch. */
export function measure(repo: string, base: string, head: string, graphOf: GraphOf = noGraph): Net {
  let added = 0, removed = 0, files = 0, created = 0, deleted = 0;
  for (const l of git(repo, ["diff", "--numstat", "-M", base, head]).split("\n")) {
    const m = /^(\d+|-)\t(\d+|-)\t/.exec(l);
    if (!m) continue;
    files++; added += Number(m[1]) || 0; removed += Number(m[2]) || 0;
  }
  for (const l of git(repo, ["diff", "--name-status", "-M", base, head]).split("\n")) { if (l.startsWith("A\t")) created++; else if (l.startsWith("D\t")) deleted++; }
  const lines = addedLines(git(repo, ["diff", "-U0", "-M", "--no-color", "--no-ext-diff", base, head, "--", ...CODE]));
  const tree = git(repo, ["ls-tree", "-r", "--name-only", head]).split("\n").filter((f) => f && isCode(f) && !isTest(f));
  const code = readAt(repo, head, tree);
  const graph = graphOf(repo, head);
  const dup = duplicates(code, new Map([...lines].filter(([f]) => code.has(f))));
  return { base, head, files, added, removed, created, deleted, dups: dup, dead: deadExports(repo, head, lines, graph), via: graph ? "imports" : "grep" };
}

/** `ops blueprint check` at head: unfolded are the files only the fold after a merge places, kept apart from problems. */
export type Blueprint = { version: number; problems: string[]; unfolded: string[] } | null;
/** Splits a check's problems: "<file> is in no part" is the fold's work, not a problem, once the PR is merged. */
export function foldSplit(problems: string[]): { problems: string[]; unfolded: string[] } {
  const unfolded: string[] = [], rest: string[] = [];
  for (const p of problems) { const m = /^(.+) is in no part$/.exec(p); if (m) unfolded.push(m[1]); else rest.push(p); }
  return { problems: rest, unfolded };
}
/** The latency budget at head against base (gh#390), or why it wasn't measured. */
export type Speed = { rows: Row[]; samples: number; from?: "head" | "checkout"; load?: { avg: number; cores: number } } | { off: string };
export const MARK = "<!-- ops pr gate -->", END = "<!-- /ops pr gate -->";
const SHOWN = 8;
const span = (s: Span) => `\`${s.file}:${s.from}-${s.to}\``;
const more = <T>(xs: T[], line: (x: T) => string) => [...xs.slice(0, SHOWN).map((x) => `  - ${line(x)}`), ...(xs.length > SHOWN ? [`  - and ${xs.length - SHOWN} more`] : [])];

/** The block as it prints and as it goes in the PR body: markers first and last, so a second post replaces it. */
export function render(n: number, net: Net, bp: Blueprint, speed: Speed): string {
  const short = (s: string) => s.slice(0, 7), net_ = net.added - net.removed;
  const dupLines = net.dups.reduce((s, d) => s + d.to - d.from + 1, 0);
  return [
    MARK,
    `**Net value** · \`ops pr gate ${n}\` · ${short(net.base)}…${short(net.head)}`,
    `- Lines: +${net.added} -${net.removed} (net ${net_ >= 0 ? "+" : ""}${net_}) in ${net.files} file${net.files === 1 ? "" : "s"} (${net.created} new, ${net.deleted} deleted)`,
    `- Duplicate blocks added: ${net.dups.length ? `${net.dups.length} (${dupLines} lines)` : "none"}`,
    ...more(net.dups, (d) => `${span(d)} repeats ${span(d.also)}`),
    `- Dead exports added: ${net.dead.length || "none"}${net.dead.length ? ` (by ${net.via === "imports" ? "the import graph" : "git grep"})` : ""}`,
    ...more(net.dead, (d) => `\`${d.name}\` in \`${d.file}:${d.line}\``),
    `- Blueprint check: ${blueprintLine(bp)}`,
    ...more(bp?.problems ?? [], (p) => p),
    ...(bp?.unfolded.length ? [`  - not folded yet: ${bp.unfolded.slice(0, SHOWN).map((f) => `\`${f}\``).join(", ")}${bp.unfolded.length > SHOWN ? ` and ${bp.unfolded.length - SHOWN} more` : ""}`] : []),
    ...("off" in speed ? [`- Speed: ${speed.off}`] : speedLines(speed.rows, speed.samples, speed.from, speed.load)),
    END,
  ].join("\n");
}

function blueprintLine(bp: Blueprint): string {
  if (!bp) return "no blueprint at head";
  const p = bp.problems.length, u = bp.unfolded.length, files = `${u} file${u === 1 ? "" : "s"}`;
  if (p) return `${p} problem${p === 1 ? "" : "s"} (v${bp.version})${u ? `, and ${files} not folded yet` : ""}`;
  return u ? `not folded yet (v${bp.version}): ${files} the fold hasn't placed` : `ok (v${bp.version})`;
}

/** The PR body with the block in it: the last one replaced, else added at the end. */
export function withBlock(body: string, block: string): string {
  const a = body.indexOf(MARK), z = body.indexOf(END, a);
  if (a >= 0 && z > a) return body.slice(0, a) + block + body.slice(z + END.length);
  return `${body.trimEnd()}${body.trim() ? "\n\n" : ""}${block}\n`;
}
