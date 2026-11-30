// The import graph of a repo at a commit (gh#363, C4-1): which file imports which, for TypeScript
// and Go. Every file is read from git's objects at the sha (one `git cat-file --batch`, the same
// blobs `git show <sha>:<file>` prints), never from the work tree, so a repo in use is only read.
// TS: import, export from and import(), resolved through each file's nearest tsconfig paths.
// Go: a package import is an edge to every non-test file of that package, found through go.mod.
// Cached per sha in ~/.ops/cache/imports/. Server only.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { writeFileAtomic } from "./atomic.ts";
import { OPS_HOME } from "./store.ts";

export type Edge = { from: string; to: string };
export type ImportGraph = { sha: string; files: string[]; edges: Edge[] };

/** Bump when the reading changes, so an old cache is read again. */
const VERSION = 1;
const TS_EXT = [".ts", ".tsx", ".d.ts", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];
const SOURCE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|go)$/;
const SKIP = /(^|\/)(node_modules|vendor|testdata|\.next|dist)\//;
const posix = path.posix;
/** Code-point order, the same on every machine (localeCompare puts store_test.go before store.go). */
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export const importsCacheDir = () => path.join(OPS_HOME, "cache", "imports");
const git = (repo: string, args: string[], input?: string) =>
  execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", input, maxBuffer: 1 << 30, stdio: ["pipe", "pipe", "pipe"] });

/** The full sha a ref names in the repo. */
export const commitOf = (repo: string, ref = "HEAD") => git(repo, ["rev-parse", "--verify", `${ref}^{commit}`]).trim();

/** Each path's blob at the sha, in one git process. Missing paths are left out. */
export function readBlobs(repo: string, sha: string, paths: string[]): Map<string, string> {
  const out = new Map<string, string>();
  if (!paths.length) return out;
  const buf = execFileSync("git", ["-C", repo, "cat-file", "--batch"], { input: paths.map((p) => `${sha}:${p}`).join("\n") + "\n", maxBuffer: 1 << 30 });
  let at = 0;
  for (const p of paths) {
    const nl = buf.indexOf(10, at), head = buf.toString("utf8", at, nl);
    at = nl + 1;
    if (head.endsWith(" missing")) continue;
    const size = Number(head.split(" ")[2]);
    out.set(p, buf.toString("utf8", at, at + size));
    at += size + 1;
  }
  return out;
}

// ---- TypeScript -------------------------------------------------------------------------------

type TsConfig = { dir: string; baseUrl?: string; paths?: Record<string, string[]>; pathsBase?: string };

/** A tsconfig's resolving options, its `extends` within the repo followed (child paths replace the parent's). */
function tsConfigOf(file: string, blobs: Map<string, string>, seen = new Set<string>()): TsConfig {
  const dir = posix.dirname(file), cfg: TsConfig = { dir };
  const text = blobs.get(file);
  if (!text || seen.has(file)) return cfg;
  seen.add(file);
  const json = ts.parseConfigFileTextToJson(file, text).config as { extends?: string | string[]; compilerOptions?: { baseUrl?: string; paths?: Record<string, string[]> } } | undefined;
  for (const e of [json?.extends ?? []].flat()) {
    if (!e.startsWith(".")) continue;
    const f = posix.normalize(posix.join(dir, e.endsWith(".json") ? e : `${e}.json`));
    Object.assign(cfg, { ...tsConfigOf(f, blobs, seen), dir });
  }
  const o = json?.compilerOptions ?? {};
  if (o.baseUrl !== undefined) cfg.baseUrl = posix.normalize(posix.join(dir, o.baseUrl));
  if (o.paths) { cfg.paths = o.paths; cfg.pathsBase = dir; }
  return cfg;
}

/** The repo file a base path names: as is, .js written for .ts, an extension added, or a folder's index. */
function fileAt(base: string, files: Set<string>): string | undefined {
  if (base.startsWith("../")) return undefined;
  if (files.has(base)) return base;
  const js = base.match(/\.(m|c)?jsx?$/);
  if (js) for (const e of js[0].endsWith("x") ? [".tsx"] : [`.${js[1] ?? ""}ts`, ".tsx"]) {
    const f = base.slice(0, -js[0].length) + e;
    if (files.has(f)) return f;
  }
  for (const e of TS_EXT) if (files.has(base + e)) return base + e;
  for (const e of TS_EXT) if (files.has(`${base}/index${e}`)) return `${base}/index${e}`;
  return undefined;
}

/** Where a specifier in `from` lands: relative, through the paths (longest prefix first), then baseUrl. Packages: undefined. */
function resolveTs(spec: string, from: string, cfg: TsConfig, files: Set<string>): string | undefined {
  if (spec.startsWith("./") || spec.startsWith("../") || spec === "." || spec === "..") return fileAt(posix.normalize(posix.join(posix.dirname(from), spec)), files);
  if (cfg.paths) {
    const base = cfg.baseUrl ?? cfg.pathsBase!;
    const hits = Object.entries(cfg.paths).flatMap(([pat, subs]) => {
      const star = pat.indexOf("*");
      if (star < 0) return pat === spec ? [{ len: pat.length, subs, rest: "" }] : [];
      const pre = pat.slice(0, star), post = pat.slice(star + 1);
      return spec.startsWith(pre) && spec.endsWith(post) && spec.length >= pre.length + post.length ? [{ len: pre.length, subs, rest: spec.slice(pre.length, spec.length - post.length) }] : [];
    }).sort((a, b) => b.len - a.len);
    for (const h of hits.slice(0, 1)) for (const s of h.subs) {
      const f = fileAt(posix.normalize(posix.join(base, s.replace("*", h.rest))), files);
      if (f) return f;
    }
  }
  return cfg.baseUrl !== undefined ? fileAt(posix.normalize(posix.join(cfg.baseUrl, spec)), files) : undefined;
}

/** The specifiers a TS or JS file imports: import, export from and import() with a literal, never in a comment or string. */
const tsSpecifiers = (text: string): string[] => ts.preProcessFile(text, true, false).importedFiles.map((f) => f.fileName);

// ---- Go ---------------------------------------------------------------------------------------

/** A Go file's import paths, read from its header (before the first func, type, var or const). */
export function goImports(text: string): string[] {
  const head = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "").split(/^(?:func|type|var|const)\b/m)[0];
  const out: string[] = [];
  for (const m of head.matchAll(/\bimport\s*(\(([^)]*)\)|(?:[\w.]+\s+)?["`]([^"`]+)["`])/g)) {
    if (m[3]) out.push(m[3]);
    else for (const s of m[2].matchAll(/["`]([^"`]+)["`]/g)) out.push(s[1]);
  }
  return out;
}

// ---- the graph --------------------------------------------------------------------------------

/** Reads the graph at the sha, uncached. */
function readImportGraph(repo: string, sha: string): ImportGraph {
  const all = git(repo, ["ls-tree", "-r", "--name-only", "-z", sha]).split("\0").filter(Boolean);
  const files = all.filter((f) => SOURCE.test(f) && !SKIP.test(f)).sort();
  const tsconfigs = all.filter((f) => /(^|\/)tsconfig[^/]*\.json$/.test(f) && !SKIP.test(f));
  const mods = all.filter((f) => /(^|\/)go\.mod$/.test(f) && !SKIP.test(f));
  const blobs = readBlobs(repo, sha, [...files, ...tsconfigs, ...mods]);
  const set = new Set(files);

  // Each file's nearest tsconfig.json, and each go.mod's module path, longest first.
  const configs = new Map<string, TsConfig>();
  for (const f of tsconfigs) if (posix.basename(f) === "tsconfig.json") configs.set(posix.dirname(f), tsConfigOf(f, blobs));
  const nearest = (f: string): TsConfig => {
    for (let d = posix.dirname(f); ; d = posix.dirname(d)) {
      const c = configs.get(d);
      if (c) return c;
      if (d === ".") return { dir: "." };
    }
  };
  const modules = mods.flatMap((f) => {
    const m = blobs.get(f)?.match(/^\s*module\s+"?([^\s"]+)"?/m);
    return m ? [{ path: m[1], dir: posix.dirname(f) }] : [];
  }).sort((a, b) => b.path.length - a.path.length);
  const pkgFiles = new Map<string, string[]>();
  for (const f of files) if (f.endsWith(".go") && !f.endsWith("_test.go")) {
    const d = posix.dirname(f);
    pkgFiles.set(d, [...(pkgFiles.get(d) ?? []), f]);
  }
  const goDir = (imp: string): string | undefined => {
    const m = modules.find((m) => imp === m.path || imp.startsWith(m.path + "/"));
    return m ? posix.normalize(posix.join(m.dir, imp.slice(m.path.length))) : undefined;
  };

  const seen = new Set<string>(), edges: Edge[] = [];
  const add = (from: string, to: string | undefined) => {
    const k = `${from}\0${to}`;
    if (to && to !== from && !seen.has(k)) { seen.add(k); edges.push({ from, to }); }
  };
  for (const f of files) {
    const text = blobs.get(f) ?? "";
    if (f.endsWith(".go")) for (const imp of goImports(text)) { const d = goDir(imp); for (const t of d ? pkgFiles.get(d) ?? [] : []) add(f, t); }
    else { const cfg = nearest(f); for (const s of tsSpecifiers(text)) add(f, resolveTs(s, f, cfg, set)); }
  }
  edges.sort((a, b) => cmp(a.from, b.from) || cmp(a.to, b.to));
  return { sha, files, edges };
}

/** The graph at a commit (default HEAD), from the cache when this sha was read before; `write: false` leaves the cache as it is. */
export function importGraph(repo: string, sha = "HEAD", o: { write?: boolean } = {}): ImportGraph & { cached: boolean } {
  const full = commitOf(repo, sha), file = path.join(importsCacheDir(), `${full}.json`);
  try {
    const c = JSON.parse(fs.readFileSync(file, "utf8")) as ImportGraph & { v: number };
    if (c.v === VERSION && c.sha === full) return { sha: c.sha, files: c.files, edges: c.edges, cached: true };
  } catch { /* not cached yet */ }
  const g = readImportGraph(repo, full);
  if (o.write !== false) writeFileAtomic(file, JSON.stringify({ v: VERSION, ...g }));
  return { ...g, cached: false };
}

/** The edges between folders: each (from folder, to folder) pair with how many file edges run along it, most first. */
export function crossFolder(edges: Edge[]): { from: string; to: string; n: number }[] {
  const n = new Map<string, number>();
  for (const e of edges) {
    const a = posix.dirname(e.from), b = posix.dirname(e.to);
    if (a !== b) n.set(`${a}\0${b}`, (n.get(`${a}\0${b}`) ?? 0) + 1);
  }
  return [...n].map(([k, n]) => { const [from, to] = k.split("\0"); return { from, to, n }; }).sort((a, b) => b.n - a.n || cmp(a.from, b.from) || cmp(a.to, b.to));
}
