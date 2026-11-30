// Name collisions caught before a PR opens (gh#415, FLOOR-12 of #396): #210 declared RowDocument,
// which #203 had put on main 20 minutes earlier, and the build went red after it landed. The branch's
// new top-level names (declared at its head, not at its base, in the files it changes) are read
// against main's tip:
//   Go          any top-level name main has in the same package (directory and package name): it won't
//               compile, so the PR doesn't open (`breaks`)
//   TypeScript  an exported name main added since the branch's base, in another file: it compiles, but two
//               of them now, so it's said, and the PR opens
// Read from git objects only, never the work tree. Server only.
import { execFileSync } from "node:child_process";
import path from "node:path";

export type Decl = { name: string; kind: string; line: number; exported: boolean };
export type Clash = { name: string; kind: string; lang: "go" | "ts"; file: string; line: number; also: { file: string; line: number; pr: number | null }; breaks: boolean };

const TS = /\.(?:[mc]?ts|tsx)$/, GO = /\.go$/;
const isTs = (f: string) => TS.test(f) && !f.endsWith(".d.ts");
// Go names that may repeat in a package (init) or are never declarations anyone uses (_).
const GO_FREE = new Set(["init", "_"]);
// Names the frameworks read from each file of their own: every route or page exports them.
const TS_FREE = new Set(["default", "GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "metadata", "generateMetadata", "generateStaticParams", "generateViewport", "viewport", "dynamic", "dynamicParams", "revalidate", "runtime", "preferredRegion", "maxDuration", "fetchCache", "config", "middleware", "proxy", "register"]);

const TS_DECL = /^(export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(type|interface|class|function\*?|const|let|var|enum|namespace)\s+([A-Za-z_$][\w$]*)/;

/** A TypeScript file's top-level declarations: the lines that start at column 0. */
export function tsDecls(text: string): Decl[] {
  const out: Decl[] = [];
  text.split("\n").forEach((l, i) => {
    const m = TS_DECL.exec(l);
    if (m) out.push({ name: m[3], kind: m[2].replace("*", ""), line: i + 1, exported: !!m[1] });
  });
  return out;
}

/** A Go file's package and its top-level names: func (not methods), type, var and const, one at a time or in a ( … ) block. */
export function goDecls(text: string): { pkg: string | null; decls: Decl[] } {
  const out: Decl[] = [];
  let pkg: string | null = null, block: string | null = null;
  text.split("\n").forEach((l, i) => {
    const line = i + 1;
    if (block) {
      if (/^\)/.test(l)) { block = null; return; }
      const m = /^\t([A-Za-z_]\w*)(?:\s*,\s*([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*))?(?:\s|=|$)/.exec(l);
      if (m) for (const name of [m[1], ...(m[2]?.split(/\s*,\s*/) ?? [])]) out.push({ name, kind: block, line, exported: /^[A-Z]/.test(name) });
      return;
    }
    const p = /^package\s+(\w+)/.exec(l);
    if (p) { pkg = p[1]; return; }
    const g = /^(type|var|const)\s*\($/.exec(l.trimEnd());
    if (g) { block = g[1]; return; }
    const f = /^func\s+([A-Za-z_]\w*)\s*[[(]/.exec(l);
    if (f) { out.push({ name: f[1], kind: "func", line, exported: /^[A-Z]/.test(f[1]) }); return; }
    const d = /^(type|var|const)\s+([A-Za-z_]\w*)((?:\s*,\s*[A-Za-z_]\w*)*)/.exec(l);
    if (d) for (const name of [d[2], ...d[3].split(",").map((s) => s.trim()).filter(Boolean)]) out.push({ name, kind: d[1], line, exported: /^[A-Z]/.test(name) });
  });
  return { pkg, decls: out.filter((d) => !GO_FREE.has(d.name)) };
}

/** Names in `now` that `was` didn't have, by name. */
const added = (now: Decl[], was: Decl[]) => { const had = new Set(was.map((d) => d.name)); return now.filter((d) => !had.has(d.name)); };

/** The read the check needs, handed in so the rules run on any repo: file text at a commit, the files a range changes, a directory's files. */
export type ClashGit = {
  show: (sha: string, file: string) => string | null;
  changed: (from: string, to: string) => string[]; // added or modified files, from → to
  ls: (sha: string, dir: string) => string[]; // the files directly in a directory at a commit
  prOf: (base: string, main: string, file: string) => number | null; // the PR whose merge last changed the file on main since base
};

/**
 * The branch's new names that main already has: Go in the same package, TypeScript exported
 * names main added since the branch's base in another file. `base` is where the branch left main.
 */
export function clashesOf(g: ClashGit, base: string, head: string, main: string): Clash[] {
  const mine = g.changed(base, head).filter((f) => GO.test(f) || isTs(f));
  const out: Clash[] = [];
  // Go: what the branch declares new, per package; then each file of that package on main.
  const goNew = mine.filter((f) => GO.test(f)).flatMap((file) => {
    const now = g.show(head, file);
    if (now === null || /^\/\/go:build /m.test(now)) return []; // a file built only on some systems may repeat a name on purpose
    const h = goDecls(now), b = goDecls(g.show(base, file) ?? "");
    return added(h.decls, b.decls).map((d) => ({ ...d, file, pkg: h.pkg }));
  });
  const mainChanged = new Set(g.changed(base, main));
  for (const dir of [...new Set(goNew.map((d) => path.posix.dirname(d.file)))]) {
    const ours = goNew.filter((d) => path.posix.dirname(d.file) === dir);
    for (const file of g.ls(main, dir).filter((f) => GO.test(f))) {
      const text = g.show(main, file);
      if (text === null || /^\/\/go:build /m.test(text)) continue;
      const m = goDecls(text);
      // The branch's own file: only what main added to it since base is someone else's.
      const theirs = ours.some((d) => d.file === file) ? added(m.decls, goDecls(g.show(base, file) ?? "").decls) : m.decls;
      for (const d of ours) {
        const t = theirs.find((x) => x.name === d.name && m.pkg === d.pkg);
        if (t) out.push({ name: d.name, kind: d.kind, lang: "go", file: d.file, line: d.line, also: { file, line: t.line, pr: mainChanged.has(file) ? g.prOf(base, main, file) : null }, breaks: true });
      }
    }
  }
  // TypeScript: exported names both sides introduced while the branch was open.
  const tsNew = mine.filter(isTs).flatMap((file) => added(tsDecls(g.show(head, file) ?? ""), tsDecls(g.show(base, file) ?? "")).filter((d) => d.exported && !TS_FREE.has(d.name)).map((d) => ({ ...d, file })));
  if (tsNew.length) {
    for (const file of [...mainChanged].filter(isTs)) {
      const theirs = added(tsDecls(g.show(main, file) ?? ""), tsDecls(g.show(base, file) ?? "")).filter((d) => d.exported);
      for (const d of tsNew) {
        const t = theirs.find((x) => x.name === d.name);
        if (t && file !== d.file) out.push({ name: d.name, kind: d.kind, lang: "ts", file: d.file, line: d.line, also: { file, line: t.line, pr: g.prOf(base, main, file) }, breaks: false });
      }
    }
  }
  return out;
}

/** One line per collision: "RowDocument (Go type) at pkg/row.go:3 is already declared at pkg/doc.go:12 on main (#203), same package". */
export const clashLine = (c: Clash) =>
  `${c.name} (${c.lang === "go" ? "Go" : "TypeScript"} ${c.kind}) at ${c.file}:${c.line} is already ${c.lang === "go" ? "declared" : "exported"} at ${c.also.file}:${c.also.line} on main${c.also.pr ? ` (#${c.also.pr})` : ""}${c.lang === "go" ? ", same package: it won't compile" : ""}`;

/** What stops the PR (the names that won't compile), and what to do about it. */
export const clashRefusal = (cs: Clash[]) =>
  `the branch declares ${cs.length === 1 ? "a name" : `${cs.length} names`} main already has:\n${cs.map((c) => `- ${clashLine(c)}`).join("\n")}\nRename it, or reuse main's, before the PR opens (ops pr names shows the check).`;
/** The TypeScript ones, said beside the PR: "RowDocument (web/doc.ts, #203), Props (web/other.ts)". */
export const clashNote = (cs: Clash[]) => cs.map((c) => `${c.name} (${c.also.file}${c.also.pr ? `, #${c.also.pr}` : ""})`).join(", ");

// ── git ───────────────────────────────────────────────────────────────────────

const run = (repo: string, args: string[]) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", maxBuffer: 256 << 20, stdio: ["ignore", "pipe", "pipe"] });

/** The read on a real repo. */
export function clashGit(repo: string): ClashGit {
  return {
    show: (sha, file) => { try { return run(repo, ["show", `${sha}:${file}`]); } catch { return null; } },
    changed: (from, to) => run(repo, ["diff", "--name-only", "--diff-filter=AMR", from, to]).split("\n").filter(Boolean),
    ls: (sha, dir) => { try { return run(repo, ["ls-tree", "--name-only", sha, ...(dir === "." ? [] : [`${dir}/`])]).split("\n").filter(Boolean); } catch { return []; } },
    prOf: (base, main, file) => { try { const s = run(repo, ["log", "-1", "--format=%s", `${base}..${main}`, "--", file]); return Number(/\(#(\d+)\)\s*$/.exec(s.trim())?.[1] ?? /#(\d+)/.exec(s)?.[1]) || null; } catch { return null; } },
  };
}

/** The check on a checkout: `head` (HEAD) against `main` (origin/main), from where they part. */
export function nameClashes(repo: string, head = "HEAD", main = "origin/main"): Clash[] {
  const h = run(repo, ["rev-parse", head]).trim(), m = run(repo, ["rev-parse", main]).trim();
  const base = run(repo, ["merge-base", h, m]).trim();
  return clashesOf(clashGit(repo), base, h, m);
}
