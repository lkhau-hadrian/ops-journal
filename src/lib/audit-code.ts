// The trim audit's inventory (gh#402), read from the code at a commit: every v1 and v2 page, the views a page
// switches between (tabs), every client component (panels), every API route, every poll a component runs and every
// heartbeat job. For each: its files and lines, the lines only it reaches (what a cut would remove), who links to it
// or renders it or calls it, whether the nav does, and its last change. The import graph is imports.ts's; nothing
// here runs the app. Server only.
import { execFileSync } from "node:child_process";
import path from "node:path";
import ts from "typescript";
import { importGraph, readBlobs } from "./imports.ts";
import { routeMatcher } from "./usage.ts";

export type Kind = "page" | "tab" | "panel" | "api" | "poll" | "job";
export type App = "v1" | "v2" | "heartbeat";
export type Item = {
  id: string; kind: Kind; app: App; name: string;
  /** A page's, tab's or API route's pattern; a tab's is its page's with the query that opens it. */
  route?: string; methods?: string[];
  /** The file it is, and every file it reaches. */
  entry: string; files: number; lines: number;
  /** The files and lines only it reaches: gone with it; the packages only those files import. */
  own: string[]; ownLines: number; ownPkgs: string[];
  /** Who reaches it: the files that link to a page or tab, render a panel, call a route, run a poll; "heartbeat" for a job. */
  from: string[]; nav: boolean;
  /** The last commit date (YYYY-MM-DD) of its own files, else of its entry. */
  changed: string;
  /** A poll: its interval as written, its steady (slowest) and fastest ms, the routes it calls (a page's own path for a router refresh). */
  every?: string; everyMs?: number; fastMs?: number; calls?: string[];
  /** A job: what it does, and whether its code reaches the model (claude -p). */
  what?: string; model?: boolean;
  /** A panel: the pages whose code reaches it. A tab: the component it shows. */
  pages?: string[]; shows?: string;
};
export type Code = { sha: string; items: Item[]; files: number; lines: number };

const APPS = { v1: "src/app", v2: "v2/src/app" } as const;
const ROOT_FILE = /(?:^|\/)(page|layout|route|loading|error|not-found|global-error|template|default)\.tsx?$/;
const NAV = new Set(["v2/src/components/nav.tsx", "src/components/sidebar.tsx"]);
const isTest = (f: string) => /(^|\/)(__tests__|e2e)\//.test(f) || /\.test\.tsx?$/.test(f);
const git = (repo: string, args: string[]) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", maxBuffer: 1 << 30, stdio: ["ignore", "pipe", "pipe"] });

/** The heartbeat's jobs (src/cli/heartbeat.ts tick()), each by the modules it calls. Every lib module the heartbeat
 *  imports is some job's (audit.test.ts checks it), so a new job can't be missed. */
export const JOBS: { id: string; what: string; mods: string[]; every?: string; calls?: string[] }[] = [
  { id: "pull", what: "New GitHub issues assigned to Lannon become tickets", mods: ["ingest.ts"] },
  { id: "expire", what: "Quiet, vanished or idle-closed segments are retired or reopened", mods: ["segment.ts", "bind.ts"] },
  { id: "unsent", what: "Text left unsent in an agent window becomes an inbox line; past two minutes in a seat's box, its task lead is told once", mods: ["unsent.ts", "windows.ts", "inbox.ts"] },
  { id: "choice", what: "A choice menu a seat is stopped at in its own window becomes a Needs you row with its options", mods: ["choice.ts", "windows.ts"] },
  { id: "permissions", what: "A seat stopped on a permission prompt becomes one Needs you row naming the command", mods: ["permission.ts", "windows.ts"] },
  { id: "undelivered", what: "Receipts for messages that arrived after all", mods: ["undelivered.ts"] },
  { id: "windows", what: "Each agent window wears its seat's name", mods: ["windows.ts"] },
  { id: "crew", what: "Each working agent reports a line, and its manager hears it", mods: ["crew-beat.ts"] },
  { id: "boards", what: "Each department's board read from :3010 and cached for ops", mods: ["board-cache.ts"], calls: ["/api/pm/[...path]"] },
  { id: "chain", what: "Managers, directors and the VP asked for and rolled into reports; a roll-up names the tickets built outside the floor", mods: ["chain-beat.ts", "chain.ts", "peers.ts", "branches.ts", "outside-read.ts"], calls: ["/api/prs"] },
  { id: "pm-tells", what: "A PM seat that sends Agent-tool builders or writes code itself is flagged to its director, once a day (gh#399)", mods: ["pm-tell.ts", "inbox.ts"] },
  { id: "requests", what: "Lannon's requests walk down the chain and back up", mods: ["requests.ts", "chain.ts"] },
  { id: "docs-facts", what: "Running docs keep Jira's facts from the boards", mods: ["docs.ts"] },
  { id: "roadmap-keep", what: "Each epic keeps its done tickets past the board's 90 days", mods: ["roadmap-store.ts"] },
  { id: "floor", what: "Each epic Lannon kicked off is run again on his kept word: the next ticket starts when one merges", mods: ["kickoff-epic.ts", "hot-parts.ts"] },
  { id: "coderabbit", what: "Each repo's CodeRabbit checklist is relearned after a merge (gh reads only)", mods: ["coderabbit.ts"] },
  { id: "defects", what: "Each stop for Lannon that isn't a real decision (a permission prompt, a 'say go' menu, a wake, a seat's refused ops command) is logged once to defects.jsonl and filed on one GitHub issue per root (gh#461)", mods: ["defects.ts"] },
  { id: "merges", what: "After any merge on a project repo, whoever merged: Build & Push, staging and prod pods on its digest (read only), a prepared Done on Needs you, the PM's report line; a failed check is a flag", mods: ["merge-watch.ts"] },
  { id: "writeups", what: "Every living write-up refreshes from the boards and the PR list", mods: ["writeup-beat.ts"], calls: ["/api/prs"] },
  { id: "blueprint-news", what: "git fetch of main; the MC director hears when the blueprint is behind", mods: ["blueprint-read.ts", "inbox.ts"] },
  { id: "thursday-tags", what: "After Thursday's triage, each write-up's version is tagged", mods: ["docs.ts"] },
  { id: "docs-snapshot", what: "A daily copy of the docs folder, the newest 14 kept", mods: ["docs.ts"] },
  { id: "revive", what: "Seats that can't reach the model, or never answered, get a carry-on", mods: ["revive-beat.ts", "revive.ts", "surface.ts"], every: "each beat, and a look every 60 s for a sleep" },
  { id: "doorbells", what: "Each seat with unread inbox files hears its doorbell", mods: ["inbox.ts", "surface.ts"] },
  { id: "journal", what: "Each running session's transcript and git harvested; one journal entry from claude -p", mods: ["store.ts", "harvest.ts", "changes.ts", "repo.ts", "claude.ts", "summarize.ts", "marks.ts", "attachments.ts"] },
];

/** The tabs: views a page switches between. URL ones are opened and measured; in-page ones are a click away and
 *  shown by their code only. audit.test.ts checks every ?tab=/?view= link and role="tab" file is here. */
export const TABS: { page: string; app: App; q?: string; name: string; shows: string }[] = [
  { app: "v2", page: "/t/[dept]/[key]", q: "?tab=loop", name: "Ticket · Workspace (the build loop)", shows: "v2/src/components/loop-workspace.tsx" },
  { app: "v2", page: "/t/[dept]/[key]", q: "?tab=map", name: "Ticket · Stage map", shows: "v2/src/components/live-map.tsx" },
  { app: "v2", page: "/t/[dept]/[key]", q: "?tab=writeup", name: "Ticket · Write-up", shows: "v2/src/components/writeup-pane.tsx" },
  { app: "v2", page: "/t/[dept]/[key]", q: "?view=kickoff", name: "Ticket · Kick off (the Workshop)", shows: "v2/src/components/workshop.tsx" },
  { app: "v2", page: "/t/[dept]/[key]", q: "?view=stages", name: "Planned ticket · Jira's stages", shows: "v2/src/components/live-map.tsx" },
  { app: "v2", page: "/t/[dept]/[key]", q: "?tab=plan", name: "Ticket · Plan (from an inbox link)", shows: "v2/src/components/workshop.tsx" },
  { app: "v2", page: "/t/[dept]/[key]", name: "Workshop · Steps / Plan / Picked (in-page)", shows: "v2/src/components/workshop.tsx" },
  { app: "v2", page: "/", name: "Gantt · Timeline / Board (in-page)", shows: "src/components/pm/tracker.tsx" },
  { app: "v2", page: "/", name: "Gantt side panel · ticket sections (in-page)", shows: "src/components/pm/tracker.tsx" },
  { app: "v2", page: "/flow", name: "Flow map · Gantt tab departments (in-page)", shows: "v2/src/components/gantt-tab.tsx" },
  { app: "v2", page: "/chain/[[...path]]", q: "?view=seen-as", name: "Reports · Seen as (the page that level's agent reads)", shows: "v2/src/components/chain-page.tsx" },
  { app: "v1", page: "/project/[id]", q: "?tab=gantt", name: "Project · Gantt", shows: "src/components/project-view.tsx" },
];

/** The pattern of an app file: /a/[b] for src/app/a/[b]/page.tsx, (groups) dropped. */
export function patternOf(file: string, dir: string): string {
  const rel = file.slice(dir.length).replace(/\/(page|route)\.tsx?$/, "").split("/").filter((s) => s && !/^\(.+\)$/.test(s)).join("/");
  return `/${rel}`;
}

/** A link written in code as a path: ${…} parts as one segment each, the query and hash dropped. */
const asPath = (lit: string) => lit.replace(/(\/?)\$\{[^}]*\}/g, (_, sl: string) => (sl ? "/x" : "")).split(/[?#]/)[0].replace(/\/+$/, "") || "/";

/** Whether a literal sits where a link goes: an href, a router push or a redirect, through a ternary or a helper named for hrefs. */
function linkish(n: ts.Node): boolean {
  for (let p = n.parent, i = 0; p && i < 5; p = p.parent, i++) {
    if (ts.isJsxAttribute(p)) return p.name.getText() === "href";
    if (ts.isPropertyAssignment(p)) return /href/i.test(p.name.getText());
    if (ts.isCallExpression(p)) { const c = p.expression; const name = ts.isIdentifier(c) ? c.text : ts.isPropertyAccessExpression(c) ? c.name.text : ""; return /^(push|replace|redirect|prefetch)$/.test(name); }
    if (ts.isVariableDeclaration(p)) return /href/i.test(p.name.getText());
    if (!(ts.isConditionalExpression(p) || ts.isParenthesizedExpression(p) || ts.isBinaryExpression(p) || ts.isJsxExpression(p) || ts.isArrowFunction(p))) return false;
  }
  return false;
}

/** The literals in a file that read as app paths ("/flow", `/t/${d}/${k}`) and as API paths (any "/api/…", a host
 *  allowed before it): string and template literals only, never comments. */
export function pathLiterals(text: string): { pages: string[]; apis: { p: string; port?: number }[] } {
  const pages: string[] = [], apis: { p: string; port?: number }[] = [];
  const src = ts.createSourceFile("x.tsx", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const visit = (n: ts.Node) => {
    let raw: string | null = null;
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) raw = n.text;
    else if (ts.isTemplateExpression(n)) raw = n.head.text + n.templateSpans.map((s) => "${x}" + s.literal.text).join("");
    if (raw !== null) {
      const api = raw.match(/^(?:https?:\/\/(?:localhost|127\.0\.0\.1):(\d+))?(\/api\/[^\s"'`]*)/);
      if (api) apis.push({ p: asPath(api[2]), ...(api[1] ? { port: Number(api[1]) } : {}) });
      else if (/^\/(?:[a-z[$])/.test(raw) && !/^\/_next/.test(raw)) pages.push(asPath(raw));
      else if (raw === "/" && linkish(n)) pages.push("/");
      // `${base}?tab=x` and similar: a tab link with its page left as a variable.
      const q = raw.match(/[?&](tab|view)=([a-z-]+)/);
      if (q) pages.push(`?${q[1]}=${q[2]}`);
      return;
    }
    ts.forEachChild(n, visit);
  };
  visit(src);
  return { pages, apis };
}

/** An API route file's methods: its exported GET, POST, … functions or consts. */
const methodsOf = (text: string) => [...new Set([...text.matchAll(/export\s+(?:async\s+)?(?:function|const)\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g)].map((m) => m[1]))];

/** Every poll in a client file: a setInterval whose callback reads something (not a clock or a scroll), a setTimeout
 *  that reschedules its own function, and an EventSource. Its interval as written and the fastest number in it. */
export function pollsIn(text: string): { line: number; every: string; ms: number; fast: number; calls: string[]; refresh: boolean }[] {
  const src = ts.createSourceFile("x.tsx", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const consts = new Map<string, number>();
  const fns = new Map<string, ts.Node>();
  const scan = (n: ts.Node) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
      if (ts.isNumericLiteral(n.initializer)) consts.set(n.name.text, Number(n.initializer.text.replace(/_/g, "")));
      else if (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer) || ts.isCallExpression(n.initializer)) fns.set(n.name.text, n.initializer);
    }
    if (ts.isFunctionDeclaration(n) && n.name) fns.set(n.name.text, n);
    ts.forEachChild(n, scan);
  };
  scan(src);
  const nums = (e: ts.Node): number[] => {
    const out: number[] = [];
    const v = (x: ts.Node) => { if (ts.isNumericLiteral(x)) out.push(Number(x.text.replace(/_/g, ""))); else if (ts.isIdentifier(x) && consts.has(x.text)) out.push(consts.get(x.text)!); ts.forEachChild(x, v); };
    v(e);
    return out;
  };
  const bodyOf = (cb: ts.Expression): string => ts.isIdentifier(cb) ? (fns.get(cb.text)?.getText(src) ?? cb.text) : cb.getText(src);
  const apis = (t: string) => [...new Set(pathLiterals(t).apis.map((a) => a.p))];
  const enclosing = (n: ts.Node): string | null => {
    for (let p = n.parent; p; p = p.parent) {
      if (ts.isFunctionDeclaration(p) && p.name) return p.name.text;
      if ((ts.isArrowFunction(p) || ts.isFunctionExpression(p)) && ts.isVariableDeclaration(p.parent) && ts.isIdentifier(p.parent.name)) return p.parent.name.text;
    }
    return null;
  };
  const out: ReturnType<typeof pollsIn> = [];
  const visit = (n: ts.Node) => {
    if (ts.isNewExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "EventSource") {
      out.push({ line: src.getLineAndCharacterOfPosition(n.getStart(src)).line + 1, every: "an open stream", ms: 0, fast: 0, calls: apis(n.getText(src)), refresh: false });
    }
    if (ts.isCallExpression(n)) {
      const name = ts.isIdentifier(n.expression) ? n.expression.text : ts.isPropertyAccessExpression(n.expression) ? n.expression.name.text : "";
      const [cb, ms] = n.arguments;
      if ((name === "setInterval" || name === "setTimeout") && cb && ms) {
        const body = bodyOf(cb);
        const self = name === "setTimeout" && ts.isIdentifier(cb) && enclosing(n) === cb.text;
        const reads = /\b(fetch|load|reload|refresh|look|tick|poll)\s*\(|router\.refresh/.test(body) && !/^\s*\(\)\s*=>\s*set(Now|Tick)\(/.test(body);
        if (reads && (name === "setInterval" || self)) {
          const ns = nums(ms), line = src.getLineAndCharacterOfPosition(n.getStart(src)).line + 1;
          // A callback that only names a loader: the loader's routes, else the file's (the fetch sits in a hook).
          const own = apis(body), refresh = /router\.refresh/.test(body);
          // A ternary's slower branch is the steady one (the faster runs while something is in flight).
          out.push({ line, every: ms.getText(src), ms: ns.length ? Math.max(...ns) : 0, fast: ns.length ? Math.min(...ns) : 0, calls: own.length || refresh ? own : apis(text), refresh });
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(src);
  return out;
}

/** The inventory at `sha` (HEAD by default). */
export function readCode(repo: string, sha = "HEAD"): Code {
  const g = importGraph(repo, sha);
  const files = g.files.filter((f) => /\.(tsx?|mjs)$/.test(f) && !isTest(f) && !f.startsWith("v2/.perf/"));
  const fileSet = new Set(files);
  const blobs = readBlobs(repo, g.sha, files);
  const text = (f: string) => blobs.get(f) ?? "";
  const lines = new Map(files.map((f) => [f, text(f).split("\n").length - (text(f).endsWith("\n") ? 1 : 0)]));
  const out = new Map<string, string[]>(), inn = new Map<string, string[]>();
  for (const e of g.edges) if (fileSet.has(e.from) && fileSet.has(e.to)) {
    out.set(e.from, [...(out.get(e.from) ?? []), e.to]);
    inn.set(e.to, [...(inn.get(e.to) ?? []), e.from]);
  }
  const reach = (from: string[], without = new Set<string>()) => {
    const seen = new Set<string>(), todo = from.filter((f) => !without.has(f));
    while (todo.length) { const f = todo.pop()!; if (seen.has(f)) continue; seen.add(f); for (const t of out.get(f) ?? []) if (!without.has(t) && !seen.has(t)) todo.push(t); }
    return seen;
  };
  const sum = (fs: Iterable<string>) => { let n = 0; for (const f of fs) n += lines.get(f) ?? 0; return n; };
  // Each package and the files that import it ("@a/b/c" is "@a/b", "x/y" is "x"; node: and the aliases aren't packages).
  const importers = new Map<string, Set<string>>();
  for (const f of files) for (const spec of ts.preProcessFile(text(f), true, false).importedFiles.map((x) => x.fileName)) {
    if (/^(\.|@\/|@v2\/|node:)/.test(spec)) continue;
    const pkg = spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0];
    if (!importers.has(pkg)) importers.set(pkg, new Set());
    importers.get(pkg)!.add(f);
  }
  const pkgsOnly = (own: string[]) => { const o = new Set(own); return [...importers].filter(([, fs]) => [...fs].some((f) => everyoneHas(f)) && [...fs].filter(everyoneHas).every((f) => o.has(f))).map(([p]) => p).sort(); };

  // Roots: every app file Next serves, the proxy, the CLI's entries and scripts. A file only a test reaches is no one's.
  const appRoots = (dir: string) => files.filter((f) => f.startsWith(dir + "/") && ROOT_FILE.test(f));
  const roots = [...appRoots(APPS.v1), ...appRoots(APPS.v2), ...files.filter((f) => f === "v2/src/proxy.ts" || /^src\/cli\/[^/]+\.ts$/.test(f) || /^scripts\//.test(f))];
  const everyone = reach(roots), everyoneHas = (f: string) => everyone.has(f);
  /** What goes with these files: the files they reach that no other root reaches once they are gone. */
  const ownOf = (cut: string[]) => { const left = reach(roots, new Set(cut)); return [...reach(cut)].filter((f) => !left.has(f)).sort(); };
  const v1Reach = reach(appRoots(APPS.v1)), v2Reach = reach([...appRoots(APPS.v2), "v2/src/proxy.ts"]), cliReach = reach(roots.filter((f) => f.startsWith("src/cli/") || f.startsWith("scripts/")));
  const appsOf = (f: string): App[] => [...(v1Reach.has(f) ? ["v1" as const] : []), ...(v2Reach.has(f) ? ["v2" as const] : []), ...(cliReach.has(f) ? ["heartbeat" as const] : [])];

  // Each file's last commit date, newest first from one log.
  const changedAt = new Map<string, string>();
  let day = "";
  for (const l of git(repo, ["log", "--format=%x00%cs", "--name-only", g.sha, "--", "src", "v2/src", "scripts"]).split("\n")) {
    if (l.startsWith("\0")) day = l.slice(1);
    else if (l && !changedAt.has(l)) changedAt.set(l, day);
  }
  const lastOf = (fs: string[], entry: string) => [...fs, entry].map((f) => changedAt.get(f) ?? "").sort().at(-1) ?? "";

  // Who links where, and who calls which route.
  const lits = new Map(files.filter((f) => everyone.has(f)).map((f) => [f, pathLiterals(text(f))]));
  const pageItems: Item[] = [], apiItems: Item[] = [];
  const make = (kind: Kind, app: App, entry: string, name: string, extra: Partial<Item> = {}): Item => {
    const reached = reach([entry]), own = ownOf([entry]);
    return { id: `${app} ${kind} ${extra.route ?? entry}`, kind, app, name, entry, files: reached.size, lines: sum(reached), own, ownLines: sum(own), ownPkgs: pkgsOnly(own), from: [], nav: false, changed: lastOf(own, entry), ...extra };
  };
  for (const app of ["v1", "v2"] as const) {
    for (const f of files.filter((x) => x.startsWith(APPS[app] + "/"))) {
      if (/\/page\.tsx?$/.test(f)) pageItems.push(make("page", app, f, patternOf(f, APPS[app]), { route: patternOf(f, APPS[app]) }));
      else if (/\/route\.ts$/.test(f)) {
        const route = patternOf(f, APPS[app]);
        (route.startsWith("/api/") ? apiItems : pageItems).push(make(route.startsWith("/api/") ? "api" : "page", app, f, route, { route, methods: methodsOf(text(f)) }));
      }
    }
  }
  for (const it of pageItems) {
    const m = routeMatcher(it.route!), mine = new Set(reach([it.entry]));
    for (const [f, l] of lits) if (!mine.has(f) && appsOf(f).includes(it.app) && l.pages.some((p) => m.test(p))) it.from.push(f);
    it.nav = it.from.some((f) => NAV.has(f));
  }
  for (const it of apiItems) {
    const m = routeMatcher(it.route!);
    for (const [f, l] of lits) {
      const hit = l.apis.some((a) => m.test(a.p) && (a.port ? (a.port === 3002 ? it.app === "v1" : it.app === "v2") : appsOf(f).includes(it.app) || (it.app === "v2" && f.startsWith("src/cli/"))));
      if (hit && f !== it.entry) it.from.push(f);
    }
  }

  // Tabs: the component each shows, linked from where its query is written.
  const tabItems = TABS.map((t) => {
    const route = t.q ? `${t.page}${t.q}` : t.page;
    const it = make("tab", t.app, t.shows, t.name, { route, shows: t.shows });
    it.id = `${t.app} tab ${route}${t.q ? "" : ` · ${t.name}`}`;
    if (t.q) for (const [f, l] of lits) if (l.pages.includes(t.q)) it.from.push(f);
    return it;
  });

  // Panels: every client component, with what renders it and the pages that reach it.
  // A page's code is its own and its layouts' (the nav and bell sit in the root layout).
  const layoutsOf = (f: string, app: "v1" | "v2") => { const out: string[] = []; for (let d = path.posix.dirname(f); d.startsWith(APPS[app]); d = path.posix.dirname(d)) if (fileSet.has(`${d}/layout.tsx`)) out.push(`${d}/layout.tsx`); return out; };
  const pageRoots = pageItems.filter((p) => p.kind === "page").map((p) => ({ ...p, reached: reach([p.entry, ...(/\/page\.tsx?$/.test(p.entry) ? layoutsOf(p.entry, p.app as "v1" | "v2") : [])]) }));
  const panelItems = files.filter((f) => /^(v2\/src|src)\/components\//.test(f) && /\.tsx$/.test(f) && /^\s*["']use client["']/.test(text(f))).map((f) => {
    const it = make("panel", appsOf(f).includes("v2") ? "v2" : "v1", f, path.basename(f, ".tsx"));
    it.from = (inn.get(f) ?? []).filter((x) => everyone.has(x));
    it.pages = pageRoots.filter((p) => p.reached.has(f)).map((p) => `${p.app} ${p.route}`);
    it.nav = it.from.some((x) => NAV.has(x)) || f.endsWith("/nav.tsx") || f.endsWith("/sidebar.tsx");
    return it;
  });

  // Polls: each one a component runs, by file and line.
  const pollItems: Item[] = [];
  for (const f of files.filter((x) => everyone.has(x) && /^(v2\/src|src)\/(components|lib)\//.test(x) && /^\s*["']use client["']|EventSource|setInterval/.test(text(x)))) {
    for (const p of pollsIn(text(f))) {
      const app: App = appsOf(f).includes("v2") ? "v2" : "v1";
      const id = `${f}:${p.line}`;
      pollItems.push({ id: `${app} poll ${id}`, kind: "poll", app, name: `${path.basename(f)}:${p.line}`, entry: f, files: 1, lines: 0, own: [], ownLines: 0, ownPkgs: [], from: [f], nav: NAV.has(f), changed: changedAt.get(f) ?? "",
        every: p.every, everyMs: p.ms, fastMs: p.fast, calls: p.refresh ? [...p.calls, "(the page, a router refresh)"] : p.calls, pages: pageRoots.filter((r) => r.reached.has(f)).map((r) => `${r.app} ${r.route}`) });
    }
  }

  // Jobs: each by its modules; its own lines are the modules no other job uses, and what only they reach.
  const hb = "src/cli/heartbeat.ts";
  const modOf = (m: string) => `src/lib/${m}`;
  const jobItems = JOBS.map((j) => {
    const mods = j.mods.map(modOf).filter((m) => fileSet.has(m));
    const mine = mods.filter((m) => JOBS.filter((o) => o.mods.map(modOf).includes(m)).length === 1);
    const reached = reach(mods), own = mine.length ? ownOf(mine) : [];
    const model = [...reached].some((f) => /\baskClaude\s*\(|["']claude["']\s*,\s*\[\s*["']-p["']/.test(text(f)) && !f.endsWith("/claude.ts")) || mods.some((m) => m.endsWith("/claude.ts"));
    return { id: `heartbeat job ${j.id}`, kind: "job" as const, app: "heartbeat" as const, name: j.id, entry: mods[0] ?? hb, files: reached.size, lines: sum(reached), own, ownLines: sum(own), ownPkgs: pkgsOnly(own), from: [hb], nav: false,
      changed: lastOf(own, mods[0] ?? hb), what: j.what, model, every: j.every ?? "each beat (every 600 s)", everyMs: 600_000, calls: j.calls ?? [] } satisfies Item;
  });

  return { sha: g.sha, items: [...pageItems, ...tabItems, ...panelItems, ...apiItems, ...pollItems, ...jobItems], files: files.length, lines: sum(files) };
}
