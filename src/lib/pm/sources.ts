// The departments the tracker shows, one per Mission Control project. Every
// source uses the same Gantt, board and panel; a source only decides which
// tickets appear, whether they group into themes, and the words on the page.
// Legal is the 1:1 copy of LITT /pm; its copy here is LITT's wording verbatim.
// Client-safe: no node imports. The Jira side (JQL, theme labels) lives in service.ts.
export type SourceId = "legal" | "people-ops" | "entapps";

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
  copy: {
    product: string; eyebrow: string; blurb: string;
    newHeading: string; newBlurb: string; detailsHint: string;
    waitingOn: string; reqHint: string; reqShort: string; reqExample: string;
  };
};

export const SOURCES: Record<SourceId, Source> = {
  legal: {
    id: "legal", project: "legal", themed: true, titleTag: "", projects: true,
    copy: {
      product: "Legal Operations", eyebrow: "LEGAL ROADMAP", blurb: "Plan legal work, surface delivery risk, and keep every team aligned.",
      newHeading: "Add to the Legal roadmap", newBlurb: "Files an Enterprise Apps feature request in Jira under your name, so it shows here and on the Feature Req board.",
      detailsHint: "Why it matters, who it's for, anything Legal already decided",
      waitingOn: "Waiting on Legal", reqHint: "What Legal must provide or decide before this task can finish.", reqShort: "Something Legal must provide or decide",
      reqExample: "e.g. Christen confirms the warning-page wording for each flag",
    },
  },
  "people-ops": {
    id: "people-ops", project: "people ops", themed: false, titleTag: "[People Ops] - ", projects: false,
    copy: {
      product: "People Operations", eyebrow: "PEOPLE OPS ROADMAP", blurb: "Track People Ops work, surface delivery risk, and keep every team aligned.",
      newHeading: "Add to the People Ops roadmap", newBlurb: "Files an Enterprise Apps feature request in Jira under your name, tagged [People Ops], so it shows here and green on the Feature Req board.",
      detailsHint: "Why it matters, who it's for, anything People Ops already decided",
      waitingOn: "Waiting on People Ops", reqHint: "What People Ops must provide or decide before this task can finish.", reqShort: "Something People Ops must provide or decide",
      reqExample: "e.g. Monica and Kylie decide whether HR courses stay in the report",
    },
  },
  entapps: {
    id: "entapps", project: "entapps", themed: false, titleTag: "[EntApps] ", projects: false,
    copy: {
      product: "Enterprise Apps", eyebrow: "ENTAPPS ROADMAP", blurb: "Enterprise Apps' own platform work: the directory, MCP tools and shared infrastructure the other teams build on.",
      newHeading: "Add to the EntApps roadmap", newBlurb: "Files an Enterprise Apps feature request in Jira under your name, tagged [EntApps], so it shows here and on the Feature Req board.",
      detailsHint: "What it fixes, which tools or teams rely on it, anything already decided",
      waitingOn: "Waiting on someone", reqHint: "What must be provided or decided before this task can finish.", reqShort: "Something that must be provided or decided",
      reqExample: "e.g. Kris confirms the depth limit for the org-subtree lookup",
    },
  },
};

export const isSourceId = (s: string): s is SourceId => s in SOURCES;
export const sourceForProject = (name: string): Source | null => Object.values(SOURCES).find((s) => s.project === name.toLowerCase()) ?? null;
