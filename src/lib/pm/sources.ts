// The departments the tracker shows, one per Mission Control project. Every source uses the
// same Gantt, board and panel; a source only decides which tickets appear, whether they
// group into themes, and the words on the page. Sources are departments (lib/departments.ts):
// the ones listed there, and any department the Feature Request board names by a title tag.
// Legal is the 1:1 copy of LITT /pm; its copy here is LITT's wording verbatim.
// Client-safe: no node imports. The Jira side (JQL, theme labels) lives in service.ts.
import { DEPARTMENTS, deptOf, deptOfProject, slug, type DeptCopy } from "../departments.ts";

/** A department's id: "legal", "people-ops", "finance", or one found on the board ("qm"). */
export type SourceId = string;

export type Source = {
  id: SourceId;
  /** Mission Control project name (lowercase) whose page shows this source as its Gantt tab. */
  project: string;
  /** Themed sources group rows by pm-theme-* label; a single list has one group and no theme pickers. */
  themed: boolean;
  /** The title tag a new ticket gets, so the Feature Req board colours it and this source's JQL finds it. */
  titleTag: string;
  /** New project (a Jira epic) is offered on this board (ENTAPPS-327: Legal's). */
  projects: boolean;
  copy: DeptCopy;
};

const asSource = (id: string): Source => { const d = deptOf(id); return { id: d.id, project: d.project, themed: d.themed, titleTag: d.titleTag, projects: d.projects, copy: d.copy }; };

/** The listed departments as sources; a found one is made on demand by sourceOf. */
export const SOURCES: Record<string, Source> = Object.fromEntries(DEPARTMENTS.map((d) => [d.id, asSource(d.id)]));
export const sourceOf = (id: string): Source => SOURCES[id] ?? asSource(id);

/** Any department id the tracker can serve: a listed one, or a slug a title tag could make. */
export const isSourceId = (s: string): s is SourceId => s in SOURCES || (/^[a-z0-9][a-z0-9-]{0,29}$/.test(s) && slug(s) === s);
export const sourceForProject = (name: string): Source | null => { const d = deptOfProject(name); return d ? sourceOf(d.id) : null; };
