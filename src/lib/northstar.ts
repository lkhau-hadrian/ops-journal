// An epic's north star (gh#326, docs/task-lead-workshop.md §1): its system design, the parts and how
// they connect, at an epic's size. The PM draws it from the epic's repo and proposes it; it changes
// only on Lannon's word, and every version is kept with its history. A Mission Control epic has no
// file: its north star is the master blueprint (starOfBlueprint). Pure and client-safe.
//
//   checkNorthStar  a draft's shape, then #174's P-DESIGN rules through a probe plan, as checkBlueprint does
//   diffNorthStar   what one version adds, drops and changes against another
//   partsLine       that diff in one line, for the history and the Workshop
import type { Blueprint } from "./blueprint.ts";
import { checkPlan, PART_KINDS, type Finding, type Link, type Machine, type Part, type Verify } from "./plan.ts";

export type StarPart = Omit<Part, "steps"> & {
  what: string; // the one plain sentence its box shows
  files: string[]; // where it lives in the epic's repo; [] for a part with no code yet
  planned?: true; // in the design, no code yet: drawn dashed until a version gives it files
  lands: string[]; // the tickets and sub-tasks that build on it (324-2's approvals keep it)
};
export type StarOutside = { id: string; label: string; what?: string }; // Box, Bedrock, eCFR
export type StarLine = { version: number; at: string; by: string; words: string; what: string; from?: string };
export type NorthStar = {
  epic: string;
  dept: string;
  version: number; // 1, 2, …: each approved version is kept as <EPIC>.northstar.v<n>.json once a newer one is proposed
  status: "proposed" | "approved" | "refused"; // the latest version's; refused only when no version was ever approved
  written: string;
  repo: string;
  read_from: { commit: string; date: string };
  design: { parts: StarPart[]; links: Link[]; machines: Machine[] };
  outside: StarOutside[];
  from?: string[]; // what asked for this version ("ENTAPPS-536 r1, S10")
  history: StarLine[];
};

/** Mission Control's epics: no file, the blueprint. Every write is refused with this. */
export const MC_POINTER = "Mission Control's north star is the blueprint: fold the change (ops blueprint fold) and open its PR";

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const isText = (x: unknown): x is string => typeof x === "string";
const texts = (x: unknown) => Array.isArray(x) && x.every(isText);
const err = (rule: string, text: string): Finding => ({ rule, level: "error", text });
const warn = (rule: string, text: string): Finding => ({ rule, level: "warn", text });

/** A part drawn dashed: in the design, with no code yet. */
export const noCode = (p: Pick<StarPart, "planned" | "files">) => !!p.planned && !p.files.length;

/**
 * Every finding on a draft (NS-SHAPE: not a north star; P-DESIGN: a name it uses isn't drawn; NS-PLANNED:
 * a planned part that already names files). Outside things are drawn, so a link may end at one.
 */
export function checkNorthStar(raw: unknown): Finding[] {
  if (!isObj(raw)) return [err("NS-SHAPE", "the north star isn't a JSON object")];
  const out: Finding[] = [], d = raw.design;
  if (!isText(raw.repo) || !raw.repo.trim()) out.push(err("NS-SHAPE", "say which repo it was drawn from: repo"));
  if (!isObj(raw.read_from) || !isText(raw.read_from.commit) || !raw.read_from.commit.trim()) out.push(err("NS-SHAPE", "say the commit it was read at: read_from { commit, date }"));
  if (!isObj(d) || !Array.isArray(d.parts)) return [...out, err("NS-SHAPE", "the north star has no design.parts list")];
  d.parts.forEach((p, n) => {
    const name = isObj(p) && isText(p.id) && p.id ? p.id : `part ${n + 1}`;
    if (!isObj(p) || !isText(p.id) || !/^[a-z][a-z0-9-]*$/.test(p.id)) return out.push(err("NS-SHAPE", `${name} has no lower-case id`));
    if (!isText(p.label) || !p.label.trim()) out.push(err("NS-SHAPE", `${name} has no label`));
    if (!PART_KINDS.includes(p.kind as Part["kind"])) out.push(err("NS-SHAPE", `${name}'s kind isn't one of ${PART_KINDS.join(" | ")}`));
    if (!isText(p.what) || !p.what.trim()) out.push(err("NS-SHAPE", `${name} has no what: the one sentence its box shows`));
    if (p.files !== undefined && !texts(p.files)) out.push(err("NS-SHAPE", `${name}'s files isn't a list of paths`));
    if (p.lands !== undefined && !texts(p.lands)) out.push(err("NS-SHAPE", `${name}'s lands isn't a list of keys`));
    if (p.planned !== undefined && p.planned !== true) out.push(err("NS-SHAPE", `${name}'s planned is true or left out`));
    if (p.planned === true && texts(p.files) && (p.files as string[]).length) out.push(warn("NS-PLANNED", `${name} is planned but names files: drop planned and its dashes go`));
  });
  if (!d.parts.length) out.push(err("NS-SHAPE", "the north star has no parts"));
  const outside = raw.outside ?? [];
  if (!Array.isArray(outside) || !outside.every((o) => isObj(o) && isText(o.id) && isText(o.label) && (o.what === undefined || isText(o.what)))) out.push(err("NS-SHAPE", "outside isn't a list of { id, label, what? }"));
  if (out.some((f) => f.level === "error")) return out;
  const parts = d.parts as StarPart[], probe = {
    key: "north star", revision: 1, status: "proposed", written: "", summary: "north star", questions: [], approved: null, changes: [],
    design: { parts: [...parts.map(({ id, label, kind }) => ({ id, label, kind })), ...(outside as StarOutside[]).map((o) => ({ id: o.id, label: o.label, kind: "external" }))], links: d.links ?? [], machines: d.machines ?? [] },
    steps: [{ id: "S1", title: "x", subtask: null, changes: ["x"], depends_on: [], criteria: ["x"], size: { est: "S" } }],
  };
  return [...out, ...checkPlan(probe).filter((f) => f.rule === "P-SHAPE" || f.rule === "P-DESIGN")];
}

/** A checked draft as the next version's design: each part's files and lands filled, lands kept from the version before. */
export function designOfDraft(raw: Record<string, unknown>, base: NorthStar | null): Pick<NorthStar, "design" | "outside"> {
  const d = raw.design as { parts: Partial<StarPart>[]; links?: Link[]; machines?: Machine[] }, had = new Map(base?.design.parts.map((p) => [p.id, p]));
  return {
    design: {
      parts: d.parts.map((p) => ({ id: p.id!, label: p.label!, kind: p.kind!, what: p.what!.trim(), files: p.files ?? [], ...(p.planned ? { planned: true as const } : {}), lands: p.lands ?? had.get(p.id!)?.lands ?? [] })),
      links: (d.links ?? []).map(({ from, to, label }) => ({ from, to, ...(label ? { label } : {}) })), machines: d.machines ?? [],
    },
    outside: ((raw.outside ?? []) as StarOutside[]).map(({ id, label, what }) => ({ id, label, ...(what ? { what } : {}) })),
  };
}

export type StarDiff = { added: StarPart[]; dropped: StarPart[]; changed: string[]; links: { added: string[]; dropped: string[] } };
const linkKey = (l: Pick<Link, "from" | "to">) => `${l.from} → ${l.to}`;

/** What `next` adds, drops and changes against `base`: parts by id, links by their ends. */
export function diffNorthStar(base: Pick<NorthStar, "design">, next: Pick<NorthStar, "design">): StarDiff {
  const was = new Map(base.design.parts.map((p) => [p.id, p])), now = new Set(next.design.parts.map((p) => p.id));
  const same = (a: StarPart, b: StarPart) => JSON.stringify([a.label, a.kind, a.what, a.files, !!a.planned]) === JSON.stringify([b.label, b.kind, b.what, b.files, !!b.planned]);
  const wl = new Set(base.design.links.map(linkKey)), nl = new Set(next.design.links.map(linkKey));
  return {
    added: next.design.parts.filter((p) => !was.has(p.id)),
    dropped: base.design.parts.filter((p) => !now.has(p.id)),
    changed: next.design.parts.filter((p) => was.has(p.id) && !same(was.get(p.id)!, p)).map((p) => p.id),
    links: { added: [...nl].filter((k) => !wl.has(k)), dropped: [...wl].filter((k) => !nl.has(k)) },
  };
}

/** A diff in one line: "+1 part (Box classification), +1 link". */
export function partsLine(d: StarDiff): string {
  const n = (k: number, w: string) => `${k} ${w}${k === 1 ? "" : "s"}`;
  const bits = [
    d.added.length ? `+${n(d.added.length, "part")} (${d.added.map((p) => p.label).join(", ")})` : "",
    d.dropped.length ? `−${n(d.dropped.length, "part")} (${d.dropped.map((p) => p.label).join(", ")})` : "",
    d.changed.length ? `${n(d.changed.length, "part")} changed` : "",
    d.links.added.length ? `+${n(d.links.added.length, "link")}` : "",
    d.links.dropped.length ? `−${n(d.links.dropped.length, "link")}` : "",
  ].filter(Boolean);
  return bits.length ? bits.join(", ") : "no change to the parts";
}

/** The approved version: the current one, or under a proposal the one before it (refused versions aren't kept). */
export function approvedOf(cur: NorthStar | null, version: (n: number) => NorthStar | null): NorthStar | null {
  if (!cur || cur.status === "refused") return null;
  if (cur.status === "approved") return cur;
  return cur.version > 1 ? version(cur.version - 1) : null;
}

/** The needs-you mark on the PM's card and Workshop (toVerify's rule): a proposed version waits on his word. */
export function northStarToVerify(ns: Pick<NorthStar, "status" | "version" | "written"> | null): Verify | null {
  return ns?.status === "proposed" ? { revision: ns.version, since: ns.written, words: "North star to verify" } : null;
}

/** A Mission Control epic's north star: the master blueprint's parts, links and outside things, its history the blueprint's. */
export function starOfBlueprint(epic: string, bp: Pick<Blueprint, "version" | "read_from" | "history" | "parts" | "outside" | "links" | "machines">): NorthStar {
  const last = bp.history.at(-1);
  return {
    epic, dept: "mc", version: bp.version, status: "approved", written: last?.at ?? bp.read_from.date, repo: bp.read_from.repo, read_from: { commit: bp.read_from.commit, date: bp.read_from.date },
    design: {
      parts: bp.parts.map((p) => ({ id: p.id, label: p.label, kind: p.kind, what: p.what, files: p.files.map((f) => f.path), lands: (p.touched_by ?? []).map((t) => `gh#${t.n}`) })),
      links: bp.links.map(({ from, to, label }) => ({ from, to, label })),
      machines: bp.machines.map(({ of, start, states, moves }) => ({ of, start, states, moves })),
    },
    outside: bp.outside.map(({ id, label, what }) => ({ id, label, what })),
    history: bp.history.map((v) => ({ version: v.version, at: v.at, by: Array.isArray(v.by) ? v.by.join(", ") : v.by, words: "", what: v.what })),
  };
}
