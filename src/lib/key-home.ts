// Where a Jira key belongs (gh#408): its department, and the Mission Control project (so the repo)
// that department files under. The one rule, used everywhere a key is placed: the department of the
// board row that holds it; a key no board holds (a sub-task, or a board the app couldn't read) goes
// up Jira's `parent` field to one that is. Only when no board can be read does the nearest title tag
// or department label in that chain say; a key that names none is EntApps' own work. A key's prefix
// (ENTAPPS-) and a project's Jira binding never place it: that put Legal's ENTAPPS-746 and ENTAPPS-744
// in "entapps", and their Builders in lms-training-dashboard instead of LITT. Server only.
import fs from "node:fs";
import path from "node:path";
import { DEPARTMENTS, deptIdOf, deptOf, type Department } from "./departments.ts";
import { jiraGet } from "./jira.ts";
import { OPS_HOME } from "./store.ts";
import type { Project, Ticket } from "./types.ts";

/** What the rule needs of a Jira issue: its title, labels and parent. */
export type KeyIssue = { summary: string; labels: string[]; parent: string | null };
export type HomeIo = {
  /** The department whose board has this key as a row, or null. */
  dept: (key: string) => string | null;
  /** The issue as Jira has it, or null when it can't be read. */
  issue: (key: string) => KeyIssue | null;
};
export type Home = { dept: string; project: string; via: "board" | "parent" | "tag" | "default"; through: string[] };

/** How far up `parent` goes: a sub-task's parent is a board row, an epic's child at most two more. */
const DEPTH = 4;
/** A ticket that names no department is EntApps' own work. */
export const DEFAULT_DEPT = "entapps";

/** Where a Jira key belongs, by the rule above. `through` is the keys read on the way, the key first. */
export function homeOf(key: string, io: HomeIo, list: Department[] = DEPARTMENTS): Home {
  const through: string[] = [], seen: KeyIssue[] = [];
  const home = (dept: string, via: Home["via"]): Home => ({ dept, project: deptOf(dept, list).project, via, through });
  for (let k: string | null = key.toUpperCase(); k && through.length <= DEPTH && !through.includes(k); ) {
    through.push(k);
    const d = io.dept(k);
    if (d) return home(d, through.length === 1 ? "board" : "parent");
    const is = io.issue(k);
    if (!is) break;
    seen.push(is);
    k = is.parent?.toUpperCase() ?? null;
  }
  for (const is of seen) { const d = deptIdOf(is.summary, is.labels, list); if (d) return home(d, "tag"); }
  return home(DEFAULT_DEPT, "default");
}

type Row = { key: string; dept: string; isEpic?: boolean };
/** A key → department lookup over board rows: a ticket row wins over an epic another board lists beside its tickets. */
export function rowDept(rows: Row[]): (key: string) => string | null {
  const m = new Map<string, string>();
  for (const r of [...rows.filter((x) => x.isEpic), ...rows.filter((x) => !x.isEpic)]) m.set(r.key.toUpperCase(), r.dept);
  return (k) => m.get(k.toUpperCase()) ?? null;
}

/** Every board the heartbeat last saved (~/.ops/cache/board-<dept>.json), whatever its age: which department holds a row moves rarely. */
export function cachedRows(home = OPS_HOME): Row[] {
  const dir = path.join(home, "cache");
  let files: string[] = [];
  try { files = fs.readdirSync(dir).filter((f) => /^board-.+\.json$/.test(f)); } catch { return []; }
  return files.flatMap((f) => {
    try { const c = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as { rows?: { key: string; isEpic?: boolean }[] }; return (c.rows ?? []).map((r) => ({ key: r.key, isEpic: r.isEpic, dept: f.slice(6, -5) })); }
    catch { return []; }
  });
}

/** Jira's answer for one key, read once per process. */
const issues = new Map<string, KeyIssue | null>();
export function jiraIssue(key: string): KeyIssue | null {
  const k = key.toUpperCase();
  if (issues.has(k)) return issues.get(k)!;
  let v: KeyIssue | null = null;
  try {
    const r = jiraGet<{ fields?: { summary?: string; labels?: string[]; parent?: { key?: string } } }>(`/issue/${k}`, { fields: "summary,labels,parent" });
    v = r?.fields ? { summary: r.fields.summary ?? "", labels: r.fields.labels ?? [], parent: r.fields.parent?.key ?? null } : null;
  } catch { v = null; }
  issues.set(k, v);
  return v;
}

/** The real world: boards from `rows` (the CLI's live boards, else the heartbeat's cache), issues from Jira, `known` answered without a call. */
export function homeIo(o: { rows?: () => Row[]; known?: Record<string, KeyIssue> } = {}): HomeIo {
  let dept: ((k: string) => string | null) | null = null;
  return {
    dept: (k) => (dept ??= rowDept(o.rows ? o.rows() : cachedRows()))(k),
    issue: (k) => o.known?.[k.toUpperCase()] ?? jiraIssue(k),
  };
}

/** A ticket's Jira key: its first alias that is one. */
export const jiraKeyOf = (t: Pick<Ticket, "aliases">) => t.aliases.map((a) => a.toUpperCase()).find((a) => /^[A-Z][A-Z0-9]+-\d+$/.test(a)) ?? null;

export type Remap = { id: string; key: string; title: string; from: string; to: string; via: Home["via"]; through: string[] };
export type RemapPlan = { move: Remap[]; stay: (Omit<Remap, "to"> & { dept: string; why: string })[] };

/**
 * The one-time fix (gh#408, `ops tickets remap`): each open Jira ticket the old rule filed under EntApps'
 * project whose home is another department's. Only from that project: a ticket Lannon moved by hand
 * (ENTAPPS-317 to infra) stays. A department with no Mission Control project yet stays, and says so.
 */
export function remapPlan(tickets: Ticket[], projects: Project[], home: (key: string) => Home, list: Department[] = DEPARTMENTS): RemapPlan {
  const byName = (n: string) => projects.find((p) => p.name.toLowerCase() === n.toLowerCase()) ?? null;
  const fallback = byName(deptOf(DEFAULT_DEPT, list).project);
  const out: RemapPlan = { move: [], stay: [] };
  if (!fallback) return out;
  for (const t of tickets) {
    const key = jiraKeyOf(t);
    if (t.status !== "open" || t.project_id !== fallback.id || !key) continue;
    const h = home(key);
    if (h.dept === DEFAULT_DEPT) continue;
    const to = byName(h.project), base = { id: t.id, key, title: t.title, from: fallback.name, via: h.via, through: h.through };
    if (to) out.move.push({ ...base, to: to.name });
    else out.stay.push({ ...base, dept: h.dept, why: `${deptOf(h.dept, list).name} has no Mission Control project yet (ops project create "${h.project}" --repo <path>, then remap again)` });
  }
  return out;
}
