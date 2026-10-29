// The departments Mission Control knows, in one list, and the rule that puts a Jira ticket
// in one. A ticket's department is its title tag ("[Finance] - AP Shared Inbox" → finance),
// else a department label ("finance"). A tag no entry knows is a department of its own
// ("[QM] …" → qm): it gets a branch, a tab and a director the first time a ticket with it
// lands on the Feature Request board, with no code change (Lannon, 29 Oct: "a new branch is
// created based on its label… long term we'll be getting tickets from different departments").
// An entry here only adds what a tag can't say: the name as written, the colour (the Feature
// Req board's card colour), other tags that mean the same department, and its page's words.
// Client-safe: no node imports. Finding departments on the board is service.ts's job.

export type DeptCopy = {
  product: string; eyebrow: string; blurb: string;
  newHeading: string; newBlurb: string; detailsHint: string;
  waitingOn: string; reqHint: string; reqShort: string; reqExample: string;
};

export type Department = {
  /** The id in URLs and reports: "people-ops". */
  id: string;
  name: string;
  color: string;
  /** The Mission Control project its tickets file under (lowercase). */
  project: string;
  /** Title tags that mean this department, lowercase, without brackets: ["people ops", "lms"]. */
  tags: string[];
  /** Jira labels that mean this department on a ticket with no tag. */
  labels: string[];
  /** What a ticket filed from its page is titled with, so the board colours it and it lands here. */
  titleTag: string;
  /** Rows group by pm-theme-* labels (Legal); otherwise one list. */
  themed: boolean;
  /** Its page offers "New project" (a Jira epic). */
  projects: boolean;
  /** Shown even with nothing on the board yet. */
  always: boolean;
  /** One line for its single theme (unthemed departments). */
  summary: string;
  copy: DeptCopy;
  /** In this list (false: found on the board by its tag). */
  known: boolean;
};

/** A department page's words, for a department that has no hand-written ones. */
export function copyFor(name: string): DeptCopy {
  return {
    product: name, eyebrow: `${name.toUpperCase()} ROADMAP`, blurb: `Track ${name} work, surface delivery risk, and keep every team aligned.`,
    newHeading: `Add to the ${name} roadmap`, newBlurb: `Files an Enterprise Apps feature request in Jira under your name, tagged [${name}], so it shows here and on the Feature Req board.`,
    detailsHint: `Why it matters, who it's for, anything ${name} already decided`,
    waitingOn: `Waiting on ${name}`, reqHint: `What ${name} must provide or decide before this task can finish.`, reqShort: `Something ${name} must provide or decide`,
    reqExample: `e.g. the ${name} lead confirms the scope`,
  };
}

const known = (d: Omit<Department, "known" | "copy" | "summary" | "titleTag" | "themed" | "projects" | "always" | "labels"> & Partial<Department>): Department => ({
  labels: [], titleTag: `[${d.name}] - `, themed: false, projects: false, always: false, summary: `${d.name} work on the Feature Request board.`, copy: copyFor(d.name), ...d, known: true,
});

export const DEPARTMENTS: Department[] = [
  known({
    id: "legal", name: "Legal", color: "#b400ff", project: "legal", tags: ["legal", "litt", "terms"], titleTag: "", themed: true, projects: true, always: true,
    copy: {
      product: "Legal Operations", eyebrow: "LEGAL ROADMAP", blurb: "Plan legal work, surface delivery risk, and keep every team aligned.",
      newHeading: "Add to the Legal roadmap", newBlurb: "Files an Enterprise Apps feature request in Jira under your name, so it shows here and on the Feature Req board.",
      detailsHint: "Why it matters, who it's for, anything Legal already decided",
      waitingOn: "Waiting on Legal", reqHint: "What Legal must provide or decide before this task can finish.", reqShort: "Something Legal must provide or decide",
      reqExample: "e.g. Christen confirms the warning-page wording for each flag",
    },
  }),
  known({
    id: "people-ops", name: "People Ops", color: "#00a86b", project: "people ops", tags: ["people ops", "lms"], always: true,
    summary: "LMS training compliance and People Ops automation, one list until Jira Epics land.",
    copy: {
      product: "People Operations", eyebrow: "PEOPLE OPS ROADMAP", blurb: "Track People Ops work, surface delivery risk, and keep every team aligned.",
      newHeading: "Add to the People Ops roadmap", newBlurb: "Files an Enterprise Apps feature request in Jira under your name, tagged [People Ops], so it shows here and green on the Feature Req board.",
      detailsHint: "Why it matters, who it's for, anything People Ops already decided",
      waitingOn: "Waiting on People Ops", reqHint: "What People Ops must provide or decide before this task can finish.", reqShort: "Something People Ops must provide or decide",
      reqExample: "e.g. Monica and Kylie decide whether HR courses stay in the report",
    },
  }),
  known({
    id: "entapps", name: "EntApps", color: "#dee858", project: "entapps", tags: ["entapps"], labels: ["employee-directory", "mcp", "entapps-platform"], titleTag: "[EntApps] ", always: true,
    summary: "Enterprise Apps' own platform: the directory, MCP tools and shared infrastructure.",
    copy: {
      product: "Enterprise Apps", eyebrow: "ENTAPPS ROADMAP", blurb: "Enterprise Apps' own platform work: the directory, MCP tools and shared infrastructure the other teams build on.",
      newHeading: "Add to the EntApps roadmap", newBlurb: "Files an Enterprise Apps feature request in Jira under your name, tagged [EntApps], so it shows here and on the Feature Req board.",
      detailsHint: "What it fixes, which tools or teams rely on it, anything already decided",
      waitingOn: "Waiting on someone", reqHint: "What must be provided or decided before this task can finish.", reqShort: "Something that must be provided or decided",
      reqExample: "e.g. Kris confirms the depth limit for the org-subtree lookup",
    },
  }),
  // Accounting, from ENTAPPS-334 (28 Oct). Teal, the colour its cards take on the Feature Req board.
  known({
    id: "finance", name: "Finance", color: "#0d9488", project: "finance", tags: ["finance", "accounting"], labels: ["finance"], always: true,
    summary: "Accounting and AP automation.",
    copy: { ...copyFor("Finance"), product: "Finance and Accounting", reqExample: "e.g. Joseph confirms which vendor emails AP answers by hand today" },
  }),
  known({ id: "nexus", name: "Nexus", color: "#ff4d00", project: "nexus", tags: ["nexus"], labels: ["nexus"] }),
  known({ id: "recruiting", name: "Recruiting", color: "#2684ff", project: "recruiting", tags: ["recruiting"] }),
];

/** Colours for departments found on the board, kept clear of the ones above. */
const PALETTE = ["#ff2d7a", "#00a3c4", "#a16207", "#6366f1", "#64748b", "#db2777", "#0891b2", "#65a30d"];

/** "People Ops" → "people-ops". */
export const slug = (s: string) => s.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** A ticket's title tag, lowercase: "[Finance] - AP inbox" → "finance". Null when it has none, or
 *  when the brackets hold something that can't be a department's name. */
export function tagOf(summary: string): string | null {
  const t = summary.match(/^\s*\[([^\]]{2,30})\]/)?.[1]?.trim();
  return t && /^[A-Za-z][A-Za-z0-9 &.'-]*$/.test(t) ? t.toLowerCase() : null;
}

/** The department a ticket belongs to: its title tag, else a department label, else none. */
export function deptIdOf(summary: string, labels: string[] = [], list: Department[] = DEPARTMENTS): string | null {
  const tag = tagOf(summary);
  if (tag) return list.find((d) => d.tags.includes(tag))?.id ?? (slug(tag) || null);
  return list.find((d) => d.labels.some((l) => labels.includes(l)))?.id ?? null;
}

/** A department found on the board by a tag no entry knows: named as the tag is written. */
export function foundDept(id: string, written = id): Department {
  const name = written.trim();
  const n = [...id].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7);
  return {
    id, name, color: PALETTE[n % PALETTE.length], project: name.toLowerCase(), tags: [name.toLowerCase()], labels: [id], titleTag: `[${name}] - `,
    themed: false, projects: false, always: false, summary: `${name} work on the Feature Request board.`, copy: copyFor(name), known: false,
  };
}

/** A department by id: one in the list, else one found on the board (named from its id). */
export function deptOf(id: string, list: Department[] = DEPARTMENTS): Department {
  return list.find((d) => d.id === id) ?? foundDept(id, prettyName(id));
}

/** "qm" → "QM", "data" → "Data", "r-d" → "R D": a found department's name before its tag is seen. */
export function prettyName(id: string): string {
  return id.split("-").filter(Boolean).map((w) => (w.length <= 3 ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1))).join(" ");
}

/** The department a Mission Control project files under, by the project's name. */
export function deptOfProject(name: string | null | undefined, list: Department[] = DEPARTMENTS): Department | null {
  const n = (name ?? "").toLowerCase();
  return n ? list.find((d) => d.project === n) ?? null : null;
}
