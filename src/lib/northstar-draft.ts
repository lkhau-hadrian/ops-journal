// `ops northstar draft` (gh#381, C4-5 of gh#361): a first north star for any epic, drawn from its repo's
// import graph (imports.ts, gh#363) at a sha, for the PM to correct and propose. Read only: every file
// comes from git's objects, never the work tree. It goes to ~/.ops/drafts/<EPIC>/northstar.json, never
// to the north star: the PM fixes it and runs `ops northstar propose` for Lannon's word.
//
//   parts      the repo's top-level modules and folders in each code root (a go.mod's internal/* and
//              pkg/*, a package.json's src/*, else its first folders), the smallest merged into the one
//              it shares most imports with until there are at most 12; tests left out
//   links      the imports between parts, with their counts (file to file, as importCheck counts them)
//   outside    the outside clients the code imports or calls: Box, Okta, Bedrock, Postgres, Jira, …
//   C4         a container for each code root, with what it runs (cmd/*, a web app, a Dockerfile);
//              the context, the repo and its outside things; container links (gh#392): a web container's
//              HTTP or Connect client to the container whose routes it calls, imports from one container's
//              code into another's, and each container to the outside things its parts use
//
// drawDraft is pure (the tree comes in); readDraft reads it from git. Server only.
import { execFileSync } from "node:child_process";
import path from "node:path";
import ts from "typescript";
import type { C4Link, Container, Context } from "./blueprint.ts";
import { commitOf, goImports, importGraph, readBlobs, type Edge } from "./imports.ts";
import type { Part } from "./plan.ts";

type DraftPart = { id: string; label: string; kind: Part["kind"]; what: string; files: string[]; container: string };
type DraftLink = { from: string; to: string; imports: number };
type DraftOutside = { id: string; label: string; what: string; files: string[] };
type NorthStarDraft = {
  epic: string;
  dept?: string;
  repo: string;
  read_from: { commit: string; date: string };
  what: string;
  design: { parts: DraftPart[]; links: DraftLink[]; machines: [] };
  outside: DraftOutside[];
  containers: (Container & { deployables: string[] })[];
  container_links: C4Link[];
  context: Context;
  drafted: { by: string; at: string; ref: string; areas: number; merged: { part: string; from: string[] }[]; tests_left_out: number; todo: string[] };
};
/** What drawDraft reads: the sha's tree, the blobs it needs, and the import graph's edges. */
type Tree = { sha: string; date: string; paths: string[]; files: string[]; edges: Edge[]; blobs: Map<string, string> };

const MAX_PARTS = 12;
export const TODO = "TODO: say what it does";
const posix = path.posix;
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const SKIP = /(^|\/)(node_modules|vendor|testdata|\.next|dist)\//;
/** A test, never a part of the design: Go _test files, .test/.spec files, __tests__, e2e and test folders. */
const isTest = (f: string) => /(_test\.go|\.(test|spec)\.[cm]?[jt]sx?)$/.test(f) || /(^|\/)(__tests__|e2e|tests?)\//.test(f);
/** The folders whose children are the modules: Go's internal/ and pkg/, a package's src/, lib/, app/. */
const HOLDERS = new Set(["internal", "pkg", "src", "lib", "app", "apps", "packages"]);
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").replace(/^(?=[^a-z])/, "x") || "x";

/** The outside clients found in the code: an import of their client, or their host in a string. */
/** `verb` is its container link's word: "reads/writes Postgres", "calls Box". */
const OUTSIDE: { id: string; verb: string; label: string; what: string; imp?: RegExp; text?: RegExp }[] = [
  { id: "box", verb: "calls", label: "Box", what: "Box: the cloud file store the documents live in.", imp: /box-node-sdk|box-typescript-sdk|^github\.com\/box\//, text: /\b(api|upload|app|account)\.box\.com\b/ },
  { id: "okta", verb: "signs in with", label: "Okta", what: "Okta: who signs in.", imp: /^@okta\/|^github\.com\/okta\//, text: /\.okta(preview)?\.com\b|\bOKTA_[A-Z_]+\b/ },
  { id: "bedrock", verb: "asks", label: "AWS Bedrock", what: "AWS Bedrock: the hosted models it asks.", imp: /service\/bedrock|client-bedrock/, text: /bedrock-runtime\.[\w-]+\.amazonaws\.com/ },
  { id: "postgres", verb: "reads/writes", label: "Postgres", what: "Postgres: the database.", imp: /^github\.com\/(jackc\/pgx|lib\/pq)|^(pg|postgres|pg-promise)$/, text: /\bpostgres(ql)?:\/\// },
  { id: "redis", verb: "queues on", label: "Redis", what: "Redis: the queue and cache.", imp: /^github\.com\/(redis\/go-redis|go-redis\/redis|gomodule\/redigo)|^(ioredis|redis)$/, text: /\bredis:\/\// },
  { id: "jira", verb: "calls", label: "Jira", what: "Jira: the tickets.", imp: /go-jira|^jira\.js$|^jira-client$/, text: /\.atlassian\.net\b|\/rest\/api\/[23]\/|\/rest\/agile\// },
  { id: "sqs", verb: "sends to", label: "AWS SQS", what: "AWS SQS: the message queue.", imp: /service\/sqs$|client-sqs/ },
  { id: "s3", verb: "stores in", label: "AWS S3", what: "AWS S3: the object store.", imp: /service\/s3$|client-s3/ },
  { id: "anthropic", verb: "asks", label: "Anthropic", what: "Anthropic: the Claude models.", imp: /anthropic/, text: /\bapi\.anthropic\.com\b/ },
  { id: "openai", verb: "asks", label: "OpenAI", what: "OpenAI: the models it asks.", imp: /^openai$|openai-go/, text: /\bapi\.openai\.com\b/ },
  { id: "slack", verb: "posts to", label: "Slack", what: "Slack: where it posts.", imp: /slack-go|^@slack\//, text: /\bhooks\.slack\.com\b/ },
  { id: "snowflake", verb: "reads", label: "Snowflake", what: "Snowflake: the warehouse it reads.", imp: /snowflake/, text: /\.snowflakecomputing\.com\b/ },
  { id: "msgraph", verb: "calls", label: "Microsoft Graph", what: "Microsoft Graph: mail, Teams and files.", imp: /microsoft-graph|msgraph-sdk/, text: /\bgraph\.microsoft\.com\b/ },
  { id: "github", verb: "calls", label: "GitHub", what: "GitHub: the code and its PRs.", imp: /^@octokit\/|google\/go-github/, text: /\bapi\.github\.com\b/ },
];

// ---- reading the words ---------------------------------------------------------------------------

/** The first sentence of a text, markdown taken out, at most 200 characters. */
function firstSentence(text: string): string | null {
  const t = text.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`]+/g, "").replace(/\s+/g, " ").trim();
  if (!t) return null;
  const m = t.match(/^(.+?[.!?])(\s|$)/), s = (m ? m[1] : t).trim();
  return s.length > 200 ? `${s.slice(0, 199).trimEnd()}…` : s;
}

/** A README's first plain paragraph: past headings, badges, tables, code, comments and front matter. */
export function readmeSentence(md: string): string | null {
  const body = md.replace(/^---\n[\s\S]*?\n---\n/, "").replace(/<!--[\s\S]*?-->/g, "").replace(/```[\s\S]*?```/g, "");
  for (const para of body.split(/\n\s*\n/)) {
    const lines = para.split("\n").filter((l) => l.trim() && !/^\s*(#|>|\||!\[|\[!\[|<|[-*+]\s|\d+\.\s|={3,}|-{3,})/.test(l));
    const s = lines.length ? firstSentence(lines.join(" ")) : null;
    if (s && /[a-z]/i.test(s) && s.split(" ").length >= 3) return s;
  }
  return null;
}

/** A Go package's doc comment ("// Package box contains …") as a sentence: "box contains …". */
export function goPackageSentence(text: string): string | null {
  const m = text.match(/((?:^\/\/[^\n]*\n)+)package\s+\w+/m) ?? text.match(/\/\*([\s\S]*?)\*\/\s*package\s+\w+/);
  if (!m) return null;
  const doc = m[1].split("\n").map((l) => l.replace(/^\s*\/\/\s?/, "")).filter((l) => !/^(go:build|\+build)/.test(l)).join(" ");
  return /^\s*Package\s+\S+\s+\S/.test(doc) ? firstSentence(doc.replace(/^\s*Package\s+/, "")) : null;
}

/** A TS file's opening comment as a sentence. */
function tsHeadSentence(text: string): string | null {
  const m = text.match(/^\s*(\/\*\*?([\s\S]*?)\*\/|((?:\s*\/\/[^\n]*\n)+))/);
  if (!m) return null;
  const s = firstSentence((m[2] ?? m[3]).split("\n").map((l) => l.replace(/^\s*(\/\/|\*)\s?/, "")).join(" "));
  return s && s.split(" ").length >= 3 ? s : null;
}

/** Code with its comments out (a // after a colon is a URL, kept), for finding hosts. */
const uncommented = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:\\"'`\w])\/\/[^\n]*/g, "$1");

/** The bare specifiers a file imports: packages, not the repo's own files. */
function packagesOf(f: string, text: string, modules: string[]): string[] {
  if (f.endsWith(".go")) return goImports(text).filter((i) => !modules.some((m) => i === m || i.startsWith(m + "/")));
  return ts.preProcessFile(text, true, false).importedFiles.map((x) => x.fileName).filter((s) => !/^(\.|\/|@\/|~\/|#)/.test(s));
}

// ---- the draft -------------------------------------------------------------------------------------

type Group = { key: string; root: string; areas: string[]; files: string[] };

/** The first north star drawn from a repo's tree: parts, links, outside things and its C4 levels. */
function drawDraft(t: Tree, o: { epic: string; dept?: string; repo: string; name?: string; ref: string; at: string; max?: number }): NorthStarDraft {
  const max = o.max ?? MAX_PARTS, name = o.name || posix.basename(o.repo.replace(/\/+$/, "")) || "repo";
  const manifests = t.paths.filter((f) => /(^|\/)(go\.mod|package\.json)$/.test(f) && !SKIP.test(f));
  const roots = [...new Set([".", ...manifests.map((f) => posix.dirname(f))])].sort((a, b) => b.length - a.length || cmp(a, b));
  const rootOf = (f: string) => roots.find((r) => r !== "." && f.startsWith(r + "/")) ?? ".";
  const rel = (r: string, f: string) => (r === "." ? f : f.slice(r.length + 1));
  const join = (r: string, ...s: string[]) => (r === "." ? posix.join(...s) : posix.join(r, ...s));

  /** A file's area: <root>/internal/<x>, <root>/src/<x>, <root>/<first folder>, or the root itself. */
  const areaOf = (f: string) => {
    const r = rootOf(f), s = rel(r, f).split("/");
    if (s.length >= 3 && HOLDERS.has(s[0])) return join(r, s[0], s[1]);
    if (s.length >= 2) return join(r, s[0]);
    return r;
  };
  const code = t.files.filter((f) => !isTest(f)), tests = t.files.length - code.length;
  const area = new Map<string, string>(code.map((f) => [f, areaOf(f)]));

  // Imports between areas, tests left out.
  const w = new Map<string, number>();
  for (const e of t.edges) {
    const a = area.get(e.from), b = area.get(e.to);
    if (a && b && a !== b) w.set(`${a}\0${b}`, (w.get(`${a}\0${b}`) ?? 0) + 1);
  }

  // One group an area, then the smallest merged into the one it shares most imports with, in its own root first.
  const groups = new Map<string, Group>();
  for (const [f, a] of [...area].sort((x, y) => cmp(x[0], y[0]))) {
    const g = groups.get(a) ?? { key: a, root: rootOf(f), areas: [a], files: [] };
    g.files.push(f);
    groups.set(a, g);
  }
  const areaCount = groups.size;
  const between = (x: Group, y: Group) => {
    let n = 0;
    for (const a of x.areas) for (const b of y.areas) n += (w.get(`${a}\0${b}`) ?? 0) + (w.get(`${b}\0${a}`) ?? 0);
    return n;
  };
  const shared = (a: string, b: string) => { const x = a.split("/"), y = b.split("/"); let i = 0; while (i < x.length && i < y.length && x[i] === y[i]) i++; return i; };
  const bySize = (x: Group, y: Group) => x.files.length - y.files.length || cmp(x.key, y.key);
  while (groups.size > max) {
    const all = [...groups.values()], inRoot = (g: Group) => all.filter((x) => x !== g && x.root === g.root);
    const a = all.filter((g) => inRoot(g).length).sort(bySize)[0] ?? all.sort(bySize)[0];
    const pool = inRoot(a).length ? inRoot(a) : all.filter((x) => x !== a);
    const b = pool.map((g) => ({ g, n: between(a, g), d: shared(a.key, g.key) })).sort((x, y) => y.n - x.n || y.d - x.d || bySize(x.g, y.g))[0].g;
    const big = bySize(a, b) > 0 ? a : b, small = big === a ? b : a;
    big.areas.push(...small.areas);
    big.files.push(...small.files);
    big.files.sort(cmp);
    groups.delete(small.key);
  }

  // Words: a README in the area, else its Go package comment, else its index file's opening comment.
  const blob = (f: string) => t.blobs.get(f);
  const whatOf = (a: string): string | null => {
    const readme = t.paths.find((f) => posix.dirname(f) === a && /^readme\.md$/i.test(posix.basename(f)));
    const r = readme && blob(readme) ? readmeSentence(blob(readme)!) : null;
    if (r) return r;
    const own = code.filter((f) => posix.dirname(f) === a);
    const goFiles = own.filter((f) => f.endsWith(".go")).sort((x, y) => Number(posix.basename(y) === "doc.go") - Number(posix.basename(x) === "doc.go") || cmp(x, y));
    for (const f of goFiles) { const s = goPackageSentence(blob(f) ?? ""); if (s) return s; }
    const index = own.find((f) => /\/index\.[cm]?[jt]sx?$/.test(f));
    return index ? tsHeadSentence(blob(index) ?? "") : null;
  };
  const web = new Set(roots.filter((r) => {
    try { const p = JSON.parse(blob(join(r, "package.json")) ?? ""); const deps = { ...p.dependencies, ...p.devDependencies }; return ["react", "vue", "svelte", "next", "vite", "@angular/core"].some((d) => d in deps); } catch { return false; }
  }));
  const kindOf = (a: string, root: string, files: string[]): Part["kind"] => {
    const b = posix.basename(a);
    if (/^(cmd|bin|scripts|tools)$/.test(b)) return "cli";
    if (/^(api|server|routes?|handlers?|http|rpc)$/.test(b)) return "route";
    if (/^(store|db|database|repo|repository|storage|migrations?|sql)$/.test(b)) return "store";
    return web.has(root) && files.some((f) => /\.[jt]sx$/.test(f)) ? "ui" : "module";
  };
  /** An area's name: its folder's, or for a code root's own files (and a src/'s), the root's. */
  const nameOfArea = (a: string) => { const r = roots.includes(a) || (HOLDERS.has(posix.basename(a)) && roots.includes(posix.dirname(a))) ? (roots.includes(a) ? a : posix.dirname(a)) : a; return r === "." ? name : posix.basename(r); };

  // Ids: parts first, then outside things, then containers and the system; a clash takes its folder's name or a suffix.
  const used = new Set<string>();
  const claim = (want: string[], suffix: string) => {
    for (const w of want.map(slug)) if (!used.has(w)) { used.add(w); return w; }
    let id = `${slug(want[0])}-${suffix}`, n = 2;
    while (used.has(id)) id = `${slug(want[0])}-${suffix}-${n++}`;
    used.add(id);
    return id;
  };
  const ordered = [...groups.values()].sort((x, y) => y.files.length - x.files.length || cmp(x.key, y.key));
  const partOf = new Map<string, string>();
  const rootContainer = new Map<string, string>();
  const parts: DraftPart[] = [], merged: NorthStarDraft["drafted"]["merged"] = [];
  const draftsOf = ordered.map((g) => {
    const areas = [...g.areas].sort((x, y) => code.filter((f) => area.get(f) === y).length - code.filter((f) => area.get(f) === x).length || cmp(x, y));
    const lead = areas[0], names = [...new Set(areas.map(nameOfArea))];
    const id = claim([nameOfArea(lead), lead.replace(/\//g, "-")], "part");
    for (const a of g.areas) partOf.set(a, id);
    if (areas.length > 1) merged.push({ part: id, from: areas });
    return { g, id, lead, label: names.length > 3 ? `${names.slice(0, 3).join(" + ")} + ${names.length - 3} more` : names.join(" + "), what: whatOf(lead) ?? TODO };
  });

  // Outside things: each non-test file's package imports and hosts.
  const modules = manifests.filter((f) => f.endsWith("go.mod")).flatMap((f) => { const m = blob(f)?.match(/^\s*module\s+"?([^\s"]+)"?/m); return m ? [m[1]] : []; });
  const usedBy = new Map<string, string[]>();
  for (const f of code) {
    const text = blob(f);
    if (!text) continue;
    const pk = packagesOf(f, text, modules), plain = OUTSIDE.some((x) => x.text) ? uncommented(text) : "";
    for (const x of OUTSIDE) if ((x.imp && pk.some((p) => x.imp!.test(p))) || (x.text && x.text.test(plain))) usedBy.set(x.id, [...(usedBy.get(x.id) ?? []), f]);
  }
  const outside: (DraftOutside & { verb: string })[] = OUTSIDE.filter((x) => usedBy.has(x.id)).map((x) => ({ id: claim([x.id], "service"), verb: x.verb, label: x.label, what: x.what, files: usedBy.get(x.id)! }));

  // C4 level 2: a container for each code root that holds a part, with what it runs.
  const dockerfiles = t.paths.filter((f) => /(^|\/)Dockerfile[^/]*$/.test(f) && !SKIP.test(f));
  const containers: NorthStarDraft["containers"] = [...new Set(ordered.map((g) => g.root))].sort(cmp).map((r) => {
    const goCmds = [...new Set(t.files.filter((f) => f.endsWith(".go") && !isTest(f) && rootOf(f) === r && /^cmd\/[^/]+\/[^/]+\.go$/.test(rel(r, f))).map((f) => posix.dirname(rel(r, f))))].sort(cmp);
    const goMain = code.includes(join(r, "main.go")) ? ["main.go"] : [];
    let pkg: { scripts?: Record<string, string>; bin?: unknown } = {};
    try { pkg = JSON.parse(blob(join(r, "package.json")) ?? "{}"); } catch { /* not a package */ }
    const app = web.has(r) ? [`web app${pkg.scripts?.build ? " (npm run build)" : pkg.scripts?.dev ? " (npm run dev)" : ""}`] : pkg.scripts?.start ? ["npm start"] : pkg.bin ? ["its bin"] : [];
    const docker = dockerfiles.filter((d) => (r !== "." && d.startsWith(r + "/")) || (posix.dirname(d) === "." && (r === "." || (blob(d) ?? "").includes(`${r}/`))));
    const deployables = [...goCmds, ...goMain, ...app, ...docker];
    const isGo = manifests.includes(join(r, "go.mod")), label = r === "." ? name : r;
    const readme = t.paths.find((f) => posix.dirname(f) === r && /^readme\.md$/i.test(posix.basename(f)));
    const what = (readme && readmeSentence(blob(readme) ?? "")) || TODO;
    const line = [isGo ? (goCmds.length ? `Go · ${goCmds.length} program${goCmds.length === 1 ? "" : "s"}` : "Go") : web.has(r) ? "web app" : "code", docker.length ? docker.join(", ") : ""].filter(Boolean).join(" · ");
    const id = claim([label === name ? `${name}-app` : label.replace(/\//g, "-"), `${label.replace(/\//g, "-")}-app`], "app");
    rootContainer.set(r, id);
    return { id, label, line, what, runs: deployables.length ? deployables.join(", ") : "nothing found that runs on its own: TODO, or fold it into the container that imports it", deployables };
  });
  for (const d of draftsOf) parts.push({ id: d.id, label: d.label, kind: kindOf(d.lead, d.g.root, d.g.files), what: d.what, files: d.g.files, container: rootContainer.get(d.g.root)! });

  // Links: the imports between parts, most first; and each part's use of an outside thing, by its files.
  const ln = new Map<string, number>();
  for (const [k, n] of w) { const [a, b] = k.split("\0"), x = partOf.get(a)!, y = partOf.get(b)!; if (x !== y) ln.set(`${x}\0${y}`, (ln.get(`${x}\0${y}`) ?? 0) + n); }
  for (const x of outside) for (const f of x.files) { const k = `${partOf.get(area.get(f)!)}\0${x.id}`; ln.set(k, (ln.get(k) ?? 0) + 1); }
  const links = [...ln].map(([k, n]) => { const [from, to] = k.split("\0"); return { from, to, imports: n }; }).sort((a, b) => b.imports - a.imports || cmp(a.from, b.from) || cmp(a.to, b.to));

  // C4 level 2's links (gh#392), one a pair, the first reason found naming it: calls, then imports, then the outside things.
  const container_links: C4Link[] = [], homeOf = (f: string) => rootContainer.get(rootOf(f));
  const link2 = (from: string | undefined, to: string | undefined, label: string, why: string, via: string[]) => {
    if (from && to && from !== to && !container_links.some((l) => l.from === from && l.to === to)) container_links.push({ from, to, label, why, via: [...new Set(via)].sort(cmp).slice(0, 6) });
  };
  for (const c of callsOf(t, code, web, rootOf, homeOf)) link2(c.from, c.to, "calls", `its client calls ${c.to}'s routes: ${c.paths.slice(0, 3).join(", ")}${c.paths.length > 3 ? ", …" : ""}`, c.via);
  const across = new Map<string, string[]>();
  for (const e of t.edges) { const a = homeOf(e.from), b = homeOf(e.to); if (area.has(e.from) && area.has(e.to) && a !== b) across.set(`${a}\0${b}`, [...(across.get(`${a}\0${b}`) ?? []), e.from]); }
  for (const [k, v] of [...across].sort((x, y) => y[1].length - x[1].length || cmp(x[0], y[0]))) { const [a, b] = k.split("\0"); link2(a, b, "imports", `${v.length} import${v.length === 1 ? "" : "s"} of its code`, v); }
  for (const x of outside) for (const c of [...new Set(x.files.map(homeOf))].sort()) { const v = x.files.filter((f) => homeOf(f) === c); link2(c, x.id, `${x.verb} ${x.label}`, `${v.length} file${v.length === 1 ? " uses" : "s use"} it`, v); }

  // C4 level 1: the repo, the people (the PM's to name) and its outside things.
  const readme = t.paths.find((f) => /^readme\.md$/i.test(f)), sys = (readme && readmeSentence(blob(readme) ?? "")) || TODO;
  const systemId = claim([name], "system");
  const context: Context = {
    system: { id: systemId, label: name, line: sys, what: sys },
    people: [],
    systems: outside.map((x) => ({ id: x.id, label: x.label, line: x.what, what: x.what })),
    links: outside.map((x): C4Link => ({ from: systemId, to: x.id, label: "uses", why: `${x.files.length} file${x.files.length === 1 ? "" : "s"} call it`, via: x.files.slice(0, 6) })),
  };
  const todo = parts.filter((p) => p.what === TODO).map((p) => p.id);
  return {
    epic: o.epic, ...(o.dept ? { dept: o.dept } : {}), repo: o.repo, read_from: { commit: t.sha, date: t.date },
    what: `the first north star, drawn from ${name}'s imports at ${t.sha.slice(0, 7)}: ${parts.length} parts, ${links.length} links, ${outside.length} outside things`,
    design: { parts, links, machines: [] }, outside: outside.map((x) => ({ id: x.id, label: x.label, what: x.what, files: x.files })), containers, container_links, context,
    drafted: { by: "ops northstar draft", at: o.at, ref: o.ref, areas: areaCount, merged, tests_left_out: tests, todo },
  };
}

/** A route a container serves: a mux's Handle("GET /api/x"), an app.get('/x'), or a Connect procedure, as its path's segments up to a parameter. */
const ROUTE = /\.(?:Handle|HandleFunc|handle|get|post|put|patch|delete|route)\(\s*["'`](?:(?:GET|POST|PUT|PATCH|DELETE|HEAD) )?(\/[^"'`\s]*)["'`]|["'`](?:GET|POST|PUT|PATCH|DELETE|HEAD) (\/[^"'`\s]*)["'`]|Procedure\s*=\s*"(\/[\w.]+\/\w+)"/g;
/** A web client: a file that fetches, or makes an axios or Connect client. */
const CLIENT = /\bfetch\(|\baxios\b|\bcreate(?:Promise)?Client\(|\bcreateConnectTransport\(|\bnew (?:XMLHttpRequest|EventSource)\(/;
const segs = (p: string) => { const s = p.split("/").filter(Boolean), i = s.findIndex((x) => /[{:*]/.test(x)); return i < 0 ? s : s.slice(0, i); };

/**
 * Each web container's calls to another container: the paths its client files name ('/api/x', '/legal.v1.NDAService')
 * against the routes the others serve, a path going to the container whose route shares the most of it.
 */
function callsOf(t: Tree, code: string[], web: Set<string>, rootOf: (f: string) => string, homeOf: (f: string) => string | undefined) {
  const routes: { c: string; s: string[] }[] = [];
  for (const f of code) for (const m of (t.blobs.get(f) ?? "").matchAll(ROUTE)) { const s = segs(m[1] ?? m[2] ?? m[3]); if (s.length) routes.push({ c: homeOf(f)!, s }); }
  const out = new Map<string, { from: string; to: string; paths: string[]; via: string[] }>();
  for (const f of code.filter((x) => web.has(rootOf(x)))) {
    const text = uncommented(t.blobs.get(f) ?? ""), from = homeOf(f)!;
    if (!CLIENT.test(text)) continue;
    for (const m of text.matchAll(/["'`](\/[A-Za-z][\w.\-/]*)/g)) {
      const p = segs(m[1]), best = new Map<string, number>();
      for (const r of routes) {
        if (r.c === from) continue;
        let i = 0; while (i < p.length && i < r.s.length && p[i] === r.s[i]) i++;
        if (i && i === Math.min(p.length, r.s.length)) best.set(r.c, Math.max(best.get(r.c) ?? 0, i));
      }
      const top = Math.max(0, ...best.values());
      for (const [to, n] of best) if (n === top) {
        const k = `${from}\0${to}`, c = out.get(k) ?? { from, to, paths: [], via: [] };
        if (!c.paths.includes(`/${p.join("/")}`)) c.paths.push(`/${p.join("/")}`);
        if (!c.via.includes(f)) c.via.push(f);
        out.set(k, c);
      }
    }
  }
  return [...out.values()].sort((a, b) => b.via.length - a.via.length || cmp(a.from + a.to, b.from + b.to)).map((c) => ({ ...c, paths: c.paths.sort(cmp) }));
}

/** The ref a draft reads when none is given: the default branch as last fetched, else main, else HEAD. Never fetches. */
function defaultRef(repo: string): string {
  for (const r of ["origin/HEAD", "origin/main", "main", "origin/master", "master"]) {
    try { commitOf(repo, r); return r; } catch { /* not this one */ }
  }
  return "HEAD";
}

/** Reads the repo at the ref (git objects only: rev-parse, ls-tree, cat-file) and draws its draft; the import cache is read, never written. */
export function readDraft(repo: string, o: { epic: string; dept?: string; ref?: string; at?: string; max?: number }): NorthStarDraft {
  const ref = o.ref ?? defaultRef(repo), g = importGraph(repo, ref, { write: false }); // the draft is its only write
  const git = (args: string[]) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", maxBuffer: 1 << 30 });
  const paths = git(["ls-tree", "-r", "--name-only", "-z", g.sha]).split("\0").filter(Boolean), src = new Set(g.files);
  const want = paths.filter((f) => !SKIP.test(f) && (/(^|\/)(go\.mod|package\.json|readme\.md|Dockerfile[^/]*)$/i.test(f) || (src.has(f) && !isTest(f))));
  const date = git(["show", "-s", "--format=%cs", g.sha]).trim();
  let name = "";
  try { name = git(["config", "--get", "remote.origin.url"]).trim().replace(/\.git$/, "").split(/[/:]/).pop() ?? ""; } catch { /* no origin: the folder's name */ }
  return drawDraft({ sha: g.sha, date, paths, files: g.files, edges: g.edges, blobs: readBlobs(repo, g.sha, want) }, { epic: o.epic, dept: o.dept, repo: path.resolve(repo), name, ref, at: o.at ?? new Date().toISOString(), max: o.max });
}
