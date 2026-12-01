// The reporting chain as one framework (gh#427): every level, VP → director → project manager →
// task lead, read as the same seven sections in the same order, built here once from the reports
// in ~/.ops/reports-chain and the boards. Who absorbs whom:
//
//   VP        every department shown          → its directors
//   director  one department                  → its project managers, and task leads with no PM
//   pm        one epic                        → the task leads of its tickets
//   task lead one ticket                      → its PRs and its windows (the leaves)
//
// The sections: Needs you · Since you last looked · At risk · Where things stand · What's next ·
// Blocked · Freshness. Every line names the one child it came from, so it drills down one level.
// The world (boards, reports, tickets) is passed in, so `ops chain` and the V2 page read the same
// tree. Server only (chain.ts reads files).
import { progressWord, sumProgress, type Progress } from "./built.ts";
import { freshness, rollup, staleLine, CADENCE_MS, type Freshness, type Level, type Report } from "./chain.ts";

export type Row = { key: string; title: string; epic?: string; isEpic?: boolean; statusCategory?: string; children?: number; childrenDone?: number; end?: string; planEnd?: string };
export type World = {
  depts: { id: string; name: string }[]; // shown under the VP; a hidden branch is left out
  rows: (dept: string) => Row[];
  report: (level: Level, scope: string) => Report | null;
  managers: Report[]; // every task lead's report
  /** A key on no board (a sub-task ticket, gh#408) → the board key its ticket works under. */
  homeOf?: (key: string) => string | null;
  /** A ticket's bar (gh#491, built.ts): built first, Jira's Done after it; null or absent: the board's Jira counts. */
  progress?: (key: string) => Progress | null;
};
export type Node = { level: Level; scope: string; title: string; report: Report | null; dept: string | null };
export type Line = { text: string; sub?: string; href?: string; when?: string; due?: string | null; tone?: Report["health"] | "new" };

export const SECTIONS = ["Needs you", "Since you last looked", "At risk", "Where things stand", "What's next", "Blocked", "Freshness"] as const;
export const levelSlug = (l: Level) => (l === "manager" ? "task-lead" : l);
export const levelOfSlug = (s: string): Level | null => (s === "task-lead" || s === "manager" ? "manager" : s === "pm" || s === "director" || s === "vp" ? s : null);
export const LEVEL_WORD: Record<Level, string> = { manager: "Task lead", pm: "Project manager", director: "Director", vp: "VP" };
/** A level's page in V2: /chain is the VP's, /chain/director/legal, /chain/pm/ENTAPPS-292, /chain/task-lead/ENTAPPS-746. */
export const pageHref = (level: Level, scope: string) => (level === "vp" ? "/chain" : `/chain/${levelSlug(level)}/${encodeURIComponent(scope)}`);
/** What that level's agent reads when it writes its report: `ops chain <level> <scope>`. */
export const seenAsCmd = (level: Level, scope: string) => (level === "vp" ? "ops chain vp" : `ops chain ${levelSlug(level)} ${scope}`);

const JIRA = /\b[A-Z][A-Z0-9]+-\d+\b/g;
const deptOfEpic = (w: World, epic: string) => w.depts.find((d) => w.rows(d.id).some((r) => r.key === epic || r.epic === epic))?.id ?? null;
const deptOfKey = (w: World, key: string) => w.depts.find((d) => w.rows(d.id).some((r) => r.key === key))?.id ?? null;
const rowOf = (w: World, key: string) => { for (const d of w.depts) { const r = w.rows(d.id).find((x) => x.key === key); if (r) return r; } return null; };

/** One level as a node: its title and report, and the department it sits in. */
export function nodeOf(level: Level, scope: string, w: World): Node {
  const report = w.report(level, level === "vp" ? "all" : scope);
  if (level === "vp") return { level, scope: "all", title: "VP · every department", report, dept: null };
  if (level === "director") return { level, scope, title: `Director · ${w.depts.find((d) => d.id === scope)?.name ?? scope}`, report, dept: scope };
  const row = rowOf(w, scope);
  if (level === "pm") return { level, scope, title: `${scope}${row ? ` · ${row.title}` : ""}`, report, dept: deptOfEpic(w, scope) };
  const home = row ? null : w.homeOf?.(scope) ?? null;
  return { level, scope, title: `${scope}${row ? ` · ${row.title}` : home ? ` · under ${home}` : ""}`, report, dept: deptOfKey(w, row ? scope : home ?? scope) };
}

/** The level one below, each child once: who this level absorbs. A task lead's children are its leaves, not nodes. */
export function childrenOf(level: Level, scope: string, w: World): Node[] {
  if (level === "vp") return w.depts.map((d) => nodeOf("director", d.id, w));
  // Task-lead reports for keys on no board, filed under the board ticket their ticket works under.
  const extra = (keys: Set<string>) => w.managers.filter((m) => !keys.has(m.scope) && keys.has(w.homeOf?.(m.scope) ?? "")).map((m) => nodeOf("manager", m.scope, w));
  if (level === "director") {
    const rows = w.rows(scope).filter((r) => !r.isEpic);
    const epics = [...new Set(rows.map((r) => r.epic).filter((e): e is string => !!e))];
    const pms = epics.filter((e) => w.report("pm", e)).map((e) => nodeOf("pm", e, w));
    const covered = new Set(pms.map((p) => p.scope));
    const loose = rows.filter((r) => !r.epic || !covered.has(r.epic));
    const leads = loose.filter((r) => w.report("manager", r.key)).map((r) => nodeOf("manager", r.key, w));
    return [...pms, ...leads, ...extra(new Set(loose.map((r) => r.key)))];
  }
  if (level === "pm") {
    const rows = w.depts.flatMap((d) => w.rows(d.id)).filter((r) => r.epic === scope && !r.isEpic);
    return [...rows.map((r) => nodeOf("manager", r.key, w)), ...extra(new Set(rows.map((r) => r.key)))];
  }
  return [];
}

/** Every level below, depth first. */
export function descendantsOf(level: Level, scope: string, w: World): { node: Node; via: Node }[] {
  const out: { node: Node; via: Node }[] = [];
  const walk = (n: Node, via: Node) => { out.push({ node: n, via }); for (const c of childrenOf(n.level, n.scope, w)) walk(c, via); };
  for (const c of childrenOf(level, scope, w)) walk(c, c);
  return out;
}

/** A level's freshness against the reports one below it. */
export function freshnessOf(level: Level, scope: string, w: World): Freshness {
  return freshness(w.report(level, level === "vp" ? "all" : scope), childrenOf(level, scope, w).map((c) => c.report));
}

/** A line's child: its "SCOPE: …" prefix, else the first key it names that sits under one child, else a department's name. */
export function drillOf(text: string, below: { node: Node; via: Node }[], children: Node[]): Node | null {
  const under = new Map<string, Node>();
  for (const c of children) under.set(c.scope.toUpperCase(), c);
  for (const d of below) if (!under.has(d.node.scope.toUpperCase())) under.set(d.node.scope.toUpperCase(), d.via);
  const pre = /^([A-Za-z0-9#._-]+):/.exec(text)?.[1]?.toUpperCase();
  if (pre && under.has(pre)) return under.get(pre)!;
  for (const k of text.match(JIRA) ?? []) if (under.has(k)) return under.get(k)!;
  for (const m of text.match(/gh#\d+/gi) ?? []) if (under.has(m.toUpperCase())) return under.get(m.toUpperCase())!;
  for (const c of children) if (c.level === "director" && new RegExp(`\\b${c.title.replace(/^Director · /, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(text)) return c;
  return children.length === 1 ? children[0] : null;
}

/** A task lead's leaves: each sub-task's PR, else its window (the ticket's page). */
export type Leaf = { step: string | null; key: string; state: string; pr?: { number: number; url: string; merged?: string } };

export type LevelPage = {
  level: Level; scope: string; slug: string; title: string; at: string; href: string; seenAs: string;
  up: { title: string; href: string }[]; // VP → … → the level above
  report: Report | null; // its own, as written; null when it has none
  shown: Report; // its own, or rolled up here from below when it has none
  needs: Line[];
  since: { marker: string | null; from: string; lines: Line[] };
  risk: { worst: Report["health"]; lines: Line[] };
  stand: { headline: string; progress: string[]; below: Line[] };
  next: Line[];
  blocked: Line[];
  fresh: Freshness & { cadenceMin: number; stale: boolean; line: string | null; nudged: string | null };
  approve: { dept?: string; epic?: string; keys?: string[] }; // which /approve rows are this level's (null fields: all)
};

const HEALTH_RANK: Record<Report["health"], number> = { blocked: 0, "at-risk": 1, "on-track": 2, done: 3 };
const HW: Record<Report["health"], string> = { blocked: "blocked", "at-risk": "at risk", "on-track": "on track", done: "done" };
const n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;

/** Counts from the board, never from a report: tickets done of all, and sub-tasks built of all (Jira's Done after it when they differ). */
function progressOf(level: Level, scope: string, w: World, nodes: Node[]): string[] {
  const rows = level === "vp" ? w.depts.flatMap((d) => w.rows(d.id))
    : level === "director" ? w.rows(scope)
    : level === "pm" ? w.depts.flatMap((d) => w.rows(d.id)).filter((r) => r.epic === scope)
    : [rowOf(w, scope) ?? rowOf(w, w.homeOf?.(scope) ?? "")].filter((r): r is Row => !!r);
  const tickets = rows.filter((r) => !r.isEpic);
  const subs = sumProgress(tickets.map((r) => w.progress?.(r.key) ?? (r.children ? { built: r.childrenDone ?? 0, jira: r.childrenDone ?? 0, total: r.children } : null)));
  const L: string[] = [];
  const label = level === "manager" ? scope : level === "vp" ? "Every department" : level === "pm" ? scope : w.depts.find((d) => d.id === scope)?.name ?? scope;
  const parts = [level !== "manager" && tickets.length ? `tickets ${tickets.filter((r) => r.statusCategory === "done").length}/${tickets.length}` : null, subs.total ? `sub-tasks ${progressWord(subs)}` : null].filter(Boolean);
  if (parts.length) L.push(`${label}: ${parts.join("; ")}`);
  const reporting = nodes.filter((c) => c.report).length;
  if (nodes.length) L.push(`${reporting} of ${n(nodes.length, level === "vp" ? "department" : level === "director" ? "project or ticket" : "ticket", level === "director" ? "projects and tickets" : undefined)} below have reported`);
  return L;
}

export type PageIn = {
  at: string;
  marker: string | null; // when Lannon last opened this level's page
  nudged?: string | null; // the stretch the beat last nudged it for
  leaves?: Leaf[]; // a task lead's PRs and windows
  ticketHref?: (key: string, dept: string | null) => string; // the window: a ticket's own page
};

/** One level's page, the seven sections in order. */
export function levelPage(level: Level, scope0: string, w: World, p: PageIn): LevelPage {
  const scope = level === "vp" ? "all" : scope0;
  const self = nodeOf(level, scope, w);
  const children = childrenOf(level, scope, w);
  const below = descendantsOf(level, scope, w);
  const shown = self.report ?? (level === "manager" ? { level, scope, at: p.at, by: "rollup" as const, health: "on-track" as const, headline: "No report yet: its task lead hasn't written one.", moved: [], next: [], blocked: [], needsLannon: [], due: null }
    : rollup(level, scope, children.map((c) => c.report).filter((r): r is Report => !!r), p.at));
  const ticketHref = p.ticketHref ?? ((k: string, d: string | null) => `/t/${d ?? "legal"}/${k}`);
  // A line drills one level down: to the child it came from; on a task lead, to its PR or its window.
  const leaves = p.leaves ?? [];
  const leafHref = (text: string) => {
    const pr = /(?:PR\s*#?|#)(\d+)\b/i.exec(text)?.[1];
    const hit = leaves.find((l) => l.pr && String(l.pr.number) === pr) ?? leaves.find((l) => text.includes(l.key));
    return hit?.pr?.url ?? ticketHref(scope, self.dept);
  };
  const drill = (text: string) => level === "manager" ? leafHref(text) : (() => { const c = drillOf(text, below, children); return c ? pageHref(c.level, c.scope) : undefined; })();
  const line = (text: string, extra: Partial<Line> = {}): Line => ({ text, href: drill(text), ...extra });

  // Since you last looked: this level's moves and every report below written after his marker.
  const from = p.marker ?? new Date(Date.parse(p.at) - 24 * 60 * 60_000).toISOString();
  const sinceLines: Line[] = [];
  if (self.report && self.report.at > from) for (const m of self.report.moved) sinceLines.push(line(m, { when: self.report.at, tone: "new", sub: "this level" }));
  for (const { node, via } of below) if (node.report && node.report.at > from)
    sinceLines.push({ text: `${node.title}: ${node.report.headline}`, sub: `${LEVEL_WORD[node.level].toLowerCase()} · ${HW[node.report.health]}${node.report.by === "rollup" ? " · rolled up" : ""}`, href: pageHref(via.level, via.scope), when: node.report.at, tone: node.report.health });
  sinceLines.sort((a, b) => (b.when ?? "").localeCompare(a.when ?? ""));

  // At risk: the worst health that's true anywhere at or below this level, naming the ticket and the date.
  const risky = [{ node: self, via: self }, ...below].filter((x) => x.node.report && (x.node.report.health === "blocked" || x.node.report.health === "at-risk"));
  risky.sort((a, b) => HEALTH_RANK[a.node.report!.health] - HEALTH_RANK[b.node.report!.health] || (a.node.report!.due ?? "9").localeCompare(b.node.report!.due ?? "9"));
  const riskLines = risky.map(({ node, via }) => ({ text: `${node.title}: ${node.report!.headline}`, sub: `${LEVEL_WORD[node.level].toLowerCase()} · ${HW[node.report!.health]}`, due: node.report!.due ?? null, tone: node.report!.health,
    href: node === self ? (level === "manager" ? ticketHref(scope, self.dept) : undefined) : pageHref(via.level, via.scope) }));
  const worst = risky[0]?.node.report!.health ?? (shown.health === "done" ? "done" : "on-track");

  // Where things stand: the headline, real counts, and each child (or a task lead's PRs and windows) one line each.
  const childLines: Line[] = level === "manager"
    ? leaves.map((l) => ({ text: `${l.step ? `${l.step} · ` : ""}${l.key} · ${l.state}`, sub: l.pr ? `PR #${l.pr.number}${l.pr.merged ? " · merged" : ""}` : "its window", href: l.pr?.url ?? ticketHref(scope, self.dept) }))
    : children.map((c) => {
      const f = freshnessOf(c.level, c.scope, w);
      return { text: `${c.title}: ${c.report?.headline ?? "no report yet"}`, sub: [LEVEL_WORD[c.level].toLowerCase(), c.report ? HW[c.report.health] : null, staleLine(f)].filter(Boolean).join(" · "), href: pageHref(c.level, c.scope), when: c.report?.at, tone: c.report?.health };
    });

  const f = freshness(self.report, children.map((c) => c.report));
  const up: LevelPage["up"] = [];
  if (level !== "vp") up.push({ title: "VP", href: pageHref("vp", "all") });
  const deptOf = self.dept;
  if ((level === "pm" || level === "manager") && deptOf) up.push({ title: `Director · ${w.depts.find((d) => d.id === deptOf)?.name ?? deptOf}`, href: pageHref("director", deptOf) });
  const epic = level === "manager" ? (rowOf(w, scope) ?? rowOf(w, w.homeOf?.(scope) ?? ""))?.epic || null : null;
  if (epic && w.report("pm", epic)) up.push({ title: `Project manager · ${epic}`, href: pageHref("pm", epic) });

  return {
    level, scope, slug: levelSlug(level), title: self.title, at: p.at, href: pageHref(level, scope), seenAs: seenAsCmd(level, scope), up,
    report: self.report, shown,
    needs: shown.needsLannon.map((x) => line(x)),
    since: { marker: p.marker, from, lines: sinceLines },
    risk: { worst, lines: riskLines },
    stand: { headline: shown.headline, progress: progressOf(level, scope, w, children), below: childLines },
    next: shown.next.map((x) => line(x)),
    blocked: shown.blocked.map((b) => line(`${b.what}`, { sub: `on ${b.on}` })),
    fresh: { ...f, cadenceMin: CADENCE_MS[level] / 60_000, line: staleLine(f), nudged: p.nudged ?? null },
    approve: level === "vp" ? {} : level === "director" ? { dept: scope } : level === "pm" ? { epic: scope } : { keys: [scope, ...(w.homeOf?.(scope) ? [w.homeOf(scope)!] : [])] },
  };
}

/** The page as plain text, the seven sections in order: what `ops chain` and the tests read. */
export function pageText(pg: LevelPage): string {
  const L = (xs: Line[], none: string) => (xs.length ? xs.map((x) => `- ${x.text}${x.sub ? ` (${x.sub})` : ""}${x.due ? ` · due ${x.due}` : ""}${x.href ? ` → ${x.href}` : ""}`) : [none]);
  return [
    `# ${pg.title}`,
    `## ${SECTIONS[0]}`, ...L(pg.needs, "Nothing waits on you here."),
    `## ${SECTIONS[1]}`, ...L(pg.since.lines, "Nothing new."),
    `## ${SECTIONS[2]}`, ...L(pg.risk.lines, "Nothing at risk."),
    `## ${SECTIONS[3]}`, pg.stand.headline, ...pg.stand.progress, ...L(pg.stand.below, "Nothing below."),
    `## ${SECTIONS[4]}`, ...L(pg.next, "Nothing next yet."),
    `## ${SECTIONS[5]}`, ...L(pg.blocked, "Nothing blocked."),
    `## ${SECTIONS[6]}`, pg.fresh.at ? `Last reported ${pg.fresh.at}${pg.fresh.by === "rollup" ? " (rolled up)" : ""}` : "No report yet.", ...(pg.fresh.line ? [pg.fresh.line] : []),
  ].join("\n");
}
