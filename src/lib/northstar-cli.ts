// `ops northstar`'s rules (gh#326, docs/task-lead-workshop.md §1.3): the PM draws an epic's north star
// and proposes it; only Lannon approves, pinned to the version he saw; a refusal drops the proposal and
// keeps its line. Every version's history goes with it, and an approval writes one decision-log line.
//
//   propose  the PM's draft through checkNorthStar; saved as v<n+1> proposed (or replacing the one proposed); --dry only checks
//   draft    northstar-draft.ts: a first draft from the epic's repo's imports, for the PM to correct (gh#381)
//   approve  his word on exactly the proposed version; the one before it stays on disk
//   refuse   his words: the version before comes back, and the line stays in the history
//   show     the current version, what changed against the approved one, and what waits
//   check    the current version against its repo's imports at its commit, both ways, as ops blueprint check (gh#392)
//
// A Mission Control epic (gh#N) is read from the master blueprint and never written here. The world is
// passed in (NorthStarIo), so the tests run with no files; liveNorthStarIo is the real one.
import type { Blueprint } from "./blueprint.ts";
import { undrawnLine, unbackedLine } from "./blueprint-c4.ts";
import type { Decision } from "./decisions.ts";
import type { ImportGraph } from "./imports.ts";
import { approvedOf, checkNorthStar, codeCheck, designOfDraft, diffNorthStar, MC_POINTER, noCode, partsLine, starOfBlueprint, type NorthStar } from "./northstar.ts";
import { isIssueKey, type Finding } from "./plan.ts";

export class Refused extends Error {}
const refuse = (why: string): never => { throw new Refused(why); };

export type NorthStarIo = {
  now: () => string;
  /** The current version, and one kept version (northstar-store.ts). */
  read: () => NorthStar | null;
  version: (n: number) => NorthStar | null;
  save: (ns: NorthStar) => void;
  /** The epic's department when its roadmap knows it. */
  dept?: () => string | null;
  /** A gh#N epic's north star: the master blueprint. */
  blueprint?: () => Blueprint | null;
  decide: (d: Omit<Decision, "ts">) => void;
  /** One message to the epic's project manager, through its inbox. */
  tellPm?: (text: string, key: string) => void;
  /** The repo's import graph at a commit (imports.ts); throws when the repo can't be read there. */
  imports?: (repo: string, sha: string) => ImportGraph;
};

const errorsOf = (f: Finding[]) => f.filter((x) => x.level === "error").map((x) => `- ${x.text}`).join("\n");
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const mcOnly = (epic: string) => { if (isIssueKey(epic)) refuse(MC_POINTER); };

/** `ops northstar propose <EPIC> --file <draft> [--from "<KEY> r<n>, S<n>"] [--dry]` (the PM): v<n+1>, proposed; plans keep the approved one. Dry: checked, never saved. */
export function propose(epic: string, raw: unknown, io: NorthStarIo, from?: string, o: { dry?: boolean } = {}): { northStar: NorthStar; base: NorthStar | null; warnings: Finding[] } {
  mcOnly(epic);
  const findings = checkNorthStar(raw);
  if (findings.some((f) => f.level === "error")) refuse(`the north star is refused:\n${errorsOf(findings)}`);
  const d = raw as Record<string, unknown>, at = io.now(), cur = io.read(), base = approvedOf(cur, io.version);
  const dept = (typeof d.dept === "string" && d.dept) || cur?.dept || io.dept?.() || refuse(`say ${epic}'s department in the draft: "dept": "legal"`);
  const version = !cur ? 1 : cur.status === "approved" ? cur.version + 1 : cur.version; // one proposal at a time: a second replaces it
  const froms = [...new Set([...(cur?.status === "proposed" ? cur.from ?? [] : []), ...(from?.trim() ? [from.trim()] : [])])];
  const rf = d.read_from as { commit: string; date?: string };
  const next: NorthStar = {
    epic, dept, version, status: "proposed", written: at, repo: (d.repo as string).trim(), read_from: { commit: rf.commit.trim(), date: typeof rf.date === "string" ? rf.date : at.slice(0, 10) },
    ...designOfDraft(d, base), ...(froms.length ? { from: froms } : {}), history: cur?.history ?? [],
  };
  const what = typeof d.what === "string" && d.what.trim() ? d.what.trim() : base ? partsLine(diffNorthStar(base, next)) : `${next.design.parts.length} parts, drawn from ${next.repo} at ${next.read_from.commit}`;
  next.history = [...next.history, { version, at, by: "the project manager", words: "", what, ...(from?.trim() ? { from: from.trim() } : {}) }];
  if (!o.dry) io.save(next);
  return { northStar: next, base, warnings: findings.filter((f) => f.level === "warn") };
}

/** `ops northstar approve <EPIC> --version <n>` (Lannon only; ops.ts refuses a seat, a worker or a PM). */
export function approve(epic: string, version: number, words: string, io: NorthStarIo): { northStar: NorthStar; already?: true } {
  mcOnly(epic);
  const at = io.now(), cur = io.read() ?? refuse(`${epic} has no north star yet: the PM proposes one first`);
  if (cur.status === "approved" && cur.version === version) return { northStar: cur, already: true };
  if (cur.status !== "proposed") refuse(`v${version} is not the proposed version: nothing is proposed (v${cur.version} is ${cur.status})`);
  if (cur.version !== version) refuse(`v${version} is not the proposed version: v${cur.version} is. Look at v${cur.version} (ops northstar show ${epic}), then approve that one`);
  const why = errorsOf(checkNorthStar(cur));
  if (why) refuse(`v${version} no longer passes the check:\n${why}`);
  const said = words.trim().slice(0, 400) || `Lannon approved v${version}`;
  // The tickets whose plans asked for its new parts land on them (gh#327): "ENTAPPS-536 r1, S10" → ENTAPPS-536.
  const base = approvedOf(cur, io.version), added = new Set(base ? diffNorthStar(base, cur).added.map((p) => p.id) : []);
  const keys = [...new Set((cur.from ?? []).map((f) => f.split(/[\s,]/)[0]).filter(Boolean))];
  const parts = cur.design.parts.map((p) => (added.has(p.id) && keys.length ? { ...p, lands: [...new Set([...p.lands, ...keys])] } : p));
  const next: NorthStar = { ...cur, status: "approved", design: { ...cur.design, parts }, history: [...cur.history, { version, at, by: "Lannon", words: said, what: "approved" }] };
  io.save(next);
  io.decide({ key: epic, id: `northstar-approve:${epic}:v${version}`, question: `Approve ${epic}'s north star v${version}`, options: [], recommend: null, choice: null, answer: said, by: "Lannon", from: "the project manager" });
  io.tellPm?.(`[From Mission Control · not Lannon] Lannon approved ${epic}'s north star v${version}. It's the design plans under ${epic} are drawn against now.`, `northstar-approved:${epic}:v${version}`);
  return { northStar: next };
}

/** `ops northstar refuse <EPIC> --version <n> --because "<his words>"` (Lannon, or the PM on his word): the proposal goes, its line stays. */
export function refuseVersion(epic: string, version: number, because: string | undefined, io: NorthStarIo, by: "pm" | "lannon" = "pm"): NorthStar {
  mcOnly(epic);
  const words = because?.trim() || refuse(`say his words: ops northstar refuse ${epic} --version ${version} --because "<his words>"`);
  const at = io.now(), cur = io.read() ?? refuse(`${epic} has no north star yet`);
  if (cur.status !== "proposed" || cur.version !== version) refuse(`v${version} is not the proposed version${cur.status === "proposed" ? `: v${cur.version} is` : ": nothing is proposed"}`);
  const prev = approvedOf(cur, io.version);
  const line = { version, at, by: by === "lannon" ? "Lannon" : "the project manager, on Lannon's word", words: words.slice(0, 1200), what: "refused" };
  const next: NorthStar = prev ? { ...prev, history: [...cur.history, line] } : { ...cur, status: "refused", history: [...cur.history, line] };
  io.save(next);
  io.decide({ key: epic, id: `northstar-refuse:${epic}:v${version}:${at}`, question: `Refuse ${epic}'s north star v${version}`, options: [], recommend: null, choice: null, answer: words, by: "Lannon", from: by === "lannon" ? "Lannon, in the PM's Workshop" : "pm" });
  if (by === "lannon") io.tellPm?.(`[From Lannon · the PM's Workshop] He refused ${epic}'s north star v${version}: "${words}". ${prev ? `v${prev.version} stays the north star.` : "There is no approved north star yet."} Redraw the draft if it still needs changing, then ops northstar propose ${epic}.`, `northstar-refused:${epic}:v${version}:${at}`);
  return next;
}

/** `ops northstar show <EPIC>`: the north star in words, or with none yet, the shape of a draft. */
export function show(epic: string, io: NorthStarIo): { epic: string; northStar: NorthStar | null; text: string } {
  const cur = isIssueKey(epic) ? (() => { const bp = io.blueprint?.(); return bp ? starOfBlueprint(epic, bp) : null; })() : io.read();
  if (!cur) return { epic, northStar: null, text: isIssueKey(epic) ? `${epic}: the master blueprint can't be read` : `${epic} has no north star yet. Draw it from the epic's repo (read only) and its description: write ${JSON.stringify(SHAPE)} to the draft, then ops northstar propose ${epic}.` };
  const base = approvedOf(cur, io.version), diff = base && cur.status === "proposed" ? diffNorthStar(base, cur) : null;
  const lines = [
    `${epic} · north star v${cur.version} · ${cur.status}${base && base !== cur ? ` · v${base.version} approved` : ""}${isIssueKey(epic) ? " · the master blueprint" : ""} · read from ${cur.repo} at ${cur.read_from.commit} (${cur.read_from.date})`,
    ...(cur.status === "proposed" ? [`waits on Lannon: v${cur.version}, ${diff ? partsLine(diff) : "the first version"}${cur.from?.length ? `, for ${cur.from.join("; ")}` : ""} · ops northstar approve ${epic} --version ${cur.version} (his word only)`] : []),
    `parts (${cur.design.parts.length}):`,
    ...cur.design.parts.map((p) => `  ${p.id}  ${p.label} · ${p.what}${noCode(p) ? " · no code yet" : ` · ${p.files.length} file${p.files.length === 1 ? "" : "s"}`}${diff?.added.some((x) => x.id === p.id) ? " · new" : diff?.changed.includes(p.id) ? " · changed" : ""}`),
    ...(diff?.dropped.length ? [`dropped: ${diff.dropped.map((p) => p.id).join(", ")}`] : []),
    ...(cur.outside.length ? [`outside: ${cur.outside.map((o) => o.label).join(", ")}`] : []),
    ...(cur.containers ? [`containers (${cur.containers.length}): ${cur.containers.map((c) => `${c.id} (${cur.design.parts.filter((p) => p.container === c.id).length} parts)`).join(", ")}${cur.container_links?.length ? ` · ${cur.container_links.map((l) => `${l.from} → ${l.to}`).join("; ")}` : ""}`] : []),
    ...(cur.context ? [`context: ${[...cur.context.people, ...cur.context.systems].map((a) => a.label).join(", ") || "no people or outside systems yet"}`] : []),
    `links: ${cur.design.links.map((l) => `${l.from} → ${l.to}`).join("; ") || "none"}`,
    "history:",
    ...cur.history.slice(-8).map((h) => `  v${h.version} · ${h.what} · ${h.by}${h.words ? `: "${h.words}"` : ""} · ${h.at.slice(0, 10)}`),
  ];
  return { epic, northStar: cur, text: lines.join("\n") };
}

/** `ops northstar check <EPIC> [--repo <path>]`: refused when a link between parts has no import behind it or a C4 link names a file that isn't there; the imports no link draws are listed with their counts. */
export function check(epic: string, io: NorthStarIo, repo?: string) {
  mcOnly(epic);
  const cur = io.read() ?? refuse(`${epic} has no north star yet`), at = repo ?? cur.repo;
  let g: ImportGraph;
  try { g = (io.imports ?? refuse("the import graph can't be read here"))(at, cur.read_from.commit); }
  catch (e) { return refuse(`can't read ${at} at ${cur.read_from.commit}${repo ? "" : ": is the north star's repo a checkout on this machine? Say where with --repo <path>"} (${(e as Error).message.split("\n")[0]})`); }
  const ic = codeCheck(cur, g), problems = [...ic.c4, ...ic.unbacked.map(unbackedLine)];
  const undrawn = `${ic.undrawn.length} pairs of parts import each other with no link drawn (${ic.undrawn.reduce((a, c) => a + c.imports, 0)} imports at ${g.sha.slice(0, 7)}), most first:\n${ic.undrawn.map(undrawnLine).join("\n")}`;
  if (problems.length) refuse(`${epic}'s north star v${cur.version} doesn't match ${at} at ${g.sha.slice(0, 7)}:\n- ${problems.join("\n- ")}\n\n${undrawn}`);
  const backed = Object.values(ic.strength);
  return { ok: true as const, epic, version: cur.version, status: cur.status, imports_at: g.sha.slice(0, 7),
    links: { between_parts: backed.length, backed: backed.filter(Boolean).length, imports: backed.reduce((a, n) => a + n, 0) },
    in_code_not_drawn: ic.undrawn.map((c) => ({ from: c.from, to: c.to, imports: c.imports, first: c.via[0] })) };
}

/** A draft's shape, for show with none yet. */
const SHAPE = { dept: "legal", repo: "<the epic's repo>", read_from: { commit: "<sha>", date: "<YYYY-MM-DD>" }, what: "<one line: what this version changes>", design: { parts: [{ id: "<lower-case>", label: "<name>", kind: "module", what: "<one plain sentence>", files: ["<path>"], planned: "true, only with no code yet", container: "<a container's id, once there are containers>" }], links: [{ from: "<id>", to: "<id>", label: "<what it carries>" }], machines: [] }, outside: [{ id: "<id>", label: "<Box>", what: "<sentence>" }], containers: [{ id: "<lower-case>", label: "<name>", line: "<one plain line>", what: "<sentence>", runs: "<what runs it>" }], container_links: [{ from: "<container>", to: "<container>", label: "<what it carries>", via: ["<path>"] }], context: { system: { id: "<id>", label: "<name>", line: "<one plain line>" }, people: [{ id: "<id>", label: "<who>", line: "<what they do with it>" }], systems: [{ id: "<outside id>", label: "<Box>", line: "<what it is>" }], links: [{ from: "<id>", to: "<id>", label: "<uses>" }] } };

/** The real world: the store, the epic's roadmap for its department, the decision log, the PM's inbox and, for gh#N, the blueprint in `repo`. Server only. */
export async function liveNorthStarIo(epic: string, o: { repo?: string } = {}): Promise<NorthStarIo> {
  const store = await import("./northstar-store.ts");
  const { readRoadmapFile } = await import("./roadmap-store.ts");
  const { readBlueprint } = await import("./blueprint-read.ts");
  const { addDecision } = await import("./decisions.ts");
  const inbox = await import("./inbox.ts");
  const { importGraph } = await import("./imports.ts");
  return {
    now: () => new Date().toISOString(),
    read: () => store.readNorthStarFile(epic),
    version: (n) => store.readNorthStarVersion(epic, n),
    save: (ns) => store.saveNorthStar(ns),
    dept: () => readRoadmapFile(epic)?.dept ?? null,
    blueprint: () => { try { return readBlueprint(o.repo ?? new URL("../..", import.meta.url).pathname); } catch { return null; } },
    decide: (d) => { addDecision(d); },
    imports: (repo, sha) => importGraph(repo, sha),
    tellPm: (text, key) => { const seat = inbox.seatOf({ role: "pm", scope: epic }); if (seat) inbox.post(seat, { kind: "roadmap", key, from: "the PM's Workshop", text }); },
  };
}
